// Distance from the viewer (moved out of web/app.js, #191): straight-line miles to a venue (or the
// building it's in) or to a point, how far a venue "feels" when ordering, and how it's written.
type Venue = { id?: string; lat?: number | null; lng?: number | null; parent?: string };
export type DistanceCtx = {
  here: () => { lat: number; lng: number } | null;
  /** A venue by id: the city's venues, then the court calendars' venues (ids "court:..."). */
  venue: (id: string) => Venue | null;
};

/** Straight-line miles between two points (haversine). */
export function milesBetween(a: { lat: number; lng: number }, lat: number, lng: number) {
  const rad = Math.PI / 180, dLat = (lat - a.lat) * rad, dLng = (lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(lat * rad) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

// A venue where every listing is unconfirmed or couldn't be rechecked "feels" this much farther, so a
// sure thing nearby comes before a maybe slightly closer.
export const UNSURE_MILES = 2;
export const feltMiles = (list: { f?: { k?: string } }[], mi: number) => mi + (list.every((x) => ['unverified', 'changed', 'recheck', 'stale'].includes(x.f?.k ?? '')) ? UNSURE_MILES : 0);
export const fmtMiles = (mi: number) => (mi < 0.95 ? '<1 mi' : `${mi < 9.95 ? mi.toFixed(1) : Math.round(mi)} mi`);

export function createDistance(ctx: DistanceCtx) {
  /** Straight-line miles from the viewer to a point (an event's coordinates), or null. */
  const milesToCoords = (lat: number, lng: number) => {
    const here = ctx.here();
    return here && Number.isFinite(lat) && Number.isFinite(lng) ? milesBetween(here, lat, lng) : null;
  };
  /** Miles from the viewer to a venue (or the building it's in), or null. */
  const milesTo = (venueId: string | null | undefined) => {
    if (!ctx.here() || !venueId) return null;
    let v = ctx.venue(venueId);
    if (v && v.lat == null && v.parent) v = ctx.venue(v.parent);
    return v?.lat == null || v.lng == null ? null : milesToCoords(v.lat, v.lng);
  };
  /** A map place's distance from the viewer: an event place carries its own coordinates. */
  const placeMiles = (p: { events?: unknown; lat: number; lng: number; id: string }) => (p.events ? milesToCoords(p.lat, p.lng) : milesTo(p.id));
  return { milesTo, milesToCoords, placeMiles };
}
