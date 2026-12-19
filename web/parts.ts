// The boxes of index.html, by id: finding one, and hiding the ones another tab stands in front of.
export const $ = (id: string) => document.getElementById(id)!;
export const hide = (ids: string[]) => { for (const id of ids) $(id).hidden = true; };
/** Sports' chart, the cards under its list, and the line on how fresh it is. */
export const SPORT_CARDS = ['glance', 'bookingCalendarsCard', 'venueCalendarsCard', 'courtsCard', 'sessionFreshness'];
