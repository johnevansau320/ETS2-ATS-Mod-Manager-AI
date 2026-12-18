'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const LogView = require('../renderer/logview');
const { parseLog } = require('../lib/gamelog');
const { buildReport } = require('../lib/logreport');
const { FIX, MODS, IDS } = require('./helpers/logfix');

const A = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const ids = (l) => l.map((m) => m.id).join('');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const s = (action, mod, target = null) => ({ action, mod, target, reason: 'r', evidence: ['e'] });

test('move_above puts the mod directly above the target', () => assert.equal(ids(LogView.applySuggestion(A, s('move_above', 'd', 'b'))), 'adbc'));
test('move_below puts the mod directly below the target', () => assert.equal(ids(LogView.applySuggestion(A, s('move_below', 'a', 'c'))), 'bcad'));
test('move_below upwards works too', () => assert.equal(ids(LogView.applySuggestion(A, s('move_below', 'd', 'a'))), 'adbc'));
test('other actions are left to the caller', () => {
  for (const a of ['deactivate', 'update', 'check']) assert.equal(LogView.applySuggestion(A, s(a, 'a')), null);
});


test('isApplied', () => {
  assert.equal(LogView.isApplied(A, s('move_above', 'a', 'b')), true);
  assert.equal(LogView.isApplied(A, s('move_above', 'c', 'b')), false);
  assert.equal(LogView.isApplied(A, s('move_below', 'c', 'b')), true);
  assert.equal(LogView.isApplied(A, s('deactivate', 'x')), true);
  assert.equal(LogView.isApplied(A, s('deactivate', 'a')), false);
  assert.equal(LogView.isApplied(A, s('check', 'a')), false);
});

const view = () => ({ found: true, path: 'p', when: Date.UTC(2026, 11, 4), report: buildReport(parseLog(FIX), MODS, IDS), comparison: null });

test('panel escapes mod names', () => {
  const html = LogView.panelHtml(view(), esc, () => '<b>x</b>');
  assert.ok(!html.includes('<b>x</b>')); assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
});
test('panel links mods and shows totals', () => {
  const html = LogView.panelHtml(view(), esc, (id) => id);
  assert.match(html, /data-goto="CanaMania_v2.61.4"/);
  assert.match(html, /4 errors/);
});
test('panel says when no log was found', () => assert.match(LogView.panelHtml({ found: false, path: 'X' }, esc, (id) => id), /No game log found/));
test('panel says when the log has no profile', () => {
  const v = view(); v.report = buildReport(parseLog('00:00:01.000 : [sys] hi\n'), MODS, IDS);
  assert.match(LogView.panelHtml(v, esc, (id) => id), /didn't load a profile/);
});

test('suggestions show actions, grey applied ones, and count hidden ones', () => {
  const r = { ok: true, advice: { summary: 'Sum <i>', notes: ['n'], suggestions: [s('move_above', 'c', 'a'), s('move_above', 'a', 'b')] }, hidden: 2, usage: { input: 1000, output: 100 }, costUsd: 0.01 };
  const html = LogView.suggestionsHtml(r, esc, (id) => id.toUpperCase(), A);
  assert.match(html, /Sum &lt;i&gt;/);
  assert.match(html, /data-sug="0"/);
  assert.match(html, /Move above A/);
  assert.equal((html.match(/class="sug applied"/g) || []).length, 1);
  assert.match(html, /2 suggestions referred to mods not in the load order/);
  assert.match(html, /\$0\.01/);
});
test('suggestions show an error message', () => assert.match(LogView.suggestionsHtml({ ok: false, message: 'No <net>' }, esc, (x) => x, A), /No &lt;net&gt;/));

test('long difference lists are shortened', () => {
  const v = view(); v.report.match = { same: false, orderDiffers: false, onlyLog: [], onlyProfile: Array.from({ length: 30 }, (_, i) => `m${i}`) };
  const html = LogView.panelHtml(v, esc, (id) => id);
  assert.match(html, /data-goto="m7"/); assert.ok(!html.includes('data-goto="m8"'));
  assert.match(html, /and 22 more/);
});
test('names the profile the log was made with when it is another one', () => {
  const v = view(); v.report.match = { same: false, orderDiffers: false, onlyLog: ['x'], onlyProfile: [] };
  assert.match(LogView.panelHtml(v, esc, (id) => id, 'Other <p>'), /made with the profile <b>Demo-Driver_77<\/b>/);
  assert.ok(!/made with the profile/.test(LogView.panelHtml(v, esc, (id) => id, 'Demo-Driver_77')));
});

test('a move whose mod or target is missing returns null', () => {
  assert.equal(LogView.applySuggestion(A, s('move_above', 'x', 'a')), null);
  assert.equal(LogView.applySuggestion(A, s('move_below', 'a', 'x')), null);
});

test('withOrder recomputes the match for the order shown now', () => {
  const v = view(); v.report.logActive = ['a', 'b']; v.report.session.loaded = true;
  assert.equal(LogView.withOrder(v, ['a', 'b']).report.match.same, true);
  const w = LogView.withOrder(v, ['b', 'a']);
  assert.equal(w.report.match.orderDiffers, true); assert.equal(v.report.match.orderDiffers, false);
  assert.equal(LogView.withOrder({ found: false }, ['a']).found, false);
});
