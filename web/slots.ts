// Empty places the page leaves for code that comes later: web/taste.ts fills the top of Events, Been to
// and the event sheet's part about picks (after the first screen); the iOS app's own code (web/picks.ts,
// #416) fills its card on Saved, so none of that is in the website.
import type { SkellyEvent } from './types';

export type SlotName = 'saved' | 'events-top' | 'been' | 'pick-tag' | 'pick';
type Filler = (el: HTMLElement, ev?: SkellyEvent) => void;
const here = new Map<SlotName, [HTMLElement, SkellyEvent?]>();
const fill: Partial<Record<SlotName, Filler>> = {};

export const inApp = () => document.documentElement.classList.contains('app'); // web/native-app.js
/** The ref of an empty element: filled at every draw, or as soon as the app's code is here. */
export const slot = (name: SlotName, ev?: SkellyEvent) => (el: HTMLElement | null) => {
  if (!el) { here.delete(name); return; }
  here.set(name, [el, ev]);
  fill[name]?.(el, ev);
};
export function refill() { for (const [name, [el, ev]] of [...here]) fill[name]?.(el, ev); }
/** Who fills which places; each may be said by its own file. */
export function fillSlots(by: Partial<Record<SlotName, Filler>>) { Object.assign(fill, by); refill(); }
