// The Sports tab's day list (#list): open play and other sessions on the picked day, drawn live by
// Preact as compact rows that open one sheet, the same as Events' (#280, components/SessionSheet.tsx).
// app.js decides what each row says (a SessionView) and keeps handling taps through the data-*
// attributes (data-cal, data-ssave, data-di, data-view). Rows are keyed by session, so a redraw keeps
// "ended earlier today" open.
import { mount } from './mount';
import { Rail } from './Rail';
import { SessionRow, SessionTile, refreshSession } from './SessionSheet';

export type Signup =
  | { kind: 'link'; url: string; label: string } // a sign-up page
  | { kind: 'dropin'; label: string; url?: string } // just show up (with a details link when there is one)
  | { kind: 'none' };

export type SessionView = {
  key: string;
  dim: boolean; // expired, unconfirmed or canceled
  unsure: boolean; // its source couldn't be re-read
  past: boolean; // ended earlier today
  start: string; // "7pm"
  end: string; // "to 9pm" or ''
  title: string;
  titleHtml: string; // the title with the search words marked (escaped HTML)
  pill: { cls: string; label: string };
  venue: string;
  where: string; // " · Austin · 2.3 mi"
  surface: { label: string; color: string };
  chips: string[]; // type or surface
  extras: string[]; // rink, level, "· $10"
  capacity: { cls: string; text: string; title: string } | null;
  recheck: { last: string; source: string | null } | null;
  moved: string | null;
  fit: string;
  signup: Signup;
  calKey: string | null;
  calTitle: string;
  saveKey: string | null; // "<id>|<day>" for ♡ (data-ssave), null when it can't be saved (ended, canceled)
  saved: boolean;
  detailsHtml: string; // the inside of Details (location, note, source links), escaped HTML
  city: string;
  miles: string; // "2.3 mi", or ''
  mi: number | null; // for nearest first
  price: string; // "$10", or ''
  live: boolean; // happening now
  place: { name: string; address: string; dest?: string } | null; // for Directions
};

export type SessionsListProps =
  | { status: 'error'; message: string }
  | { status: 'loading'; city: string } // another city was picked; its schedule is on its way
  | {
    status: 'list';
    sport: string; // the sport's icon
    day: string; // "Wed, Dec 2", for the sheet
    headsUp: { to: string; lead: string; text: string } | null;
    earlier: SessionView[];
    earlierOpen: boolean;
    now: string | null; // "Now · 7:05pm" on today, when more is coming
    nothingElse: boolean; // today, everything has ended
    rest: SessionView[];
    empty: { lead: string; hidden: string; hint: string } | null;
    hiddenNote: string; // "2 ended, canceled or unconfirmed sessions hidden."
  };

export function SessionsList(p: SessionsListProps) {
  if (p.status === 'loading') return <p class="loading" role="status">Loading {p.city}…</p>;
  if (p.status === 'error') return <div class="error">Couldn't load schedules: {p.message}</div>;
  if (p.empty) {
    return <>{p.headsUp ? <HeadsUp {...p.headsUp} /> : null}<div class="empty"><b>{p.empty.lead}</b> {p.empty.hidden}{p.empty.hint}</div></>;
  }
  return (
    <>
      {p.headsUp ? <HeadsUp {...p.headsUp} /> : null}
      <OnNow p={p} />
      {p.earlier.length ? (
        <details class="earlier" open={p.earlierOpen}>
          <summary>{p.earlier.length} ended earlier today</summary>
          <div class="hm-rows">{p.earlier.map((x) => <SessionRow key={x.key} x={x} sport={p.sport} day={p.day} />)}</div>
        </details>
      ) : null}
      {p.now ? <div class="now">{p.now}</div> : null}
      {p.nothingElse ? <div class="empty"><b>Nothing else today.</b> <button type="button" class="linkish" data-di="1">See tomorrow</button></div> : null}
      {p.rest.length ? <div class="hm-rows">{p.rest.map((x) => <SessionRow key={x.key} x={x} sport={p.sport} day={p.day} />)}</div> : null}
      {p.hiddenNote ? <div class="empty">{p.hiddenNote}</div> : null}
    </>
  );
}

/** On now near you (#280), as on Events: what's happening now, nearest first. */
function OnNow({ p }: { p: Extract<SessionsListProps, { status: 'list' }> }) {
  const now = p.rest.filter((x) => x.live).sort((a, b) => (a.mi ?? 1e9) - (b.mi ?? 1e9));
  if (now.length < 2) return null; // one is just the first row
  const near = now.some((x) => x.mi != null);
  return (
    <section class="hm-rail-sec sx-now" aria-labelledby="sxNowH">
      <div class="hm-rail-head"><h2 id="sxNowH">{near ? 'Happening now near you' : 'Happening now'}</h2></div>
      <Rail label={near ? 'Happening now near you' : 'Happening now'}>{now.map((x) => <SessionTile key={x.key} x={x} sport={p.sport} day={p.day} />)}</Rail>
    </section>
  );
}

function HeadsUp({ to, lead, text }: { to: string; lead: string; text: string }) {
  return <button type="button" class="heads-up" data-view={to}><b>{lead}</b> {text}<span aria-hidden="true">›</span></button>;
}

export function drawSessionsList(el: HTMLElement, p: SessionsListProps) {
  mount(<SessionsList {...p} />, el);
  if (p.status === 'list') refreshSession([...p.earlier, ...p.rest]);
}
