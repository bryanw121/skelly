#!/usr/bin/env node
// Opens the Android app on the emulator (android-app.yml) and checks it as a person would meet it: events on
// screen, location answered by the app, Back closing a sheet and then leaving without ending the app. Talks to
// the page over the web view's debugging socket, which only the workflow's test build opens.
//   node e2e/android-check.mjs <folder for the pictures>
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const APP = 'com.skellyevents.skelly', PORT = 9333, out = process.argv[2] ?? 'shots';
mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64e6 }).trim();
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const pid = () => { try { return adb('shell', 'pidof', APP); } catch { return ''; } };
/** The emulator's home screen hangs on a slow machine, and its "isn't responding" box covers Skelly and takes the Back press. */
const clearScreen = () => { try { adb('shell', 'am', 'force-stop', 'com.google.android.apps.nexuslauncher'); } catch { /* another image, another launcher */ } };
const picture = (name) => writeFileSync(`${out}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6 }));
async function until(what, fn, ms = 90_000) {
  const end = Date.now() + ms;
  for (let last; ; await sleep(1500)) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    if (Date.now() > end) throw new Error(`${what}: not after ${ms / 1000} s (last: ${last})`);
  }
}
/** Runs in the page as a person's tap would (userGesture): Back skips screens opened without one. */
async function page() {
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid()}`);
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const ws = new WebSocket(list.find((p) => p.type === 'page' && /^https:\/\/localhost/.test(p.url)).webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let id = 0;
  return (expression) => new Promise((ok, no) => {
    const me = ++id;
    const hear = (m) => {
      const d = JSON.parse(m.data);
      if (d.id !== me) return;
      ws.removeEventListener('message', hear);
      if (d.result?.exceptionDetails) no(new Error(d.result.exceptionDetails.exception?.description ?? 'error')); else ok(d.result?.result?.value);
    };
    ws.addEventListener('message', hear);
    ws.send(JSON.stringify({ id: me, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
  });
}
const failed = [];
let js = null;
const check = (name, ok, got = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${got === '' ? '' : `: ${JSON.stringify(got)}`}`); if (!ok) failed.push(name); };

/** Why it stopped: the crash log, and what the app said. */
const why = () => { console.log(adb('logcat', '-d', '-b', 'crash').slice(-6000)); try { console.log(adb('logcat', '-d').split('\n').filter((l) => /capacitor|skelly/i.test(l)).slice(-40).join('\n').slice(-5000)); } catch { /* the log was cut off */ } };

clearScreen();
console.log(adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`));
try {
  await until('the app runs', pid, 30_000);
  js = await until('the page answers', page);
  // A phone reports where it is again and again; one report before the app listens is lost.
  const events = await until('events are listed', () => adb('emu', 'geo', 'fix', '-97.7431', '30.2672') && js("document.querySelectorAll('.hm-open').length"));
  check('events are listed', events > 0, events);
  check('the page knows it is the app', await js("document.documentElement.classList.contains('app')"));
  const city = await js("document.querySelector('.pl-l')?.textContent");
  check('it found the city from the location', /Austin/.test(city ?? ''), city ?? '');
  check('no notifications bell', !(await js("document.documentElement.classList.contains('app-push')")));
  const location = await js("navigator.permissions.query({name:'geolocation'}).then(s=>s.state)");
  check('the app answers for location', location === 'granted', location);
  check('no service worker', (await js('navigator.serviceWorker.getRegistrations().then(r=>r.length)')) === 0);
  const top = await js("(()=>{const p=parseFloat(getComputedStyle(document.documentElement).paddingTop);return {pad:p,screen:screen.height,inner:innerHeight}})()");
  console.log('top of the page', JSON.stringify(top));
  clearScreen(); await sleep(1500);
  picture('1-events');
  await js("document.querySelector('.hm-open').click()");
  await until('an event opens', () => js("document.querySelectorAll('dialog[open]').length"), 15_000);
  await sleep(1500);
  picture('1-event');
  adb('shell', 'input', 'keyevent', '4');
  check('Back closes the event', await until('the sheet closes', async () => (await js("document.querySelectorAll('dialog[open]').length")) === 0, 15_000).catch(() => false));
  const button = await js("(()=>{const b=document.querySelector('#mapFab button');b?.click();return !!b})()");
  check('there is a Map button', button);
  await until('the map draws', () => js("!!document.querySelector('.maplibregl-canvas')"), 60_000).then(() => check('the map draws', true), (e) => check('the map draws', false, e.message));
  await sleep(12_000);
  clearScreen(); await sleep(1500);
  picture('2-map');
  adb('shell', 'input', 'keyevent', '4');
  check('Back leaves the map for the list', await until('the list', () => js("!document.body.classList.contains('layout-map')"), 15_000).catch(() => false));
  await js("document.querySelector('[data-tab-go=\"openplay\"],[data-tab-go=\"sports\"]')?.click()");
  await sleep(6000);
  clearScreen(); await sleep(1500);
  picture('3-sports');
} catch (e) { check(e.message, false); picture('failed'); }
check('it is still running', !!pid());
if (failed.length && js) {
  console.log('on screen:', await js("JSON.stringify({url:location.href,cls:document.documentElement.className,ua:navigator.userAgent,text:document.body.innerText.slice(0,900)})").catch(String));
  console.log('asked:', await js("Promise.all(['https://skellyevents.com/v1/','https://skellyevents.com/api/where','https://bryanw121.github.io/skelly/maps/maps.json'].map(u=>fetch(u).then(async r=>u+' '+r.status+' '+(await r.text()).slice(0,150),e=>u+' '+e))).then(a=>a.join('\\n'))").catch(String));
}
if (failed.length) { why(); console.log(`::error::${failed.join('; ')}`); process.exit(1); }
process.exit(0); // the page's socket would keep it waiting
