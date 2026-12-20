// The gate budget alert (Dec 5 2026; scripts/gate-budget.mjs, .github/workflows/gate-budget.yml).
// lib/gate.js turns free callers away for the day once BUDGET is spent, which keeps Neon's free
// plan from running out mid-month. That is a safety net, so it also has to say when it is close:
// this judges the day and the month at half, so the owner hears before anyone is turned away.
import { BUDGET, AWAKE_SLOT_MINUTES } from './gate.js';

export const ALERT_AT = 0.5;
const DAYS_IN_MONTH = 30;
/** The month the daily budget adds up to: ~3 GB read and ~240 awake hours (60 CU-hours at 0.25 CU). */
export const MONTH_BUDGET = {
  bytes: BUDGET.bytes * DAYS_IN_MONTH,
  awakeHours: (BUDGET.awakeSlots * AWAKE_SLOT_MINUTES / 60) * DAYS_IN_MONTH,
};

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const hours = (slots) => (slots * AWAKE_SLOT_MINUTES) / 60;

/**
 * days: [{ day, calls, bytes, awake }] for the days to check, the last one still running (yesterday
 * and today); month: { bytes, awake } so far this month. A finished day is a problem only when it went
 * over, so callers were turned away: at half it can't run out any more, and would fail every run of the
 * day after (Dec 20 2026). Returns { problems: [string], rows: [table rows] }.
 */
export function judgeBudget({ days, month }, at = ALERT_AT) {
  const problems = [];
  const rows = [];
  for (const [i, d] of days.entries()) {
    const finished = i < days.length - 1;
    const parts = [
      ['calls', d.calls, BUDGET.calls, String],
      ['bytes read', d.bytes, BUDGET.bytes, mb],
      ['awake (h)', hours(d.awake), hours(BUDGET.awakeSlots), (n) => n.toFixed(1)],
    ];
    for (const [name, used, limit, fmt] of parts) {
      const share = used / limit;
      rows.push({ period: d.day, what: name, used: fmt(used), budget: fmt(limit), share: `${Math.round(share * 100)}%` });
      if (finished ? share > 1 : share >= at) problems.push(`${d.day}: ${name} at ${Math.round(share * 100)}% of the day's budget (${fmt(used)} of ${fmt(limit)})${share > 1 ? `; free callers ${finished ? 'were' : 'are being'} turned away` : ''}`);
    }
  }
  const monthParts = [
    ['bytes read', month.bytes, MONTH_BUDGET.bytes, mb],
    ['awake (h)', hours(month.awake), MONTH_BUDGET.awakeHours, (n) => n.toFixed(1)],
  ];
  for (const [name, used, limit, fmt] of monthParts) {
    const share = used / limit;
    rows.push({ period: 'this month', what: name, used: fmt(used), budget: fmt(limit), share: `${Math.round(share * 100)}%` });
    if (share >= at) problems.push(`this month: ${name} at ${Math.round(share * 100)}% (${fmt(used)} of ${fmt(limit)}); Neon's free plan stops the database if the month runs out`);
  }
  return { problems, rows };
}

/** Read today, yesterday and the month so far (UTC). `db` has query(text, params) (lib/db.js). */
export async function readBudget(db, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const month = `${today.slice(0, 7)}-01`;
  const usage = await db.query(`select day::text as day, subject, calls from api_usage_daily
    where day >= $1::text::date - 1 and subject in ('system:calls', 'system:bytes')`, [month]);
  const awake = await db.query('select day::text as day, count(*)::int as n from gate_awake where day >= $1::text::date - 1 group by 1', [month]);
  const of = (day, subject) => Number(usage.find((u) => u.day === day && u.subject === subject)?.calls ?? 0);
  const slots = (day) => Number(awake.find((a) => a.day === day)?.n ?? 0);
  const days = [yesterday, today].map((day) => ({ day, calls: of(day, 'system:calls'), bytes: of(day, 'system:bytes'), awake: slots(day) }));
  const inMonth = (d) => d >= month;
  return {
    days,
    month: {
      bytes: usage.filter((u) => inMonth(u.day) && u.subject === 'system:bytes').reduce((s, u) => s + Number(u.calls), 0),
      awake: awake.filter((a) => inMonth(a.day)).reduce((s, a) => s + Number(a.n), 0),
    },
  };
}
