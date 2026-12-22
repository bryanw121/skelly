// Instagram posts, as events people can read (Dec 21, 2026). The post reader (lib/instagram.js)
// takes a caption's first line as the title and puts an account it doesn't know in Austin. So the
// Austin list opened with "NASHVILLE, let's finish that holiday shopping", "PHOTOGRAPHER NEEDED",
// "YOU GUYS" and six posts about one toy drive in East Texas. Each post the reader made goes
// through tidyPosts when the feed is published (lib/event-publish.js):
//   1. a post that isn't an event (a call for vendors, a cancellation, a thank you) is left out;
//   2. a post is listed in a city only when something says it's there: its place or title names a
//      town, its account does, it has a pin, the account is in config/instagram.json, the account's
//      other posts are there, or a run already placed it outside the default city. A title that addresses another covered city moves it; one
//      that addresses a city Skelly doesn't cover, or no evidence at all, leaves it out;
//   3. one account's posts about the same day and place are one event;
//   4. a title that says nothing about what it is becomes "Holiday event at <place>".
// Events with a description of their own (listing sites, discovery, hand-checked) are untouched.
// Works for any region: every town and nickname comes from its config. Pure.
import { accountRegion, nicknamesOf, townNamed } from './event-region.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Only what lib/instagram.js postToEvent wrote. */
const posterOf = (e) => (/^Instagram @/i.test(e?.source ?? '') ? /^Posted by (.+?) on Instagram\. See the post/s.exec(e?.description ?? '')?.[1] ?? null : null);
const handleOf = (e) => /^Instagram @([\w.]+)/i.exec(e.source)[1].toLowerCase();

const NOT_EVENTS = [
  /\bcancel(?:l?ed|l?ing)?\b/i,
  /\bcalling all\b.*\b(vendors?|makers|creators|artists|small business(?:es)?)\b/i,
  /\bvendors?\s+(?:spotlight|sneak peek|applications?|call|wanted|needed)\b/i,
  /\b(?:needed|wanted)$/i,
  /\bvolunteers?\b/i,
  /\bwe need your help\b/i,
  /\bthank you\b/i,
  /\bwinners?\b/i,
  /^(?:\w+\s+)?giveaway$/i,
  /^looking for your next (?:market|show)\b/i,
  /\bsmall business belongs here\b/i,
  /^please share$/i,
];
/** Whether a post's title says it's about something other than going somewhere. */
export const isNotAnEvent = (title) => NOT_EVENTS.some((re) => re.test(title));

// Big cities people name in posts that no region covers. One that a region does cover (its towns) is never "elsewhere".
const ELSEWHERE = ['San Antonio', 'El Paso', 'Corpus Christi', 'Lubbock', 'Waco', 'Nashville', 'Memphis', 'New Orleans', 'Atlanta', 'Chicago', 'Denver', 'Phoenix', 'Las Vegas', 'Los Angeles', 'San Diego', 'San Francisco', 'Portland', 'Oklahoma City', 'Tulsa', 'Kansas City', 'Miami', 'Orlando', 'Tampa', 'Charlotte', 'Philadelphia', 'New York', 'Brooklyn', 'Boston', 'Detroit', 'Minneapolis', 'Seattle', 'Houston', 'Dallas', 'Austin'];
// Towns that are also ordinary words or names don't count on their own (as in event-region.js).
const ORDINARY = new Set(['spring', 'humble', 'manor', 'allen', 'kent', 'auburn', 'garland', 'addison', 'grapevine', 'kyle', 'buda', 'katy', 'conroe', 'everett', 'cypress', 'mansfield', 'georgetown', 'arlington', 'pasadena']);
const STREET = '(?!\\s+(?:st|street|ave|avenue|blvd|rd|road|dr|drive|hwy|pkwy|ln|lane)\\b)';
/** The city's name in the text, but not a street's ("3210 W Dallas St"). */
const says = (text, name) => new RegExp(`\\b${esc(name)}\\b${STREET}`, 'i').test(text);
/** The text speaks to the city: "DALLAS, we're here", "Let the shopping begin, Nashville", "in San Antonio". */
const addresses = (text, name) => new RegExp(`^${esc(name)}\\s*[,!:]|,\\s*${esc(name)}\\W*$|\\bin ${esc(name)}\\b${STREET}`, 'i').test(text);

/** The one region whose town or nickname the text has, by `test`; null for none or two. */
function regionIn(text, regions, test) {
  const hit = (regions ?? []).filter((r) => (r.towns ?? []).some((t) => t?.name?.length >= 5 && !ORDINARY.has(t.name.toLowerCase()) && test(text, t.name)) || nicknamesOf(r).some((n) => test(text, n)));
  return hit.length === 1 ? hit[0].id : null;
}
const elsewhere = (text, regions, test) => {
  const covered = new Set((regions ?? []).flatMap((r) => (r.towns ?? []).map((t) => t?.name?.toLowerCase())));
  return ELSEWHERE.find((c) => !covered.has(c.toLowerCase()) && test(text, c)) ?? null;
};

/** What a post itself says about its city: { region } , { elsewhere: 'Nashville' } or null. Strongest first. */
function cityOf(e, regions) {
  const named = townNamed(e, regions);
  if (named?.strong) return { region: named.region };
  const away = elsewhere(e.title, regions, addresses) ?? elsewhere(e.venue ?? '', regions, says);
  if (away) return { elsewhere: away };
  const to = regionIn(e.title, regions, addresses);
  if (to) return { region: to };
  if (Number.isFinite(e.lat)) return { region: e.region }; // placeEvent keeps a pin only inside its region
  const region = accountRegion(e, regions)?.region ?? named?.region ?? regionIn(e.venue ?? '', regions, says) ?? regionIn(e.title, regions, says);
  return region ? { region } : null;
}

const WHAT = /\b(markets?|mercado|bazaars?|pop[- ]?ups?|fests?|festivals?|fairs?|flea|part(?:y|ies)|mixer|posada|shows?|tours?|workshops?|camps?|rink|lights?|lit|concerts?|parades?|brunch|dinner|sale|class(?:es)?|menu|residency|expo|solstice|trail|anniversary|celebrat\w+|kwanzaa|movie|karaoke|happy hour|night market|santa|grinch|tickets?|exhibit\w*|bar)\b/i;
const CHATTY = /\b(you|your|you.re|y.all|we|we.re|we.ll|our|us|i|i.ve|it.s|its|let.s|this is|who.s|what|here|tis)\b|\b(right now|the season|this \w+day|happy (?:almost )?(?:weekend|saturday|sunday|friday)|hello|hi|hey)\b/i;
/** Whether a title tells nobody what the event is ("YOU GUYS", "Happy almost weekend, Austin", "Ft"). */
export const saysNothing = (title) => !WHAT.test(title) && (CHATTY.test(title) || title.replace(/\W/g, '').length <= 6);

const tidyText = (s) => String(s ?? '').replace(/[\u2060\u200B]/g, '').replace(/\*+/g, '').replace(/^\s*(?:post|location)\s*:\s*/i, '').replace(/^[\s:·|–-]+|[\s·|–-]+$/g, '').replace(/\s+/g, ' ');
/** A place's name without its address: "Koko's Beer Hall: 3003 S Lamar" → "Koko's Beer Hall"; null for a bare address or "the Market". */
function placeName(venue) {
  const v = tidyText(venue).split(/\s*[,|·;:(]\s*|\s+\d{2,}\s|\.\s+(?=[\da-z])/)[0]
    .replace(/^(?:inside|indoors at)\s+(?:the\s+)?/i, '').replace(/\s+(?:tonight|today|this \w+|(?:on )?\w+day)$/i, '').trim();
  return v.length < 3 || /^\d/.test(v) || /^(?:the )?(?:market|hall|park|big|location|pick-?up)$/i.test(v) || saysNothing(v) ? null : v;
}
const inHolidays = (d) => /-(?:11-(?:1[5-9]|2\d|30)|12-\d\d|01-0[1-6])$/.test(d ?? '');
const plainTitle = (e, poster) => {
  // An account that posts about other people's events isn't the place: its address is.
  const host = /\b(creator|blog\w*|influencer|things to do|calendar)\b/i.test(poster) ? tidyText(e.venue).split(/\s*[,|·;]\s*/)[0] : poster.split(/\s*[|•]\s*/)[0].trim();
  const at = (tidyText(e.venue) !== e.title && placeName(e.venue)) || host;
  return `${e.kind === 'seasonal' && inHolidays(e.startDate) ? 'Holiday event' : 'Event'} at ${at}`;
};
const placeKey = (e) => { const v = tidyText(e.venue).toLowerCase(); return /^\d+\s+\S+/.exec(v)?.[0] ?? (placeName(v) ?? v).replace(/^the /, '').split(/\s+/).slice(0, 2).join(' '); };

/**
 * { events, changes: [line] }. `accounts`: config/instagram.json's handles; their region is known.
 * `defaultRegion`: the region the reader gives an account it can't place, so being there says nothing.
 */
export function tidyPosts(events, { regions, accounts = [], defaultRegion = null } = {}) {
  const known = new Set([...accounts].map((h) => h.toLowerCase()));
  const changes = [], list = [];
  for (const e of events ?? []) {
    const poster = posterOf(e);
    if (!poster) { list.push({ e }); continue; }
    const title = tidyText(e.title), venue = tidyText(e.venue);
    if (isNotAnEvent(title)) { changes.push(`${e.title}: not an event`); continue; }
    const c = title === e.title && venue === e.venue ? e : { ...e, title, venue };
    list.push({ e: c, poster, handle: handleOf(e), city: cityOf(c, regions) });
  }
  // Where an account's posts are, for its posts that don't say.
  const homes = new Map();
  for (const x of list) if (x.city?.region) { const t = homes.get(x.handle) ?? homes.set(x.handle, new Map()).get(x.handle); t.set(x.city.region, (t.get(x.city.region) ?? 0) + 1); }
  const homeOf = (h) => [...(homes.get(h) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const out = [], groups = new Map();
  for (const x of list) {
    if (!x.poster) { out.push(x.e); continue; }
    if (x.city?.elsewhere) { changes.push(`${x.e.title}: in ${x.city.elsewhere}, not a city Skelly covers`); continue; }
    const region = x.city?.region ?? (known.has(x.handle) ? x.e.region : homeOf(x.handle) ?? (defaultRegion && x.e.region !== defaultRegion ? x.e.region : null));
    if (!region) { changes.push(`${x.e.title}: nothing says which city it's in (@${x.handle})`); continue; }
    let e = x.e;
    if (region !== e.region) { changes.push(`${e.title}: ${e.region} → ${region}`); const { lat: _a, lng: _b, located: _c, ...rest } = e; e = { ...rest, region, city: null }; }
    const vague = saysNothing(e.title);
    const key = `${x.handle}|${region}|${e.startDate}|${placeKey(e)}`;
    const twin = (groups.get(key) ?? []).find((g) => !g.start || !e.startTime || g.start === e.startTime);
    if (twin) {
      // The title that says what it is stays; hours the kept one lacks are taken from the other.
      const kept = out[twin.at], better = twin.vague && !vague;
      const [keep, other] = better ? [e, kept] : [kept, e];
      out[twin.at] = { ...keep, ...(!keep.startTime && other.startTime ? { startTime: other.startTime, ...(other.endTime ? { endTime: other.endTime } : {}) } : {}) };
      Object.assign(twin, { vague: twin.vague && vague, start: out[twin.at].startTime });
      changes.push(`${other.title}: same day and place as "${keep.title}"`);
      continue;
    }
    groups.set(key, [...(groups.get(key) ?? []), { at: out.length, vague, start: e.startTime, poster: x.poster }]);
    out.push(e);
  }
  for (const g of [...groups.values()].flat()) if (g.vague) {
    const e = out[g.at], title = plainTitle(e, g.poster);
    changes.push(`${e.title}: now "${title}"`);
    out[g.at] = { ...e, title };
  }
  return { events: out, changes };
}
