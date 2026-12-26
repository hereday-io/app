import { useCallback, useEffect, useRef } from 'react';

/** Spare history entries kept under the editor: enough for a few Backs in a
 *  row (close the panel, put the tool down, leave) with no tap in between. */
const SPARES = 3;

const spareOf = (state: unknown): number =>
  Number((state as { heredayBack?: number } | null)?.heredayBack) || 0;

/** The page these entries belong to: the event, whatever else is in the URL. */
const pageKey = () => `${window.location.pathname}?id=${new URLSearchParams(window.location.search).get('id')}`;

/**
 * The browser's Back button, and the swipe from the left edge that does the
 * same, inside the phone editor. Both would leave the page at once. This
 * puts a few entries for the same address on top of the editor's own, so
 * Back lands on one of those and `onBack` decides what it means: close what's
 * open, or save and then call the returned function to really go.
 *
 * The entries are added on a tap, never on load or on Back itself: browsers
 * skip entries a page added without one.
 */
export function useBackButton({ enabled, onBack, onNowhereToGo }: {
  enabled: boolean;
  onBack: () => void;
  /** The editor was the first page in this tab, so Back has no page to go to. */
  onNowhereToGo: () => void;
}): () => void {
  const handlers = useRef({ onBack, onNowhereToGo });
  handlers.current = { onBack, onNowhereToGo };
  const depthRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const page = pageKey();
    // Above zero when they come back to an editor they left with the arrow.
    depthRef.current = spareOf(window.history.state);

    const onTap = () => {
      if (pageKey() !== page) return;
      for (let i = spareOf(window.history.state) + 1; i <= SPARES; i++) {
        // Keep the rest of the state: the router stores its own keys there.
        window.history.pushState({ ...window.history.state, heredayBack: i }, '');
      }
      depthRef.current = SPARES;
    };
    const onPop = (e: PopStateEvent) => {
      if (pageKey() !== page) return;
      const before = depthRef.current;
      depthRef.current = spareOf(e.state);
      if (depthRef.current < before) handlers.current.onBack();
    };
    document.addEventListener('click', onTap, true);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onTap, true);
      window.removeEventListener('popstate', onPop);
    };
  }, [enabled]);

  return useCallback(() => {
    if (window.history.length <= SPARES + 1) { handlers.current.onNowhereToGo(); return; }
    window.history.go(-(depthRef.current + 1));
  }, []);
}
