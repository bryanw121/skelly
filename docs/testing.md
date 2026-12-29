# Testing Skelly

Design and reasoning: the "Skelly integration tests: design" doc. In short, three tiers, and only the
third ever reaches a source:

| Tier | When | Requests to sources |
| --- | --- | --- |
| 1. Replay | every PR and push (`npm test`, `npm run coverage`, `npm run test:e2e`) | none: a request without a recording fails, and the test browser has no internet (`e2e/offline.mjs`) |
| 2. Production check | after every real scrape (scrape.yml) | none extra: it reads what the scrape published |
| 3. Live canary | weekly, a few sources a day (canary.yml), capped | about one per source page |

## The rules
- **Tests never reach the internet.** `npm test` loads `test/support/no-network.mjs`, which makes any
  request to a host other than this machine throw. Don't work around it.
- **Use recordings for real pages.** `replay('<cassette>')` from `test/support/cassette.mjs` gives a
  `fetch` that answers from `test/cassettes/<cassette>/`. Every job and adapter takes a `fetch` (or
  `get`) option; pass it. A request with no recording fails with the URL to record.
- **Set the clock to the recording's date** (`fetch.recordedAt`) so "next Tuesday" on a page is the
  same day on every run.
- **A test that needs certain sessions reads a frozen copy.** The canary rewrites its recordings
  (`schedule/`, `programs/`, `events/`, `courts/`, `watch/`, `markets/`) each week, and a source can go
  quiet or change its page. Copy what the test needs to `test/cassettes/moved/` or `test/fixtures/`;
  `test/frozen-recordings.test.mjs` fails a test that reads the canary's own, except the few that
  hold for any answer.
- **Recordings are made only by the canary** (`scripts/canary.mjs`, Tier 3), which respects
  robots.txt, queues requests per host, stays inside its weekly budget and removes personal data.
  The one other recorder is the `moved` job, for a source whose address it is changing, and it
  records through the canary's own `runCanary` (same rules, its own 250-request budget).
- **Coverage only goes up.** On Linux CI, `npm run coverage` runs the unit tests under c8 (every file
  in `lib/`, `api/` and `scripts/` counts, tested or not) and compares with `test/coverage-floor.json`.

## What runs on the recordings
- `test/replay.test.mjs`: every unit with a recording runs on it, clock at the recording, and must
  find the count it found live. A unit with no recording fails the suite unless it's listed in
  `CANT_RECORD` with the reason.
- `test/full-day.test.mjs`: the three jobs end to end, once per day that has recordings: the
  schedule scrape (every recorded source plus the manual-page watcher, writing every region's
  folder), the leagues and tournaments feed, and the events feed (listings and markets).

## Cassette format
`test/cassettes/<name>/cassette.json`:
```json
{ "recordedAt": "2026-11-24T01:07:00Z", "meta": { "unit": "schedule:reclub", "now": "…", "count": 41 },
  "requests": [{ "method": "GET", "url": "https://…", "status": 200, "contentType": "text/html", "body": "3f2a….html" },
               { "method": "POST", "url": "https://overpass…", "bodyHash": "…", "status": 200, "contentType": "application/json", "body": "…" }] }
```
Each body is its own file next to it (a page change reads as a diff). A request is matched on
method, URL and (for a POST) a hash of what it sent. `ignoreParams` (optional) are query
parameters left out of the match; replaying with the clock at `meta.now` usually makes them unneeded.

## The production check (Tier 2)
`scripts/check-feeds.mjs` (`lib/feed-check.js`) runs in scrape.yml after the jobs and before the
data is committed: every feed the site and vteam read must parse, carry the version readers
expect, and have the fields they use with sane dates and https links. A quiet day passes; a
broken file stops the publish (the last good copy stays live) and opens "Schedule scrape: feeds
failed the check". No requests. The full-day test runs the same check on what it writes.

## The canary (Tier 3)
Every reader is a **unit** (`lib/canary-units.js`): `schedule:<source>`, `programs:<source>`,
`events:<source>`, `markets`, `watch:<region>` (the pages behind hand-checked sessions) and
`courts:<venue>` (court calendars). The same unit code records (canary) and replays (tests).
- `node scripts/canary.mjs --list` shows each unit's weekday. The units sorted by id are dealt over
  the week, so each is recorded once a week and a day is about six units.
- Per run: at most `CANARY_RUN_BUDGET` requests (400; 1500 for `--all`), `CANARY_UNIT_BUDGET` per
  unit (250: a unit that spends it fails rather than record part of a source), robots.txt read once per site and obeyed
  (except the published API endpoints in `API_ENDPOINTS`, today Overpass), 1 s between two requests to one host (the scrape itself uses 0.3–1 s).
- A recording replaces the old one only if the cleaned copy replays to the same count as the live
  read. Bodies are cleaned by `sanitizeFor` in `lib/canary.js`: Reclub people, Arketa clients,
  Sweatpals accounts, Skedda cut to times and courts (never who booked), every key that holds
  people dropped from other JSON and Next.js page data (`dropPeople`), emails and phone numbers.
- `canary.yml` runs daily and by hand (`only`, `all`), runs the tests on the new recordings, then
  opens and merges a pull request with them. Run on a branch (`--ref`, with `only`: a new source's
  first recording), it commits them to that branch instead. A unit that fails gets an issue ("Canary: <unit> no
  longer records"), commented on each week it still fails and closed when it records again; its
  last good recording stays, and units in `CANT_RECORD` (`lib/canary-units.js`) get none. Paused sources keep their last recording; browser
  sources (atxbeach) are recorded as HAR files in a later step.
- A schedule unit that fails to record is also asked "did its schedule move?" (`lib/moved.js`, inside
  the same run budget): its issue says whether a new address on the source's sign-up page lists the
  same sessions as its last good recording.

## A schedule that moved to a new address
After each scrape, `scripts/find-moved.mjs` (`lib/moved-job.js`) looks at sources that failed with a
"gone" kind of answer (404, 410, sent to another site or a front page) while their last good read
still has sessions coming up; an empty but well-formed answer (cancellations) and outages (5xx,
timeouts) are never suspects. It reads the source's own sign-up page (`site` in its config, robots.txt
obeyed), tries at most four links that could be the new address (`candidates`), and accepts one only
if at least `MATCH_SHARE` (60%) of what it lists, and at least `MIN_MATCHES`, are the last good read's
sessions (same venue, date and start). One match: the `moved` job (`scripts/moved-act.mjs`,
`lib/moved-act.js`) records the source at its new address the canary's way (robots.txt, 1 s per
host, 250 requests, cleaned), puts that recording and the config change on a branch, runs the
config and replay tests there (`GATE_TESTS`: a new address without a new recording would turn the
replay test red), opens a pull request and turns auto-merge on when they pass. The owner is told
after: a "Source moved: <id> (fixed itself)" issue, assigned (GitHub's app pings his phone) and
closed at once. Checks that fail leave the pull request for review and the issue open. None, or
two: the open issue alone. Once a day per source, 40 requests a run.

API sources (an adapter exporting `api`: DaySmart and Arketa today) are checked though their
endpoint lives in the adapter: one probe request, and a moved endpoint is looked for among the
versions either side of it (`/v1` -> `/v2`, `/v3`), the adapter's `api.known` endpoints, and
API-looking addresses on the organizer's page and in its own same-origin scripts (robots.txt
obeyed). The fix sets `options.api`, so following it stays a config change.

## Moved to another platform
When nothing on the organizer's own page reads the same schedule, `lib/moved-platform.js` looks for
its new home on every platform Skelly reads (Reclub, Meetup, Sweatpals), with the "Add a source"
lookup: platform links on its page, on its Instagram account's website (Business Discovery, when
`IG_ACCESS_TOKEN` is set), and its names as account names (`slugGuesses`), at most `MAX_HOMES` reader
runs. Each home is read the way the region already reads that platform and must pass the same
session match. One match is a fix like any other (part A's branch, recording, tests, auto-merge):
the old entry is swapped (same platform) or removed (its source too, if it was the last) and the
home added the way "Add a source" adds one. Still nothing: the `moved` job asks Claude to search the
web for the organizer (`moved-fixes/search/`), and `scripts/moved-search.mjs` asks again with the
URLs it found before anything is acted on. Tests replay `test/cassettes/moved/platform-*` with
frozen Reclub pages (`moved/reclub-clubs`).

## A reader that broke
A source that still answers, but whose reader fails to parse the answer (or finds nothing in an
answer that is well-formed and not empty), while its last good read had sessions coming up, is a
**reader break** (`diagnose` in `lib/moved.js`). Outages (5xx, timeouts), blocks (4xx) and empty
answers (empty lists, a calendar with no events) are not. A source that answered with no sessions
is a suspect too: its last good sessions come from `moved-before.json`, the schedule from before the
scrape. The answer is saved (cleaned the canary's way) with the last good sessions as
`moved-fixes/readers/<id>/`, and the `moved` job opens a "Reader broke: <id>" issue labelled
`reader-fix`. Its repair steps (`lib/reader-fix.js`) put the cassette in
`test/cassettes/reader/<id>/`, where `test/reader-cassettes.test.mjs` replays it and fails until the
reader finds the last good sessions again (`MATCH_SHARE`, `MIN_MATCHES`); Claude Code fixes the
reader (`.github/reader-fix-prompt.md`); a finish step run from a clean copy of main merges the fix
only if that match passes, `npm test` passes and only readers and their tests changed. The cassette
stays as a test, so the same break can't come back unnoticed. Tests replay `test/cassettes/moved/*`
(a renamed group, two candidates, someone else's schedule, cancellations, a redirect home).

## The moved-source drill (live, by hand)
`scripts/drill-moved.mjs` (`lib/drill-moved.js`, run by **Moved-source drill**, `drill-moved.yml`, by
hand or on a push to a `drill/*` branch) proves the whole path on real sources with nothing in the
repository changed. Each scenario copies a live source into a temporary config that is wrong on
purpose and runs the scrape's own code against the real network (`politeFetch`: robots.txt, 1 s per
host, 400 requests):

| Scenario | Made wrong | Must find |
| --- | --- | --- |
| address | a Meetup feed at a renamed group's address (404), the group page as `site` | the real feed, matched, and recorded the canary's way |
| api | a DaySmart source with `options.api` at `/v0` (404) | `/v1`, by a version bump |
| reader | the same source read by a reader that misreads `start` | a reader break, saved as a cassette the broken reader fails and the real reader passes |
| platform | a Reclub club filed as a closed Meetup group, left out of the region's Reclub source | the club on Reclub through the organizer lookup, and a config change that puts it back |

It exits 1 if a scenario fails or a real `sources.json` changed. `test/drill-moved.test.mjs` runs the
same scenarios on recordings, so the drill's code is tested like everything else.

First live run, Dec 12 2026: 4 of 4 passed in 47 requests. austin-pickleball-meetup's feed was found
again (10 of 10 sessions) and recorded; chaparral-ice's /v0 led back to /v1 and its broken reader was
caught (37 of 37); Reclub @vex_volleyball was found from "Meetup · Vex Volleyball" after 9 tries (3 of 3).
The first try picked Volleyworld for the API scenarios, whose endpoint has no version in it, so the
drill now picks an API source with a versioned endpoint.

