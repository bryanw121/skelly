# Skelly: notes for anyone changing the code (people and AI agents)

## How the site is put together (#191)
- New UI goes in `web/components/` as Preact components in TypeScript (`.tsx`), typed by `web/types.ts`.
- What a part says or decides is its own `web/<part>.ts`, pure where it can be (the clock, the data and the filters come in), with a unit test. The part that draws it is separate (`booking.ts` decides, `sports-panels.ts` draws).
- `web/main.ts` is the entry: it makes the parts and connects them, nothing else. `web/page.ts` says which parts each tab shows; `web/open-city.ts` opens a city.
- New code is TypeScript, so the type check sees it. The plain `.js` files left in `web/` only go (`test/entry.test.mjs`).
- Before opening a PR: `npm test`, `npm run typecheck`, `npm run test:e2e` (builds the site, then the browser tests).

## Every problem gets a guard, not just a fix
- When something goes wrong (a bug, a slow screen, a confusing screen, a failed job), the PR that fixes it also adds what stops it from happening again: a test, a CI check, a budget or a lint rule that would have failed before the fix.
- Guard the **pattern**, not only the instance: if one container kept a stale "Loading…", check every container; if one screen had no way back, check every screen.
- Say in the PR which check now catches it. An issue for a problem isn't done until its "Keeping it from coming back" part is.
- UI changes: go through `docs/ui-checklist.md` (#259) and look at the live site on a phone after merging; the mocked tests don't see real data.

## Tenet: scalable by design (cities first)
Skelly will cover many cities. A new city is configuration and data, never code or an architecture change:
- A city is a folder, `config/regions/<id>/` (`region.json`, `sources.json`, `venues.json`, `manual.json`). Nothing in `lib/`, `api/`, `scripts/` or `web/` names a city, state or time zone; they come from the region.
- Sources are found per region, automatically: venues from OpenStreetMap (`discover-venues.yml`), Reclub communities (`discover-reclub`), Instagram organizers (`discover-instagram.yml`, weekly, queries built from the region's name and towns), and an AllEvents listing for every region without config (`withCityListings`). A new discovery source works for every region, not one city.
- Per-city data is keyed by region; anything that grows with each city (the Pages site, repository history, Instagram reads) is called out in the PR with its limit.
- A design that would need rework for a second city says so in its PR, with the extension path.

## Data leaves only through the gate
- Every read of Skelly's data goes through `/v1` (`api/v1.js`, `lib/gate.js`): counted, limited, paged, one city at a time. Don't add another way to download data (a new public JSON file, an uncounted endpoint, a bulk export).
- The one exception (Dec 23 2026, for Google): a city's page has its next 20 events in the HTML, name, day, hours and venue only (`lib/city-page.js`, held to that by `test/city-page.test.mjs`).
- Every caller gets the same fields from the same sources; plans differ only in rate, volume and window (tested). Paid access sells the service, never the data.
- Keys are made on a trusted machine (`scripts/api-key.mjs`); never print one in a workflow log.

## Tests never reach the sources (docs/testing.md)
- Unit and integration tests replay recordings (`test/support/cassette.mjs`); a network kill switch fails any real request. Never add a test that scrapes live.
- Only the scheduled canary records new answers, inside its weekly request budget.
- Coverage of `lib/`, `api/` and `scripts/` only goes up (`test/coverage-floor.json`, checked by `npm run coverage` in CI).

## UI changes (#259)
- Every control people use is listed per screen, phone and computer, in `CONTROLS` in `e2e/site.e2e.mjs`; the test fails if one is missing, covered or off screen. A new control goes in that list in its PR; removing one means removing it from the list on purpose (Dec 8: Expand map vanished from the phone map for ten days unnoticed).
- Review every UI pull request against `docs/ui-checklist.md`, with the phone and computer screenshots the **UI screenshots** job attaches (light and dark, real data).
- After a UI merge, check the live site on a phone before calling it done.

## Other rules that already apply
- Keep the list view and the map view consistent: a feature on one belongs on the other.
- Mobile first: touch targets 44px+, inputs 16px+, works at 320px wide.
  - Sticky chrome folds while scrolling: on a 375×812 phone, scrolled, the header plus the bottom bar take at most 25% of the screen (e2e #255).
  - Stacked control rows are 8px+ apart; use the `--gap-s/m/l` tokens (e2e #256).
  - Every screen you can open has a visible way back on the screen itself, not only the bottom bar or Back (e2e #253).
  - Draw Preact only through `web/components/mount.ts` (#252, `test/mount.test.mjs`).
- Public repo: no secrets in files (GitHub Actions or Vercel secrets only).
- Skelly stays independent of vteam: it never writes to vteam and has no credentials for it.
