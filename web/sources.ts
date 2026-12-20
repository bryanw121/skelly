// The sources page: for one city, every source Skelly reads, grouped by sport (open play), then
// events, court bookings, and leagues & tournaments, each with a link to the source, what kind of
// source it is, what it gives, and whether it's working. What it reads: web/sources-data.ts.
import { today } from '../lib/time.js';
import { dataBase, pagesBase } from './pages.js';
import { loadSources, type CitySources, type Lists, type SourceRow } from './sources-data.ts';
import { siteV1 } from './v1.ts';

const SPORTS: Record<string, [label: string, what: string]> = { volleyball: ['Volleyball', 'open play'], pickleball: ['Pickleball', 'open play'], ice_skating: ['Ice skating', 'public skate'] };
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "40 min ago" style, from an ISO time. */
export function ago(iso: string | null | undefined, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso ?? '')) / 60000);
  if (!Number.isFinite(m)) return 'not checked yet';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
const day = (iso: string, tz: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz });

/** What a source gives in a city, in words: "10 sessions this week · 4 weekly time slots", "2 leagues open for sign-up". */
export function gives(lists: Lists, city = '') {
  if ('events' in lists) return lists.events ? `${plural(lists.events, 'event')} in ${city}` : 'None posted right now';
  if ('sessions' in lists) return [lists.sessions && `${plural(lists.sessions, 'session')} this week`, lists.weekly && plural(lists.weekly, 'weekly time slot')].filter(Boolean).join(' · ') || 'None posted right now';
  const parts = [lists.leagues && plural(lists.leagues, 'league'), lists.tournaments && plural(lists.tournaments, 'tournament')].filter(Boolean).join(' · ');
  return parts ? `${parts} ${lists.statewide ? 'across the state' : 'open for sign-up'}` : 'None open for sign-up right now';
}

/** A line of the page: `n` is how much it gives, for the order. */
type Line = Pick<SourceRow, 'id' | 'checkedAt' | 'failingSince' | 'failedAt' | 'error' | 'kept' | 'count' | 'kind' | 'site' | 'links'> & { name: string; ok: boolean; n: number; what: string };
/** Working sources first, the ones giving the most first; broken ones last. */
const byPriority = (a: Line, b: Line) => (Number(b.ok) - Number(a.ok)) || (b.n - a.n) || a.name.localeCompare(b.name);

/** A source's status line. */
function status(s: Line, tz: string, now: number) {
  if (s.ok) return `<span class="status">Working · checked ${esc(ago(s.checkedAt, now))}</span>`;
  const since = s.failingSince ?? s.failedAt ?? s.checkedAt;
  const why = String(s.error ?? '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
  const kept = s.kept || s.count ? ` · showing ${plural(s.kept ?? s.count ?? 0, 'listing')} from its last good check` : '';
  return `<span class="status">Not working${since ? ` since ${esc(day(since, tz))}` : ''}${why ? ` · ${esc(why)}` : ''}${esc(kept)}</span>`;
}

/**
 * One source: by default a single line (status dot, name, what it gives; a broken source says so in
 * red); its kind, its groups or clubs and its full status show with "See details".
 */
function row(s: Line, tz: string, now: number) {
  // A source that reads several groups or clubs links each of them (in its details), not its name.
  const several = (s.links ?? []).length > 1;
  const name = s.site && !several ? `<a href="${esc(s.site)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : `<span class="name">${esc(s.name)}</span>`;
  const links = several || (s.links?.length === 1 && !s.site)
    ? `<span class="links">${s.links!.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)}</a>`).join(' · ')}</span>` : '';
  const label = s.ok ? 'Working' : 'Not working';
  return `<div class="src${s.ok ? '' : ' bad'}" data-source="${esc(s.id)}"><span class="dot" role="img" aria-label="${label}" title="${label}"></span>${name}<span class="count">${esc(s.ok ? s.what : 'Not working')}</span><div class="more"><span class="kind">${esc(s.kind ?? '')}${s.ok ? '' : ` · ${esc(s.what)}`}</span>${links}${status(s, tz, now)}</div></div>`;
}

/** An events source's line: one that answered with nothing three times running counts as broken. */
function eventsLine(s: SourceRow, line: Line): Line {
  const empty = !!s.ok && !s.count && (s.emptyRuns ?? 0) >= 3;
  const skipped = s.skipped?.length ? `Skipped: ${s.skipped.map((h) => `@${h}`).join(', ')}` : '';
  return {
    ...line, ok: line.ok && !empty, error: !s.ok ? s.error : empty ? `empty ${s.emptyRuns} consecutive runs` : undefined,
    kind: [s.id === 'instagram' ? 'Instagram organizers' : s.id === 'weekly-markets' ? 'OpenStreetMap markets' : 'Events listing page', skipped].filter(Boolean).join(' · '),
  };
}

/** Court bookings: the live calendars, then the venues that only have booking or OpenPlay links. */
function courtLines({ calendars, courtsAt, errors, venues, venuesAt }: CitySources, today: string): Line[] {
  const lines: Line[] = [], live = new Set<string>();
  for (const cal of calendars) for (const f of cal.facilities) {
    if (f.venueId) live.add(f.venueId);
    const failed = cal.stale || errors.some((e) => e.venue === cal.id); // its last good copy is shown
    lines.push({
      id: `court-${f.id}`, name: f.name ?? cal.id, site: cal.calendar, ok: !failed, checkedAt: courtsAt ?? undefined, error: errors.find((e) => e.venue === cal.id)?.message,
      kind: `${SPORTS[cal.sport ?? 'volleyball']?.[0] ?? cal.sport} · live court calendar`, n: failed ? 0 : f.courts.length + 100, what: `${plural(f.courts.length, 'court')} · live booking`,
    });
  }
  for (const v of venues) {
    const { bookingLink: book, calendarLink: play } = v;
    if (!(book?.url || play?.url) || live.has(v.id)) continue;
    const links = [...(book?.url ? [{ name: 'Book court', url: book.url }] : []), ...(play?.url ? [{ name: 'Open play', url: play.url }] : [])];
    const expired = [book?.reviewBy, play?.reviewBy].some((d) => d && d < today);
    lines.push({
      id: `venue-link-${v.id}`, name: v.name ?? v.id, site: links.length === 1 ? links[0].url : undefined, links, ok: !expired, checkedAt: venuesAt ?? undefined,
      error: expired ? 'review date expired' : undefined, kind: `${SPORTS[book?.sport ?? play?.sport ?? '']?.[0] ?? 'Sports'} · venue links`,
      n: links.length, what: [book?.url && 'Booking link', play?.url && 'OpenPlay link'].filter(Boolean).join(' · '),
    });
  }
  return lines;
}

export function render(city: CitySources, { sport, now = Date.now() }: { sport: string; now?: number }) {
  const { region, sources } = city, tz = region.timezone;
  const section = (id: string, title: string, lines: Line[], one = 'source') => (lines.length
    ? `<section class="src-group" data-sport="${esc(id)}"><h3>${esc(title)} <span class="n">${esc(plural(lines.length, one))}</span></h3>${lines.sort(byPriority).map((s) => row(s, tz, now)).join('')}</section>` : '');
  const line = (s: SourceRow): Line => ({ ...s, ok: !!s.ok, name: s.name ?? s.id, what: gives(s.lists, region.name.split(',')[0]),
    n: 'statewide' in s.lists ? 0 : Object.values(s.lists).reduce<number>((a, n) => a + Number(n), 0) });
  const of = (feeds: SourceRow['feeds']) => sources.filter((s) => s.feeds === feeds);
  const open = of('sessions'), order = Object.keys(SPORTS), sportOf = (s: SourceRow) => s.sport ?? 'volleyball';
  const sports = [...new Set(open.map(sportOf))].sort((a, b) => (a === sport ? -1 : b === sport ? 1 : order.indexOf(a) - order.indexOf(b)));
  return [
    ...sports.map((sp) => section(sp, (SPORTS[sp] ?? [sp, 'open play']).join(' · '), open.filter((s) => sportOf(s) === sp).map(line))),
    section('events', 'Events', of('events').map((s) => eventsLine(s, line(s)))),
    section('courts', 'Court bookings & OpenPlay links', courtLines(city, today(new Date(now), tz)), 'venue'),
    section('programs', 'Leagues & tournaments', of('programs').map(line)),
  ].join('') || '<p class="src-lede">No sources for this city yet.</p>';
}

/** "See details" shows every source's kind, groups and status; "Hide details" puts them away. */
function details() {
  const btn = $('details');
  btn.addEventListener('click', () => {
    const open = document.body.classList.toggle('src-details');
    btn.textContent = open ? 'Hide details' : 'See details';
    btn.setAttribute('aria-expanded', String(open));
  });
}

/** A published file, from where this page's are (web/pages.js). */
let base: Promise<string> | undefined;
async function getJson(path: string): Promise<unknown> {
  const url = (await (base ??= pagesBase().then((p) => dataBase(p)))) + path;
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function main() {
  details();
  const params = new URLSearchParams(location.search);
  const sport = SPORTS[params.get('sport') ?? ''] ? params.get('sport')! : 'volleyball';
  try {
    const city = await loadSources({ v1: siteV1(), getJson }, params.get('region')), { regions, region } = city;
    $('city').innerHTML = regions.map((r) => `<option value="${esc(r.id)}"${r.id === region.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('');
    $('city').addEventListener('change', (e) => { const u = new URL(location.href); u.searchParams.set('region', (e.target as HTMLSelectElement).value); location.href = u.href; });
    const back = new URL('./', location.href);
    if (regions.length > 1) back.searchParams.set('region', region.id);
    if (sport !== 'volleyball') back.searchParams.set('sport', sport);
    ($('back') as HTMLAnchorElement).href = back.href;
    ($('suggest') as HTMLAnchorElement).href = `https://github.com/bryanw121/skelly/issues/new?title=${encodeURIComponent(`Source suggestion (${region.name}): `)}&body=${encodeURIComponent('Where it is posted (a link):\n\nWhat it lists (open play, leagues, tournaments):\n')}`;
    document.title = `Skelly · Sources · ${region.name}`;
    $('groups').innerHTML = render(city, { sport });
    $('details').hidden = false;
  } catch (e) {
    $('groups').innerHTML = `<div class="error">Couldn't load the sources right now (${esc((e as Error).message)}).</div>`;
  }
}
if (typeof document !== 'undefined' && document.getElementById('groups')) main();
