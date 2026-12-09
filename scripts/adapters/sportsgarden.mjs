// The Sports Garden (Coppell): daily first-come sand open play on its North and South sides,
// read from its open-play page ("North Side Hours: Mon: 3 PM – Midnight ...", "South Side Hours
// (Mon–Fri only): 6 PM – Midnight", "$5 before 5 PM and $10 after"). Weekly sessions; when the
// hours text changes the sessions follow, and if it disappears the source fails (kept last good).
import { get } from '../../lib/http.js';
import { to24 } from '../../lib/time.js';
import { contentHash } from '../../lib/health.js';

export const id = 'sportsgarden';
export const needsBrowser = false;
export const PAGE = 'https://sportsgardendfw.com/open-play/';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ENT = { '#8212': '—', '#8211': '–', '#160': ' ', nbsp: ' ', amp: '&', mdash: '—', ndash: '–' };
const text = (html) => String(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? m).replace(/\s+/g, ' ');
const clock = (s) => (/midnight/i.test(s) ? '24:00' : to24(s.replace(/\s+/g, ' ').trim()));
const CLOCK = '(\\d{1,2}(?::\\d{2})?\\s*[AP]M|Midnight)';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** "End of November" in year y → its date ("End" is the month's last day, anything else its first). */
const edge = (when, month, y) => (/end/i.test(when) ? iso(y, month + 1, 0) : iso(y, month, 1));

/**
 * "CLOSED End of November - End of February" after a side's hours → the season its sessions keep
 * around the closure nearest today: closed now → they start the day after it ends; a closure still
 * ahead → they end the day before it starts (#388: the South Side kept showing all winter).
 */
export function closureSeason(after, today) {
  const m = after.match(/^\s*CLOSED\s+(?:from\s+)?(?:(End|Start|Beginning|Mid(?:dle)?)\s+of\s+)?([A-Z][a-z]+)\s*[–—-]\s*(?:(End|Start|Beginning|Mid(?:dle)?)\s+of\s+)?([A-Z][a-z]+)/i);
  if (!m) return null;
  const a = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), b = MONTHS.indexOf(m[4].slice(0, 3).toLowerCase());
  if (a < 0 || b < 0) return null;
  const y = +today.slice(0, 4);
  for (const start of [y - 1, y]) {
    const from = edge(m[1] ?? 'start', a, start), until = edge(m[3] ?? 'end', b, b < a ? start + 1 : start);
    if (today < from) return { validUntil: addDays(from, -1), closed: `${m[0].trim().replace(/^CLOSED\s+/i, '')}` };
    if (today <= until) return { startsOn: addDays(until, 1), closed: `${m[0].trim().replace(/^CLOSED\s+/i, '')}` };
  }
  return null;
}

const chicagoToday = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(now);

export function parse(html, url = PAGE, now = new Date()) {
  const t = text(html);
  const price = t.match(/\$(\d+)\s*before\s*(\d{1,2})\s*PM\s*and\s*\$(\d+)\s*after/i);
  const out = [];
  const add = (side, days, start, end) => {
    // Hours past midnight end at midnight here (the schedule's day ends at 24:00).
    const s = clock(start), e = clock(end);
    if (!s || !e) return;
    const endAt = e < s ? '24:00' : e;
    const key = `${side}-${s}-${endAt}`;
    const same = out.find((x) => x._key === key);
    if (same) { same.days.push(...days); return; }
    out.push({
      _key: key, id: `sportsgarden-${side.toLowerCase()}-${s.replace(':', '')}-${endAt.replace(':', '')}`, days: [...days], start: s, end: endAt,
      title: `Sand open play (${side} Side)`, venue: 'The Sports Garden', city: 'Coppell', surface: 'sand', type: 'Open play',
      level: 'All levels', price: price ? `$${price[1]} before ${price[2]} PM · $${price[3]} after` : null,
      note: 'First come, first served; courts not guaranteed. Check the court calendar before you go.',
      signup: { url, label: 'Drop in · court calendar', dropIn: true }, source: url,
    });
  };
  const north = t.match(/North Side Hours:\s*(.+?)(?:South Side Hours|Court availability)/i)?.[1] ?? '';
  for (const m of north.matchAll(new RegExp(`\\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*:\\s*${CLOCK}\\s*[–—-]\\s*${CLOCK}`, 'gi'))) {
    add('North', [DAYS.find((d) => d.toLowerCase() === m[1].slice(0, 3).toLowerCase())], m[2], m[3]);
  }
  const south = t.match(new RegExp(`South Side Hours\\s*\\((Mon|Sun)[a-z]*\\s*[–—-]\\s*(Fri|Sat|Sun)[a-z]*\\s*only\\)\\s*:\\s*${CLOCK}\\s*[–—-]\\s*${CLOCK}`, 'i'));
  if (south) {
    const i = DAYS.findIndex((d) => d.toLowerCase() === south[1].slice(0, 3).toLowerCase());
    const j = DAYS.findIndex((d) => d.toLowerCase() === south[2].slice(0, 3).toLowerCase());
    add('South', DAYS.slice(i, j + 1), south[3], south[4]);
    const season = closureSeason(t.slice(south.index + south[0].length), chicagoToday(now));
    const s = out.at(-1);
    if (season && s?.title.includes('South')) {
      if (season.startsOn) s.startsOn = season.startsOn;
      if (season.validUntil) s.validUntil = season.validUntil;
      s.note = `Closed ${season.closed.replace(/\s*[–—-]\s*/, ' to ').replace(/\b(End|Start|Beginning|Mid(?:dle)?)\b/g, (w) => w.toLowerCase())}. ${s.note}`;
    }
  }
  if (!out.length) throw new Error('Sports Garden open-play hours not found — page may have changed');
  return out.map(({ _key, ...s }) => s);
}

export const watchedText = (html) => (text(html).match(/Open Play is available[\s\S]*?Court availability/i)?.[0] ?? '');

export async function scrape({ fetch }) {
  const res = await get(PAGE, { fetch });
  if (!res.ok) throw new Error(`${PAGE}: HTTP ${res.status}`);
  return { sessions: parse(res.text), contentHash: contentHash(watchedText(res.text)) };
}

export async function check({ now = new Date() } = {}) {
  return { status: 'unknown', checkedAt: now.toISOString() };
}
