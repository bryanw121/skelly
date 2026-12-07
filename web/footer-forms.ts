// The footer's two forms, moved out of web/app.js (#191).
// Send feedback: a few words to /api/feedback, which files them for the maintainer. Where that
// isn't set up (or on the GitHub Pages copy, which has no API), the same words open as a new issue
// on GitHub instead, and the sheet says that route is public and needs an account.
// Add a source: a name or a link, what it is for and the city (both filled in from the page).
// /api/add-source checks it while the person waits and answers one of three ways: added (with how
// much it found), already there, or why not. See lib/add-source.js.
import { drawActs, drawAddFor, drawAddResult, drawCityOptions } from './components/Sheets';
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

  let addFor = 'events'; // 'events' or a sport id
  const input = () => $<HTMLInputElement>('addInput');
  const addResult = (kind: string, title: string, detail?: string) => { const el = $('addRes'); el.hidden = false; el.className = `add-res ${kind}`; drawAddResult(el, { busy: kind === 'busy', title, detail: detail || '' }); };
  const checkAct = () => drawActs($('addActs'), [{ kind: 'submit', id: 'addSend', label: 'Check and add', main: true }]);
  const renderAddFor = () => {
    const t = ctx.target();
    const sport = t !== 'events' && ctx.sports[t] ? t : (ctx.sports.volleyball ? 'volleyball' : Object.keys(ctx.sports)[0]);
    drawAddFor($('addFor'), [{ id: 'events', label: 'Events' }, { id: sport, label: `Sports · ${ctx.sports[sport].label}` }], addFor);
  };
  $('addSourceBtn').addEventListener('click', (e) => {
    addFor = ctx.target();
    renderAddFor();
    drawCityOptions($('addRegion'), ctx.cities(), ctx.cityId());
    $('addRes').hidden = true; input().value = '';
    checkAct();
    openSheet('addSheet', e.currentTarget as Element);
    input().focus();
  });
  $('addFor').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-addfor]');
    if (!b) return;
    addFor = b.dataset.addfor!; renderAddFor();
    $('addFor').querySelector<HTMLElement>(`[data-addfor="${CSS.escape(addFor)}"]`)?.focus();
  });
  $('addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const what = input().value.trim();
    if (!what) { addResult('no', 'Type a name or paste a link first.'); input().focus(); return; }
    const btn = $<HTMLButtonElement>('addSend');
    btn.disabled = true;
    addResult('busy', `Checking ${what.length > 40 ? `${what.slice(0, 40)}…` : what}…`, 'Finding its page and looking for a schedule. This can take up to 20 seconds.');
    const { r, out } = await post('api/add-source', { input: what, target: addFor, region: $<HTMLSelectElement>('addRegion').value, website: $<HTMLInputElement>('addWebsite').value });
    btn.disabled = false;
    const viaFeedback = () => { drawActs($('addActs'), [{ kind: 'button', id: 'addToFeedback', label: 'Send it as feedback', main: true }, { kind: 'submit', id: 'addSend', label: 'Check again', main: false }]); };
    if (!r || !out || (!out.status && !out.error)) { addResult('no', "Couldn't check it from here.", 'Send it as feedback instead and it will be looked at.'); viaFeedback(); return; }
    if (out.error) { addResult('no', "Couldn't check it.", out.error); return; }
    if (out.status === 'ok' && out.saved) {
      addResult('ok', out.title, out.detail);
      drawActs($('addActs'), [{ kind: 'button', label: 'Done', close: true, main: true }, { kind: 'button', id: 'addAnother', label: 'Add another', main: false }]);
      $('addActs').querySelector('button')?.focus();
      return;
    }
    if (out.status === 'ok') { addResult('have', out.title, out.detail); viaFeedback(); return; }
    addResult(out.status === 'have' ? 'have' : 'no', out.title, out.detail);
    if (out.needsLink) { input().focus(); input().select(); }
  });
  $('addActs').addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t.closest('#addAnother')) { input().value = ''; $('addRes').hidden = true; checkAct(); input().focus(); return; }
    if (t.closest('#addToFeedback')) {
      const sel = $<HTMLSelectElement>('addRegion').selectedOptions[0]?.textContent ?? '';
      const msg = `Please add this source: ${input().value.trim()} (for ${addFor === 'events' ? 'Events' : ctx.sports[addFor]?.label ?? addFor}, ${sel})`;
      $<HTMLDialogElement>('addSheet').close();
      $('feedbackBtn').click();
      text().value = msg;
    }
  });
}
