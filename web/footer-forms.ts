// The footer's two forms, moved out of web/app.js (#191).
// Send feedback: a few words to /api/feedback, which files them for the maintainer. Where that
// isn't set up (or on the GitHub Pages copy, which has no API), the same words open as a new issue
// on GitHub instead, and the sheet says that route is public and needs an account.
// Add a source: web/add-source-form.ts, loaded on the first tap.
import { drawActs } from './components/Sheets';
import { createImport } from './retry.ts';
import { openSheet } from './sheets';

export const FEEDBACK_ISSUES = 'https://github.com/bryanw121/skelly/issues/new';
type City = { id: string; name: string };
export type FooterFormsCtx = {
  /** 'events', or the sport the Sports tab shows. */
  target: () => string;
  /** The sports, by id, with their labels. */
  sports: Record<string, { label: string }>;
  cities: () => City[];
  cityId: () => string | null;
};
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const post = async (url: string, body: unknown) => {
  let r: Response | null = null, out: any = null;
  try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); out = await r.json(); } catch { /* no API here */ }
  return { r, out };
};

export function initFooterForms(ctx: FooterFormsCtx) {
  const text = () => $<HTMLTextAreaElement>('feedbackText');
  const sendAct = (label = 'Send', busy = false) => [{ kind: 'submit' as const, id: 'feedbackSend', label, busy, main: true }];
  $('feedbackBtn').addEventListener('click', (e) => {
    $('feedbackNote').textContent = ''; drawActs($('feedbackActs'), sendAct());
    text().disabled = false;
    openSheet('feedbackSheet', e.currentTarget as Element);
    text().focus();
  });
  $('feedbackForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = text().value.trim();
    if (!message) { $('feedbackNote').textContent = 'Write something first.'; text().focus(); return; }
    drawActs($('feedbackActs'), sendAct('Sending…', true));
    const { r, out } = await post('api/feedback', { message, page: location.href, website: $<HTMLInputElement>('feedbackWebsite').value });
    if (r?.ok && out?.ok) {
      text().value = ''; text().disabled = true;
      $('feedbackNote').textContent = 'Sent. Thank you!';
      drawActs($('feedbackActs'), [{ kind: 'button', label: 'Done', close: true, main: true }]);
      $('feedbackActs').querySelector('button')?.focus();
      return;
    }
    if (r && r.status !== 501 && r.status !== 404 && out?.error) { // it answered, and said why not (too long, too many at once)
      $('feedbackNote').textContent = out.error; drawActs($('feedbackActs'), sendAct()); return;
    }
    $('feedbackNote').textContent = "Couldn't send it from here. You can post it on GitHub instead: that needs a GitHub account, and what you write is public.";
    drawActs($('feedbackActs'), [{ kind: 'link', label: 'Post on GitHub ↗', href: `${FEEDBACK_ISSUES}?${new URLSearchParams({ title: 'Feedback', body: message, labels: 'feedback' })}`, main: true }, { kind: 'submit', id: 'feedbackSend', label: 'Try again', main: false }]);
  });

  // Add a source: its code loads on the first tap (web/add-source-form.ts), not with the page.
  const addCode = createImport(() => import('./add-source-form'));
  let openAdd: ((trigger: Element) => void) | null = null;
  $('addSourceBtn').addEventListener('click', (e) => {
    const trigger = e.currentTarget as Element;
    void addCode().then((m) => (openAdd ??= m.initAddSource(ctx))(trigger), () => { /* the next tap asks again */ });
  });
}
