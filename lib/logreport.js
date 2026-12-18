'use strict';
// Turns a parsed game log into a per-mod report: errors attributed to the mod archive they name, everything
// else grouped by kind, incompatible mods, and how the mods the game loaded compare with the profile shown.

const MAX_EXAMPLES = 3;
const MAX_ITEMS = 20;

const base = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase();

function normalise(text) {
  return String(text).split('\n')[0]
    .replace(/'[^']*'/g, "'…'")
    .replace(/0x[0-9a-f]+/gi, 'N')
    .replace(/-?\d+(\.\d+)?/g, 'N');
}

// Item names worth passing on: quoted, dotted, no spaces or slashes ("sign.can10", "traffic_rule.limit_10k").
const itemsOf = (text) => [...String(text).matchAll(/'([^'\s/<>|]+\.[^'\s/<>|]+)'/g)].map((m) => m[1]);

function attributor(mods) {
  const byBase = new Map(), byWs = new Map();
  for (const m of mods) {
    if (m.file) byBase.set(base(m.file), m.id);
    if (m.workshopId) byWs.set(String(m.workshopId), m.id);
  }
  const one = (p) => {
    const id = byBase.get(base(p));
    if (id) return { id, mod: true };
    const ws = /\/workshop\/content\/\d+\/(\d+)\//i.exec(p.replace(/\\/g, '/'));
    if (ws && byWs.has(ws[1])) return { id: byWs.get(ws[1]), mod: true };
    if (!/\/(mod|workshop)\//i.test(p.replace(/\\/g, '/'))) return { id: 'game', mod: false };
    return { id: 'archive:' + p.replace(/[\\/]+$/, '').split(/[\\/]/).pop(), mod: false };
  };
  return (archives) => {
    if (!archives.length) return null;
    const all = archives.map(one);
    return (all.find((a) => a.mod) || all[0]).id;
  };
}

function addTo(groups, kind, text, withItems) {
  let g = groups.get(kind);
  if (!g) groups.set(kind, (g = { kind, count: 0, examples: [], items: [] }));
  g.count++;
  if (g.examples.length < MAX_EXAMPLES) g.examples.push(text);
  if (withItems) for (const it of itemsOf(text)) if (g.items.length < MAX_ITEMS && !g.items.includes(it)) g.items.push(it);
}

function buildReport(parsed, mods, profileActiveIds) {
  const attribute = attributor(mods);
  const perMod = new Map(), other = new Map();
  const totals = { errors: 0, warnings: 0 };
  for (const e of parsed.entries) {
    totals[e.sev === 'error' ? 'errors' : 'warnings']++;
    if (/^<WARNING> \[mods\] Incompatible mod - /.test(e.text)) continue;
    const kind = normalise(e.text);
    const who = attribute(e.archives);
    if (who) {
      if (!perMod.has(who)) perMod.set(who, new Map());
      addTo(perMod.get(who), kind, e.text, false);
    } else addTo(other, kind, e.text, true);
  }
  const byMod = [...perMod].map(([id, groups]) => {
    const kinds = [...groups.values()].sort((a, b) => b.count - a.count).map(({ kind, count, examples }) => ({ kind, count, examples }));
    return { id, total: kinds.reduce((s, k) => s + k.count, 0), kinds };
  }).sort((a, b) => b.total - a.total);

  const active = new Set(profileActiveIds);
  const incompatible = parsed.incompatible.map((name) => {
    const m = mods.find((x) => x.name === name || x.id === name);
    return { name, id: m ? m.id : null, active: !!m && active.has(m.id) };
  });

  let match, logActive = [];
  if (!parsed.active) match = { same: false, onlyLog: [], onlyProfile: [], orderDiffers: false };
  else {
    // The log lists active mods bottom-up, like the profile file; the app's order is top -> bottom.
    const logIds = parsed.active.slice().reverse().map((a) => {
      const m = a.pkg ? mods.find((x) => x.id === a.pkg) : mods.find((x) => String(x.workshopId) === a.workshopId);
      return m ? m.id : (a.pkg || a.name);
    });
    logActive = logIds;
    const inLog = new Set(logIds);
    const onlyLog = logIds.filter((id) => !active.has(id));
    const onlyProfile = profileActiveIds.filter((id) => !inLog.has(id));
    const sameSet = !onlyLog.length && !onlyProfile.length;
    const orderDiffers = sameSet && logIds.join('\n') !== profileActiveIds.join('\n');
    match = { same: sameSet && !orderDiffers, onlyLog, onlyProfile, orderDiffers };
  }

  const seconds = parsed.firstTime === null ? 0 : parsed.lastTime - parsed.firstTime;
  return {
    session: { seconds, loaded: !!parsed.active, profileName: parsed.profileName || null },
    match, logActive, incompatible, byMod,
    other: [...other.values()].sort((a, b) => b.count - a.count),
    totals,
  };
}

module.exports = { buildReport, normalise };
