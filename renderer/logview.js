'use strict';
// Game log panel helpers shared by the window (window.LogView) and the Node tests (module.exports).
(function (root) {
  const idx = (active, id) => active.findIndex((m) => m.id === id);

  // Returns the new order for a move suggestion, or null for actions the caller handles (deactivate, update, check).
  function applySuggestion(active, s) {
    if (s.action !== 'move_above' && s.action !== 'move_below') return null;
    const from = idx(active, s.mod);
    if (from < 0 || idx(active, s.target) < 0) return null;   // not in this load order (any more)
    const next = active.slice(), [m] = next.splice(from, 1);
    const t = idx(next, s.target);
    next.splice(s.action === 'move_above' ? t : t + 1, 0, m);
    return next;
  }

  function isApplied(active, s) {
    const a = idx(active, s.mod), b = idx(active, s.target);
    if (s.action === 'move_above') return a >= 0 && b >= 0 && a < b;
    if (s.action === 'move_below') return a >= 0 && b >= 0 && a > b;
    if (s.action === 'deactivate') return a < 0;
    return false;
  }

  const plural = (n, one, many) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
  const label = (id, nameOf) => (id === 'game' ? 'Game / DLC files' : id.startsWith('archive:') ? `${id.slice(8)} (not installed)` : nameOf(id));
  const link = (id, nameOf, esc) => (id === 'game' || id.startsWith('archive:')
    ? `<span class="lg-mod">${esc(label(id, nameOf))}</span>`
    : `<a class="lg-mod" data-goto="${esc(id)}">${esc(label(id, nameOf))}</a>`);
  const pre = (lines, esc) => `<pre>${lines.map(esc).join('\n')}</pre>`;

  // At most 8 linked names, then "and N more".
  const some = (ids, nameOf, esc) => ids.slice(0, 8).map((id) => link(id, nameOf, esc)).join(', ') + (ids.length > 8 ? ` and ${ids.length - 8} more` : '');

  function panelHtml(view, esc, nameOf, currentProfile) {
    if (!view || !view.found) return `<div class="lg-empty">No game log found${view && view.path ? ` at <code>${esc(view.path)}</code>` : ''}. Play a session, close the game, then press Log again.</div>`;
    const r = view.report, out = [];
    const when = new Date(view.when).toLocaleString();
    out.push(`<div class="lg-sec lg-head">Written ${esc(when)} · session ${Math.max(1, Math.round(r.session.seconds / 60))} min · `
      + `<b>${plural(r.totals.errors, 'error', 'errors')}</b>, ${plural(r.totals.warnings, 'warning', 'warnings')}</div>`);

    const m = r.match; let matchHtml;           // built from escaped pieces only
    if (!r.session.loaded) matchHtml = "The game didn't load a profile in this log (it was closed at the main menu). Only the mod folder checks below apply.";
    else if (m.same) matchHtml = 'The mods the game loaded match the load order shown.';
    else {
      const bits = [];
      const lp = r.session.profileName;
      if (lp && currentProfile && lp !== currentProfile) bits.push(`This log was made with the profile <b>${esc(lp)}</b>, not the one selected.`);
      if (m.orderDiffers) bits.push('The game loaded these mods in a different order than shown now.');
      if (m.onlyLog.length) bits.push(`Loaded then, not active now (${m.onlyLog.length}): ${some(m.onlyLog, nameOf, esc)}.`);
      if (m.onlyProfile.length) bits.push(`Active now, not loaded then (${m.onlyProfile.length}): ${some(m.onlyProfile, nameOf, esc)}.`);
      matchHtml = bits.map((b) => `<div>${b}</div>`).join('') + '<div>The log describes that older setup, so compare with care.</div>';
    }
    out.push(`<div class="lg-sec${r.session.loaded && m.same ? '' : ' lg-warn'}">${matchHtml}</div>`);

    if (view.comparison) {
      const c = view.comparison;
      const ch = c.mods.slice(0, 8).map((x) => `<li>${link(x.id, nameOf, esc)}: ${x.before} → ${x.after}</li>`).join('');
      out.push(`<div class="lg-sec"><h3>Since the previous run</h3><div>${c.errorsDelta === 0 ? 'Same number of errors.' : `${c.errorsDelta < 0 ? '▼' : '▲'} ${plural(Math.abs(c.errorsDelta), 'error', 'errors')} ${c.errorsDelta < 0 ? 'fewer' : 'more'}.`}`
        + `${c.orderChanged ? ' The load order was different.' : ''}</div>${ch ? `<ul class="lg-list">${ch}</ul>` : ''}</div>`);
    }

    if (r.incompatible.length) {
      out.push(`<div class="lg-sec"><h3>Incompatible with this game version (${r.incompatible.length})</h3><ul class="lg-list">`
        + r.incompatible.map((i) => `<li>${i.id ? link(i.id, nameOf, esc) : esc(i.name)}${i.active ? ' <span class="tag BAD">ACTIVE</span>' : ' <span class="sub">not active</span>'}</li>`).join('') + '</ul></div>');
    }

    if (r.byMod.length) {
      out.push(`<div class="lg-sec"><h3>Errors that name a mod's files</h3><ul class="lg-list">`
        + r.byMod.map((g) => `<li><details><summary>${link(g.id, nameOf, esc)} <span class="count">${g.total}</span></summary>`
          + g.kinds.map((k) => `<div class="lg-kind">${k.count} × ${esc(k.kind)}</div>${pre(k.examples, esc)}`).join('') + '</details></li>').join('') + '</ul></div>');
    }

    if (r.other.length) {
      const total = r.other.reduce((s, k) => s + k.count, 0);
      out.push(`<div class="lg-sec"><details><summary><h3>Other errors and warnings</h3> <span class="count">${plural(total, 'line', 'lines')} of ${plural(r.other.length, 'kind', 'kinds')}</span></summary>`
        + '<div class="sub">Big map setups always have many of these; most are harmless and appear whatever the order.</div><ul class="lg-list">'
        + r.other.slice(0, 60).map((k) => `<li><details><summary>${k.count} × ${esc(k.kind)}</summary>${k.items.length ? `<div class="sub">items: ${esc(k.items.join(', '))}</div>` : ''}${pre(k.examples, esc)}</details></li>`).join('')
        + '</ul></details></div>');
    }
    return out.join('');
  }

  const ACTION = {
    move_above: (t, nameOf) => `↑ Move above ${nameOf(t)}`,
    move_below: (t, nameOf) => `↓ Move below ${nameOf(t)}`,
    deactivate: () => 'Deactivate',
    update: () => 'Find update',
    check: () => 'Show',
  };

  function suggestionsHtml(result, esc, nameOf, active) {
    if (!result) return '';
    if (!result.ok) return `<div class="lg-sec lg-warn">${esc(result.message)}</div>`;
    const a = result.advice, out = [`<div class="lg-sec lg-summary">${esc(a.summary)}</div>`];
    if (a.suggestions.length) {
      out.push('<ul class="lg-sugs">' + a.suggestions.map((s, i) => {
        const done = isApplied(active, s);
        return `<li class="sug${done ? ' applied' : ''}"><div class="sug-head"><button data-sug="${i}"${done ? ' disabled' : ''}>${esc(ACTION[s.action](s.target, nameOf))}</button> `
          + `<a class="lg-mod" data-goto="${esc(s.mod)}">${esc(nameOf(s.mod))}</a></div><div class="sug-reason">${esc(s.reason)}</div>`
          + (s.evidence.length ? `<details><summary>Evidence</summary>${pre(s.evidence, esc)}</details>` : '') + '</li>';
      }).join('') + '</ul>');
    } else out.push('<div class="lg-sec">No changes suggested.</div>');
    if (a.notes.length) out.push('<ul class="lg-notes">' + a.notes.map((n) => `<li>${esc(n)}</li>`).join('') + '</ul>');
    if (result.hidden) out.push(`<div class="sub">${plural(result.hidden, 'suggestion', 'suggestions')} referred to mods not in the load order and ${result.hidden === 1 ? 'was' : 'were'} hidden.</div>`);
    const u = result.usage || { input: 0, output: 0 };
    out.push(`<div class="sub">Used ${u.input.toLocaleString('en')} + ${u.output.toLocaleString('en')} tokens, about ${result.costUsd < 0.01 ? 'less than $0.01' : '$' + result.costUsd.toFixed(2)}. Suggestions are only applied when you click them, and nothing is saved until you press Save.</div>`);
    return out.join('');
  }

  // How the order the game loaded (top -> bottom) compares with an order shown now.
  function matchOrder(logActive, profileActiveIds, loaded) {
    if (!loaded) return { same: false, onlyLog: [], onlyProfile: [], orderDiffers: false };
    const active = new Set(profileActiveIds), inLog = new Set(logActive);
    const onlyLog = logActive.filter((id) => !active.has(id));
    const onlyProfile = profileActiveIds.filter((id) => !inLog.has(id));
    const sameSet = !onlyLog.length && !onlyProfile.length;
    const orderDiffers = sameSet && logActive.join('\n') !== profileActiveIds.join('\n');
    return { same: sameSet && !orderDiffers, onlyLog, onlyProfile, orderDiffers };
  }
  // The panel's view with its match worked out again for the load order shown now.
  function withOrder(view, activeIds) {
    if (!view || !view.found || !view.report) return view;
    const r = view.report;
    return { ...view, report: { ...r, match: matchOrder(r.logActive || [], activeIds, r.session.loaded) } };
  }

  const api = { applySuggestion, isApplied, panelHtml, suggestionsHtml, matchOrder, withOrder };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LogView = api;
})(typeof window !== 'undefined' ? window : globalThis);
