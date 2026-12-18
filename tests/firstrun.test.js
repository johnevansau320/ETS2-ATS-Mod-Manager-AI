'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { copyEarlierSettings, CARRIED } = require('../lib/firstrun');

const dirs = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'tmm-first-')); return { from: path.join(r, 'old'), to: path.join(r, 'new') }; };

test('copies settings and caches from the earlier app once, leaving the originals', () => {
  const { from, to } = dirs(); fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, 'settings.json'), '{"extraFolders":["X"]}');
  fs.writeFileSync(path.join(from, 'workshop-titles.json'), '{}');
  fs.writeFileSync(path.join(from, 'Cookies'), 'not ours');
  assert.deepEqual(copyEarlierSettings(from, to), ['settings.json', 'workshop-titles.json']);
  assert.equal(fs.readFileSync(path.join(to, 'settings.json'), 'utf8'), '{"extraFolders":["X"]}');
  assert.ok(fs.existsSync(path.join(from, 'settings.json')));
  assert.ok(!fs.existsSync(path.join(to, 'Cookies')));
  fs.writeFileSync(path.join(from, 'settings.json'), '{"changed":1}');
  assert.deepEqual(copyEarlierSettings(from, to), []);
  assert.equal(fs.readFileSync(path.join(to, 'settings.json'), 'utf8'), '{"extraFolders":["X"]}');
});
test('nothing to copy is fine', () => { const { from, to } = dirs(); assert.deepEqual(copyEarlierSettings(from, to), []); });
test('carries settings, titles and file lists only', () => assert.deepEqual(CARRIED, ['settings.json', 'workshop-titles.json', 'filelists.json']));
test('a second start without a settings file does not fail', () => {
  const { from, to } = dirs(); fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, 'workshop-titles.json'), '{}');
  copyEarlierSettings(from, to);
  assert.deepEqual(copyEarlierSettings(from, to), []);
});
