// Something whose words are still on their way (#330) asks for them once it comes near the screen.
import { useEffect, useRef } from 'preact/hooks';

/** A ref for the element; `ask` runs once when it is about to be seen (`null`: nothing to ask for). */
export function useSeen<T extends Element>(key: string, ask: (() => void) | null) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!ask) return;
    const seen = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { seen.disconnect(); ask(); } }, { rootMargin: '800px 0px' });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [key, !ask]);
  return ref;
}
