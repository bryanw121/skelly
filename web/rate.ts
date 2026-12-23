// Asks iOS for the App Store rating box after a save (rules: web/rate-rules.ts). Loaded with
// web/push.ts, so only in the app; ios/App/App/CapacitorView.swift shows Apple's own box. A build
// without it is left alone. It waits for the heart to fill, and never comes up over a sheet or the
// reminder card: then the next save asks.
import { asked, counted, due, readRate, writeRate } from './rate-rules.ts';

const WAIT_MS = 1500;
type AppWindow = { webkit?: { messageHandlers?: { skellyReview?: { postMessage: (what: string) => Promise<unknown> } } } };
const day = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const busy = () => document.hidden || !!document.querySelector('dialog[open], .push-ask:not([hidden])');

export function rateSaved(added: boolean, item: unknown) {
  const app = (globalThis as AppWindow).webkit?.messageHandlers?.skellyReview;
  const x = item as { id?: string } | undefined;
  if (!app || !added || !x?.id) return;
  writeRate(counted(readRate(), x.id, day()));
  if (!due(readRate(), day())) return;
  setTimeout(() => {
    if (busy() || !due(readRate(), day())) return;
    app.postMessage('ask').then(() => writeRate(asked(day())), () => { /* no window to show it in: next save */ });
  }, WAIT_MS);
}
