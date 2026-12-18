'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { KeyStore, importDispatchKey } = require('../lib/apikey');

// Fake encryption: reversed text, so a clear key never appears in the stored settings.
const crypto = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from([...s].reverse().join('')), decryptString: (b) => [...b.toString()].reverse().join('') };
const memStore = () => { let s = { other: 1 }; return { read: () => JSON.parse(JSON.stringify(s)), write: (o) => { s = o; }, peek: () => s }; };
const KEY = 'sk-ant-api03-abcdefghijklmnop';

test('set and get round trip, nothing in clear text', () => {
  const m = memStore(); const k = new KeyStore(m.read, m.write, crypto);
  assert.equal(k.has(), false); assert.equal(k.get(), null);
  k.set('  ' + KEY + '\n');
  assert.equal(k.has(), true); assert.equal(k.get(), KEY);
  assert.ok(!JSON.stringify(m.peek()).includes(KEY));
  assert.equal(m.peek().other, 1);
});

test('rejects text that is not an Anthropic key', () => {
  const m = memStore(); const k = new KeyStore(m.read, m.write, crypto);
  assert.throws(() => k.set('hello'), /That does not look like an Anthropic API key\./);
  assert.throws(() => k.set(''), /That does not look like an Anthropic API key\./);
});

test('remove', () => {
  const m = memStore(); const k = new KeyStore(m.read, m.write, crypto);
  k.set(KEY); k.remove();
  assert.equal(k.has(), false); assert.equal('advisorKey' in m.peek(), false);
});

test('no encryption available: refuses to store', () => {
  const m = memStore(); const k = new KeyStore(m.read, m.write, { ...crypto, isEncryptionAvailable: () => false });
  assert.throws(() => k.set(KEY), /can't be stored safely/);
});

test('undecryptable stored key reads as none', () => {
  const m = memStore(); m.write({ advisorKey: 'garbage' });
  const k = new KeyStore(m.read, m.write, { ...crypto, decryptString: () => { throw new Error('x'); } });
  assert.equal(k.get(), null);
});

const appData = (folder, json) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tmm-ad-'));
  if (folder) { fs.mkdirSync(path.join(d, folder)); fs.writeFileSync(path.join(d, folder, 'settings.json'), JSON.stringify(json)); }
  return d;
};

test('imports the TS Dispatch key through unprotect', async () => {
  const seen = [];
  const key = await importDispatchKey(appData('TS-Dispatch', { ApiKeyProtected: 'PROT' }), async (b) => { seen.push(b); return KEY; });
  assert.equal(key, KEY); assert.deepEqual(seen, ['PROT']);
});

test('falls back to the old TS Dispatch folder', async () => {
  assert.equal(await importDispatchKey(appData('ETS2-ATS-Dispatch', { ApiKeyProtected: 'P' }), async () => KEY), KEY);
});

test('no TS Dispatch key', async () => {
  await assert.rejects(importDispatchKey(appData(null), async () => KEY), /TS Dispatch has no saved API key\./);
  await assert.rejects(importDispatchKey(appData('TS-Dispatch', { ApiKeyProtected: '' }), async () => KEY), /TS Dispatch has no saved API key\./);
});

test('hasCredentials: saved key or environment key', () => {
  const { hasCredentials } = require('../lib/apikey');
  const m = memStore(); const k = new KeyStore(m.read, m.write, crypto);
  assert.equal(hasCredentials(k, {}), false);
  assert.equal(hasCredentials(k, { ANTHROPIC_API_KEY: 'sk-ant-x' }), true);
  k.set(KEY); assert.equal(hasCredentials(k, {}), true);
});
