// What a link sets for one visit (Dec 6 2026). A shared link's Events filters (?what=, ?far=,
// ?free=, and the cleared filters of an ?event= link) show what the sender saw, but they are the
// sender's: saving them replaced the visitor's own remembered filters (Bryan's Pop-ups kept
// vanishing after he opened an event link). They are saved only once the visitor changes a filter.

/** The filters the page remembers before reading the address. */
export const keptFilters = (st) => ({ evWhat: [...st.evWhat], evFar: st.evFar, evFree: st.evFree });

/** What save() writes: the visitor's own filters while the ones on screen came from a link. */
export const filtersToSave = (st, kept) => (st.evLink ? kept : { evWhat: st.evWhat, evFar: st.evFar, evFree: st.evFree });

/** ?what= (already checked), ?far= and ?free= from the address: shown now, marked as the link's. */
export function applyLinkFilters(st, { what = [], far, free }) {
  if (what.length) { st.evWhat = [...new Set(what)]; st.evLink = true; }
  if (far !== undefined) { st.evFar = [5, 10, 15].includes(+far) ? +far : null; st.evLink = true; }
  if (free !== undefined) { st.evFree = free === '1'; st.evLink = true; }
}
