// Push notifications in the iOS app (#376). Loaded only inside the app (web/native-app.js).
// - The first time something is saved, a card asks "Remind you before it starts?"; Remind me asks
//   iOS for permission (only from that tap) and registers the phone.
// - Saved → bell opens Notifications: "Before it starts" (how long before) and "If it's moved or
//   cancelled". Both off forgets the phone on the server.
// - Every change to Saved is sent with the phone's token (POST /api/push, lib/push.js), so the
//   sender (scripts/push-send.mjs) knows what to remind about.
// - Tapping a notification opens its event (payload "open", a page query).
import { PushNotifications } from '@capacitor/push-notifications';
import { load } from './saved.js';
import { openSheet } from './sheets';
import { initPicks, picksBody, picksOn, picksTapped, picksSaved, openPicks } from './picks.ts';
import { rateSaved } from './rate.ts';
import './push.css';
import './picks.css'; // web/picks.ts, in this same chunk

// The Notifications sheet and the ask card, added by the app only (the website's first load stays small).
const MARKUP = `<dialog class="sheet" id="pushSheet" aria-labelledby="pushTitle">
  <div class="sheet-in">
    <div class="sheet-head"><h2 id="pushTitle">Notifications</h2><button type="button" class="sheet-x" data-close aria-label="Close">✕</button></div>
    <button type="button" class="go-btn" id="pushOn" hidden>Turn on notifications</button>
    <div id="pushOpts" class="push-opts" hidden>
      <div class="push-group"><span class="push-cap">Your saved events</span>
        <label class="push-row"><span><b>Before it starts</b><select id="pushMinutes" aria-label="How long before"><option value="30">30 minutes before</option><option value="60">1 hour before</option><option value="120">2 hours before</option><option value="1440">1 day before</option></select></span><input type="checkbox" id="pushRemind" role="switch"></label>
        <label class="push-row"><span><b>If it's moved or cancelled</b><small>New time, new place, or called off</small></span><input type="checkbox" id="pushChanges" role="switch"></label>
      </div>
    </div>
    <button type="button" class="push-go" id="pushPicks"><span><b>Picked for you</b><small>New events like the ones you save</small></span><span aria-hidden="true">›</span></button>
    <p class="note" id="pushNote" role="status"></p>
  </div>
</dialog>
<div class="push-ask" id="pushAsk" hidden role="dialog" aria-labelledby="pushAskT">
  <b id="pushAskT">Remind you before it starts?</b>
  <span>We'll also tell you if it's moved or cancelled.</span>
  <div class="push-acts"><button type="button" class="go-btn" id="pushAskYes">Remind me</button><button type="button" class="push-no" id="pushAskNo">Not now</button></div>
</div>
`;

import { readState, writeState, shouldAsk, body, tapTarget, MINUTES, type PushState } from './push-rules';

let state = readState();
let timer: ReturnType<typeof setTimeout> | null = null;
const $ = (id: string) => document.getElementById(id);

async function send() {
  if (!state.token) return;
  const off = !state.remind && !state.changes && !picksOn();
  try {
    await fetch('/api/push', {
      method: off ? 'DELETE' : 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(off ? { token: state.token } : { ...body(state, load()), picks: picksBody() }),
    });
  } catch { /* next change tries again */ }
}
const sync = () => { if (timer) clearTimeout(timer); timer = setTimeout(send, 1200); };
const save = (next: Partial<PushState>) => { state = { ...state, ...next }; writeState(state); };

/** "Tell me" about new picks (#416): asks iOS if it has to. Reminders stay as they were: off for someone who hadn't turned them on. */
async function enablePicks(): Promise<boolean> {
  if (state.token) { sync(); return true; }
  const before = state;
  if (!(await enable())) { state = { ...before, asked: true }; writeState(state); draw(); openSheet('pushSheet'); return false; }
  save({ remind: false, changes: false }); draw();
  return true;
}

async function enable(): Promise<boolean> {
  save({ asked: true });
  let perm = await PushNotifications.checkPermissions();
  if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions();
  if (perm.receive !== 'granted') { draw(); return false; }
  await PushNotifications.register();
  return true;
}

function hideAsk() { const a = $('pushAsk'); if (a) a.hidden = true; }
function showAsk() { const a = $('pushAsk'); if (a) a.hidden = false; }

/** The Notifications sheet shows the switches, or Turn on while the phone isn't registered. */
function draw() {
  const on = !!state.token;
  ($('pushRemind') as HTMLInputElement).checked = state.remind;
  ($('pushChanges') as HTMLInputElement).checked = state.changes;
  ($('pushMinutes') as HTMLSelectElement).value = String(state.minutes);
  ($('pushMinutes') as HTMLSelectElement).disabled = !state.remind;
  ($('pushOn') as HTMLElement).hidden = on;
  ($('pushOpts') as HTMLElement).hidden = !on;
  ($('pushNote') as HTMLElement).textContent = !on && state.asked ? 'If you said no before, turn on notifications for Skelly in the iPhone Settings app.' : '';
}

export function initPush() {
  document.body.insertAdjacentHTML('beforeend', MARKUP);
  const d = document.getElementById('pushSheet') as HTMLDialogElement;
  d.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-close]') || e.target === d) d.close(); });
  void PushNotifications.addListener('registration', (t) => { save({ token: t.value }); draw(); void send(); });
  void PushNotifications.addListener('registrationError', () => { draw(); });
  void PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
    const to = tapTarget((a.notification.data as { open?: unknown } | undefined)?.open);
    picksTapped(to, a.notification.title);
    if (to) location.href = to;
  });
  // A phone that already allowed it registers again quietly (its token can change); never asks.
  if (state.token) void PushNotifications.checkPermissions().then((p) => { if (p.receive === 'granted') void PushNotifications.register(); });

  document.addEventListener('skelly:saved', (e) => {
    const { added = false, item } = (e as CustomEvent<{ added?: boolean; item?: unknown }>).detail ?? {};
    picksSaved(added, item);
    if (shouldAsk(state, added)) showAsk();
    if (state.token) sync();
    rateSaved(added, item);
  });
  document.addEventListener('skelly:push-settings', (e) => { draw(); openSheet('pushSheet', (e as CustomEvent<{ from?: Element }>).detail?.from ?? null); });

  initPicks({ turnOn: enablePicks, changed: () => { if (state.token) sync(); } });
  $('pushPicks')?.addEventListener('click', (e) => { d.close(); openPicks(e.currentTarget as Element); });

  $('pushAskYes')?.addEventListener('click', () => { hideAsk(); void enable(); });
  $('pushAskNo')?.addEventListener('click', () => { hideAsk(); save({ asked: true }); });
  $('pushOn')?.addEventListener('click', () => { void enable(); });
  $('pushRemind')?.addEventListener('change', (e) => { save({ remind: (e.target as HTMLInputElement).checked }); draw(); sync(); });
  $('pushChanges')?.addEventListener('change', (e) => { save({ changes: (e.target as HTMLInputElement).checked }); sync(); });
  $('pushMinutes')?.addEventListener('change', (e) => { const m = Number((e.target as HTMLSelectElement).value); if (MINUTES.includes(m)) { save({ minutes: m }); sync(); } });
}
