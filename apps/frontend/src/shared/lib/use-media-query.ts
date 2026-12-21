import { useCallback, useSyncExternalStore } from 'react';

/** Úzká obrazovka pod breakpointem `sm`: výběry se tam otevírají jako spodní panel. */
export const COMPACT_QUERY = '(max-width: 639px)';

/** Živá shoda media query; bez `matchMedia` (SSR, jsdom) vrací `false`. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
    () => false,
  );
}

export const useCompactScreen = () => useMediaQuery(COMPACT_QUERY);
