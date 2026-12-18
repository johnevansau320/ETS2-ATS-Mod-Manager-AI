'use strict';
// Truck Mod Manager AI is a separate app from Truck Mod Manager, with its own settings folder.
// On its first start it copies the earlier app's settings (extra mod folders, rules, names, file lists);
// the earlier app keeps its own copy, and later changes are never copied again.
const fs = require('fs'), path = require('path');

const CARRIED = ['settings.json', 'workshop-titles.json', 'filelists.json'];

function copyEarlierSettings(fromDir, toDir) {
  if (fs.existsSync(path.join(toDir, 'settings.json'))) return [];
  const copied = [];
  for (const f of CARRIED) {
    const src = path.join(fromDir, f);
    if (!fs.existsSync(src) || fs.existsSync(path.join(toDir, f))) continue;
    fs.mkdirSync(toDir, { recursive: true });
    fs.copyFileSync(src, path.join(toDir, f), fs.constants.COPYFILE_EXCL);
    copied.push(f);
  }
  return copied;
}

module.exports = { copyEarlierSettings, CARRIED };
