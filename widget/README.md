# Skelly home screen widget (#238)

**Events near you** (or **Volleyball near you**, **Pickleball near you**, **Ice skating near you**) on an iPhone home screen: the nearest things on in the next week, as coloured tiles with the organizer's picture or an icon. Tap one to open it in Skelly.

## Use it today: Scriptable

1. Install [Scriptable](https://apps.apple.com/app/scriptable/id1405459188) (free).
2. In Scriptable tap **+**, paste [`scriptable/skelly.js`](scriptable/skelly.js), and name it **Skelly**.
3. Long-press the home screen → **+** → **Scriptable** → pick small, medium or large → **Add Widget**.
4. Long-press the widget → **Edit Widget** → Script: **Skelly**. Parameter (optional):
   - `events` (default), `volleyball`, `pickleball` or `ice_skating`
   - add a city to skip location: `events, dallas` (`austin`, `dallas` or `houston`)
5. Allow location **While Using** when asked. It stays on the phone: the widget downloads the city's list and works out distances itself.

Small shows the nearest one; medium the nearest 3 tiles; large 6. It refreshes about every 30 minutes and keeps the last copy for when the phone is offline.

## The data

`https://bryanw121.github.io/skelly/data/widget/<city>.json`, written by `scripts/widget-feed.mjs` (`lib/widget.js`) after every events refresh: the next 7 days' events and sport sessions that have a place on the map, slimmed to what a widget draws (a few dozen KB, against ~0.5 MB for the full feed).

## Later: the App Store app

A native widget for everyone needs a small SwiftUI app with a WidgetKit extension (an Apple Developer account, $99 a year, and App Store review). It would read the same files: `NSWidgetWantsLocation`, a timeline refresh about every 30 minutes, `widgetURL` set to each row's `url`, and an App Intent for the Edit Widget choices (Events or a sport, city, distance).
