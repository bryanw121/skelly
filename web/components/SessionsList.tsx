// The Sports tab's day list (#list): open play and other sessions on the picked day, drawn live by
// Preact as compact rows that open one sheet, the same as Events' (#280, components/SessionSheet.tsx).
// app.js decides what each row says and does (a SessionView). Rows are keyed by session.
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
  calendar: ((opener: Element) => void) | null; // opens Add to calendar; null when it can't be added (ended, canceled)
  save: (() => void) | null; // ♡: saved with its day; null when it can't be
  saved: boolean;
  note: string; // the source's note, under Address and source
  links: { label: string; url: string; also?: boolean }[]; // its source, its price source, the other sources that list it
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
    now: string | null; // "Now · 7:05pm" on today, when more is coming
    nothingElse: boolean; // today, everything has ended
    rest: SessionView[];
    empty: { lead: string; hidden: string; hint: string } | null;
    hiddenNote: string; // "2 ended, canceled or unconfirmed sessions hidden."
    act: { tomorrow: () => void; view: (v: string) => void };
  };

let earlierOpen = false; // "N ended earlier today" stays open across redraws and days once opened

export function SessionsList(p: SessionsListProps) {
  if (p.status === 'loading') return <p class="loading" role="status">Loading {p.city}…</p>;
  if (p.status === 'error') return <div class="error">Couldn't load schedules: {p.message}</div>;
  if (p.empty) {
    return <>{p.headsUp ? <HeadsUp {...p.headsUp} view={p.act.view} /> : null}<div class="empty"><b>{p.empty.lead}</b> {p.empty.hidden}{p.empty.hint}</div></>;
  }
  return (
    <>
      {p.headsUp ? <HeadsUp {...p.headsUp} view={p.act.view} /> : null}
      <OnNow p={p} />
      {p.earlier.length ? (
        <details class="earlier" open={earlierOpen} onToggle={(e) => { earlierOpen = e.currentTarget.open; }}>
          <summary>{p.earlier.length} ended earlier today</summary>
          <div class="hm-rows">{p.earlier.map((x) => <SessionRow key={x.key} x={x} sport={p.sport} day={p.day} />)}</div>
        </details>
      ) : null}
      {p.now ? <div class="now">{p.now}</div> : null}
      {p.nothingElse ? <div class="empty"><b>Nothing else today.</b> <button type="button" class="linkish" onClick={p.act.tomorrow}>See tomorrow</button></div> : null}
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

function HeadsUp({ to, lead, text, view }: { to: string; lead: string; text: string; view: (v: string) => void }) {
  return <button type="button" class="heads-up" onClick={() => view(to)}><b>{lead}</b> {text}<span aria-hidden="true">›</span></button>;
}

export function drawSessionsList(el: HTMLElement, p: SessionsListProps) {
  mount(<SessionsList {...p} />, el);
  if (p.status === 'list') refreshSession([...p.earlier, ...p.rest]);
}
