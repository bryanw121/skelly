// Leagues and tournaments open for sign-up (data/programs.json, twice a day; moved out of web/app.js,
// #191): which ones a city lists, what each card says, its sections and the day's heads-up. A card
// says only what the organizer's own page says; sign-up happens there. Pure (the clock and the city
// come in): test/programs-tab.test.mjs. program-list.ts draws it.
import type { ProgramSection, ProgramView } from './components/ProgramsList';
import type { ViewState } from './view-state.ts';
import type { Program, ProgramsFeed, Region } from './types';
import { daysBetween, fmtDate } from './dates.ts';

export type ProgramKind = Program['kind'];
export type ProgramsCtx = {
  st: Pick<ViewState, 'sport'>;
  feed: () => ProgramsFeed | null;
  region: () => Region | null;
  today: () => string;
  /** "12 min ago". */
  ago: (iso: string) => string;
};

/**
 * Whether it can still be signed up for, or is still on: the rule the feed is built with
 * (lib/programs/feed.js `current`), applied again because the last build may be from yesterday.
 */
export const stillListed = (p: Pick<Program, 'ends_on' | 'registration_deadline'>, today: string) => !(p.ends_on && p.ends_on < today) && !(p.registration_deadline && p.registration_deadline < today);

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const words = (xs: (string | null | false | undefined)[], by = ' · ') => xs.filter(Boolean).join(by);
const safe = (url: string | null) => (/^https:\/\//.test(url ?? '') ? url : null);
const byStart = (a: Program, b: Program) => (a.starts_on || '9999').localeCompare(b.starts_on || '9999');
const range = (a: string, b: string | null) => (b && b !== a ? `${fmtDate(a)} – ${fmtDate(b)}` : fmtDate(a));
const isOff = (p: Program) => p.status === 'closed' || p.status === 'full';
/** The region's state code, from its name ("Austin, TX"). */
const stateOf = (r: Region | null) => r?.name.match(/,\s*([A-Z]{2})$/)?.[1] ?? null;

export function createPrograms(ctx: ProgramsCtx) {
  const here = (p: Program) => { const r = ctx.region(); return !r || p.region === r.id; };
  /**
   * This sport's leagues or tournaments here. Tournaments also take the ones in no covered city but
   * in the region's state (NAGVA's), which people travel for; they are listed after the region's own.
   */
  function list(kind: ProgramKind): Program[] {
    const st = stateOf(ctx.region()), today = ctx.today();
    return (ctx.feed()?.programs ?? []).filter((p) => p.sport === ctx.st.sport && p.kind === kind && stillListed(p, today)
      && (here(p) || (kind === 'tournament' && !p.region && !!st && p.state === st)));
  }
  /** A price stands through `price_changes_on`; after that day, what it is now isn't known. */
  const oldPrice = (p: Program) => !!p.price_changes_on && p.price_changes_on < ctx.today();
  const priceStep = (p: Program) => (p.price_changes_on && !oldPrice(p) ? p.price_changes_on : null);

  /** "5 days left", "Last day to sign up", "Early bird ends today": what's urgent about a program, or ''. */
  function urgency(p: Program): string {
    if (isOff(p)) return '';
    const step = priceStep(p);
    if (step) {
      const n = daysBetween(ctx.today(), step);
      if (n === 0) return `${p.price_note || 'This price'} ends today`;
      if (n === 1) return 'Price goes up after tomorrow';
    }
    if (!p.registration_deadline) return '';
    const n = daysBetween(ctx.today(), p.registration_deadline);
    return n === 0 ? 'Last day to sign up' : n === 1 ? '1 day left' : n <= 7 ? `${n} days left` : '';
  }
  /** A league's weekdays then its season; a tournament's days. */
  function when(p: Program): ProgramView['when'] {
    if (!p.starts_on) return null;
    if (p.kind === 'tournament') return { bold: range(p.starts_on, p.ends_on), text: '' };
    const oneDay = !p.ends_on || p.ends_on === p.starts_on;
    return { bold: p.weekdays.map((d) => `${d}s`).join(' & '), text: `${oneDay && p.starts_on > ctx.today() ? 'from ' : ''}${range(p.starts_on, p.ends_on)}` };
  }
  function prices(p: Program): ProgramView['prices'] {
    if (oldPrice(p)) return [];
    return [p.team_price ? { amount: p.team_price, per: 'team' } : null, p.individual_price ? { amount: p.individual_price, per: p.team_price ? 'free agent' : 'per player' } : null].filter((x) => x !== null);
  }
  function deadline(p: Program): string {
    if (p.status === 'closed') return p.registration_opens && p.registration_opens > ctx.today() ? `Opens ${fmtDate(p.registration_opens)}` : 'Registration closed';
    if (p.status === 'full') return 'Full';
    if (p.status === 'waitlist') return 'Waitlist';
    return p.registration_deadline ? `Sign up by ${fmtDate(p.registration_deadline)}` : '';
  }
  const teams = (d: Program['divisions'][number]) => (d.cap ? (d.confirmed != null ? `${d.confirmed} of ${d.cap} teams confirmed` : `up to ${d.cap}`) : d.confirmed != null ? `${d.confirmed} confirmed` : '');

  /** What a card says (components/ProgramsList.tsx draws it). */
  function view(p: Program): ProgramView {
    const u = urgency(p), dim = isOff(p), step = priceStep(p), url = safe(p.signup_url);
    return {
      key: p.id, dim, badge: u, hot: !!u, title: p.title,
      kind: words([cap(p.kind), p.surface && cap(p.surface), p.series === 'nagva' && 'NAGVA']),
      org: words([p.org, p.venue, !here(p) && p.city]),
      when: when(p), prices: prices(p), deadline: deadline(p),
      signup: url ? { url, label: dim ? 'See details' : 'Sign up', aria: `${dim ? 'See' : 'Sign up for'} ${p.title} on ${p.org}'s site` } : null,
      divisions: p.divisions.map((d) => ({ name: d.name, teams: teams(d) })),
      notes: [p.format ?? '', step ? `${p.price_note || 'This price'} until ${fmtDate(step)}; the price goes up after.` : '',
        p.waitlist_on && p.waitlist_on >= ctx.today() ? `New teams go on a waitlist from ${fmtDate(p.waitlist_on)}.` : ''].filter(Boolean),
      place: p.address ? { address: p.address, to: words([p.venue, p.address], ', ') } : null,
      source: safe(p.source_url), checked: p.checked_at ? `Checked ${ctx.ago(p.checked_at)}` : '',
    };
  }

  /**
   * Cards under headings. Tournaments go by the month they happen, soonest first (you plan around the
   * date), then the rest of the state. Leagues go by deadline: when to sign up is what decides them.
   */
  function sections(kind: ProgramKind, shown: Program[]): ProgramSection[] {
    const section = (title: string, rows: Program[], cls = ''): ProgramSection => ({ title, cls, cards: rows.map(view) });
    const near = shown.filter(here);
    if (kind === 'tournament') {
      const months = new Map<string, Program[]>();
      for (const p of [...near].sort(byStart)) { const m = (p.starts_on ?? '').slice(0, 7); months.set(m, [...(months.get(m) ?? []), p]); }
      return [...[...months].map(([m, rows]) => section(m ? fmtDate(`${m}-01`, { month: 'long', year: 'numeric' }) : 'Date to be announced', rows)),
        section(`Elsewhere in ${ctx.region()?.stateName ?? 'the state'}`, shown.filter((p) => !here(p)).sort(byStart), 'quiet')];
    }
    const open = near.filter((p) => !isOff(p)), soon = open.filter((p) => urgency(p));
    return [section('Closing this week', soon, 'hot'), section('Open', open.filter((p) => !soon.includes(p))), section('Not open yet, full or closed', near.filter(isOff), 'quiet')];
  }
  /** Who runs them (ACES, NAGVA, a Reclub club…), most listings first. */
  function hosts(rows: Program[]): [string, number][] {
    const n = new Map<string, number>();
    for (const p of rows) n.set(p.org, (n.get(p.org) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }
  /** Over today's open play: a league or tournament here whose sign-up (or price) ends today. */
  function headsUp(): { to: string; lead: string; text: string } | null {
    const live = [...list('league'), ...list('tournament')].filter((p) => here(p) && (p.status === 'open' || p.status === 'waitlist'));
    const closing = live.filter((p) => p.registration_deadline === ctx.today()), pricier = live.filter((p) => p.price_changes_on === ctx.today());
    const rows = closing.length ? closing : pricier;
    if (!rows.length) return null;
    return { to: rows[0].kind === 'tournament' ? 'tournaments' : 'leagues', lead: closing.length ? 'Sign-ups closing today:' : "Last day at today's price:", text: rows.length === 1 ? rows[0].title : `${rows.length} leagues and tournaments` };
  }
  return { list, view, sections, hosts, headsUp };
}
export type Programs = ReturnType<typeof createPrograms>;
