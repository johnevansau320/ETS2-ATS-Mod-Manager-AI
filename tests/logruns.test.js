'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { summarise, RunHistory, compareRuns } = require('../lib/logruns');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tmm-runs-')), 'logruns.json');
const report = (perMod, active = ['a', 'b']) => ({
  totals: { errors: Object.values(perMod).reduce((s, n) => s + n, 0), warnings: 0 },
  byMod: Object.entries(perMod).map(([id, total]) => ({ id, total, kinds: [{ kind: 'k', count: total, examples: [] }] })),
  other: [{ kind: 'o', count: 2, examples: [], items: [] }],
  logActive: active,
});

test('summarise keeps counts and the active list', () => {
  const s = summarise(report({ a: 5 }), { mtimeMs: 1, size: 10 });
  assert.deepEqual(s.perMod, { a: 5 });
  assert.deepEqual(s.perKind, { o: 2 });
  assert.deepEqual(s.active, ['a', 'b']);
  assert.deepEqual(s.stamp, { mtimeMs: 1, size: 10, session: null });
});

test('recording the same run twice keeps one', () => {
  const h = new RunHistory(tmpFile());
  h.record('ats', summarise(report({ a: 5 }), { mtimeMs: 1, size: 10 }));
  const r = h.record('ats', summarise(report({ a: 5 }), { mtimeMs: 1, size: 10 }));
  assert.equal(h.list('ats').length, 1);
  assert.equal(r.previous, null);
});

test('keeps 10 runs per game and reports the previous one', () => {
  const f = tmpFile();
  const h = new RunHistory(f);
  let r;
  for (let i = 0; i < 12; i++) r = h.record('ats', summarise(report({ a: i }), { mtimeMs: i, size: 1 }));
  assert.equal(h.list('ats').length, 10);
  assert.equal(r.previous.perMod.a, 10);
  assert.equal(new RunHistory(f).list('ats').length, 10);   // written to disk
  assert.equal(h.list('ets2').length, 0);
});

test('corrupt file reads as empty', () => {
  const f = tmpFile(); fs.writeFileSync(f, '{nope');
  assert.deepEqual(new RunHistory(f).list('ats'), []);
});

test('compareRuns', () => {
  const prev = summarise(report({ a: 5, b: 3 }, ['a', 'b']), { mtimeMs: 1, size: 1 });
  const cur = summarise(report({ a: 2, c: 4 }, ['b', 'a']), { mtimeMs: 2, size: 1 });
  const c = compareRuns(cur, prev);
  assert.equal(c.errorsDelta, -2);
  assert.equal(c.orderChanged, true);
  const by = Object.fromEntries(c.mods.map((m) => [m.id, m]));
  assert.equal(by.a.change, 'down'); assert.equal(by.a.before, 5); assert.equal(by.a.after, 2);
  assert.equal(by.b.change, 'gone');
  assert.equal(by.c.change, 'new');
});

test('unchanged mods are left out', () => {
  const s = summarise(report({ a: 5 }), { mtimeMs: 1, size: 1 });
  const c = compareRuns(s, s);
  assert.deepEqual(c.mods, []); assert.equal(c.orderChanged, false); assert.equal(c.errorsDelta, 0);
});

test('snapshots of one session replace each other', () => {
  const h = new RunHistory(tmpFile());
  h.record('ats', summarise(report({ a: 1 }), { mtimeMs: 1, size: 1, session: 'A' }));
  h.record('ats', summarise(report({ a: 2 }), { mtimeMs: 2, size: 2, session: 'B' }));
  const r = h.record('ats', summarise(report({ a: 9 }), { mtimeMs: 3, size: 3, session: 'B' }));
  assert.equal(h.list('ats').length, 2);
  assert.equal(r.current.perMod.a, 9); assert.equal(r.previous.perMod.a, 1);
});
