// The weekly load-time check (#258): which tabs' first screen is slower than the budget on
// people's phones (p90 over LOAD_BUDGET_MS, with enough loads to mean something). Pure, so the
// rule is tested in node; scripts/speed-check.mjs reads the numbers and writes the report.
import { LOAD_BUDGET_MS } from './usage-stats.js';

export const MIN_LOADS = 20; // fewer loads than this in a week: too few to judge

/** The rows (from usageStats().speed) over budget, slowest first. */
export const overBudget = (rows, budget = LOAD_BUDGET_MS) => (rows ?? [])
  .filter((r) => r.device_type === 'Phone' && r.loads >= MIN_LOADS && r.p90 > budget)
  .sort((a, b) => b.p90 - a.p90);

/** The report as Markdown: every tab and device, then what is over. */
export function speedReport(rows, budget = LOAD_BUDGET_MS) {
  const s = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);
  const lines = [`Time to first screen over the last 7 days (budget: slowest 10% on phones under ${s(budget)}).`, '',
    '| Tab | Device | Loads | Typical | Slowest 10% | Data file |', '|---|---|---:|---:|---:|---:|',
    ...(rows ?? []).map((r) => `| ${r.tab} | ${r.device_type} | ${r.loads} | ${s(r.p50)} | ${s(r.p90)} | ${s(r.data_p50)} |`)];
  const over = overBudget(rows, budget);
  lines.push('', over.length ? `**Over budget:** ${over.map((r) => `${r.tab} (${s(r.p90)})`).join(', ')}. Plan and steps: #258.` : 'Every tab is within budget.');
  return { markdown: lines.join('\n'), over };
}
