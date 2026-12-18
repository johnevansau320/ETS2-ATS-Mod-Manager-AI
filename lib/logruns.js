'use strict';
// Remembers a short summary of each game run's log (per game, newest last, 10 kept) so the Game log panel can
// show what changed since the previous run. A run is identified by the log file's mtime and size.
const fs = require('fs');

const KEEP = 10;

function summarise(report, stamp) {
  return {
    stamp: { mtimeMs: stamp.mtimeMs, size: stamp.size, session: stamp.session ?? null },
    totals: { ...report.totals },
    perMod: Object.fromEntries(report.byMod.map((m) => [m.id, m.total])),
    perKind: Object.fromEntries(report.other.map((k) => [k.kind, k.count])),
    active: [...(report.logActive || [])],
  };
}

const sameStamp = (a, b) => a && b && a.mtimeMs === b.mtimeMs && a.size === b.size;
// Two reads of one game session (the game recreates the log at each start), e.g. while the game still runs.
const sameSession = (a, b) => a && b && a.session != null && a.session === b.session;

class RunHistory {
  constructor(jsonPath) {
    this.file = jsonPath;
    try { this.data = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); } catch { this.data = {}; }
    if (!this.data || typeof this.data !== 'object') this.data = {};
  }
  list(game) { return Array.isArray(this.data[game]) ? this.data[game] : []; }
  record(game, summary) {
    let runs = this.list(game).slice();
    if (!sameStamp(runs.at(-1)?.stamp, summary.stamp)) {
      if (sameSession(runs.at(-1)?.stamp, summary.stamp)) runs.pop();   // a later snapshot of the same session
      runs.push(summary);
      runs = runs.slice(-KEEP);
      this.data[game] = runs;
      try { fs.writeFileSync(this.file, JSON.stringify(this.data)); } catch { /* history is a nicety */ }
    }
    return { current: runs.at(-1), previous: runs.length > 1 ? runs.at(-2) : null };
  }
}

function compareRuns(current, previous) {
  const ids = new Set([...Object.keys(previous.perMod), ...Object.keys(current.perMod)]);
  const mods = [];
  for (const id of ids) {
    const before = previous.perMod[id] || 0, after = current.perMod[id] || 0;
    if (before === after) continue;
    const change = !before ? 'new' : !after ? 'gone' : after > before ? 'up' : 'down';
    mods.push({ id, before, after, change });
  }
  mods.sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
  return {
    errorsDelta: current.totals.errors - previous.totals.errors,
    mods,
    orderChanged: current.active.join('\n') !== previous.active.join('\n'),
  };
}

module.exports = { summarise, RunHistory, compareRuns };
