// Add a source, in the footer (moved out of web/footer-forms.ts and loaded on the first tap, so
// the page's first load doesn't carry it): a name, an @account or a link, what it is for and the
// city (both filled in from the page). /api/add-source checks it while the person waits and
// answers: added (with the next dates it found), already there, or why not (lib/add-source.js).
// A name or @account for Events is looked up on GitHub's side, where Instagram's API token is:
// the answer is 'later' with a ticket, and the sheet asks GET api/add-source?ticket= every
// POLL_EVERY_MS until the answer comes or POLL_MS passes.
import { drawActs, drawAddFor, drawAddResult, drawCityOptions } from './components/Sheets';
import { drawAddNext, type AddUpcoming } from './components/AddNext';
import { openSheet } from './sheets';
import type { FooterFormsCtx } from './footer-forms';

export const POLL_EVERY_MS = 3000;
export const POLL_MS = 300_000;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const post = async (url: string, body: unknown) => {
  let r: Response | null = null, out: any = null;
  try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); out = await r.json(); } catch { /* no API here */ }
  return { r, out };
};
/** The answer for a ticket, or null if `stillMine()` turns false (the person moved on). */
export async function follow(ticket: number, what: string, stillMine: () => boolean) {
  const until = Date.now() + POLL_MS;
  while (Date.now() < until) {
    await wait(POLL_EVERY_MS);
    if (!stillMine()) return null;
    try {
      const r = await fetch(`api/add-source?ticket=${ticket}`, { headers: { accept: 'application/json' } });
      const out = r.ok ? await r.json() : null;
      if (!stillMine()) return null;
      if (out?.status && out.status !== 'later') return out;
    } catch { /* try again next tick */ }
  }
  return { status: 'no', title: `Still looking for ${what}.`, detail: "It's taking longer than usual. If it's found, it will be on Skelly within the hour." };
}

/** A list of the next dates, added under the result box's text. */
export function showUpcoming(box: HTMLElement, list: AddUpcoming[]) {
  const ul = document.createElement('ul');
  ul.className = 'add-next';
  box.append(ul);
  drawAddNext(ul, list.slice(0, 3));
}

/** Wire the sheet once; returns what opens it. */
export function initAddSource(ctx: FooterFormsCtx) {
  let addFor = 'events'; // 'events' or a sport id
  const input = () => $<HTMLInputElement>('addInput');
  const addResult = (kind: string, title: string, detail?: string, upcoming?: { date: string; venue: string }[]) => {
    const el = $('addRes'); el.querySelector('.add-next')?.remove(); el.hidden = false; el.className = `add-res ${kind}`; drawAddResult(el, { busy: kind === 'busy', title, detail: detail || '' });
    if (upcoming?.length) showUpcoming(el, upcoming);
  };
  let asking = 0; // which request the sheet is waiting on: a newer one (or Add another) stops the older's polling
  const checkAct = () => drawActs($('addActs'), [{ kind: 'submit', id: 'addSend', label: 'Check and add', main: true }]);
  const renderAddFor = () => {
    const t = ctx.target();
    const sport = t !== 'events' && ctx.sports[t] ? t : (ctx.sports.volleyball ? 'volleyball' : Object.keys(ctx.sports)[0]);
    drawAddFor($('addFor'), [{ id: 'events', label: 'Events' }, { id: sport, label: `Sports · ${ctx.sports[sport].label}` }], addFor);
  };
  const open = (trigger: Element) => {
    asking++;
    addFor = ctx.target();
    renderAddFor();
    drawCityOptions($('addRegion'), ctx.cities(), ctx.cityId());
    $('addRes').hidden = true; input().value = '';
    checkAct();
    openSheet('addSheet', trigger);
    input().focus();
  };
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
    const mine = ++asking;
    let { r, out } = await post('api/add-source', { input: what, target: addFor, region: $<HTMLSelectElement>('addRegion').value, website: $<HTMLInputElement>('addWebsite').value });
    if (out?.status === 'later' && out.ticket) {
      addResult('busy', `Looking for ${what.length > 40 ? `${what.slice(0, 40)}…` : what}…`, out.detail || 'Checking Instagram and its website. Usually a minute or two.');
      out = await follow(out.ticket, what, () => mine === asking);
      if (!out) return; // the person moved on
      if (out.status === 'ok') out.saved = true; // the workflow saved it
    }
    btn.disabled = false;
    const viaFeedback = () => { drawActs($('addActs'), [{ kind: 'button', id: 'addToFeedback', label: 'Send it as feedback', main: true }, { kind: 'submit', id: 'addSend', label: 'Check again', main: false }]); };
    if (!r || !out || (!out.status && !out.error)) { addResult('no', "Couldn't check it from here.", 'Send it as feedback instead and it will be looked at.'); viaFeedback(); return; }
    if (out.error) { addResult('no', "Couldn't check it.", out.error); return; }
    if (out.status === 'ok' && out.saved) {
      addResult('ok', out.title, out.detail, out.upcoming);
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
    if (t.closest('#addAnother')) { asking++; input().value = ''; $('addRes').hidden = true; checkAct(); input().focus(); return; }
    if (t.closest('#addToFeedback')) {
      const sel = $<HTMLSelectElement>('addRegion').selectedOptions[0]?.textContent ?? '';
      const msg = `Please add this source: ${input().value.trim()} (for ${addFor === 'events' ? 'Events' : ctx.sports[addFor]?.label ?? addFor}, ${sel})`;
      $<HTMLDialogElement>('addSheet').close();
      $('feedbackBtn').click();
      $<HTMLTextAreaElement>('feedbackText').value = msg;
    }
  });
  return open;
}
