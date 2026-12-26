import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { errorToast } from '@/lib/userFacingError';
import type { EventRoute, RoutePoi } from '@/types/mapEditor';

/**
 * Saves the event ~2s after the last edit and when the editor closes,
 * retries a failed save three times, and warns before closing the tab with
 * unsaved changes.
 */
export function useAutosave({
  eventId, eventName, city, eventDate, routes, pois, scoutedPois,
  logoUrl, brandingStyle, trackingStart, trackingEnd,
  initialLoadCompleteRef, materializePoiImages, setStatusText,
}: {
  eventId: string | null;
  eventName: string;
  city: string;
  eventDate: string;
  routes: EventRoute[];
  pois: RoutePoi[];
  scoutedPois: ScoutedPoiRecord[];
  logoUrl: string | null;
  brandingStyle: 'none' | 'corner' | 'banner' | 'both';
  trackingStart: string | null;
  trackingEnd: string | null;
  /** False until the event has loaded, so loading never counts as an edit. */
  initialLoadCompleteRef: MutableRefObject<boolean>;
  materializePoiImages: (input: RoutePoi[]) => Promise<RoutePoi[]>;
  setStatusText: Dispatch<SetStateAction<string>>;
}) {
  const { toast } = useToast();
  const [isSaving, setIsSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle');
  // Countdown (seconds) until the next auto-retry of a failed save.
  // Drives the "Retrying in Ns…" chip label. Null when no retry is
  // pending — either never failed, already recovered, or we've run
  // out of auto-retries and now need the user to click.
  const [retryCountdown, setRetryCountdown] = useState<number | null>(null);
  const retryAttemptRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const isDirtyRef = useRef(false);
  /** Counts edits, so a save can tell whether one landed while it ran. */
  const editCountRef = useRef(0);
  /** The save on its way, so the next one can wait its turn. */
  const inFlightRef = useRef<Promise<unknown> | null>(null);
  const unmountedRef = useRef(false);

  // Clear any pending retry timers. Called on successful save, on
  // fresh user edits (so a dirty state restarts the clock), and on
  // unmount.
  const clearRetryTimers = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setRetryCountdown(null);
  }, []);

  const save = useCallback(async (opts: { silent?: boolean }, editsAtStart: number): Promise<boolean> => {
    if (!eventId) return false;
    // A manual click (non-silent) should cancel any pending auto-retry
    // — the user has decided to try now, not in 6s. Silent autosaves
    // triggered by the retry logic itself obviously must not wipe
    // their own scheduling; retryTimerRef has already fired by then
    // so there's nothing to cancel.
    if (!opts.silent) clearRetryTimers();
    setIsSaving(true);
    setSaveState('saving');
    if (!opts.silent) setStatusText('Saving...');

    const cleanPois = await materializePoiImages(pois);

    const { data: savedRows, error } = await supabase.from('events')
      .update({
        name: eventName,
        city: city || null,
        event_date: eventDate || null,
        routes: JSON.parse(JSON.stringify(routes)),
        pois: JSON.parse(JSON.stringify(cleanPois)),
        scouted_pois: JSON.parse(JSON.stringify(scoutedPois)),
        route_count: routes.length,
        poi_count: cleanPois.length,
        logo_url: logoUrl,
        branding_style: brandingStyle,
        tracking_start: trackingStart,
        tracking_end: trackingEnd,
      })
      .eq('id', eventId)
      .select('id');

    // No error but no row: RLS filtered the update because this account
    // no longer owns the event (e.g. an admin transferred it while this
    // tab was open). Retrying can't help, so say so instead of showing
    // "saved" over a write that went nowhere.
    if (!error && (savedRows?.length ?? 0) === 0) {
      isDirtyRef.current = false;
      retryAttemptRef.current = 0;
      clearRetryTimers();
      setSaveState('error');
      setStatusText('Save failed: no access.');
      toast({
        title: "Can't save: you no longer have access to this event",
        description: 'It may have been moved to another account. Reload to check.',
        variant: 'destructive',
      });
      setIsSaving(false);
      return false;
    }

    if (error && unmountedRef.current) {
      // The editor is gone, and so are the edits. No retries: they could
      // land on top of newer ones if the event has been opened again.
      toast(errorToast(error, { action: 'save your last changes', logLabel: 'RouteEditor save on leaving' }));
      return false;
    }
    if (error) {
      setSaveState('error');
      if (!opts.silent) {
        // Edits stay in memory, so the copy can promise nothing was lost.
        toast(errorToast(error, { action: 'save your changes', logLabel: 'RouteEditor save' }));
        setStatusText('Save failed.');
      }
      // Auto-retry: 3s → 6s → 12s. After three strikes, leave the
      // error chip in its clickable state so the user can take over.
      // Every retry rolls through this same handler, so a recovery
      // cleanly resets retryAttemptRef via the success branch below.
      const attempt = retryAttemptRef.current + 1;
      if (attempt <= 3) {
        retryAttemptRef.current = attempt;
        const delaySec = 3 * Math.pow(2, attempt - 1);
        setRetryCountdown(delaySec);
        // Visible 1hz countdown so the chip label feels alive instead
        // of stuck. The actual retry fires off the stored timeout.
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = setInterval(() => {
          setRetryCountdown((c) => (c !== null && c > 0 ? c - 1 : c));
        }, 1000);
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          if (countdownTimerRef.current) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          setRetryCountdown(null);
          // Retry is always silent — we don't want a parade of toasts.
          void handleSaveRef.current({ silent: true });
        }, delaySec * 1000);
      } else {
        // Out of automatic retries. Clear the countdown so the chip
        // switches back to "Save failed — retry" and waits for click.
        setRetryCountdown(null);
      }
    } else {
      // An edit made while this save was on its way isn't in it. Stay dirty
      // so the debounce below saves again; calling it saved would drop that
      // edit for good if it was the last one.
      const editedMeanwhile = editCountRef.current !== editsAtStart;
      isDirtyRef.current = editedMeanwhile;
      retryAttemptRef.current = 0;
      clearRetryTimers();
      setSaveState(editedMeanwhile ? 'dirty' : 'saved');
      setLastSavedAt(Date.now());
      if (!opts.silent) {
        toast({ title: 'Event saved' });
        setStatusText('Event saved.');
      }
    }
    setIsSaving(false);
    return !error;
  }, [eventId, eventName, city, eventDate, routes, pois, scoutedPois, logoUrl, brandingStyle, trackingStart, trackingEnd, toast, materializePoiImages, clearRetryTimers, setStatusText]);

  /** Resolves true once everything edited before the call is stored. Saves
   *  go one at a time: on a slow connection two at once can arrive in the
   *  wrong order, and the older one would win. `now` skips the queue, for a
   *  phone about to freeze the page. */
  const handleSave = useCallback(async (opts: { silent?: boolean; now?: boolean } = {}): Promise<boolean> => {
    const before = opts.now ? null : inFlightRef.current;
    const editsAtStart = editCountRef.current;
    const run = (async () => {
      if (before) {
        await before.catch(() => {});
        // The one ahead already took everything with it.
        if (opts.silent && !isDirtyRef.current) return true;
      }
      return save(opts, editsAtStart);
    })();
    inFlightRef.current = run;
    try {
      return await run;
    } finally {
      if (inFlightRef.current === run) inFlightRef.current = null;
    }
  }, [save]);
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  // ── Autosave ───────────────────────────────────────────────────────────
  // Mark dirty whenever editable state changes. The initialLoadCompleteRef
  // gate prevents the first load from flagging the event as dirty.
  useEffect(() => {
    if (!initialLoadCompleteRef.current) return;
    isDirtyRef.current = true;
    editCountRef.current += 1;
    setSaveState('dirty');
    // A fresh edit means whatever retry was queued is stale — the
    // retry would have sent old state. Reset the attempt counter so
    // the new dirty cycle gets its full 3-strike budget.
    retryAttemptRef.current = 0;
    clearRetryTimers();
  }, [eventName, city, eventDate, routes, pois, scoutedPois, logoUrl, brandingStyle, clearRetryTimers, initialLoadCompleteRef]);

  // Tear down any pending retry timers on unmount so they don't fire
  // into a detached component and trigger a "setState on unmounted"
  // warning (or worse, a ghost network call).
  useEffect(() => () => clearRetryTimers(), [clearRetryTimers]);

  // Debounced autosave: whenever dirty, schedule a silent save in ~2s.
  useEffect(() => {
    if (saveState !== 'dirty' || !eventId) return;
    const timer = setTimeout(() => {
      handleSave({ silent: true });
    }, 2000);
    return () => clearTimeout(timer);
  }, [saveState, eventId, handleSave]);

  // Phones freeze a page the moment you switch apps or lock the screen, so
  // the 2s debounce may never fire. Save on the way out, and again when a
  // lost connection comes back.
  useEffect(() => {
    const saveNow = () => { if (isDirtyRef.current) void handleSaveRef.current({ silent: true, now: true }); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') saveNow(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', saveNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', saveNow);
    };
  }, []);

  // Leaving for another page of the site inside the 2s debounce used to drop
  // the last edit: no tab closes, so nothing above notices.
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      // After a failed save they've been told, and chose to go.
      if (isDirtyRef.current && saveStateRef.current !== 'error') void handleSaveRef.current({ silent: true });
    };
  }, []);

  // beforeunload guard: only if there are truly-pending changes.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  return { handleSave, isSaving, saveState, lastSavedAt, retryCountdown };
}
