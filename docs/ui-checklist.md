# UI review checklist

Every pull request that changes the site goes through this list (#259). The **UI screenshots**
job (`.github/workflows/ui-shots.yml`) attaches phone and computer shots of every screen in light
and dark, and a table that answers the measurable lines below. Read the shots, not only the code.
After the merge, open the live site on a phone before calling it done: the tests use mocked
data, and the Nov 29 feedback came from the live site.

Each line names the automatic check that already guards it, where there is one.

## Getting around
- [ ] From every screen, a first-time visitor can see how to reach each section (Events, Sports, Saved), and the map from Events or Sports. *(e2e: the bar is on screen and uncovered on every tab, #254)*
- [ ] Map is a way to see a section, never a section of its own: no bar lists it; a phone opens it from the floating Map button over the list, a computer shows it beside the list. *(e2e: Map view test checks both bars and the button)*
- [ ] Every screen you can open has a visible way back on the screen itself, not only the bottom bar or the browser's Back. *(e2e: ☰ List and Back from Map, #253)*
- [ ] The link in the address bar opens the same view (shareable).

## Loading and speed
- [ ] No "Loading…" line is left once a screen has drawn. *(e2e #252, `test/mount.test.mjs`)*
- [ ] Anything that downloads shows a spinner or skeleton while it does.
- [ ] A phone opening Events stays within `web/perf-budget.json` and doesn't download the map library. *(e2e #258)*

## Layout
- [ ] Stacked control rows are 8px or more apart (`--gap-s/m/l`). *(e2e #256)*
- [ ] Scrolled on a 375×812 phone, the header plus the bottom bar take at most 25% of the screen. *(e2e #255; the table's "Controls" column)*
- [ ] Works at 320px wide, nothing scrolls sideways; touch targets 44px+, inputs 16px+. *(e2e; the table's "Scrolls sideways" column)*
- [ ] The list and the map show the same things (a feature on one belongs on the other).

## Words and places
- [ ] "Near …" names the town the person is in. *(`test/near-towns.test.mjs`: every town has a real place, #257)*
- [ ] Every date shows its day of the week ("Sat, Nov 14").
- [ ] Links out (book, sign up) open on the day picked, not today.

## Dark mode
- [ ] Readable in dark: map bubbles, chips, pills, sheets, the bottom bar, the tip. *(shots: `*-dark.png`)*
- [ ] Every control on the screen is in `CONTROLS` (e2e): added if new, removed only on purpose. *(e2e: every control on every screen)*
