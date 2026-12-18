'use strict';
// The Claude API key for the AI advisor. Stored encrypted (Electron safeStorage = Windows DPAPI for this
// Windows account) as settings.advisorKey; never kept in clear text and never sent to the page.
// It can also be copied from TS Dispatch on the same PC, which keeps its key DPAPI-protected too.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const NOT_A_KEY = 'That does not look like an Anthropic API key.';

class KeyStore {
  constructor(settingsRead, settingsWrite, crypto) {
    this.read = settingsRead; this.write = settingsWrite; this.crypto = crypto;
  }
  has() { return this.get() !== null; }
  get() {
    const b64 = this.read().advisorKey;
    if (!b64) return null;
    try { return this.crypto.decryptString(Buffer.from(b64, 'base64')) || null; } catch { return null; }
  }
  set(key) {
    const k = String(key || '').trim();
    if (!k.startsWith('sk-ant-')) throw new Error(NOT_A_KEY);
    if (!this.crypto.isEncryptionAvailable()) throw new Error("Windows encryption isn't available, so the key can't be stored safely.");
    this.write({ ...this.read(), advisorKey: this.crypto.encryptString(k).toString('base64') });
  }
  remove() {
    const s = this.read(); delete s.advisorKey; this.write(s);
  }
}

async function importDispatchKey(appDataDir, unprotect) {
  for (const folder of ['TS-Dispatch', 'ETS2-ATS-Dispatch']) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(appDataDir, folder, 'settings.json'), 'utf8')); } catch { continue; }
    if (s && s.ApiKeyProtected) return unprotect(s.ApiKeyProtected);
  }
  throw new Error('TS Dispatch has no saved API key.');
}

// DPAPI unprotect for the current Windows user, through a process-scoped PowerShell. The protected value goes
// in on stdin and the result comes back base64-encoded on stdout: the key never appears on a command line.
const PS = "$b=[Console]::In.ReadToEnd().Trim();Add-Type -AssemblyName System.Security;" +
  "$d=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($b),$null,'CurrentUser');" +
  '[Console]::Out.Write([Convert]::ToBase64String($d))';

function psUnprotect(b64) {
  return new Promise((resolve, reject) => {
    const child = execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS], { windowsHide: true, timeout: 20000 },
      (err, stdout) => {
        if (err) return reject(new Error("TS Dispatch's key couldn't be unlocked on this Windows account."));
        resolve(Buffer.from(String(stdout).trim(), 'base64').toString('utf8'));
      });
    child.stdin.end(b64);
  });
}

// A saved key, or a key the Anthropic SDK would pick up from the environment.
const hasCredentials = (keyStore, env = process.env) => keyStore.has() || !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);

module.exports = { KeyStore, importDispatchKey, psUnprotect, hasCredentials, NOT_A_KEY };
