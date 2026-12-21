// Browser flags for tests that show recorded or made-up data: the browser can reach this machine and nothing
// else. page.route alone isn't enough: Chromium opens a connection to a frame's host (Instagram's, under an
// Instagram event) before the page's request reaches the route that refuses it (Dec 21 2026).
// Every browser in e2e/ is launched with them, except the check of the live site (test/e2e-offline.test.mjs).
export const OFFLINE = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
