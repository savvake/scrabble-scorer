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
    deps: unknown[],
): RefObject<T | null> {
    const ref = useRef<T | null>(null);

    useEffect(() => {
        if (!enabled) return;
        if (!window.matchMedia('(max-width: 1023px)').matches) return;

        // Vertical center of the free space between the top panel and the rack
        const desired = () =>
        RESERVED_TOP_PX + (window.innerHeight - RESERVED_TOP_PX - RESERVED_BOTTOM_PX) / 2;

        const offset = () => {
            const el = ref.current;
            if (!el) return 0;
            const rect = el.getBoundingClientRect();
            return rect.top + rect.height / 2 - desired();
        };

        const center = (smooth: boolean) => {
            const delta = offset();
            if (Math.abs(delta) > 1) {
                window.scrollBy({top: delta, behavior: smooth ? 'smooth' : 'auto'});
            }
        };

        center(true);

        let timer: number | undefined;
        const onScroll = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                if (Math.abs(offset()) > RECENTER_THRESHOLD_PX) center(true);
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
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, ...deps]);

    return ref;
}
