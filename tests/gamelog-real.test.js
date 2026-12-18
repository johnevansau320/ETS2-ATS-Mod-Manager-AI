'use strict';
// Runs only with TMM_REAL_LOG pointing at a real game.log.txt (and optionally TMM_REAL_DOCS / TMM_REAL_STEAM).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { parseLog } = require('../lib/gamelog');
const { buildReport } = require('../lib/logreport');
const { makeScrubber } = require('../lib/scrub');
const { buildMessage } = require('../lib/advisor');

const LOG = process.env.TMM_REAL_LOG;
const opts = { skip: !LOG && 'set TMM_REAL_LOG to run' };

test('real log: parse, attribute, scrub', opts, () => {
  const t0 = Date.now();
  const text = fs.readFileSync(LOG, 'utf8');
  const parsed = parseLog(text);
  const declared = [...text.matchAll(/\[mods\] Active (\d+) mods/g)].pop();
  assert.ok(parsed.active && declared, 'log has an active block');
  assert.equal(parsed.active.length, +declared[1]);

  // Mods as the app would see them: one per logged package / workshop item.
  const docs = process.env.TMM_REAL_DOCS || path.dirname(path.dirname(LOG));
  const modDir = path.join(path.dirname(LOG), 'mod');
  const mods = parsed.active.map((a) => (a.pkg
    ? { id: a.pkg, file: path.join(modDir, a.pkg + '.scs'), source: 'FILE', name: a.name }
    : { id: 'ws' + a.workshopId, file: `x/workshop/content/1/${a.workshopId}/universal.scs`, source: 'STEAM', workshopId: a.workshopId, name: a.name }));
  const ids = mods.map((m) => m.id).reverse();
  const report = buildReport(parsed, mods, ids);
  assert.equal(report.match.same, true);

  // Every "[unit] File '<…/mod/X.scs | >" error is attributed to a mod or kept by archive name.
  const unitFiles = parsed.entries.filter((e) => /\[unit\] File '<[^>]*\/mod\//.test(e.text)).length;
  const attributed = report.byMod.filter((m) => m.id !== 'game').reduce((s, m) => s + m.total, 0);
  assert.ok(attributed >= unitFiles, `${attributed} >= ${unitFiles}`);
  assert.ok(Date.now() - t0 < 1000, 'under a second');

  const scrub = makeScrubber({ profileName: parsed.profileName, docsDir: docs, steamDirs: [process.env.TMM_REAL_STEAM].filter(Boolean), userName: os.userInfo().username });
  const { text: msg } = buildMessage({ game: 'ats', version: null, active: ids.map((id) => ({ id, name: id, version: '' })), report, comparison: null, descriptions: {} }, scrub);
  assert.ok(!msg.includes(parsed.profileName), 'profile name removed');
  assert.ok(!msg.toLowerCase().includes(docs.toLowerCase().replace(/\\/g, '/')) && !msg.toLowerCase().includes(docs.toLowerCase()), 'documents path removed');
  if (process.env.TMM_REAL_STEAM) assert.ok(!msg.toLowerCase().includes(process.env.TMM_REAL_STEAM.toLowerCase().replace(/\\/g, '/')), 'steam path removed');
  assert.ok(!/[A-Za-z]:[\\/]/.test(msg), 'no drive paths left');
});
