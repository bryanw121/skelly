// The shapes of the data files the site reads (public/data, published from the data branch).
// Written from the feeds as they are; a field marked optional is missing from some rows.
import type { Venue } from './booking.ts';
import type { PublicCourt } from './sport-places.ts';

/** /v1/cities, and data/index.json: the cities (regions) Skelly covers. */
export type RegionIndex = { generatedAt: string; regions: Region[] };
export type Region = {
  id: string;
  name: string;
  timezone: string;
  center: [number, number];
  /** "Texas" (its region.json), or missing in data from before Dec 19 2026. */
  stateName?: string;
  sports: string[];
  sessions?: number;
  venues?: number;
};

/** data/events.json: pop-ups, seasonal events and weekly markets, every region. */
export type EventsFeed = {
  feedVersion: number;
  generatedAt: string;
  listingsAt?: string;
  events: SkellyEvent[];
  sources?: unknown[];
  markets?: Market[];
};

export type SkellyEvent = {
  id: string;
  category: string;
  kind?: string;
  tags?: string[];
  title: string;
  description?: string;
  venue: string;
  city: string;
  area?: string;
  region?: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string;
  /** Only these days (YYYY-MM-DD, sorted) between startDate and endDate: a pop-up back once a month. */
  dates?: string[];
  startTime?: string; // HH:MM
  endTime?: string;
  price?: string;
  sourceUrl: string;
  source: string;
  sourceId?: string;
  account?: string;
  lat?: number;
  lng?: number;
  located?: string;
  firstSeen?: string;
  weekly?: boolean;
  /** Its place in /v1's index, which is by title (web/events-tab.tsx `shown`). */
  rank?: number;
};

/** A market OpenStreetMap lists without hours (the "Hours not listed" section). */
export type Market = { id: string; name: string; city: string | null; region: string; lat: number; lng: number; url?: string };

/** data/regions/<id>/schedule.json: one city's open play, court bookings and free courts. */
export type Schedule = {
  schemaVersion: number;
  generatedAt: string;
  region: string;
  sources: { id: string; name?: string }[];
  sessions: Session[];
  publicCourts?: { note?: string; courts: (PublicCourt & { sport?: string })[] };
  venues?: Venue[];
};

export type Session = {
  id: string;
  sport: string;
  title: string;
  start: string;
  end: string;
  date?: string;
  venue: string;
  venueId: string;
  city: string;
  surface: string;
  type: string;
  level?: string;
  price?: string;
  note?: string;
  source: string;
  sourceId: string;
  signup: { url: string; label?: string };
  region: string;
  timezone: string;
  verifiedAt: string;
  status: string;
  scheduleBasis?: string;
  capacity?: number;
  spotsLeft?: number;
};

/** Leagues and tournaments open for sign-up: one city's from /v1/programs, or data/programs.json, every region (lib/programs/feed.js). */
export type ProgramsFeed = { generatedAt: string; programs?: Program[]; sources?: { id: string; name?: string; ok: boolean }[] };
/** One league season or tournament (lib/programs/common.js `program`): null is "the organizer's page didn't say". */
export type Program = {
  id: string;
  kind: 'league' | 'tournament';
  sport: string;
  surface: string | null;
  region: string | null; // null: outside every covered city
  state: string | null; // "TX"
  series: string | null;
  org: string;
  title: string;
  venue: string | null;
  city: string | null;
  address: string | null;
  format: string | null;
  divisions: { name: string; cap?: number | null; confirmed?: number | null }[];
  starts_on: string | null; // YYYY-MM-DD, like every date here
  ends_on: string | null;
  weekdays: string[];
  registration_opens: string | null;
  registration_deadline: string | null; // the last day to sign up
  waitlist_on: string | null;
  team_price: string | null;
  individual_price: string | null;
  price_note: string | null;
  price_changes_on: string | null; // the last day at this price
  status: 'open' | 'waitlist' | 'full' | 'closed' | null;
  signup_url: string | null;
  source_url: string | null;
  checked_at?: string;
};
