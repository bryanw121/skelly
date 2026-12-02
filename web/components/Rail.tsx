// A sideways row of tiles ("On now near you") that works with a mouse too (#280): ‹ › buttons
// on a computer (hidden at either end), the mouse wheel scrolls it sideways, and a mouse can
// drag it. A drag never opens the tile it ends on. Phones swipe it as before (the buttons are
// for fine pointers only, styles.css). Each step moves by whole tiles and snaps.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { stepOf } from '../rail.js';

export function Rail({ label, children }: { label: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);

  const update = () => {
    const el = ref.current;
    if (el) setEdge({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
  };
  useEffect(() => {
    update();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children]);

  const go = (dir: 1 | -1) => {
    const el = ref.current;
    const tile = el?.firstElementChild as HTMLElement | null;
    if (!el) return;
    el.scrollBy({ left: dir * stepOf(el.clientWidth, tile ? tile.offsetWidth : 0, 10), behavior: 'smooth' });
  };
  const onWheel = (e: WheelEvent) => {
    const el = ref.current;
    // Only a mostly vertical wheel, and only while the row can still move that way: the page scrolls otherwise.
    if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const can = e.deltaY > 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 2 : el.scrollLeft > 2;
    if (!can) return;
    e.preventDefault();
    el.scrollBy({ left: e.deltaY });
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !ref.current) return;
    drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current, el = ref.current;
    if (!d || !el) return;
    if (Math.abs(e.clientX - d.x) > 5 && !d.moved) { d.moved = true; el.classList.add('dragging'); el.setPointerCapture?.(e.pointerId); }
    if (d.moved) el.scrollLeft = d.left - (e.clientX - d.x);
  };
  const onUp = () => {
    const d = drag.current, el = ref.current;
    drag.current = null;
    if (!el || !d?.moved) return;
    el.classList.remove('dragging');
    // The click that ends a drag isn't a tap on a tile.
    el.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); }, { capture: true, once: true });
  };

  return (
    <div class="rail-box">
      <button type="button" class="rail-arr prev" aria-label={`Back: ${label}`} hidden={edge.start} onClick={() => go(-1)}>‹</button>
      <div class="hm-rail" ref={ref} onScroll={update} onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>{children}</div>
      <button type="button" class="rail-arr next" aria-label={`More: ${label}`} hidden={edge.end} onClick={() => go(1)}>›</button>
    </div>
  );
}
