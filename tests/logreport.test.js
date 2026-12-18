'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLog } = require('../lib/gamelog');
const { buildReport, normalise } = require('../lib/logreport');
const { FIX, FIX_DLC, many, MODS, IDS } = require('./helpers/logfix');

const rep = (text = FIX, ids = IDS, mods = MODS) => buildReport(parseLog(text), mods, ids);

test('attributes by archive name', () => {
  const m = rep().byMod.find((x) => x.id === 'CanaMania_v2.61.4');
  assert.equal(m.total, 1);
  assert.match(m.kinds[0].examples[0], /vegetation\.canada\.sii/);
});

test('game archives go to game', () => assert.ok(rep(FIX_DLC).byMod.some((m) => m.id === 'game')));

test('workshop paths attribute by workshop id', () => {
  const t = FIX + "00:05:00.000 : <ERROR> [unit] File '<D:/SteamLibrary/steamapps/workshop/content/270880/3217770606/universal.scs | >/def/w.sii', line 1:\r\n";
  assert.ok(rep(t).byMod.some((m) => m.id === 'mod_workshop_package.00000000BFB1B32E'));
});

test('unknown archives keep their name', () => {
  const t = FIX + "00:05:00.000 : <ERROR> [unit] File '<D:/Game Docs/American Truck Simulator/mod/Gone.scs | >/def/w.sii', line 1:\r\n";
  assert.ok(rep(t).byMod.some((m) => m.id === 'archive:Gone.scs'));
});

test('folder mods attribute by folder name', () => {
  const mods = [...MODS, { id: 'my_folder_mod', file: 'D:\\Game Docs\\American Truck Simulator\\mod\\my_folder_mod', source: 'FILE', name: 'F' }];
  const t = FIX + "00:05:00.000 : <ERROR> [unit] File '<D:/Game Docs/American Truck Simulator/mod/my_folder_mod | >/def/w.sii', line 1:\r\n";
  assert.ok(rep(t, IDS, mods).byMod.some((m) => m.id === 'my_folder_mod'));
});

test('normalise folds names and numbers', () =>
  assert.equal(normalise("<ERROR> Unable to find 'sign.can100' for 'Sign' 0x5CA77DB10E800001"), "<ERROR> Unable to find '…' for '…' N"));

test('normalise uses the first line only', () => assert.equal(normalise("<ERROR> a 12\nmore 'x'"), '<ERROR> a N'));

test('unattributed kinds keep item names and counts', () => {
  const r = rep();
  const o = r.other.find((k) => k.kind.includes('dangling pointer (to'));
  assert.ok(o.items.includes('sign.can10'));
  assert.ok(o.items.includes('traffic_rule.limit_10k'));
  assert.equal(r.other.find((k) => k.kind.startsWith('<ERROR> Unable to find')).count, 2);
});

test('caps examples at 3 and items at 20', () => {
  const r = rep(many(50));
  assert.ok(r.other.every((k) => k.examples.length <= 3));
  assert.ok(r.other.every((k) => k.items.length <= 20));
});

test('incompatible warnings are listed, not grouped as errors', () => {
  const r = rep();
  assert.deepEqual(r.incompatible.map((i) => [i.name, i.id, i.active]), [['EMMN Expansion', null, false], ['Trucksmap USA 1.7pa1', null, false]]);
  assert.ok(!r.other.some((k) => k.kind.includes('Incompatible')));
});

test('incompatible matched to an active mod by name', () => {
  const t = FIX + '00:00:07.300 : <WARNING> [mods] Incompatible mod - CanaMania v2.61.4\r\n';
  const i = rep(t).incompatible.find((x) => x.name === 'CanaMania v2.61.4');
  assert.equal(i.id, 'CanaMania_v2.61.4'); assert.equal(i.active, true);
});

test('profile matches the log', () => {
  const m = rep().match;
  assert.equal(m.same, true); assert.equal(m.orderDiffers, false);
});

test('profile mismatch', () => {
  const m = rep(FIX, [...IDS, 'NewMod']).match;
  assert.equal(m.same, false); assert.deepEqual(m.onlyProfile, ['NewMod']); assert.deepEqual(m.onlyLog, []);
});

test('same mods in another order', () => {
  const m = rep(FIX, [IDS[1], IDS[0], IDS[2], IDS[3]]).match;
  assert.equal(m.same, false); assert.equal(m.orderDiffers, true);
});

test('log-only mods are named', () => assert.deepEqual(rep(FIX, IDS.filter((id) => id !== 'Trucksmap USA 1.7.1.62')).match.onlyLog, ['Trucksmap USA 1.7.1.62']));

test('no active block: loaded false, match not same', () => {
  const r = rep('00:00:01.000 : [sys] hi\n');
  assert.equal(r.session.loaded, false); assert.equal(r.match.same, false);
});

test('totals and session length', () => {
  const r = rep();
  assert.equal(r.totals.errors, 4); assert.equal(r.totals.warnings, 3);
  assert.equal(Math.round(r.session.seconds), 288);
});

test('log order is bottom-up: same order as the profile means no difference', () => {
  assert.equal(rep(FIX, [...IDS].reverse()).match.orderDiffers, true);
  assert.equal(rep().match.orderDiffers, false);
});

test('logActive is the loaded order top -> bottom', () => assert.deepEqual(rep().logActive, IDS));

test('session keeps the profile name the log was made with', () => assert.equal(rep().session.profileName, 'Demo-Driver_77'));

test('matchOrder recomputes the match for a new order', () => {
  const { matchOrder } = require('../lib/logreport');
  const r = rep();
  assert.equal(matchOrder(r.logActive, IDS, true).same, true);
  const m = matchOrder(r.logActive, [IDS[1], IDS[0], IDS[2], IDS[3]], true);
  assert.equal(m.same, false); assert.equal(m.orderDiffers, true);
  assert.equal(matchOrder([], IDS, false).same, false);
});
