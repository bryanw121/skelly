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

import { readState, writeState, shouldAsk, body, tapTarget, MINUTES, type PushState } from './push-rules';

let state = readState();
let timer: ReturnType<typeof setTimeout> | null = null;
const $ = (id: string) => document.getElementById(id);

async function send() {
  if (!state.token) return;
  const off = !state.remind && !state.changes;
  try {
    await fetch('/api/push', {
      method: off ? 'DELETE' : 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(off ? { token: state.token } : body(state, load())),
    });
  } catch { /* next change tries again */ }
}
const sync = () => { if (timer) clearTimeout(timer); timer = setTimeout(send, 1200); };
const save = (next: Partial<PushState>) => { state = { ...state, ...next }; writeState(state); };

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
  void PushNotifications.addListener('registration', (t) => { save({ token: t.value }); draw(); void send(); });
  void PushNotifications.addListener('registrationError', () => { draw(); });
  void PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
    const to = tapTarget((a.notification.data as { open?: unknown } | undefined)?.open);
    if (to) location.href = to;
  });
  // A phone that already allowed it registers again quietly (its token can change); never asks.
  if (state.token) void PushNotifications.checkPermissions().then((p) => { if (p.receive === 'granted') void PushNotifications.register(); });

  document.addEventListener('skelly:saved', (e) => {
    const added = !!(e as CustomEvent<{ added: boolean }>).detail?.added;
    if (shouldAsk(state, added)) showAsk();
    if (state.token) sync();
  });
  document.addEventListener('skelly:push-settings', (e) => { draw(); openSheet('pushSheet', (e as CustomEvent<{ from?: Element }>).detail?.from ?? null); });

  $('pushAskYes')?.addEventListener('click', () => { hideAsk(); void enable(); });
  $('pushAskNo')?.addEventListener('click', () => { hideAsk(); save({ asked: true }); });
  $('pushOn')?.addEventListener('click', () => { void enable(); });
  $('pushRemind')?.addEventListener('change', (e) => { save({ remind: (e.target as HTMLInputElement).checked }); draw(); sync(); });
  $('pushChanges')?.addEventListener('change', (e) => { save({ changes: (e.target as HTMLInputElement).checked }); sync(); });
  $('pushMinutes')?.addEventListener('change', (e) => { const m = Number((e.target as HTMLSelectElement).value); if (MINUTES.includes(m)) { save({ minutes: m }); sync(); } });
}
