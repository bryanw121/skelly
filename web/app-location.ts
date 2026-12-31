// The iPhone app's own location, in place of the web view's (Dec 21 2026, Bryan: he changed cities and
// Skelly still showed the old one). The web view forgets that location was allowed every time the app
// starts, so after the first launch Skelly never looked again. The app has its own permission (the
// widget uses it), which lasts: ios/App/App/CapacitorView.swift answers here, and everything that reads
// navigator.geolocation works as it does on the website. An app build without it is left as it was.
// test/app-location.test.mjs.
type Ask = (what: 'status' | 'fix') => Promise<unknown>;
const EVERY_MS = 60e3; // a watch asks again this often while the page is in front

/** The app's answers in the shape of navigator.geolocation. */
export function appGeolocation(ask: Ask, every = EVERY_MS) {
  const watches = new Map<number, ReturnType<typeof setInterval>>();
  let id = 0;
  const read = (ok: PositionCallback, fail?: PositionErrorCallback | null, live = () => true) => void ask('fix').then((v) => {
    const at = v as { lat: number; lng: number; accuracy: number };
    if (live()) ok({ coords: { latitude: at.lat, longitude: at.lng, accuracy: at.accuracy }, timestamp: Date.now() } as GeolocationPosition);
  }, async () => {
    const denied = (await ask('status').catch(() => '')) === 'denied';
    if (live()) fail?.({ code: denied ? 1 : 2, message: '' } as GeolocationPositionError);
  });
  return {
    getCurrentPosition: (ok: PositionCallback, fail?: PositionErrorCallback | null) => read(ok, fail),
    watchPosition(ok: PositionCallback, fail?: PositionErrorCallback | null) {
      const me = ++id, look = () => read(ok, fail, () => watches.has(me));
      watches.set(me, setInterval(look, every));
      look();
      return me;
    },
    clearWatch(me: number) { clearInterval(watches.get(me)); watches.delete(me); },
  };
}

/**
 * The Android app: the web view's own location works, but its answer to "is it allowed?" doesn't say yes on
 * the next start, so Skelly wouldn't follow the phone. The app answers that one (MainActivity.java).
 */
type AndroidWindow = { SkellyAndroid?: { locationStatus: () => string } };
export function useAndroidLocation(win: AndroidWindow = globalThis as AndroidWindow, nav: Navigator = navigator): boolean {
  const app = win.SkellyAndroid;
  if (!app) return false;
  answerPermission(nav, async () => app.locationStatus());
  return true;
}
function answerPermission(nav: Navigator, status: () => Promise<unknown>) {
  const query = nav.permissions?.query?.bind(nav.permissions);
  Object.defineProperty(nav, 'permissions', { configurable: true, value: {
    query: (d: PermissionDescriptor) => ((d.name as string) === 'geolocation' ? status().then((state) => ({ state })) : query ? query(d) : Promise.reject(new TypeError('permissions'))),
  } });
}

type AppWindow = { webkit?: { messageHandlers?: { skellyLocation?: { postMessage: Ask } } } };
export function useAppLocation(win: AppWindow = globalThis as AppWindow, nav: Navigator = navigator): boolean {
  const app = win.webkit?.messageHandlers?.skellyLocation;
  if (!app) return false;
  const ask: Ask = (what) => app.postMessage(what);
  Object.defineProperty(nav, 'geolocation', { configurable: true, value: appGeolocation(ask) });
  answerPermission(nav, () => ask('status'));
  return true;
}
