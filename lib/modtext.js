'use strict';
// Reads one small text file (such as a mod's description_file) from a folder, ZIP or HashFS mod.
// Returns null when the file isn't there or can't be read; never throws.
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { readFileFromHashFs } = require('./hashfs');

const MAX = 256 * 1024;

function readModText(mod, relPath) {
  if (!mod || !mod.file || !relPath) return null;
  const rel = String(relPath).replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    const st = fs.statSync(mod.file);
    if (st.isDirectory()) {
      const root = path.resolve(mod.file), full = path.resolve(root, rel);
      if (!full.startsWith(root + path.sep)) return null;
      if (fs.statSync(full).size > MAX) return null;
      return fs.readFileSync(full, 'utf8');
    }
    const head = Buffer.alloc(4);
    const fd = fs.openSync(mod.file, 'r'); try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
    if (head.toString('latin1') === 'SCS#') {
      const b = readFileFromHashFs(mod.file, rel, MAX);
      return b ? b.toString('utf8') : null;
    }
    const e = new AdmZip(mod.file).getEntry(rel);
    if (!e || e.header.size > MAX) return null;
    return e.getData().toString('utf8');
  } catch { return null; }
}

module.exports = { readModText };
