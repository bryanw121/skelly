// The Sports tab's chart (#cal in the #glance card), drawn live by Preact (moved out of web/app.js,
// #191): open play as one row per place, or Court booking as one row per venue shaded by how many
// courts are free, each with a lane per court behind "N courts ▾". It keeps its own taps: a block
// lists its sessions under its row, "N courts" opens the lanes. The hours are worked out in
// web/court-day.ts; web/sports-chart.ts says which sessions and courts to show.
import { mount } from './mount';
import { drawCalErrors } from './Sheets';
import { SignupLinks } from './MapPanel';
import { axisTicks, blocksOf, bookings, freeStretches, freeWindows, hoursOn, meetFor, ownTitle, pct, zoomTo, type DaySession, type Facility, type Span } from '../court-day';
import { feltMiles, fmtMiles } from '../distance';
import { calendarOn, NO_PRICE, signupOf } from '../out-links';
import { endMins, fmtMin, fmtRange, fmtT, mins, shortMin } from '../times';

export type TimelineInput = {
  hidden: boolean;
  title: string;
  dayKey: string; // what's being looked at (sport, view, day, level): a new one closes the open block
  iso: string;
  now: number | null; // minutes from midnight in the region, on today only
  booking: boolean;
  live: boolean; // booking, for a sport with live court calendars here
  group: string; // open play's heading ("Public skate")
  sessions: DaySession[]; // open play's timed sessions, by start
  facilities: Facility[]; // booking's court venues
  meets: DaySession[]; // public sessions that may sit on those courts
  courtsState: 'loading' | 'ready' | 'failed';
  errors: { venue: string; calendar: string | null }[];
  color: (x: DaySession) => string;
  price: (venueId?: string) => string;
  milesTo: (venueId?: string) => number | null;
};

const PHONE = '(max-width: 699px)';
const plain = (s: string) => s.replace(/[^a-z0-9]/gi, '');
const times = (w: Span[]) => w.map(([a, b]) => `${fmtMin(a)}–${fmtMin(b)}`).join(', ');
const spoken = (w: Span[]) => w.map(([a, b]) => `${fmtMin(a)} to ${fmtMin(b)}`).join(', ');

/** The sessions behind a tapped block: time, title, level, price, and each one's sign-up. */
function Pop({ id, items }: { id: string; items: DaySession[] }) {
  return (
    <div class="g-pop" id={id}>{items.map((x) => {
      const what = ownTitle(x) || x.title;
      return (
        <div class="pop-item" key={`${x.id}|${x.start}`}>
          <span class="pop-t">{`${fmtT(x.start)}–${fmtT(x.end)}`}</span>
          <span class="pop-w">{what}{x.level && !what.includes(x.level) ? ` · ${x.level}` : ''}{x.price ? <small>{x.price}</small> : null}</span>
          <span class="pop-a"><SignupLinks s={signupOf(x)} /></span>
        </div>
      );
    })}</div>
  );
}

type Bar = { block: string; id: string; open: boolean; meet?: boolean; tip: string; aria?: string; label: string; short: string; color: string; place: string; toggle: () => void };
/** A tappable block. Its words are written by fitLabels (what fits of label / short), never by Preact, which would lose track of them. */
const BarButton = (b: Bar) => (
  <button type="button" class={`g-bar${b.meet ? ' g-meet' : ''}`} data-block={b.block} aria-expanded={b.open} aria-controls={b.id} title={b.tip} aria-label={b.aria ?? b.tip}
    data-label={b.label} data-short={b.short} style={`--c:${b.color};${b.place}`} onClick={b.toggle} />
);

export function createCourtTimeline({ card, cal, title, key, note, errors }: Record<'card' | 'cal' | 'title' | 'key' | 'note' | 'errors', HTMLElement>) {
  let last: TimelineInput | null = null;
  let zoom: Span = zoomTo([]);
  let openBlock: string | null = null; // the block whose sessions are listed (tap again to close)
  const openFacs = new Set<string>(); // court venues whose per-court lanes are shown
  let scrolledFor = '';

  const at = (a: number, b: number) => `left:${pct(zoom, a)}%;width:${(pct(zoom, b) - pct(zoom, a)).toFixed(2)}%`;
  const toggleBlock = (k: string) => { openBlock = openBlock === k ? null : k; draw(); };
  const toggleLanes = (id: string) => { if (!openFacs.delete(id)) openFacs.add(id); draw(); };

  const Now = () => { const n = last!.now; return n != null && n >= zoom[0] && n <= zoom[1] ? <div class="g-now" style={`left:${pct(zoom, n)}%`} /> : null; };
  const Axis = () => {
    const ticks = axisTicks(zoom, matchMedia(PHONE).matches);
    return (
      <div class="g-row g-axis" aria-hidden="true">
        <span class="g-lab">Time</span>
        <div class="g-track">{ticks.map((m, i) => <span key={m} class={i === 0 ? 'first' : i === ticks.length - 1 ? 'last' : ''} style={`left:${pct(zoom, m)}%`}>{shortMin(m)}</span>)}</div>
      </div>
    );
  };

  /** Open play: one row per place (venue + rink), its overlapping sessions merged into one block with a count. */
  function SessionRows({ p }: { p: TimelineInput }) {
    const groups = new Map<string, DaySession[]>();
    for (const x of p.sessions) { const k = `${x.venueId || x.venue}|${x.rink || ''}`; groups.set(k, [...(groups.get(k) ?? []), x]); }
    // Nearest first once the viewer has shared their location; places without coordinates follow, and
    // without a location the order stays by first session of the day (the sort is stable).
    const felt = (g: { list: DaySession[]; mi: number | null }) => (g.mi == null ? Infinity : feltMiles(g.list, g.mi));
    const places = [...groups].map(([k, list]) => ({ k, list, mi: p.milesTo(list[0].venueId) })).sort((a, b) => { const x = felt(a), y = felt(b); return x === y ? 0 : x - y; });
    return <>{places.map(({ k, list, mi }) => {
      const first = list[0], what = first.rink || (list.length === 1 ? ownTitle(first) || '1 session' : `${list.length} sessions`);
      const blocks = blocksOf(list).map((b, i) => ({ ...b, key: `${k}|${b.s}`, id: `pop-${i}-${plain(k)}` }));
      const opened = blocks.find((b) => b.key === openBlock);
      return [
        <div class="g-row" key={k}>
          <span class="g-lab" title={first.venue}>{first.venue}<small>{mi == null ? what : `${what} · ${fmtMiles(mi)}`}</small></span>
          <div class="g-track">{blocks.map((b) => {
            const n = b.items.length, range = fmtRange(b.s, b.e), l = pct(zoom, b.s);
            return <BarButton key={b.key} block={b.key} id={b.id} open={b === opened} color={p.color(b.items[0])} place={`left:${l}%;width:${+(pct(zoom, b.e) - l).toFixed(2)}%`} toggle={() => toggleBlock(b.key)}
              tip={`${first.venue}: ${n > 1 ? `${n} sessions` : b.items[0].title}, ${fmtMin(b.s)} to ${fmtMin(b.e)}`} label={n > 1 ? `${range} ×${n}` : range} short={n > 1 ? `×${n}` : shortMin(b.s)} />;
          })}<Now /></div>
        </div>,
        opened ? <Pop key={opened.id} id={opened.id} items={opened.items} /> : null,
      ];
    })}</>;
  }

  /**
   * One court venue in Court booking: a header (name, what's free, Book) and a single row whose
   * shading says how many courts are free. A public session on its courts (open play, a meet) is one
   * blue block that lists its sign-up, however many courts it takes.
   */
  function VenueCourts({ f, p }: { f: Facility; p: TimelineInput }) {
    const book = <a class="signup v-book" href={calendarOn(f.venue, p.iso)} target="_blank" rel="noopener" aria-label={`Book a court at ${f.name}`}>Book ↗</a>;
    const hours = hoursOn(f.venue, p.iso);
    if (!hours) return <div class="g-venue"><span class="v-name">{f.name}<small>{f.city} · closed today</small></span>{book}</div>;
    const [open, close] = hours, n = f.courts.length, busy = bookings(f, p.iso);
    const closed = () => ([[zoom[0], open], [close, zoom[1]]] as Span[]).filter(([a, b]) => b > a).map(([a, b]) => <div key={`closed-${a}`} class="g-closed" style={at(a, b)} title="Closed" />);
    const word = (free: number) => (free === n ? (n > 1 ? `all ${n} courts free` : 'free') : free ? `${free} of ${n} courts free` : 'all booked');
    const stretches = freeStretches(busy, open, close), free = freeWindows(busy, open, close);
    // Public sessions on these courts (one of its bookings is for them), overlapping ones merged.
    const meets = p.meets.filter((x) => x.facility === f.id || (!!f.venueId && x.venueId === f.venueId));
    const blocks = blocksOf(meets.filter((m) => busy.flat().some((b) => meetFor([m], b)))).map((b, i) => ({ ...b, key: `court|${f.id}|${b.s}`, id: `pop-court-${i}-${plain(f.id)}` }));
    const opened = blocks.find((b) => b.key === openBlock);
    const mi = p.milesTo(f.venueId), cost = p.price(f.venueId);
    const expanded = openFacs.has(f.id), laneId = `lanes-${f.id}`;
    return (
      <>
        <div class="g-venue">
          <span class="v-name">{f.name}<small>
            {f.city}{mi != null ? ` · ${fmtMiles(mi)}` : ''} · {cost ? <b class="price">{cost}</b> : <span class="noprice" title="We couldn't find a published court price; check with the venue">{NO_PRICE}</span>}
            {' · '}{free.length ? <>free <b>{times(free)}</b></> : <b class="full">fully booked</b>}{f.venue.stale ? <> · <b class="full">showing last good data</b></> : null}
          </small></span>{book}
        </div>
        <div class="g-row">
          <button type="button" class="g-lab g-toggle" data-fac={f.id} aria-expanded={expanded} aria-controls={laneId} onClick={() => toggleLanes(f.id)}>{n} court{n === 1 ? '' : 's'} <span aria-hidden="true">{expanded ? '▴' : '▾'}</span></button>
          <div class="g-track avail">
            {/* Shading only: three levels read at a glance; exact counts are in the title and the court lanes. */}
            <div class="g-avail" role="img" aria-label={`${f.name}: ${stretches.map((s) => `${spoken([[s.a, s.b]])} ${word(s.free)}`).join('; ')}`}>
              {closed()}{stretches.map((s) => <div key={s.a} class={`g-seg ${s.free === n ? 'all' : s.free ? 'some' : 'none'}`} style={at(s.a, s.b)} title={`${times([[s.a, s.b]])}: ${word(s.free)}`} />)}
            </div>
            {blocks.map((b) => {
              const k = b.items.length, one = b.items[0], label = k > 1 ? `${k} sessions` : /open play/i.test(one.title) ? 'Open play' : 'Session';
              const tip = `${k > 1 ? `${k} sessions` : one.title}, ${fmtMin(b.s)} to ${fmtMin(b.e)}`;
              return <BarButton key={b.key} block={b.key} id={b.id} meet open={b === opened} color="var(--accent)" place={at(b.s, b.e)} toggle={() => toggleBlock(b.key)} tip={tip} aria={`${f.name}: ${tip}`} label={label} short={k > 1 ? `×${k}` : 'Join'} />;
            })}<Now />
          </div>
        </div>
        {opened ? <Pop id={opened.id} items={opened.items} /> : null}
        {expanded ? (
          <div class="g-lanes" id={laneId}>{f.courts.map((c, i) => {
            const rent = freeWindows([busy[i]], open, close, 1);
            return (
              <div class="g-row court" key={`${i}|${c.name}`}>
                <span class="g-lab">{c.name.replace(/^(HP|CO) /, '').replace('Court #', 'Court ')}</span>
                <div class="g-track lane" role="img" aria-label={`${c.name}: ${busy[i].length ? `booked ${spoken(busy[i])}` : 'no bookings'}; ${rent.length ? `open to rent ${spoken(rent)}` : 'no open time'}`}>
                  {closed()}{busy[i].map((b) => {
                    const m = meetFor(meets, b);
                    return m?.signup?.url ? <a key={b[0]} class="g-book open" href={m.signup.url} target="_blank" rel="noopener" style={at(...b)} title={`${m.title}: ${fmtT(m.start)}–${fmtT(m.end)}, sign up`} />
                      : <div key={b[0]} class={`g-book${m ? ' open' : ''}`} style={at(...b)} title={m ? `${m.title}: ${fmtT(m.start)}–${fmtT(m.end)}` : `Booked ${times([b])}`} />;
                  })}<Now />
                </div>
              </div>
            );
          })}</div>
        ) : null}
      </>
    );
  }

  function Chart({ p }: { p: TimelineInput }) {
    const listed = !p.booking && p.sessions.length > 0, any = listed || p.facilities.length > 0;
    return (
      <>
        <Axis />
        {listed ? <div class="g-group">{p.group}<small>tap a block to see its sessions</small></div> : null}
        {listed ? <SessionRows p={p} /> : null}
        {p.facilities.map((f) => <VenueCourts key={f.id} f={f} p={p} />)}
        {p.live && p.courtsState === 'loading' ? <p class="loading">Loading court calendars…</p> : null}
        {p.booking && !p.live ? <div class="g-group">Use the venue booking calendars below<small>Live court availability is not connected for this sport.</small></div>
          : !any && (!p.live || p.courtsState === 'ready') ? <div class="g-group">Nothing timed on this day<small>{p.live ? 'See free courts below' : 'Try another day'}</small></div> : null}
        <Axis />
      </>
    );
  }

  /** Narrow bars (a 2-hour session on a phone is ~25px) show what fits: the range, then just the start ("8p"), then nothing. The full time is in the tooltip and the list. */
  function fitLabels() {
    for (const b of cal.querySelectorAll<HTMLElement>('.g-bar')) {
      for (const text of [b.dataset.label!, b.dataset.short!, '']) { b.textContent = text; if (b.scrollWidth <= b.clientWidth + 1) break; }
    }
  }
  /** Fade the chart's edge while there are more hours to scroll to (phones), shadow the pinned names once scrolled. */
  function edges() {
    if (!cal.clientWidth) return; // hidden (another tab, or the map has the screen): nothing to measure
    cal.classList.toggle('more-right', cal.scrollLeft + cal.clientWidth < cal.scrollWidth - 2);
    cal.classList.toggle('more-left', cal.scrollLeft > 2);
    // A tapped block's session list spans what's visible, not the whole scrollable day (clear of the right fade).
    cal.style.setProperty('--vis', `${cal.clientWidth - (cal.scrollWidth > cal.clientWidth + 2 ? 34 : 6)}px`);
  }

  /** The chart alone, as last told: after a tap, or when the screen crosses the phone breakpoint. */
  function draw() {
    const p = last;
    if (!p) return;
    zoom = zoomTo(p.booking ? p.facilities.flatMap((f) => { const h = hoursOn(f.venue, p.iso); return h ? [h] : []; }) : p.sessions.map((x): Span => [mins(x.start), endMins(x.end)]));
    cal.style.setProperty('--hours', String((zoom[1] - zoom[0]) / 60));
    mount(<Chart p={p} />, cal);
    fitLabels();
    edges();
  }

  /**
   * On a phone the hours keep a readable width and the chart scrolls sideways (names stay put). A new
   * day starts at now (today) or at its first session, on a whole hour so the axis labels line up; a
   * redraw keeps where you scrolled, and a chart that barely overflows stays at its start.
   */
  function scrollToStart(p: TimelineInput) {
    const [t0, t1] = zoom, track = cal.querySelector<HTMLElement>('.g-track');
    const from = p.now != null && p.now > t0 && p.now < t1 ? p.now - 30 : p.sessions.length ? mins(p.sessions[0].start) : t0;
    const x = track ? ((Math.floor(from / 60) * 60 - t0) / (t1 - t0)) * track.offsetWidth : 0;
    cal.scrollLeft = cal.scrollWidth - cal.clientWidth > 60 ? Math.max(0, x) : 0;
  }

  cal.addEventListener('scroll', edges, { passive: true });
  let timer: ReturnType<typeof setTimeout>, wasPhone = matchMedia(PHONE).matches;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const phone = matchMedia(PHONE).matches;
      if (phone !== wasPhone) { wasPhone = phone; draw(); } // the hour labels change: every hour on phones
      fitLabels(); edges();
    }, 100);
  });

  return {
    render(p: TimelineInput) {
      if (last?.dayKey !== p.dayKey) openBlock = null;
      last = p;
      title.textContent = p.title;
      card.hidden = p.hidden;
      draw();
      // Court data arriving after the first render counts as a new view, so it too starts at now.
      const view = `${p.dayKey}|${p.facilities.length}`;
      if (view !== scrolledFor) { scrolledFor = view; scrollToStart(p); edges(); }
      key.hidden = note.hidden = !p.live;
      drawCalErrors(errors, p.live && p.errors.length ? p.errors : null);
    },
  };
}
