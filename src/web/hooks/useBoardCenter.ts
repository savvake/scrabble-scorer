import {useEffect, useRef} from 'react';
import type {RefObject} from 'react';

// Tune these to the real heights of the sticky panel (top) and the rack (bottom).
const RESERVED_TOP_PX = 120;
const RESERVED_BOTTOM_PX = 170;
// How long to wait after the last scroll before snapping back.
const RECENTER_DELAY_MS = 1200;
// Drift smaller than this is ignored.
const RECENTER_THRESHOLD_PX = 24;

export function useBoardCenter<T extends HTMLElement>(
  enabled: boolean,
  recenterKey: string | number,
): RefObject<T | null> {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function' ||
      typeof window.scrollBy !== 'function'
    ) {
      return;
    }
    if (!window.matchMedia('(max-width: 1023px)').matches) return;

    // Vertical center of the free space between the top panel and the rack
    const desired = () =>
      RESERVED_TOP_PX + (window.innerHeight - RESERVED_TOP_PX - RESERVED_BOTTOM_PX) / 2;

    const clampedDelta = () => {
      const el = ref.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return 0;
      const rawDelta = rect.top + rect.height / 2 - desired();
      const maxDown = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight - window.scrollY,
      );
      const maxUp = -window.scrollY;
      return Math.max(maxUp, Math.min(maxDown, rawDelta));
    };

    let ignoreScrollUntil = 0;

    const center = (smooth: boolean) => {
      const delta = clampedDelta();
      if (Math.abs(delta) > 1) {
        ignoreScrollUntil = Date.now() + (smooth ? 500 : 100);
        window.scrollBy({top: delta, behavior: smooth ? 'smooth' : 'auto'});
      }
    };

    center(true);

    let timer: number | undefined;
    const onScroll = () => {
      if (Date.now() < ignoreScrollUntil) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Math.abs(clampedDelta()) > RECENTER_THRESHOLD_PX) center(true);
      }, RECENTER_DELAY_MS);
    };
    const onResize = () => center(false);

    window.addEventListener('scroll', onScroll, {passive: true});
    window.addEventListener('resize', onResize);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [enabled, recenterKey]);

  return ref;
}
