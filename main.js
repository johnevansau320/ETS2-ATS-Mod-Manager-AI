const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Anthropic = require('@anthropic-ai/sdk').default;
const { GAMES, findProfiles, scanMods, gameVersion, documentsDirs, steamRoots } = require('./lib/scan');
const { parseLog } = require('./lib/gamelog');
const { buildReport } = require('./lib/logreport');
const { summarise, RunHistory, compareRuns } = require('./lib/logruns');
const { makeScrubber } = require('./lib/scrub');
const { copyEarlierSettings } = require('./lib/firstrun');
const { matchOrder } = require('./lib/logreport');
const { buildMessage, askAdvisor, validateAdvice, PRICE_IN, PRICE_OUT } = require('./lib/advisor');
const { KeyStore, hasCredentials, importDispatchKey, psUnprotect } = require('./lib/apikey');
const { readModText } = require('./lib/modtext');
const { evaluate } = require('./lib/compat');
const sii = require('./lib/sii');
const { FileListCache, modFileSet } = require('./lib/modfiles');
const { checkOrder } = require('./lib/ordercheck');
const { readRules, writeRules } = require('./lib/settings');

// Truck Mod Manager AI has its own settings folder; the first time, it copies Truck Mod Manager's settings.
// Not in test runs with --user-data-dir, which must never read or copy the real settings.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  try { copyEarlierSettings(path.join(app.getPath('appData'), 'Truck Mod Manager'), app.getPath('userData')); } catch { /* start with fresh settings */ }
}

const docs = () => app.getPath('documents');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 560,
    icon: path.join(__dirname, 'build', 'icon.png'), backgroundColor: '#14171c', autoHideMenuBar: true, title: 'Truck Mod Manager AI',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

ipcMain.handle('games', () => GAMES);
ipcMain.handle('profiles', (_e, game) => findProfiles(game, docs()));
// Per-game extra mod folders, persisted in the app's user-data folder.
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; } };
const getFolders = (game) => (readSettings().folders || {})[game] || [];
function setFolders(game, list) {
  const s = readSettings(); s.folders = { ...(s.folders || {}), [game]: list };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  return list;
}

// Mods whose manifest has no display_name get the name any profile saved for them.
function knownNames(game) {
  const names = new Map();
  for (const p of findProfiles(game, docs())) {
    try { for (const m of sii.parseActiveMods(sii.readSii(p.file))) if (m.name && m.name !== m.id && !names.has(m.id)) names.set(m.id, m.name); } catch { /* unreadable profile */ }
  }
  return names;
}
// Steam Workshop titles for still-unnamed items: public API, sends only item IDs, cached on disk.
const titlesFile = () => path.join(app.getPath('userData'), 'workshop-titles.json');
const readTitles = () => { try { return JSON.parse(fs.readFileSync(titlesFile(), 'utf8')); } catch { return {}; } };
async function lookupTitles(ids) {
  const cache = readTitles();
  const todo = ids.filter((id) => !(id in cache));
  if (todo.length) {
    try {
      const body = new URLSearchParams({ itemcount: String(todo.length) });
      todo.forEach((id, i) => body.append(`publishedfileids[${i}]`, id));
      const res = await fetch('https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/', {
        method: 'POST', body, signal: AbortSignal.timeout(8000),
      });
      const j = await res.json();
      for (const d of j.response?.publishedfiledetails || []) if (d.title) cache[d.publishedfileid] = d.title;
      fs.mkdirSync(path.dirname(titlesFile()), { recursive: true });
      fs.writeFileSync(titlesFile(), JSON.stringify(cache, null, 2));
    } catch { /* offline: leave names as IDs, retry next scan */ }
  }
  return cache;
}

ipcMain.handle('mods', async (_e, game) => {
  const mods = scanMods(game, docs(), getFolders(game));
  const known = mods.some((m) => m.name === m.id) ? knownNames(game) : null;
  let out = mods.map((m) => (known && m.name === m.id && known.has(m.id) ? { ...m, name: known.get(m.id) } : m));
  const still = out.filter((m) => m.name === m.id && m.workshopId);
  if (still.length) {
    const titles = await lookupTitles(still.map((m) => m.workshopId));
    out = out.map((m) => (m.name === m.id && titles[m.workshopId] ? { ...m, name: titles[m.workshopId] } : m));
  }
  const ver = await gameVersion(game, docs());
  const final = out.map((m) => ({ ...m, compatInfo: evaluate(m, ver) }));
  lastScan[game] = { mods: new Map(final.map((m) => [m.id, m])), ver };
  delete fileSets[game];                                   // a rescan may have changed mods: read them again
  return final;
});

// ---------- order check ----------
// File sets are read only when Check order is pressed, kept in memory per game until the next rescan, and their
// file lists cached on disk (filelists.json) so unchanged mods are not read again in later sessions.
const lastScan = {};      // game -> { mods: Map(id -> mod), ver }
const fileSets = {};      // game -> Map(id -> { files } | { unreadable })
let fileCache = null;
const cache = () => fileCache || (fileCache = new FileListCache(path.join(app.getPath('userData'), 'filelists.json')));
let checkQueue = Promise.resolve();

async function runCheck(sender, game, activeIds) {
  const scan = lastScan[game] || { mods: new Map(), ver: null };
  const sets = fileSets[game] || (fileSets[game] = new Map());
  const todo = activeIds.filter((id) => scan.mods.has(id) && !sets.has(id));
  for (let i = 0; i < todo.length; i++) {
    const m = scan.mods.get(todo[i]);
    if (!sender.isDestroyed()) sender.send('check-progress', { done: i, total: todo.length, name: m.name });
    await new Promise(setImmediate);                       // let IPC and window events through between mods
    sets.set(m.id, modFileSet(m, scan.ver, cache()));
  }
  if (todo.length) {
    if (!sender.isDestroyed()) sender.send('check-progress', { done: todo.length, total: todo.length });
    try { cache().save(); } catch { /* cache is only an optimisation */ }
  }
  const names = new Map([...scan.mods].map(([id, m]) => [id, m.name]));
  const { findings, summary } = checkOrder(activeIds, sets, readRules(readSettings(), game), names);
  return { findings: Object.fromEntries(findings), summary };
}
// Checks run one at a time so a re-check during the first read never reads the same mod twice.
ipcMain.handle('check-order', (e, game, activeIds) => {
  const run = checkQueue.then(() => runCheck(e.sender, game, activeIds));
  checkQueue = run.catch(() => {});
  return run;
});
ipcMain.handle('order-rules', (_e, game) => readRules(readSettings(), game));
ipcMain.handle('set-order-rules', (_e, game, rules) => {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(writeRules(readSettings(), game, rules), null, 2));
  return readRules(readSettings(), game);
});
ipcMain.handle('game-version', (_e, game) => gameVersion(game, docs()));

// ---------- game log and AI advisor ----------
// The log is read only. Advisor text is built here, scrubbed of personal details, and sent only on Ask AI.
// The API key lives encrypted in settings.json and never reaches the page.
const writeSettings = (s) => { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); };
const keys = () => new KeyStore(readSettings, writeSettings, safeStorage);
let runHistory = null;
const history = () => runHistory || (runHistory = new RunHistory(path.join(app.getPath('userData'), 'logruns.json')));
const lastLog = {};          // game -> { report, comparison }
const pendingAdvice = {};    // game -> { text, activeIds } built by advisor-preview, sent by ask-advisor
const descCache = new Map(); // mod file + description path -> text | null

function logPath(game) {
  const d = documentsDirs(game, docs())[0] || path.join(docs(), GAMES[game].docs);
  return path.join(d, 'game.log.txt');
}

ipcMain.handle('game-log', (_e, game, activeIds) => {
  const p = logPath(game);
  let text, st;
  try { st = fs.statSync(p); text = fs.readFileSync(p, 'utf8'); } catch { delete lastLog[game]; return { found: false, path: p }; }
  const mods = [...(lastScan[game]?.mods.values() || [])];
  const report = buildReport(parseLog(text), mods, activeIds);
  // The first line ("log created on …") names the game session, so reads while the game runs replace each other.
  const session = (/^.*log created on : (.+)$/m.exec(text.slice(0, 300)) || [])[1] || null;
  const { previous, current } = history().record(game, summarise(report, { mtimeMs: st.mtimeMs, size: st.size, session }));
  const comparison = previous ? compareRuns(current, previous) : null;
  lastLog[game] = { report, comparison };
  return { found: true, path: p, when: st.mtimeMs, report, comparison };
});

function descriptionOf(mod) {
  if (!mod || !mod.descriptionFile) return null;
  const k = mod.file + '|' + mod.descriptionFile;
  if (!descCache.has(k)) descCache.set(k, readModText(mod, mod.descriptionFile));
  return descCache.get(k);
}

// The log report, with its match against the load order as it is now (it may have been changed since the log was read).
function currentReport(game, activeIds) {
  const r = lastLog[game]?.report; if (!r) return null;
  return { ...r, match: matchOrder(r.logActive || [], activeIds, r.session.loaded) };
}

ipcMain.handle('advisor-preview', (_e, game, profileFile, activeIds, findings) => {
  const scan = lastScan[game] || { mods: new Map(), ver: null };
  const profiles = findProfiles(game, docs());
  const profile = profiles.find((p) => p.file === profileFile);
  const steamDirs = [...new Set([...steamRoots(), ...[...scan.mods.values()].map((m) => (/^(.*?)[\\/]steamapps[\\/]/i.exec(m.file || '') || [])[1]).filter(Boolean)])];
  const scrub = makeScrubber({
    profileName: profile?.name, profileDir: profile ? path.basename(profile.dir) : null,
    // Every profile of this game, and the one the log was made with, in case it is another.
    profileNames: [...profiles.map((p) => p.name), lastLog[game]?.report?.session?.profileName].filter(Boolean),
    profileDirs: profiles.map((p) => path.basename(p.dir)),
    userName: os.userInfo().username, docsDir: docs(), steamDirs,
  });
  const active = activeIds.map((id) => {
    const m = scan.mods.get(id);
    return { id, name: m?.name || id, version: m?.version || '', findings: ((findings || {})[id] || []).map((f) => f.text).filter(Boolean) };
  });
  const descriptions = {};
  for (const id of activeIds) { const t = descriptionOf(scan.mods.get(id)); if (t) descriptions[id] = t; }
  const msg = buildMessage({
    game, version: scan.ver, active, rules: readRules(readSettings(), game),
    report: currentReport(game, activeIds), comparison: lastLog[game]?.comparison || null, descriptions,
  }, scrub);
  pendingAdvice[game] = { text: msg.text, activeIds: [...activeIds] };
  return { estTokens: msg.estTokens, estCostUsd: Math.round((msg.estTokens * PRICE_IN + 3000 * PRICE_OUT) * 100) / 100, sent: msg.sent, haveKey: hasCredentials(keys()) };
});

function advisorClient() {
  const key = keys().get();
  if (key) return new Anthropic({ apiKey: key });
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return new Anthropic();
  return null;
}

ipcMain.handle('ask-advisor', async (_e, game) => {
  const pending = pendingAdvice[game];
  if (!pending) return { ok: false, message: 'Nothing to send yet.' };
  let r;
  if (process.env.TMM_FAKE_ADVICE) {                       // test hook: a canned answer, no network
    r = { ok: true, advice: JSON.parse(fs.readFileSync(process.env.TMM_FAKE_ADVICE, 'utf8')), usage: { input: 0, output: 0 }, costUsd: 0 };
  } else {
    const client = advisorClient();
    if (!client) return { ok: false, needKey: true, message: 'Add a Claude API key first.' };
    r = await askAdvisor(client, pending.text);
  }
  if (!r.ok) return r;
  const { advice, hidden } = validateAdvice(r.advice, pending.activeIds);
  return { ...r, advice, hidden };
});

ipcMain.handle('advisor-key-status', () => {
  const ad = app.getPath('appData');
  const dispatchAvailable = ['TS-Dispatch', 'ETS2-ATS-Dispatch'].some((f) => fs.existsSync(path.join(ad, f, 'settings.json')));
  return { saved: keys().has(), dispatchAvailable };
});
ipcMain.handle('set-advisor-key', (_e, key) => { keys().set(key); return true; });
ipcMain.handle('import-dispatch-key', async () => { keys().set(await importDispatchKey(app.getPath('appData'), psUnprotect)); return true; });
ipcMain.handle('remove-advisor-key', () => { keys().remove(); return true; });

// Find-update links: built here from validated pieces; only https URLs are opened.
ipcMain.handle('find-update', (_e, kind, game, mod) => {
  const appId = GAMES[game]?.appId;
  const name = String(mod?.name || '').slice(0, 120);
  let url;
  if (kind === 'page' && /^\d+$/.test(String(mod?.workshopId))) url = `https://steamcommunity.com/sharedfiles/filedetails/?id=${mod.workshopId}`;
  else if (kind === 'workshop' && appId) url = `https://steamcommunity.com/workshop/browse/?appid=${appId}&searchtext=${encodeURIComponent(name)}&browsesort=textsearch`;
  else if (kind === 'web') url = `https://www.google.com/search?q=${encodeURIComponent(`${name} ${GAMES[game]?.short || ''} mod`)}`;
  if (url) shell.openExternal(url);
  return !!url;
});
ipcMain.handle('folders', (_e, game) => getFolders(game));
ipcMain.handle('add-folder', async (e, game) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: `Add ${GAMES[game].short} mod folder (contains .scs / .zip files)`, properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return getFolders(game);
  const cur = getFolders(game);
  return cur.includes(r.filePaths[0]) ? cur : setFolders(game, [...cur, r.filePaths[0]]);
});
ipcMain.handle('remove-folder', (_e, game, dir) => setFolders(game, getFolders(game).filter((d) => d !== dir)));

ipcMain.handle('load-profile', (_e, file) => {
  const text = sii.readSii(file);
  return { name: sii.parseProfileName(text), active: sii.parseActiveMods(text) };
});

function backup(file) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(path.dirname(file), `profile.sii.backup-${stamp}`);
  fs.copyFileSync(file, dest);
  return dest;
}

ipcMain.handle('save-profile', (_e, file, mods) => {
  const text = sii.readSii(file);
  const bak = backup(file);
  fs.writeFileSync(file, sii.writeActiveMods(text, mods), 'utf8');
  return { backup: bak };
});

// Manual backup: user picks filename and folder (last folder is remembered).
ipcMain.handle('backup', async (e, file, profileName) => {
  const s = readSettings();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safe = String(profileName || 'profile').replace(/[<>:"/\\|?*]+/g, '_');
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Save profile backup',
    defaultPath: path.join(s.backupDir || docs(), `${safe}_${stamp}.sii`),
    filters: [{ name: 'SII profile', extensions: ['sii'] }, { name: 'All files', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.copyFileSync(file, r.filePath);
  s.backupDir = path.dirname(r.filePath);
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  return r.filePath;
});
// Deletes local mod files (right-click > Delete). The renderer only names mod IDs: the files are looked up again
// here from a fresh scan, only .scs / .zip files from the mod folders qualify (never Workshop items), the user
// confirms in a native dialog, and the files go to the Recycle Bin so they can be restored.
ipcMain.handle('delete-mods', async (e, game, ids) => {
  if (!GAMES[game] || !Array.isArray(ids)) return { deleted: [], failed: [] };
  const want = new Set(ids.map(String));
  const targets = scanMods(game, docs(), getFolders(game)).filter((m) => want.has(m.id) && m.source === 'FILE'
    && /\.(scs|zip)$/i.test(m.file) && (() => { try { return fs.statSync(m.file).isFile(); } catch { return false; } })());
  if (!targets.length) return { deleted: [], failed: [] };
  const list = targets.slice(0, 12).map((m) => `• ${m.name || m.id}\n   ${m.file}`).join('\n') + (targets.length > 12 ? `\n… and ${targets.length - 12} more` : '');
  const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), {
    type: 'warning', title: 'Delete mod', buttons: ['Move to Recycle Bin', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    message: targets.length === 1 ? 'Delete this mod?' : `Delete these ${targets.length} mods?`,
    detail: `${list}\n\nThe file${targets.length === 1 ? ' goes' : 's go'} to the Recycle Bin, so you can restore ${targets.length === 1 ? 'it' : 'them'} from there. `
      + 'Profiles that use the mod will show it as missing until you remove it from their load order.',
  });
  if (r.response !== 0) return { cancelled: true, deleted: [], failed: [] };
  const deleted = [], failed = [];
  for (const m of targets) {
    try { await shell.trashItem(m.file); deleted.push(m.id); } catch (err) { failed.push({ id: m.id, name: m.name || m.id, error: String(err.message || err) }); }
  }
  return { deleted, failed };
});
ipcMain.handle('launch', (_e, game) => shell.openExternal(`steam://rungameid/${GAMES[game].appId}`));
ipcMain.handle('reveal', (_e, file) => shell.showItemInFolder(file));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
