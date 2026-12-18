'use strict';
// Removes personal details from text before it is sent to the Claude API: the profile name (plain and as the
// hex folder name), the Documents and Steam library folders, the Windows user name, and any other full path
// (only its last two parts are kept).

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A folder path that matches with either slash style and any case.
const pathRe = (dir) => new RegExp(String(dir).replace(/[\\/]+$/, '').split(/[\\/]+/).map(escRe).join('[\\\\/]+'), 'gi');
// A name that is not part of a longer word.
const wordRe = (w) => new RegExp(`(?<![A-Za-z0-9_-])${escRe(w)}(?![A-Za-z0-9_-])`, 'g');

function makeScrubber({ profileName, profileDir, userName, docsDir, steamDirs = [] } = {}) {
  const steps = [];
  if (profileDir) steps.push([new RegExp(escRe(profileDir), 'gi'), '<PROFILE>']);
  if (profileName) steps.push([wordRe(profileName), '<PROFILE>']);
  if (docsDir) steps.push([pathRe(docsDir), '<DOCS>']);
  for (const d of steamDirs) if (d) steps.push([pathRe(d), '<STEAM>']);
  if (userName) steps.push([new RegExp(`([\\\\/]Users[\\\\/])${escRe(userName)}(?=[\\\\/])`, 'gi'), '$1<USER>']);
  // Any remaining drive path: keep its last two parts.
  steps.push([/[A-Za-z]:[\\/][^'"<>|\r\n]*/g, (p) => {
    const sep = p.includes('/') ? '/' : '\\';
    const parts = p.replace(/\s+$/, '').split(/[\\/]+/).filter(Boolean);
    const tail = p.match(/\s+$/)?.[0] || '';
    return '…' + sep + parts.slice(-2).join(sep) + tail;
  }]);
  return (text) => steps.reduce((t, [re, to]) => t.replace(re, to), String(text));
}

module.exports = { makeScrubber };
