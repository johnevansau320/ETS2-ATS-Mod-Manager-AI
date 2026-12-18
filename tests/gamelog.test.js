'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLog } = require('../lib/gamelog');
const { FIX } = require('./helpers/logfix');

test('reads the active block', () => {
  const r = parseLog(FIX);
  assert.deepEqual(r.active[0], { pkg: 'Trucksmap USA 1.7.1.62', workshopId: null, name: 'Trucksmap USA 1.7.1.62', version: '1.7.1.62' });
  assert.equal(r.active.at(-1).workshopId, '3217770606');
  assert.equal(r.active.at(-1).pkg, null);
  assert.equal(r.active.at(-1).name, 'Weather_3.9_16k');
  assert.equal(r.active.length, 4);
});

test('joins detail lines with the same timestamp into one entry', () => {
  const e = parseLog(FIX).entries.find((x) => x.text.includes('vegetation.canada.sii'));
  assert.equal(e.sev, 'error');
  assert.match(e.text, /\nUnknown attribute 'foo'/);
  assert.deepEqual(e.archives, ['D:/Game Docs/American Truck Simulator/mod/CanaMania_v2.61.4.scs']);
});

test('separate entries at one timestamp stay separate', () => {
  const at = parseLog(FIX).entries.filter((x) => x.time === 35.281);
  assert.equal(at.length, 2);
  assert.deepEqual(at.map((x) => x.sev), ['warning', 'error']);
});

test('collects incompatible mods and the profile name', () => {
  const r = parseLog(FIX);
  assert.deepEqual(r.incompatible, ['EMMN Expansion', 'Trucksmap USA 1.7pa1']);
  assert.equal(r.profileName, 'Demo-Driver_77');
});

test('incompatible warnings are not counted as entries twice', () => {
  assert.equal(parseLog(FIX).entries.filter((x) => x.text.includes('Incompatible')).length, 2);
});

test('no active block gives null', () => assert.equal(parseLog('00:00:01.000 : [sys] hi\n').active, null));
test('empty text', () => {
  const r = parseLog('');
  assert.equal(r.firstTime, null); assert.equal(r.active, null); assert.deepEqual(r.entries, []);
});
test('partial last line does not throw', () => assert.doesNotThrow(() => parseLog(FIX + '00:04:4')));
test('names with curly quotes survive', () => assert.match(parseLog(FIX).active.at(-2).name, /Allan’s/));
test('times span the session', () => {
  const r = parseLog(FIX);
  assert.equal(r.firstTime, 0);
  assert.ok(r.lastTime > 280);
});

test('a later active block replaces an earlier one', () => {
  const t = FIX + '00:02:00.000 : [mods] Active 1 mods (local: 1, workshop: 0)\r\n00:02:00.000 : [mods] Active local mod Solo (name: Solo, version: 1, author: x)\r\n';
  assert.deepEqual(parseLog(t).active.map((a) => a.pkg), ['Solo']);
});

test('incompatible mods are listed once even when the game warns twice', () => {
  const t = FIX + '00:00:40.000 : <WARNING> [mods] Incompatible mod - EMMN Expansion\r\n';
  assert.deepEqual(parseLog(t).incompatible, ['EMMN Expansion', 'Trucksmap USA 1.7pa1']);
});
