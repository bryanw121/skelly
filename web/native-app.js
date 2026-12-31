// Inside the phone apps (Capacitor; iPhone Dec 5 2026, Android Dec 31 2026) the page is served from
// capacitor://localhost or https://localhost (web/app-page.ts), so the
// site's relative addresses would ask the app itself. Requests for data, maps and the API go to
// skellyevents.com instead; CapacitorHttp sends them natively (capacitor.config.json), so no CORS.
import { androidPage } from './app-page.ts';
const SITE = 'https://skellyevents.com';
const REMOTE = /^\/(api|data|maps|v1)(\/|$)/;
export const inApp = (loc = globalThis.location) => loc?.protocol === 'capacitor:' || androidPage(loc);
/** Push notifications and the rating box are the iPhone app's: the Android app has no Firebase set up, and registering without it crashes. */
export const hasPush = (loc = globalThis.location) => inApp(loc) && !androidPage(loc);
/** An address the app must fetch from the site, or null to leave it alone. */
export function remoteUrl(input, loc = globalThis.location) {
  let u;
  try { u = new URL(String(input instanceof Request ? input.url : input), loc.href); } catch { return null; }
  return u.origin === loc.origin && REMOTE.test(u.pathname) ? `${SITE}${u.pathname}${u.search}` : null;
}
/**
 * Whether a request should skip CapacitorHttp and use the web view's own fetch: the map's files on
 * GitHub Pages (tiles, fonts, sprites). Tiles are byte ranges of one .pmtiles file; through
 * CapacitorHttp's proxy some came back whole or failed, and the app drew its pins on a map with no
 * streets (Dec 6 2026, Bryan). GitHub Pages allows any origin, so the web view fetches them as
 * Safari does on the site.
 */
export function directFetch(input, loc = globalThis.location) {
  let u;
  try { u = new URL(String(input instanceof Request ? input.url : input), loc?.href); } catch { return false; }
  return /(^|\.)github\.io$/.test(u.hostname) && /\/maps\//.test(u.pathname);
}
if (inApp()) {
  // html.app marks an app, html.app-push one that can notify. In the iPhone's, pulling down there refreshes (a native refresh control,
  // ios/App/App/CapacitorView.swift), like Safari's pull-to-refresh on the website.
  document.documentElement.classList.add('app');
  if (hasPush()) document.documentElement.classList.add('app-push');
  const f = globalThis.fetch.bind(globalThis);
  const web = globalThis.CapacitorWebFetch?.bind(globalThis); // the web view's fetch, kept by Capacitor when it patches fetch
  globalThis.fetch = (input, init) => { if (web && directFetch(input)) return web(input, init); const r = remoteUrl(input); return f(r ?? input, init); };
  const beacon = navigator.sendBeacon?.bind(navigator);
  if (beacon) navigator.sendBeacon = (url, data) => beacon(remoteUrl(url) ?? url, data);
}

// Where the phone is, from the app itself (web/app-location.ts), before main.ts looks for it.
import { useAndroidLocation, useAppLocation } from './app-location.ts';
if (inApp() && !useAppLocation()) useAndroidLocation();

// Coming back shows what was open (web/resume-view.js): a restart while away (an update switching
// bundles, iOS dropping the web view) put the app back on its front page. Before main.ts reads the address.
import { resumeSearch, saveView } from './resume-view.js';
if (inApp()) {
  const back = resumeSearch(location, localStorage);
  if (back) history.replaceState({ city: 'own' }, '', `${location.pathname}${back}${location.hash}`);
  const keep = () => saveView(location, localStorage);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keep(); });
  addEventListener('pagehide', keep);
}

// Push notifications (#376, web/push.ts): only inside the iPhone app, in its own chunk.
if (hasPush()) import('./push.ts').then(({ initPush }) => initPush()).catch(() => {});

// Over-the-air updates (web/live-update.js): loaded only inside the app, after the page has started.
if (inApp()) {
  Promise.all([import('@capgo/capacitor-updater'), import('./live-update.js')])
    .then(([{ CapacitorUpdater }, { checkForUpdate }]) => checkForUpdate({ updater: CapacitorUpdater, android: androidPage() }))
    .catch(() => {});
}
