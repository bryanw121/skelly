// Places in the page that only the iOS app fills (#416): the Saved list and the event sheet leave an
// empty element, and the app's own code (web/picks.ts) draws into it, so none of it is in the website.
import type { SkellyEvent } from './types';

export type SlotName = 'saved' | 'pick-tag' | 'pick';
type Filler = (el: HTMLElement, ev?: SkellyEvent) => void;
const here = new Map<SlotName, [HTMLElement, SkellyEvent?]>();
let fill: Record<SlotName, Filler> | null = null;

export const inApp = () => document.documentElement.classList.contains('app'); // web/native-app.js
/** The ref of an empty element: filled at every draw, or as soon as the app's code is here. */
export const slot = (name: SlotName, ev?: SkellyEvent) => (el: HTMLElement | null) => {
  if (!el) { here.delete(name); return; }
  here.set(name, [el, ev]);
  fill?.[name](el, ev);
};
export function refill() { if (fill) for (const [name, [el, ev]] of here) fill[name](el, ev); }
export function fillSlots(by: Record<SlotName, Filler>) { fill = by; refill(); }
