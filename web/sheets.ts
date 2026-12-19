// The bottom sheets (<dialog class="sheet">), moved out of web/app.js (#191): open one from the
// control that opened it (focus goes back there when it closes), close them all, and a tap on the
// dimmed backdrop or on anything marked data-close (✕, Show, a calendar link) closes the sheet.
type Sheet = HTMLDialogElement & { returnTo?: HTMLElement | null };
const sheets = () => [...document.querySelectorAll<Sheet>('dialog.sheet')];

export function openSheet(id: string, opener?: Element | null) {
  const d = document.getElementById(id) as Sheet | null;
  if (!d || d.open) return;
  d.returnTo = (opener as HTMLElement | null) ?? null;
  d.showModal();
  // Focus the chosen option, so the keyboard and screen readers start where the choice is.
  (d.querySelector<HTMLElement>('[aria-pressed="true"]') || d.querySelector<HTMLElement>('button'))?.focus();
}

export function closeSheets() { for (const d of sheets()) if (d.open) d.close(); }

/** Once, at start: focus returns to the opener, and the backdrop and data-close close. */
export function initSheets() {
  for (const d of sheets()) {
    d.addEventListener('close', () => { if (d.returnTo?.isConnected) d.returnTo.focus(); d.returnTo = null; });
    // A tap on the dimmed backdrop lands on the dialog itself (the content is inside .sheet-in).
    d.addEventListener('click', (e) => {
      if ((e.target as Element).closest('[data-close]')) { d.close(); return; }
      if (e.target !== d) return;
      const r = d.getBoundingClientRect(); // the dialog's own box is the sheet; outside it is the backdrop
      if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) d.close();
    });
  }
}
