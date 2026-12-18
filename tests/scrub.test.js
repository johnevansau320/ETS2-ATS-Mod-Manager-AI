'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeScrubber } = require('../lib/scrub');

const s = makeScrubber({ profileName: 'Demo-Driver_77', profileDir: '44656D6F2D4472697665725F3737', userName: 'User',
  docsDir: 'D:\\Game Docs', steamDirs: ['D:\\SteamLibrary'] });

test('removes profile name and hex', () => {
  const out = s("Set profile finished: 'Demo-Driver_77' /home/steam_profiles/44656D6F2D4472697665725F3737/x.sii");
  assert.ok(!out.includes('Demo-Driver') && !out.includes('44656D6F2D'));
  assert.match(out, /<PROFILE>/);
});

test('profile hex is matched in any case', () => assert.ok(!s('/profiles/44656d6f2d4472697665725f3737/').toLowerCase().includes('44656d6f2d')));

test('folds docs paths (forward slashes)', () =>
  assert.equal(s('<D:/Game Docs/American Truck Simulator/mod/X.scs | >'), '<<DOCS>/American Truck Simulator/mod/X.scs | >'));

test('folds docs paths (backslashes, other case)', () =>
  assert.equal(s('d:\\game docs\\American Truck Simulator\\mod\\X.scs'), '<DOCS>\\American Truck Simulator\\mod\\X.scs'));

test('folds steam library paths', () =>
  assert.equal(s('<D:/SteamLibrary/steamapps/common/American Truck Simulator/dlc_arizona.scs | >'),
    '<<STEAM>/steamapps/common/American Truck Simulator/dlc_arizona.scs | >'));

test('removes the user name from paths', () => {
  const out = s('C:\\Users\\User\\AppData\\x.txt');
  assert.ok(!/\\User\\/.test(out));
});

test('other drive paths keep only their last two segments', () =>
  assert.equal(s("File 'E:/Private Stuff/Mods/thing.scs' x"), "File '…/Mods/thing.scs' x"));

test('leaves mod names alone', () => assert.equal(s('CanaMania_v2.61.4 Weather_3.9_16k'), 'CanaMania_v2.61.4 Weather_3.9_16k'));

test('missing facts are fine', () => assert.equal(makeScrubber({})('hello'), 'hello'));

test('a short or common profile name does not eat words', () => {
  const t = makeScrubber({ profileName: 'Al' });
  assert.equal(t('Alaska Al drove'), 'Alaska <PROFILE> drove');
});

test('other profiles and any profile folder hex are removed', () => {
  const t = makeScrubber({ profileNames: ['Other Guy'], profileDirs: ['4F7468657220477579'] });
  const out = t("Other Guy /profiles/4F7468657220477579/x.sii /steam_profiles/0123ABCD99/y.sii");
  assert.ok(!out.includes('Other Guy') && !out.includes('4F74') && !out.includes('0123ABCD99'));
});
test('Steam account numbers in userdata paths are removed', () =>
  assert.ok(!makeScrubber({})('<STEAM>/userdata/12345678/270880/remote').includes('12345678')));
test('a path ending at the user folder keeps no user name', () => {
  const out = s('C:\\Users\\User');
  assert.ok(!/[\\/]User(?!s)/.test(out) && out.includes('<USER>'), out);
});
