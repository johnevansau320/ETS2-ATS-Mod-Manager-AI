'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const AdmZip = require('adm-zip');
const { readModText } = require('../lib/modtext');
const { writeV1 } = require('./helpers/hashfs-v1');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tmm-mt-'));
const TEXT = 'Place above the base map – thanks’';

test('reads from a ZIP mod', () => {
  const p = path.join(tmp(), 'm.scs'); const z = new AdmZip();
  z.addFile('desc.txt', Buffer.from(TEXT, 'utf8')); z.writeZip(p);
  assert.equal(readModText({ file: p }, 'desc.txt'), TEXT);
});

test('reads from a folder mod', () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'desc.txt'), TEXT);
  assert.equal(readModText({ file: d }, 'desc.txt'), TEXT);
});

test('reads from a HashFS mod', () => {
  const p = writeV1({ 'description.txt': Buffer.from(TEXT, 'utf8') });
  assert.equal(readModText({ file: p }, 'description.txt'), TEXT);
});

test('a leading slash is ignored', () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'desc.txt'), TEXT);
  assert.equal(readModText({ file: d }, '/desc.txt'), TEXT);
});

test('missing file or entry gives null', () => {
  assert.equal(readModText({ file: path.join(tmp(), 'nope.scs') }, 'desc.txt'), null);
  const d = tmp(); assert.equal(readModText({ file: d }, 'desc.txt'), null);
  assert.equal(readModText({ file: d }, null), null);
});

test('a folder path cannot escape the mod folder', () => {
  const d = tmp(); const inner = path.join(d, 'mod'); fs.mkdirSync(inner); fs.writeFileSync(path.join(d, 'secret.txt'), 'x');
  assert.equal(readModText({ file: inner }, '../secret.txt'), null);
});
