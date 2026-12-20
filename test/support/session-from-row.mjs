// A /v1/sessions row back into the session the Sports tab reads (web/day-sessions.ts FeedSession),
// for the test that a row carries everything the list says (#330). The site still reads the files;
// when it reads /v1 (the next piece), this moves to web/.
import { addDays } from '../../lib/time.js';

/** An instant as the local { date, time } in a zone. */
function local(iso, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function sessionFromRow(o) {
  const start = local(o.starts_at, o.timezone), end = o.ends_at && local(o.ends_at, o.timezone), was = o.previous_starts_at && local(o.previous_starts_at, o.timezone);
  // An end on the next day is written past 24:00, as the sources' readers write it.
  const endAt = end && (end.date === addDays(start.date, 1) ? `${Number(end.time.slice(0, 2)) + 24}${end.time.slice(2)}` : end.time);
  return {
    ...o.attributes,
    id: o.session_id, sourceId: o.source_id, sport: o.sport, title: o.title, venue: o.venue, venueId: o.venue_id ?? undefined, city: o.city ?? undefined,
    date: start.date, start: start.time, end: endAt, level: o.level ?? undefined, price: o.price ?? undefined, note: o.note ?? undefined,
    source: o.source_url ?? undefined, verifiedAt: o.verified_at ?? undefined, canceled: o.canceled, status: o.status,
    signup: { url: o.signup_kind === 'source' ? null : o.signup_url, label: o.signup_label ?? undefined, dropIn: o.signup_kind === 'drop_in' },
    checkFailed: !!o.check_failed, sourceChanged: !!o.source_changed, previousStart: was ? `${was.date} ${was.time}` : undefined,
  };
}
