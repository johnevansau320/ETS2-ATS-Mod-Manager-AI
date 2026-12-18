# Game Log and AI Advisor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Game log panel that turns `game.log.txt` into a per-mod report, compares runs, and on request asks Claude for order suggestions that apply through the existing Undo-able edit path.

**Architecture:** Pure CommonJS modules in `lib/` (parse, report, history, scrub, advisor, key store) tested with `node --test`; the main process wires them to IPC; the renderer adds a panel in place of the Available pane, with pure view helpers in a UMD file like `renderer/orderutil.js`. The Claude call runs only in the main process with an injected client so tests never touch the network.

**Tech Stack:** Electron 45, Node 24 test runner, `@anthropic-ai/sdk` (`messages.parse` + zod structured output), `zod`, Electron `safeStorage`.

**Spec:** `docs/superpowers/specs/2026-12-18-game-log-advisor-design.md`

## Global Constraints

- Branch `log-advisor` (based on `order-check`). Version 1.3.0 in package.json and package-lock.json.
- The log is read as UTF-8 and never written. Mods, profiles and game files are never written by this feature.
- Model `claude-opus-5-5`, `output_config.effort: "high"`, `max_tokens: 16000`, server-side refusal fallback `fallbacks: "default"` with beta `server-side-fallback-2026-07-01`.
- Nothing is sent to the API except text that has passed `scrub()`; the API key never reaches the renderer, logs or settings.json in clear text.
- Suggestions apply only through `commit()` / `deactivate()` in `renderer/app.js`; nothing auto-saves.
- Tests never call the network. Real-log tests run only when `TMM_REAL_LOG` is set.
- Electron runs during testing use a separate `--user-data-dir`; never press Save.

## Review Focus

1. **No log, empty log, or a log with no `[mods] Active` block** (game closed at the menu): the panel says so plainly; Ask AI is still possible on the order alone. → Task 1 and Task 2 tests.
2. **The game is running** and still writing the log: reading must not fail on a shared/locked file, and a half-written last line must not crash parsing. → Task 1 test `partial last line`.
3. **Very large logs** (`-unlimitedlog`, 50 MB+): parse in one pass, keep at most 3 examples per group, and the advisor payload stays under the cap. → Task 2 test `caps examples`, Task 5 test `trims to budget`.
4. **API failures** (offline, 401, no credit, refusal, malformed output): one readable message in the panel, no crash, no partial suggestions. → Task 5 tests.
5. **Log from a different order than the profile shown**: differences listed; comparisons flagged as weaker. → Task 2 test `profile mismatch`.

---

### Task 1: Log parser

**Files:**
- Create: `lib/gamelog.js`
- Test: `tests/gamelog.test.js`

**Interfaces:**
- Produces: `parseLog(text: string) -> { firstTime: number|null, lastTime: number|null, profileName: string|null, active: Array<{pkg: string|null, workshopId: string|null, name: string, version: string}> | null, incompatible: string[], entries: Array<{sev: 'error'|'warning', time: number, text: string, archives: string[]}> }`. Times are seconds. `active` is `null` when no `[mods] Active` block exists; its order is as logged. `archives` holds every `<PATH | >` / `<PATH>` archive path found in the entry's lines (forward slashes, as written).

- [ ] **Step 1: Write the failing tests** — fixture text inline, built from the real lines in the spec:

```js
test('reads the active block', () => {
  const r = parseLog(FIX);
  assert.deepEqual(r.active[0], { pkg: 'Trucksmap USA 1.7.1.62', workshopId: null, name: 'Trucksmap USA 1.7.1.62', version: '1.7.1.62' });
  assert.equal(r.active.at(-1).workshopId, '3217770606');
  assert.equal(r.active.at(-1).name, 'Weather_3.9_16k');
});
test('joins detail lines with the same timestamp into one entry', () => {
  const e = parseLog(FIX).entries.find((x) => x.text.includes("vegetation.canada.sii"));
  assert.equal(e.sev, 'error');
  assert.match(e.text, /\n/);                      // detail line kept
  assert.deepEqual(e.archives, ['D:/Game Docs/American Truck Simulator/mod/CanaMania_v2.61.4.scs']);
});
test('collects incompatible mods and the profile name', () => {
  const r = parseLog(FIX);
  assert.deepEqual(r.incompatible, ['EMMN Expansion', 'Trucksmap USA 1.7pa1']);
  assert.equal(r.profileName, 'Demo-Driver_77');
});
test('no active block gives null', () => assert.equal(parseLog('00:00:01.000 : [sys] hi\n').active, null));
test('partial last line does not throw', () => assert.doesNotThrow(() => parseLog(FIX + '00:04:4')));
test('names with curly quotes survive', () => assert.match(parseLog(FIX).active.at(-2).name, /Allan’s/));
test('times span the session', () => { const r = parseLog(FIX); assert.equal(r.firstTime, 0); assert.ok(r.lastTime > 280); });
```

- [ ] **Step 2: Run** `node --test tests/gamelog.test.js` — Expected: FAIL, `Cannot find module '../lib/gamelog'`.
- [ ] **Step 3: Implement `parseLog`** — line regex `^(\d\d):(\d\d):(\d\d\.\d{3}) : (.*)$`; a line starting `<ERROR>`/`<WARNING>` opens an entry; a following line with the same timestamp whose body does not start with `<` or `[` appends to it; local mod line `Active local mod (.+?) \(name: (.*), version: (.*?), author: .*\)$`, workshop `Active workshop mod ID (\d+) \(name: …\)`; archives regex `<([^<>|]+?\.scs|[^<>|]+?)\s*\|\s*>`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `git add lib/gamelog.js tests/gamelog.test.js && git commit -m "Game log parser"`

### Task 2: Log report (attribution, grouping, profile match)

**Files:**
- Create: `lib/logreport.js`
- Test: `tests/logreport.test.js`

**Interfaces:**
- Consumes: `parseLog` (Task 1). Mods as the app's scan objects: `{id, file, source: 'FILE'|'STEAM', workshopId?, name}`.
- Produces:
  - `normalise(text: string) -> string` — first line only; quoted strings → `'…'`, `0x[0-9A-F]+` and numbers → `N`.
  - `buildReport(parsed, mods: Mod[], profileActiveIds: string[]) -> { session: {seconds, loaded: boolean}, match: {same: boolean, onlyLog: string[], onlyProfile: string[], orderDiffers: boolean}, incompatible: Array<{name, id: string|null, active: boolean}>, byMod: Array<{id: string, total: number, kinds: Array<{kind, count, examples: string[]}>}>, other: Array<{kind, count, examples, items: string[]}>, totals: {errors, warnings} }`.
  - Attribution key: `'game'` for archives under the game install folder (`dlc_*.scs`, `base*.scs`, `def.scs`, `effect.scs`…, i.e. not under a `mod` or `workshop` path); mod id when the archive's file name (or folder) equals `path.basename(mod.file)`, or the path contains `/workshop/content/<appId>/<mod.workshopId>/`; otherwise `'archive:' + basename`.
  - Log active ↔ profile ids: local `pkg` ↔ mod id; workshop `workshopId` ↔ mod with that `workshopId`.
  - `items`: the quoted item names (`sign.can10`, `traffic_rule.limit_10k`) from unattributed entries, unique, max 20 per kind.

- [ ] **Step 1: Write the failing tests**:

```js
test('attributes by archive name', () => {
  const r = buildReport(parseLog(FIX), MODS, IDS);
  assert.equal(r.byMod.find((m) => m.id === 'CanaMania_v2.61.4').total, 1);
});
test('game archives go to game', () => assert.ok(buildReport(parseLog(FIX_DLC), MODS, IDS).byMod.some((m) => m.id === 'game')));
test('normalise folds names and numbers', () =>
  assert.equal(normalise("<ERROR> Unable to find 'sign.can100' for 'Sign' 0x5CA77DB10E800001"), "<ERROR> Unable to find '…' for '…' N"));
test('unattributed kinds keep item names', () => {
  const o = buildReport(parseLog(FIX), MODS, IDS).other.find((k) => k.kind.includes('dangling'));
  assert.ok(o.items.includes('sign.can10'));
});
test('caps examples at 3', () => assert.ok(buildReport(parseLog(MANY), MODS, IDS).other.every((k) => k.examples.length <= 3)));
test('profile mismatch', () => {
  const m = buildReport(parseLog(FIX), MODS, [...IDS, 'NewMod']).match;
  assert.equal(m.same, false); assert.deepEqual(m.onlyProfile, ['NewMod']);
});
test('incompatible marks active ones', () => {
  const inc = buildReport(parseLog(FIX), MODS, IDS).incompatible;
  assert.deepEqual(inc.map((i) => i.active), [false, false]);
});
test('no active block: loaded false, match null-safe', () => {
  const r = buildReport(parseLog('00:00:01.000 : [sys] hi\n'), MODS, IDS);
  assert.equal(r.session.loaded, false); assert.equal(r.match.same, false);
});
```

- [ ] **Step 2: Run** `node --test tests/logreport.test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `normalise` and `buildReport` per the Interfaces block; sort `byMod` by total desc, `other` by count desc.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Game log report: attribution, grouping, profile match"`

### Task 3: Run history

**Files:**
- Create: `lib/logruns.js`
- Test: `tests/logruns.test.js`

**Interfaces:**
- Produces:
  - `summarise(report, stamp: {mtimeMs, size}) -> {stamp, totals, perMod: {[id]: number}, perKind: {[kind]: number}, active: string[]}`.
  - `class RunHistory(jsonPath)` with `record(game, summary) -> {current, previous|null}` (no duplicate when the stamp is already the newest; keeps 10 per game; writes the file) and `list(game)`.
  - `compareRuns(current, previous) -> {errorsDelta: number, mods: Array<{id, before, after, change: 'up'|'down'|'new'|'gone'}>, orderChanged: boolean}`; unchanged mods omitted.

- [ ] **Step 1: Write the failing tests**: `record` twice with the same stamp keeps one; 12 records keep 10; `compareRuns` gives `down` for 5→2, `gone` for 3→0, `new` for 0→4, `errorsDelta` −2, `orderChanged` true when `active` differs; a missing or corrupt json file reads as empty.
- [ ] **Step 2: Run** `node --test tests/logruns.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Game log run history and comparison"`

### Task 4: Privacy scrubber

**Files:**
- Create: `lib/scrub.js`
- Test: `tests/scrub.test.js`

**Interfaces:**
- Produces: `makeScrubber({profileName, profileDir, userName, docsDir, steamDirs: string[]}) -> (text: string) -> string`. Replaces: profile name and its hex folder name → `<PROFILE>`; `docsDir` (either slash style, case-insensitive) → `<DOCS>`; each steam library root → `<STEAM>`; Windows user name in any remaining path → `<USER>`; any other drive path `X:/…` or `X:\…` → its last two segments prefixed `…/`.

- [ ] **Step 1: Write the failing tests**:

```js
const s = makeScrubber({ profileName: 'Demo-Driver_77', profileDir: '44656D6F2D4472697665725F3737', userName: 'User',
  docsDir: 'D:\\Game Docs', steamDirs: ['D:\\SteamLibrary'] });
test('removes profile name and hex', () => {
  const out = s("Set profile finished: 'Demo-Driver_77' /home/steam_profiles/44656D6F2D4472697665725F3737/x.sii");
  assert.ok(!out.includes('Demo-Driver') && !out.includes('44656D6F2D'));
});
test('folds docs and steam paths', () =>
  assert.equal(s("<D:/Game Docs/American Truck Simulator/mod/X.scs | >"), "<<DOCS>/American Truck Simulator/mod/X.scs | >"));
test('removes the user name from paths', () => assert.ok(!s('C:\\Users\\User\\AppData\\x.txt').includes('\\User\\')));
test('leaves mod names alone', () => assert.equal(s('CanaMania_v2.61.4'), 'CanaMania_v2.61.4'));
```

- [ ] **Step 2: Run** `node --test tests/scrub.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Privacy scrubber for advisor text"`

### Task 5: Advisor (prompt, call, validation)

**Files:**
- Create: `lib/advisor.js`
- Modify: `package.json`, `package-lock.json` (`npm install @anthropic-ai/sdk zod`)
- Test: `tests/advisor.test.js`

**Interfaces:**
- Consumes: report (Task 2), comparison (Task 3), scrubber (Task 4).
- Produces:
  - `SYSTEM_PROMPT: string` — covers the points in the spec's "System prompt" bullet.
  - `buildMessage({game, version, active: Array<{id,name,version,findings?: string[]}>, rules: [string,string][], report, comparison|null, descriptions: {[id]: string}}, scrub, budgetChars = 240000) -> {text: string, estTokens: number, sent: {mods, descriptions, logGroups}}`. Sections in order: game, load order (top→bottom, numbered, `id | name | version | findings`), rules, log facts, per-mod log groups, other log groups, comparison, descriptions (1,500 chars each). Over budget: drop examples beyond 1, then descriptions from the bottom of the order, then other-groups beyond the top 15. `estTokens = ceil(text.length / 4)`.
  - `AdviceSchema` (zod): `{summary: string, suggestions: Array<{action: 'move_above'|'move_below'|'deactivate'|'update'|'check', mod: string, target: string|null, reason: string, evidence: string[]}>, notes: string[]}`.
  - `async askAdvisor(client, messageText) -> {ok: true, advice, usage: {input, output}, costUsd} | {ok: false, message: string}`. Request: `client.beta.messages.parse({model: 'claude-opus-5-5', max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: {effort: 'high', format: zodOutputFormat(AdviceSchema)}, system: SYSTEM_PROMPT, messages: [{role: 'user', content: messageText}]})`. If the SDK's `beta.messages.parse` rejects `fallbacks`, drop the two fallback fields and ledger it. `stop_reason === 'refusal'` → `{ok:false, message:'Claude declined to answer this one.'}`; `parsed_output == null` → `'The answer could not be read. Try again.'`; `Anthropic.AuthenticationError` → `'The API key was not accepted.'`; `Anthropic.APIConnectionError` → `'Could not reach the Claude API. Check the internet connection.'`; other `Anthropic.APIError` → `` `Claude API error ${status}: ${message}` ``. Cost: input $4 / output $20 per million.
  - `validateAdvice(advice, activeIds: string[]) -> {advice, hidden: number}` — drops suggestions whose `mod` isn't active, or whose `target` isn't active for move actions, or `mod === target`.

- [ ] **Step 1: Write the failing tests** with a fake client `{beta:{messages:{parse: async (req) => …}}}`:
  - `buildMessage` output contains every active id in order and none of the scrubbed originals (feed a report containing `D:/Game Docs` paths and the profile name).
  - `trims to budget`: a report with 500 groups and 60 long descriptions and `budgetChars = 20000` gives `text.length <= 20000` and keeps the full load-order section.
  - `askAdvisor` sends `model 'claude-opus-5-5'`, `output_config.effort 'high'`, `system` = `SYSTEM_PROMPT` (assert on the captured request).
  - refusal, null parse, thrown `new Anthropic.AuthenticationError(401, …)`, thrown `new Anthropic.APIConnectionError({message:'x'})` each give `ok:false` with the messages above.
  - `costUsd` for 10,000 in / 1,000 out is `0.06`.
  - `validateAdvice` hides a suggestion with an unknown mod and one with `mod === target`, keeps `deactivate` with `target: null`.
- [ ] **Step 2: Run** `node --test tests/advisor.test.js` — Expected: FAIL.
- [ ] **Step 3: Install** `npm install @anthropic-ai/sdk zod`; implement.
- [ ] **Step 4: Run** — Expected: PASS; `npm test` all green.
- [ ] **Step 5: Commit** `git commit -m "AI advisor: prompt builder, Claude call, validation"`

### Task 6: API key store and TS Dispatch import

**Files:**
- Create: `lib/apikey.js`
- Test: `tests/apikey.test.js`

**Interfaces:**
- Produces:
  - `class KeyStore(settingsRead: () => object, settingsWrite: (obj) => void, crypto: {isEncryptionAvailable(): boolean, encryptString(s): Buffer, decryptString(b: Buffer): string})` with `has() -> boolean`, `get() -> string|null`, `set(key: string)` (trims; rejects empty or not starting `sk-ant-` with `Error('That does not look like an Anthropic API key.')`), `remove()`. Stored as `settings.advisorKey = base64`.
  - `async importDispatchKey(appDataDir: string, unprotect: (b64: string) => Promise<string>) -> string` — reads `<appDataDir>/TS-Dispatch/settings.json` (falls back to `ETS2-ATS-Dispatch`), returns the clear key; throws `Error('TS Dispatch has no saved API key.')` when missing or empty.
  - `psUnprotect(b64) -> Promise<string>` — `execFile('powershell', ['-NoProfile','-NonInteractive','-Command', <script>])` where the script reads base64 from stdin, calls `[Security.Cryptography.ProtectedData]::Unprotect(..., $null, 'CurrentUser')` after `Add-Type -AssemblyName System.Security`, and writes UTF-8 to stdout. The key is passed on stdin, never on the command line.
- [ ] **Step 1: Write the failing tests** with a fake crypto (reverse string) and temp folders: `set`/`get` round trip; settings JSON never contains the clear key; `set('hello')` throws; `importDispatchKey` reads the fake settings and calls `unprotect` with `ApiKeyProtected`; missing file → the error message above.
- [ ] **Step 2: Run** `node --test tests/apikey.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.** (`psUnprotect` is not unit-tested; Task 7 verifies it once against the real TS Dispatch settings without printing the key: it checks only that the result starts with `sk-ant-`.)
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "API key store and TS Dispatch key import"`

### Task 7: Main-process wiring

**Files:**
- Create: `lib/modtext.js` — `readModText(mod, relPath) -> string|null` (HashFS via `readFileFromHashFs`, ZIP via `adm-zip` with a central-directory fallback through `filelist.zipNames`, folder via fs; UTF-8; null on any failure).
- Modify: `main.js`, `preload.js`
- Test: `tests/modtext.test.js`

**Interfaces:**
- Consumes: Tasks 1–6; `lastScan[game]`, `docs()`, `findProfiles`, `readSettings`, `settingsFile`.
- Produces (IPC → preload names):
  - `game-log(game, profileFile, activeIds)` → `api.gameLog` → `{found: false, path} | {found: true, path, when: mtimeMs, report, comparison|null}`. Reads with `fs.readFileSync(p, 'utf8')`; records the run in `RunHistory(userData/logruns.json)`.
  - `advisor-preview(game, profileFile, activeIds, findings)` → `api.advisorPreview` → `{estTokens, estCostUsd, sent}` (builds and caches the message for this game).
  - `ask-advisor(game)` → `api.askAdvisor` → result of `askAdvisor` + `validateAdvice` + `hidden`. Client: `new Anthropic({apiKey})` when `KeyStore.has()`, else `new Anthropic()` (SDK default credentials); if construction throws for missing credentials → `{ok:false, needKey:true}`.
  - `advisor-key-status()` → `{saved: boolean, dispatchAvailable: boolean}`; `set-advisor-key(key)`; `import-dispatch-key()`; `remove-advisor-key()`.
- [ ] **Step 1: Write the failing test** for `readModText` against a ZIP and a folder fixture (reuse `tests/helpers`), and a HashFS fixture via `helpers/hashfs-v1.js`; missing path → `null`.
- [ ] **Step 2: Run** `node --test tests/modtext.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `readModText`; add the IPC handlers and preload entries.
- [ ] **Step 4: Run** `npm test` — Expected: all PASS. Then launch with a separate user-data dir and the CDP driver, call `api.gameLog('ats', …)` on the real profile and check `report.totals.errors > 0` and `session.loaded === true`; call `import-dispatch-key` and check only `advisor-key-status().saved === true`.
- [ ] **Step 5: Commit** `git commit -m "Wire game log and advisor into the main process"`

### Task 8: Game log panel and suggestions UI

**Files:**
- Create: `renderer/logview.js` (UMD → `window.LogView`)
- Modify: `renderer/index.html`, `renderer/app.js`, `renderer/styles.css`
- Test: `tests/logview.test.js`

**Interfaces:**
- Consumes: Task 7 preload API; `commit`, `deactivate`, `OrderUtil.moveAbove` in `app.js`.
- Produces:
  - `LogView.applySuggestion(active: {id}[], s) -> active[] | null` — `move_above` = `OrderUtil.moveAbove`-equivalent; `move_below` places `mod` directly below `target`; `deactivate`, `update`, `check` → `null` (handled by the caller: `deactivate([s.mod])`, or select and scroll to the mod).
  - `LogView.isApplied(active, s) -> boolean` — move_above: index(mod) < index(target); move_below: index(mod) > index(target); deactivate: mod not active.
  - `LogView.panelHtml(view, esc, nameOf) -> string` and `LogView.suggestionsHtml(result, esc, nameOf, active) -> string`.
- UI behaviour (spec §UI): `#log` button after `#check`; panel `#logPane` replaces `#availPane` while open, ✕ closes; sections Session, Log vs profile, Incompatible, Errors by mod, Other errors (folded `<details>`), Since previous run; mod names are `<a data-goto=id>`; **Ask AI** shows the preview line from `advisorPreview` with Send / Cancel; without a key opens `#keyDlg` (key field type=password, Use TS Dispatch's key, Remove key, Done); suggestions list with action buttons, greyed when `isApplied`; tokens and cost under the list. Re-renders on undo/redo.
- [ ] **Step 1: Write the failing tests** for `applySuggestion` (above/below/deactivate) and `isApplied`, and that `panelHtml` escapes a mod name `<b>x</b>`.
- [ ] **Step 2: Run** `node --test tests/logview.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `logview.js`, then the panel, dialog and handlers.
- [ ] **Step 4: Run** `npm test` — Expected: PASS. Then in the app (separate user-data dir, CDP): open Log on the ATS profile, screenshot the panel; Ask AI with a fake response injected through a test-only env `TMM_FAKE_ADVICE=<json file>` read by the `ask-advisor` handler; apply one suggestion, check the order changed and Undo restores it; dirty flag set, never saved.
- [ ] **Step 5: Commit** `git commit -m "Game log panel, Ask AI and suggestions"`

### Task 9: Real log check, README, version

**Files:**
- Modify: `README.md`, `package.json`, `package-lock.json`
- Test: `tests/gamelog-real.test.js` (skipped unless `TMM_REAL_LOG`)

- [ ] **Step 1: Write the test**: parse the real log; `active.length === 55`; every `[unit] File '<…mod/X.scs | >` error is attributed to a mod or `archive:`; the report builds in under 1 s.
- [ ] **Step 2: Run** `TMM_REAL_LOG="D:/Game Docs/American Truck Simulator/game.log.txt" node --test tests/gamelog-real.test.js` — Expected: PASS.
- [ ] **Step 3:** README "New in 1.3.0" (Game log, Ask AI, key setup with the two credential options, what is sent and what is removed, typical cost); version 1.3.0.
- [ ] **Step 4: Run** `npm test` — Expected: all PASS.
- [ ] **Step 5: Commit** `git commit -m "1.3.0: README, real-log test"`

The single real Ask AI call against the user's profile happens only after the user says so (it costs money and sends the scrubbed summary).
