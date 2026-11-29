// The one way the site draws Preact into a page element (#252). Preact's render() keeps whatever
// was in the element before its first draw, so the static "Loading events…" placeholders in
// index.html stayed under the drawn lists forever. mount() clears those the first time it draws
// into an element; later draws are ordinary Preact updates. test/mount.test.mjs keeps every
// component on it.
import { render, type ComponentChild } from 'preact';

const drawn = new WeakSet<Element>();

export function mount(vnode: ComponentChild, el: HTMLElement) {
  if (!drawn.has(el)) {
    drawn.add(el);
    el.textContent = '';
  }
  render(vnode, el);
}
