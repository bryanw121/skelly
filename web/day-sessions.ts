// The Sports tab's sessions on a day (moved out of web/app.js, #191): which ones are on, how sure we
// are of each, what its row and sheet say, and the whole day's list. Pure (the clock, the filters and
// the distance come in): test/day-sessions.test.mjs. day-list.ts draws it, and the chart, the map,
// the 📅 counts and the level counts read the same sessions, so they never disagree.
import type { CalItem } from './cal-sheet.ts';
import type { SessionsListProps, SessionView } from './components/SessionsList';
import type { ViewState } from './view-state.ts';
import { onDate } from '../lib/date-exceptions.js';
import { addDays, DAYS, daysBetween, dowOf, fmtDate } from './dates.ts';
import { fmtMiles } from './distance.ts';
import { signupOf } from './out-links.ts';
import { matchesText, sessionText } from './search.js';
import { byOf, SPORTS, sportOf, tabOf, tabsOf } from './sports.ts';
import { fmtT, hasEnded, hhmm, isLive } from './times.ts';
import { inWindow, windowNote } from './when.js';

type Window = { from: number; to: number };
/** A session as data/regions/<id>/schedule.json lists it: on one `date`, or weekly on `days`. */
export type FeedSession = {
  id: string; title: string; sport?: string; surface?: string; type?: string; level?: string; price?: string; rink?: string; note?: string;
  venue: string; venueId?: string; city?: string; date?: string | null; days?: string[]; start?: string | null; end?: string | null;
  source?: string; sourceId: string; sourceUrl?: string; priceSource?: string; fieldSources?: { spotsLeft?: string }; alsoOn?: { sourceId: string; source: string; signup?: { url?: string } }[];
  signup?: { url?: string | null; label?: string; dropIn?: boolean } | null;
  verifiedAt?: string; validUntil?: string; startsOn?: string; exceptions?: Record<string, { start: string; end: string } | null>; canceled?: boolean; checkFailed?: boolean; sourceChanged?: boolean; scheduleBasis?: string;
  status?: string; previousStart?: string; full?: boolean; waitlist?: number; spotsLeft?: number; capacity?: number;
};
export type Freshness = { k: string; l: string };
/** A session on the day it is listed under, with how fresh its listing is. */
export type OnDay = FeedSession & { on: string; f: Freshness };
type Schedule = { sessions?: FeedSession[]; sources?: { id: string; name?: string }[]; venues?: { id: string; name: string; address?: string }[] };

/** How sure we are of a listing on a day: the season, then what its source says, then how long ago it was checked. */
export function freshness(x: FeedSession, iso: string, today: string): Freshness {
  if (x.validUntil && iso > x.validUntil) return { k: 'expired', l: 'Season ended' };
  if (x.startsOn && iso < x.startsOn) return { k: 'unverified', l: `Starts ${fmtDate(x.startsOn)}` };
  if (x.canceled) return { k: 'canceled', l: 'Canceled' };
  if (!x.verifiedAt || !x.start) return { k: 'unverified', l: 'Unconfirmed' };
  if (x.checkFailed) return { k: 'recheck', l: "Couldn't recheck" };
  if (x.sourceChanged) return { k: 'changed', l: 'Source changed' };
  const age = Math.max(0, daysBetween(x.verifiedAt, today)), k = age <= 7 ? 'fresh' : age <= 21 ? 'aging' : 'stale';
  const ago = age === 0 ? 'today' : `${age}d ago`;
  if (x.scheduleBasis === 'directory_listing') return { k, l: `Listed ${ago}` };
  if (k === 'stale') return { k, l: `Stale · ${age}d` };
  return { k, l: k === 'fresh' && x.scheduleBasis === 'published_recurring_hours' ? `Hours checked ${ago}` : `Verified ${ago}` };
}
/** Left out of the day unless "Show ended, canceled or unconfirmed" is on. */
const LEFT_OUT = ['expired', 'unverified', 'canceled'];

export type DaySessionsCtx = {
  st: Pick<ViewState, 'sport' | 'tab' | 'section' | 'showAll' | 'di'>;
  schedule: () => Schedule | null;
  /** The city's name without its state ("Austin"), or '' before it's known. */
  cityName: () => string;
  week: () => string[];
  now: () => { iso: string; minutes: number };
  tz: () => string;
  /** The time window and the search in force (web/view-state.ts). */
  win: () => Window | null;
  query: () => string;
  milesTo: (venueId?: string) => number | null;
  calendar: (key: string, item: CalItem, opener: Element) => void;
  save: (x: OnDay, day: string) => void;
  isSaved: (key: string) => boolean;
};
type DayList = Extract<SessionsListProps, { status: 'list' }>;
/** Show a filter's sessions, or every one whatever the court type or level, or the time and the words searched. */
type Which = { ignoreTab?: boolean; ignoreWindow?: boolean };

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** By start, then id: two that start together are in one order, whether they came from /v1 or the file. */
const byStart = (a: FeedSession, b: FeedSession) => (a.start || '99').localeCompare(b.start || '99') || a.id.localeCompare(b.id);

export function createDaySessions(ctx: DaySessionsCtx) {
  const st = ctx.st;
  const hidden = (x: OnDay) => !st.showAll && LEFT_OUT.includes(x.f.k);
  const matchTab = (x: FeedSession) => {
    const sport = sportOf(x), { by, filter } = SPORTS[sport];
    if (st.tab === 'all' || !tabsOf(sport)[st.tab]) return true;
    return filter ? filter.match(x, st.tab) : !by || x[by] === st.tab;
  };
  /** Every session of this sport on a day that fits the filters, the ones left out of the list too. */
  function all(iso: string, { ignoreTab = false, ignoreWindow = false }: Which = {}): OnDay[] {
    const dn = DAYS[dowOf(iso)], win = ignoreWindow ? null : ctx.win(), q = ignoreWindow || st.section === 'events' ? '' : ctx.query();
    return (ctx.schedule()?.sessions || []).flatMap((x) => onDate(x, iso) ?? [])
      .filter((x) => sportOf(x) === st.sport && (ignoreTab || matchTab(x)) && (x.date ? x.date === iso : (x.days || []).includes(dn)) && inWindow(x.start, x.end, win) && (!q || matchesText(sessionText(x, [tabOf(x).label] as never[]), q)))
      .map((x) => ({ ...x, on: iso, f: freshness(x, iso, ctx.now().iso) })).sort(byStart);
  }
  /** The sessions a day shows. */
  const on = (iso: string, which?: Which) => all(iso, which).filter((x) => !hidden(x));

  const dayOf = (x: FeedSession & { on?: string }) => x.date || x.on || ctx.week()[st.di];
  /** A session on its day, in the calendar and in Saved. */
  const key = (x: OnDay) => `s:${x.id}:${dayOf(x)}`;
  /** Opens Add to calendar for a session on its day; null once it's off. */
  const calendar = (x: OnDay) => (x.f.k === 'expired' || x.f.k === 'canceled' ? null : (from: Element) => ctx.calendar(key(x), {
    title: x.title, date: dayOf(x), start: x.start ?? undefined, end: x.end ?? undefined, tz: ctx.tz(), location: [x.venue, x.city].filter(Boolean).join(', '),
    url: x.signup?.url || x.sourceUrl || '', details: [x.level, x.price].filter(Boolean).join(' · ') }, from));
  /** ♡ for a session on its day, and whether it's on; null when it can't be put in a calendar either. */
  const heart = (x: OnDay): Pick<SessionView, 'save' | 'saved'> => (calendar(x) ? { save: () => ctx.save(x, dayOf(x)), saved: ctx.isSaved(key(x)) } : { save: null, saved: false });
  /** A venue's name and address for the Location block, or null without an address. */
  const placeOf = (venueId?: string) => { const v = ctx.schedule()?.venues?.find((x) => x.id === venueId); return v?.address ? { name: v.name, address: v.address } : null; };
  const sourceName = (id: string) => ctx.schedule()?.sources?.find((s) => s.id === id)?.name ?? (id === 'manual' ? 'hand-checked' : id);
  /** Where a session's listing came from: its source, its price's, and the other sources that list it (merged into this one). */
  const sourceLinks = (x: FeedSession): SessionView['links'] => [{ label: 'Source', url: x.source ?? '' }, { label: 'Price source', url: /^https?:\/\//.test(x.priceSource ?? '') ? x.priceSource! : '' },
    ...(x.alsoOn || []).map((a) => ({ label: `Also on ${sourceName(a.sourceId)}`, url: a.signup?.url || a.source, also: true }))].filter((l) => l.url);
  /** How full it is comes only from what the source says (#21): full / waitlist, spots left of the cap, or the cap. */
  function capacityOf(x: FeedSession): SessionView['capacity'] {
    const title = `from ${sourceName(x.fieldSources?.spotsLeft ?? x.sourceId)} at the last check`;
    if (x.full) return { cls: 'cap full', text: `· Full${x.waitlist ? ` · ${x.waitlist} on waitlist` : ''}`, title };
    if (!x.capacity) return null;
    return { cls: 'cap', text: Number.isFinite(x.spotsLeft) ? `· ${x.spotsLeft} of ${x.capacity} spots left` : `· up to ${x.capacity}`, title };
  }
  /** Where a rescheduled session was ("Fri, Nov 20, 7pm", lib/consolidate.js), or null. */
  function movedFrom(x: FeedSession) {
    if (x.status !== 'rescheduled' || !x.previousStart) return null;
    const [d, t] = x.previousStart.split(' ');
    return d === x.date ? fmtT(t) : `${fmtDate(d)}, ${fmtT(t)}`;
  }

  /**
   * What the day list says about one session (components/SessionsList.tsx draws it). A source that
   * failed keeps its last good sessions (#46): the card says so, with when it was last confirmed and a
   * link to the source.
   */
  function view(x: OnDay): SessionView {
    const now = ctx.now(), isToday = x.on === now.iso, mi = ctx.milesTo(x.venueId), tab = tabOf(x), k = x.f.k;
    const live = isToday && isLive(x, now.minutes) && k !== 'canceled', add = calendar(x);
    return {
      key: `${x.id}|${x.date || x.on}`,
      dim: LEFT_OUT.includes(k), unsure: k === 'recheck', past: isToday && hasEnded(x, now.minutes),
      start: fmtT(x.start), end: x.end ? `to ${fmtT(x.end)}` : '',
      title: x.title, query: ctx.query(),
      pill: live ? { cls: 'fresh', label: x.scheduleBasis ? 'Scheduled now' : 'Happening now' } : { cls: k, label: x.f.l },
      venue: x.venue, surface: { label: tab.label, color: tab.c ?? '' },
      chips: byOf(x) === 'surface' ? [x.type ?? ''] : x.surface && x.surface !== 'indoor' ? [cap(x.surface)] : [],
      extras: [x.rink, x.level, x.price ? `· ${x.price}` : ''].filter((t): t is string => !!t),
      capacity: capacityOf(x),
      recheck: k === 'recheck' ? { last: x.verifiedAt === now.iso ? 'earlier today' : fmtDate(x.verifiedAt!), source: x.source || null } : null,
      moved: movedFrom(x), fit: windowNote(x.start, x.end, ctx.win()) || '',
      signup: signupOf(x), calendar: add, ...heart(x),
      note: x.note ?? '', links: sourceLinks(x), city: x.city ?? '', miles: mi != null ? fmtMiles(mi) : '', mi, price: x.price ?? '', live, place: placeOf(x.venueId),
    };
  }

  /** Nothing to show: what isn't on, how many are hidden, and where to look instead. */
  function emptyDay(isToday: boolean, hiddenN: number): DayList['empty'] {
    const sp = SPORTS[st.sport], tab = st.tab === 'all' ? null : tabsOf(st.sport)[st.tab], city = ctx.cityName();
    const hint = !sp.courts ? sp.empty ?? ''
      : st.tab === 'grass' ? `Grass has no scheduled play${city ? ` in ${city}` : ''}. Choose Court booking to find public courts.` : 'Choose Court booking to see rental availability and free public courts.';
    return { lead: `No confirmed ${tab ? `${tab.label.toLowerCase()} ` : ''}${sp.noun}${isToday ? ' today' : ''}.`, hidden: hiddenN ? `${hiddenN} ended, canceled or unconfirmed hidden. ` : '', hint };
  }
  /**
   * A day's list. Today, sessions that have ended fold into one line at the top, so the first thing on
   * a phone is what's on now and next; the "Now" heading sits above them. Other days list in time order.
   */
  function list(iso: string): Omit<DayList, 'headsUp' | 'act'> {
    const now = ctx.now(), isToday = iso === now.iso;
    const every = all(iso), shown = every.filter((x) => !hidden(x)), hiddenN = every.length - shown.length;
    const rows = shown.map(view), earlier = rows.filter((x) => x.past), rest = rows.filter((x) => !x.past);
    return {
      status: 'list', sport: st.sport, day: fmtDate(iso), earlier, rest,
      now: isToday && rest.length ? `Now · ${fmtT(hhmm(now.minutes))}` : null,
      nothingElse: isToday && !rest.length && earlier.length > 0,
      empty: shown.length ? null : emptyDay(isToday, hiddenN),
      hiddenNote: shown.length && hiddenN ? `${hiddenN} ended, canceled or unconfirmed session${hiddenN > 1 ? 's' : ''} hidden.` : '',
    };
  }
  return { all, on, calendar, heart, placeOf, view, list };
}
export type DaySessions = ReturnType<typeof createDaySessions>;

/** "Today · Friday, Nov 20": a day's heading. */
export const dayHeading = (iso: string, today: string) => (iso === today ? 'Today · ' : iso === addDays(today, 1) ? 'Tomorrow · ' : '') + fmtDate(iso, { weekday: 'long', month: 'short', day: 'numeric' });
