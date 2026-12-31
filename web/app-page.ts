// Which page is one of the phone apps' (Dec 31 2026, for Android): the iPhone app serves its page from its
// own scheme, the Android app from https://localhost, a real https address with nothing behind it (Android's
// web view can't change the address of a page on a scheme of its own). Everything that asks "is this the
// app?" asks here: test/app-page.test.mjs fails on a file that looks at the protocol by itself.
type Loc = { protocol: string; hostname: string } | undefined;
export const androidPage = (loc: Loc = globalThis.location) => loc?.protocol === 'https:' && loc.hostname === 'localhost';
export const appPage = (loc: Loc = globalThis.location) => (!!loc?.protocol && !/^(https?|file):$/.test(loc.protocol)) || androidPage(loc);
