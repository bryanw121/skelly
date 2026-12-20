// A /v1/sessions row (a dated session, lib/occurrences.js) back into the session the Sports tab reads
// (#330). Loaded with city-lists.ts. test/session-rows.test.mjs: a row says everything the list says.
import type { FeedSession } from './day-sessions.ts';

export type SessionRow = {
  session_id: string; source_id: string; sport: string; region: string; timezone: string; title: string; venue: string; venue_id: string | null; city: string | null;
  level: string | null; price: string | null; note: string | null; starts_at: string; ends_at: string | null; previous_starts_at: string | null;
  signup_url: string | null; signup_label: string | null; signup_kind: string; source_url: string | null; verified_at: string | null;
  canceled: boolean; status: string; check_failed: unknown; source_changed: unknown; attributes: Partial<FeedSession>;
};

const zones = new Map<string, Intl.DateTimeFormat>(); // one per zone: making one is what costs, and a week has hundreds of rows
/** An instant as the local date and time in a zone. */
function local(iso: string, timeZone: string) {
  if (!zones.has(timeZone)) zones.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const p = Object.fromEntries(zones.get(timeZone)!.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function sessionFromRow(o: SessionRow): FeedSession {
  const at = (iso: string | null) => (iso ? local(iso, o.timezone) : null);
  const start = at(o.starts_at)!, end = at(o.ends_at), was = at(o.previous_starts_at);
  // An end on the next day is written past 24:00, as the sources' readers write it (a session is under 8 hours).
  const endAt = end && (end.date > start.date ? `${Number(end.time.slice(0, 2)) + 24}${end.time.slice(2)}` : end.time);
  return {
    ...o.attributes,
    id: o.session_id, sourceId: o.source_id, sport: o.sport, title: o.title, venue: o.venue, venueId: o.venue_id ?? undefined, city: o.city ?? undefined,
    date: start.date, start: start.time, end: endAt, level: o.level ?? undefined, price: o.price ?? undefined, note: o.note ?? undefined,
    source: o.source_url ?? undefined, verifiedAt: o.verified_at ?? undefined, canceled: o.canceled, status: o.status,
    signup: { url: o.signup_kind === 'source' ? null : o.signup_url, label: o.signup_label ?? undefined, dropIn: o.signup_kind === 'drop_in' },
    checkFailed: !!o.check_failed, sourceChanged: !!o.source_changed, previousStart: was ? `${was.date} ${was.time}` : undefined,
  };
}
