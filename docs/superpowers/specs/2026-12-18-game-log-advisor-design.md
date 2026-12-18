# Game log and AI advisor — design

Date: 2026-12-18. Builds on branch `order-check` (Check order, 1.2.0). Target version 1.3.0.

## Intent

When a heavy map-mod setup misbehaves, the game's `game.log.txt` holds the evidence, but it is
thousands of lines and names files and game items, not mods. The user wants the app to read the
active order and the log, and help find a better order.

Literal search for "the best combination" is impossible: an order can only be tested by loading
the game, and the log only describes the order that was loaded. So the app is an **advisor**:

1. it reads the latest log and turns it into a short, per-mod report (no AI);
2. on request, it sends a cleaned summary to Claude and shows suggested changes, each with a
   reason and a one-click button;
3. after the next game launch it compares the new log with the previous one, so the user sees
   whether a change helped.

## Goals

- A **Log** button next to Check order opens a Game log panel for the selected game.
- The panel shows: when the log was written and how long the session ran; whether the mods the
  game loaded match the profile shown; incompatible and broken mods; errors grouped by mod;
  other errors grouped by kind and folded; change since the previous run.
- An **Ask AI** button sends a summary to Claude and lists suggestions (move above, move below,
  deactivate, update, look at) with a reason and the log evidence, each with its action button.
- Every suggestion goes through the existing `commit()` path, so Undo/Redo work and nothing is
  saved until the user presses Save.

## Non-goals

- No automatic trial-and-error, no launching the game in a loop, no applying suggestions in bulk.
- No editing of mods, the log, or game files. The log is read only.
- No AI without the user pressing Ask AI. No background sending.
- ETS2 works the same way, but is tested only with synthetic logs.

## Anti-goals (a failure even if it works)

- The user's profile name, Windows user name or folder paths leave the PC.
- A suggestion is applied or saved without a click.
- The API key is shown, logged, or reachable from the page (renderer).
- A key ships with the app. The installer and repo contain no key; each person who uses Ask AI
  supplies their own and pays for their own use. Without one, everything except Ask AI works.
- AI output is trusted blindly: suggestions naming mods that aren't active are dropped.

## What the log contains (from the user's real ATS log, 4 Dec, 7,241 lines)

- `[mods] Active 55 mods (local: 53, workshop: 2)` followed by `Active local mod <package> (name: …,
  version: …, author: …)` / `Active workshop mod …` lines, in load order as the game used it.
- `<WARNING> [mods] Incompatible mod - <name>` for every mod in the folder that doesn't match the
  game version (active or not).
- `<ERROR> [unit] File '<D:/…/mod/X.scs | >/def/…sii', line N:` followed by detail lines at the
  same timestamp. The `<archive | >` part names the mod archive directly.
- `<ERROR> [unit] The unit 'sign.can10' … has dangling pointer (to 'traffic_rule.limit_10k')…`,
  `<ERROR> Unable to find 'sign.can100' for 'Sign' 0x…`: they name game items, not files.
- Profile name in clear text (`Set profile finished: 'Demo-Driver_77'`) and hex-encoded in paths.

## Approaches considered

1. **Log report only (no AI).** Cheap, private, deterministic, but leaves the user to interpret
   dangling pointers and decide moves.
2. **Report + AI advisor on demand (chosen).** The report does the attribution that code can do
   exactly; Claude adds interpretation, reads mod descriptions ("place above X"), and proposes
   moves. One API call per click.
3. **AI agent with tools that reads the log and mods itself.** More autonomous, much more
   expensive per run, harder to keep private, and no better at the part that matters (it still
   can't test an order). Rejected.

## Design

### Parsing (lib/gamelog.js, pure)

- Path: `<Documents>/<game folder>/game.log.txt` (same Documents resolution as profiles).
- Entry = a timestamped line plus following lines with the same timestamp that don't start a new
  `<ERROR>`/`<WARNING>`/`[tag]` entry. Severity: error, warning.
- Session facts: first and last timestamp (run length), file mtime (when), and the active list
  (package name, display name, version) from the `[mods] Active` block. If the log has no active
  block (game closed at the main menu), say "the game didn't load a profile in this log".
- Attribution: an entry whose text contains `<…/NAME.scs | >` or `<…/NAME | >` (folder mod) is
  attributed to the mod whose file or folder matches NAME (`Included at '<…>` lines count too).
  Workshop paths are matched by the workshop folder id; the active block names them as
  `Active workshop mod ID <id> (name: …)`. Archives in the game folder (`dlc_*.scs`, `base*.scs`)
  are attributed to "Game / DLC". Unmatched archives are kept under their archive name.
- The log is UTF-8 (names contain `’` and `–`); read it as UTF-8.
- Incompatible mods: from `Incompatible mod - <name>`, matched by display name or package name;
  flagged "active" or "not active".
- Grouping: messages are normalised (quoted strings → `'…'`, numbers and hex → `N`) into a kind.
  Per mod: kinds with counts and up to 3 example lines. Unattributed: same, folded by default,
  sorted by count.
- Item-name errors (dangling pointer, Unable to find) stay unattributed by code; their item names
  (`sign.can10`, `traffic_rule.limit_10k`) are kept for the AI step.

### Matching the profile

The log's active list is compared with the profile's active list by package name. Differences
shown: "in the log but not in the profile", "in the profile but not in the log", "same mods, other
order". When they differ, the panel says the log is from an older order and comparisons are
weaker.

### Run history (userData/logruns.json)

A run is identified by log mtime + size. Kept per game: the last 10 runs' summaries (counts per
mod and per kind, the active list). "Since previous run" compares the current run with the one
before: total errors, and per mod up/down/new/gone. Nothing else is stored.

### Privacy scrubber (lib/scrub.js, pure)

Before anything is sent: the profile display name and its hex form, the Windows user name, the
Documents path, the Steam library path and any absolute path are replaced (`<PROFILE>`,
`<USER>`, `<DOCS>/mod/X.scs`, `<STEAM>/…`). The Ask AI confirmation shows the scrubbed text size.
Tests assert none of the originals survive.

### AI advisor (lib/advisor.js)

- Runs only in the main process. The renderer asks via IPC and never sees the key.
- Input (one user message, plain text sections): game and version; active order top→bottom with
  id, name, version, Check order findings; the user's Keep-above rules; the log report (per-mod
  groups, top unattributed kinds with examples and item names, incompatible list, profile/log
  differences, change since previous run); each active mod's own description text
  (`description_file`, first 1,500 characters, readable mods only). Capped at about 60k tokens by
  trimming examples first, then descriptions.
- System prompt: how the game resolves conflicts (higher wins, by file path), that most log
  errors in large map setups are harmless and present whatever the order, that mod authors' own
  load-order instructions outrank general knowledge, and to say "no change needed" when the
  evidence doesn't support a move.
- Call: `@anthropic-ai/sdk`, `client.messages.parse`, model `claude-opus-5-5`, effort `high`,
  `max_tokens` 16000, structured output with a zod schema:
  `{ summary, suggestions: [{ action: move_above|move_below|deactivate|update|check, mod, target?,
  reason, evidence: string[] }], notes: string[] }`. Refusal and API errors become a plain
  message in the panel. Server-side refusal fallback (`fallbacks: "default"`) is on.
- Validation: `mod` and `target` must be active ids; invalid suggestions are dropped and counted
  ("2 suggestions referred to unknown mods and were hidden").
- Shown with tokens used and the approximate cost.

### API key

- Settings section "AI advisor" in a small dialog (like Folders): a key field, **Use TS Dispatch's
  key** button, **Remove key**, model shown (`claude-opus-5-5`).
- Stored with Electron `safeStorage` (Windows DPAPI) as base64 in settings.json; never written
  in clear text, never sent to the renderer (the dialog only shows "Key saved").
- "Use TS Dispatch's key" reads `%APPDATA%\TS-Dispatch\settings.json` → `ApiKeyProtected` and
  unprotects it with a process-scoped PowerShell call to `ProtectedData.Unprotect` (CurrentUser),
  then stores it with safeStorage. If TS Dispatch has no key, say so.
- If no key is saved, the SDK's own credentials (`ANTHROPIC_API_KEY` or an `ant auth login`
  sign-in) are used if present; otherwise Ask AI opens the dialog.

### UI

- `#log` button next to `#check`. The Game log panel replaces the Available pane while open
  (a ✕ closes it), so the Load order stays visible beside it.
- Mod names in the panel are links: click selects and scrolls to the mod in Load order.
- Ask AI: confirmation line ("Sends 56 mod names, the log summary and 31 mod descriptions, about
  24k tokens, roughly $0.10. Profile and folder names are removed.") with Send / Cancel.
- Suggestions list: action button (↑ Move above X / ↓ Move below X / Deactivate / Show), reason,
  evidence (folded). Applied suggestions grey out; Undo restores them.
- The panel re-reads the log on open and on Reload; it doesn't watch the file.

## Constraints

- Electron 45, Node 24 tests (`npm test`), no new native modules. New dependencies:
  `@anthropic-ai/sdk`, `zod`.
- Tests never call the network: the advisor takes an injected client.
- Real-log tests run only when `TMM_REAL_LOG` points at a log.
- Never press Save during testing; Electron tests use a separate `--user-data-dir`.

## Left to the builder

- Exact panel layout and colours (match the existing dark style and tag colours).
- Normalisation details beyond the stated rules.
- Prompt wording beyond the points listed.

## Calls I made (for the user to check)

- Model `claude-opus-5-5` at effort high (about $0.10–0.20 per Ask AI). Haiku would be ~40x
  cheaper but weaker at this kind of reasoning; can be a setting later.
- The key is stored by the mod manager itself, with an import from TS Dispatch, rather than
  read from TS Dispatch every time.
- The panel takes the Available pane's place instead of opening a separate window.
- 10 runs of history per game.
