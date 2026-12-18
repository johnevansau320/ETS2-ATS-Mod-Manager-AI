'use strict';
// Reads the game's game.log.txt into plain facts: session times, the mods the game loaded (in load order as
// logged), incompatible-mod warnings, and error/warning entries with the mod archives they mention.

const LINE = /^(\d\d):(\d\d):(\d\d\.\d{3}) : (.*)$/;
const LOCAL = /^\[mods\] Active local mod (.+?) \(name: (.*), version: (.*?), author: .*\)$/;
const WORKSHOP = /^\[mods\] Active workshop mod ID (\d+) \(name: (.*), version: (.*?), author: .*\)$/;
const ARCHIVE = /<([^<>|]+?)\s*\|\s*>/g;

function archivesOf(text) {
  const out = [];
  for (const m of text.matchAll(ARCHIVE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

function parseLog(text) {
  const r = { firstTime: null, lastTime: null, profileName: null, active: null, incompatible: [], entries: [] };
  let open = null;                                   // the entry that detail lines may still join
  const close = () => { if (open) { open.archives = archivesOf(open.text); r.entries.push(open); open = null; } };
  for (const raw of String(text).split(/\r?\n/)) {
    const m = LINE.exec(raw);
    if (!m) continue;                                // partial or foreign line
    const time = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
    const body = m[4];
    if (r.firstTime === null) r.firstTime = time;
    r.lastTime = time;
    const sev = body.startsWith('<ERROR>') ? 'error' : body.startsWith('<WARNING>') ? 'warning' : null;
    if (sev) {
      close();
      open = { sev, time, text: body, archives: [] };
      const inc = /^<WARNING> \[mods\] Incompatible mod - (.+)$/.exec(body);
      if (inc && !r.incompatible.includes(inc[1].trim())) r.incompatible.push(inc[1].trim());
      continue;
    }
    const t = body.trim();
    if (open && open.time === time && t && !t.startsWith('<') && !t.startsWith('[')) { open.text += '\n' + t; continue; }
    close();
    let a;
    if (/^\[mods\] Active \d+ mods/.test(body)) r.active = [];
    else if ((a = LOCAL.exec(body))) (r.active || (r.active = [])).push({ pkg: a[1], workshopId: null, name: a[2], version: a[3] });
    else if ((a = WORKSHOP.exec(body))) (r.active || (r.active = [])).push({ pkg: null, workshopId: a[1], name: a[2], version: a[3] });
    else if ((a = /^Set profile finished: '(.*)'$/.exec(body))) r.profileName = a[1];
  }
  close();
  return r;
}

module.exports = { parseLog };
