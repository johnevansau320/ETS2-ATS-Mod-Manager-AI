'use strict';
// The AI advisor: builds one scrubbed text message from the load order, the Check order findings, the game log
// report and the mods' own descriptions, asks Claude for suggestions in a fixed JSON shape, and checks the answer
// against the active list. Runs in the main process only; the client is passed in so tests never use the network.
const Anthropic = require('@anthropic-ai/sdk').default;
const { z } = require('zod');
const { betaZodOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/zod');

const MODEL = 'claude-opus-5-5';
const PRICE_IN = 4 / 1e6, PRICE_OUT = 20 / 1e6;          // USD per token, claude-opus-5-5

// Calibrated on a real call (2026-12-18): mod names, paths and log lines run about 2 characters
// per token, the instructions and answer format add about 1,500, and the answer with thinking
// was 6,885 tokens. Rounded up so the estimate errs high, never low.
const CHARS_PER_TOKEN = 2, FIXED_INPUT = 1500, EXPECTED_OUTPUT = 7000;
function estimateCost(text) {
  const inputTokens = Math.ceil(text.length / CHARS_PER_TOKEN) + FIXED_INPUT;
  const usd = Math.ceil((inputTokens * PRICE_IN + EXPECTED_OUTPUT * PRICE_OUT) * 100) / 100;
  return { inputTokens, outputTokens: EXPECTED_OUTPUT, usd };
}
const DESC_MAX = 1500;

const SYSTEM_PROMPT = `You help a player of American Truck Simulator / Euro Truck Simulator 2 arrange their mod load order.

How the game works:
- Mods are listed top to bottom. When two mods contain the same file path, the higher one wins. Map mods, map connections and compatibility patches depend on this.
- The game writes game.log.txt each session. Large map-mod setups always produce many errors and warnings (dangling pointers, "Unable to find" items, sector warnings) whatever the order; most are harmless. Look for errors that point at a specific mod's files, at mods loaded in a surprising place, or at incompatible versions.
- A mod author's own load-order instructions (in the mod description) outrank general knowledge. Your knowledge of specific mods may be out of date; say so when you rely on it.

What to do:
- Read the load order, the Check order findings, the user's own rules, the log summary and the descriptions.
- Suggest only changes the evidence supports. For each, give the action, the mod id, the target mod id for moves, a short plain reason, and the log lines or description text it rests on.
- Use only mod ids from the load order. Never suggest breaking one of the user's rules.
- If nothing needs to change, say so in the summary and return no suggestions. Fewer, well-founded suggestions beat many guesses.
- "update" means the mod looks outdated or incompatible; "check" means the user should look at the mod (for example a broken file) without a move.
- Write for a player, not a programmer. Keep the summary to a few sentences.`;

const AdviceSchema = z.object({
  summary: z.string(),
  suggestions: z.array(z.object({
    action: z.enum(['move_above', 'move_below', 'deactivate', 'update', 'check']),
    mod: z.string(),
    target: z.string().nullable(),
    reason: z.string(),
    evidence: z.array(z.string()),
  })),
  notes: z.array(z.string()),
});

function orderSection(active) {
  return '## Load order (1 = top = highest priority)\n' + active.map((m, i) =>
    `${i + 1}. ${m.id} | ${m.name} | ${m.version ? 'v' + String(m.version).replace(/^v/i, '') : '?'}` +
    (m.findings && m.findings.length ? ` | Check order: ${m.findings.join('; ')}` : '')).join('\n');
}

function logSections(report, comparison, opts) {
  if (!report) return ['## Game log\nNo game log was found.'];
  const out = [];
  const s = report.session, m = report.match;
  const facts = [`Session length: ${Math.round(s.seconds / 60)} min. Profile loaded in this log: ${s.loaded ? 'yes' : 'no'}.`,
    `Totals: ${report.totals.errors} errors, ${report.totals.warnings} warnings.`];
  if (s.loaded) {
    if (m.same) facts.push('The mods the game loaded match the order shown.');
    else {
      if (m.orderDiffers) facts.push('The game loaded the same mods in a different order than shown now.');
      if (m.onlyLog.length) facts.push(`Loaded by the game but not active now: ${m.onlyLog.join(', ')}.`);
      if (m.onlyProfile.length) facts.push(`Active now but not loaded in this log: ${m.onlyProfile.join(', ')}.`);
    }
  }
  if (report.incompatible.length) facts.push('Incompatible with the game version: ' +
    report.incompatible.map((i) => `${i.name}${i.active ? ' (ACTIVE)' : ' (not active)'}`).join(', ') + '.');
  out.push('## Game log facts\n' + facts.join('\n'));
  const ex = (k) => k.examples.slice(0, opts.examples).map((e) => '    ' + e.replace(/\n/g, '\n    ')).join('\n');
  if (report.byMod.length) out.push('## Log errors that name a mod\'s files\n' + report.byMod.slice(0, opts.modGroups).map((g) =>
    `- ${g.id}: ${g.total}\n` + g.kinds.map((k) => `  ${k.count} × ${k.kind}` + (opts.examples ? '\n' + ex(k) : '')).join('\n')).join('\n'));
  if (report.other.length) out.push('## Other log errors and warnings (by kind)\n' + report.other.slice(0, opts.otherGroups).map((k) =>
    `- ${k.count} × ${k.kind}` + (k.items && k.items.length ? `\n  items: ${k.items.join(', ')}` : '') + (opts.examples ? '\n' + ex(k) : '')).join('\n'));
  if (comparison) out.push('## Since the previous run\n' + [`Errors changed by ${comparison.errorsDelta >= 0 ? '+' : ''}${comparison.errorsDelta}.`,
    comparison.orderChanged ? 'The load order was different in the previous run.' : 'Same load order as the previous run.',
    ...comparison.mods.slice(0, 20).map((c) => `- ${c.id}: ${c.before} → ${c.after}`)].join('\n'));
  return out;
}

function buildMessage(input, scrub, budgetChars = 240000) {
  const { game, version, active, rules = [], report, comparison, descriptions = {} } = input;
  const head = scrub(`Game: ${game === 'ets2' ? 'Euro Truck Simulator 2' : 'American Truck Simulator'} ${version || ''}`.trim() + '\n\n' + orderSection(active)
    + (rules.length ? '\n\n## The user\'s own rules (keep these)\n' + rules.map(([a, b]) => `- ${a} must stay above ${b}`).join('\n') : ''));
  const descIds = active.map((m) => m.id).filter((id) => descriptions[id]);
  const render = (opts, keepDesc) => {
    const parts = [head, ...logSections(report, comparison, opts).map(scrub)];
    const kept = descIds.slice(0, keepDesc);
    if (kept.length) parts.push(scrub('## Mod descriptions (as written by the authors)\n' +
      kept.map((id) => `### ${id}\n${String(descriptions[id]).slice(0, DESC_MAX)}`).join('\n\n')));
    return { text: parts.join('\n\n'), descriptions: kept.length };
  };
  const levels = [
    { examples: 3, modGroups: Infinity, otherGroups: Infinity },
    { examples: 1, modGroups: Infinity, otherGroups: Infinity },
  ];
  let out = null;
  for (const lv of levels) { out = render(lv, descIds.length); if (out.text.length <= budgetChars) break; }
  if (out.text.length > budgetChars) {
    // Drop descriptions from the bottom of the order up, then shrink the log groups.
    let keep = descIds.length;
    while (keep > 0 && out.text.length > budgetChars) out = render(levels[1], --keep);
    for (const lv of [{ examples: 1, modGroups: Infinity, otherGroups: 15 }, { examples: 0, modGroups: 15, otherGroups: 15 }, { examples: 0, modGroups: 5, otherGroups: 5 }]) {
      if (out.text.length <= budgetChars) break;
      out = render(lv, 0);
    }
    if (out.text.length > budgetChars) {            // last resort: the load order stays whole, the rest is cut
      const cut = Math.max(head.length, budgetChars - 20);
      out = { text: out.text.slice(0, cut) + '\n…(cut)', descriptions: 0 };
    }
  }
  return {
    text: out.text,
    estTokens: Math.ceil(out.text.length / 4),
    sent: { mods: active.length, descriptions: out.descriptions, logGroups: report ? report.byMod.length + report.other.length : 0 },
  };
}

async function askAdvisor(client, messageText) {
  let res;
  try {
    res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: betaZodOutputFormat(AdviceSchema) },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: messageText }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: 'The API key was not accepted.' };
    if (e instanceof Anthropic.APIConnectionError) return { ok: false, message: 'Could not reach the Claude API. Check the internet connection.' };
    if (e instanceof Anthropic.APIError) return { ok: false, message: `Claude API error ${e.status}: ${e.error?.error?.message || e.message}` };
    return { ok: false, message: `Something went wrong asking Claude: ${e && e.message ? e.message : e}` };
  }
  if (res.stop_reason === 'refusal') return { ok: false, message: 'Claude declined to answer this one.' };
  if (!res.parsed_output) return { ok: false, message: 'The answer could not be read. Try again.' };
  const input = res.usage?.input_tokens || 0, output = res.usage?.output_tokens || 0;
  return { ok: true, advice: res.parsed_output, usage: { input, output }, costUsd: Math.round((input * PRICE_IN + output * PRICE_OUT) * 1e4) / 1e4 };
}

const MOVES = new Set(['move_above', 'move_below']);
function validateAdvice(advice, activeIds) {
  const ids = new Set(activeIds);
  const suggestions = advice.suggestions.filter((s) => ids.has(s.mod) && (!MOVES.has(s.action) || (ids.has(s.target) && s.target !== s.mod)));
  return { advice: { ...advice, suggestions }, hidden: advice.suggestions.length - suggestions.length };
}

module.exports = { estimateCost, MODEL, SYSTEM_PROMPT, AdviceSchema, buildMessage, askAdvisor, validateAdvice, PRICE_IN, PRICE_OUT };
