import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import type { PoiStatus } from '@/types/mapEditor';

/**
 * How long the subscription may be down before `isLive` turns false. Covers
 * the first join and a quick reconnect, so neither flashes a warning.
 */
const DOWN_GRACE_MS = 5_000;

/**
 * Live subscription to poi_statuses rows for a single event.
 *
 * Public-map viewers open this hook on mount; it does:
 *   1. Initial SELECT to hydrate the current state for late joiners
 *      (so a spectator who opens the page mid-race sees the right
 *      colors without waiting for the next volunteer update).
 *   2. postgres_changes subscription on INSERT/UPDATE/DELETE of
 *      poi_statuses filtered by event_id, merging into state as
 *      deltas arrive.
 *   3. Another SELECT each time that subscription goes live. Changes made
 *      while it was down, or before it first started, are never replayed.
 *
 * Returns `statuses`, a Map keyed by poi_id. Consumers look up their
 * POI's status and update marker overlays / popover copy accordingly.
 *
 * If a SELECT fails, `loadError` holds the raw error until a later one
 * succeeds, and `statuses` keeps what it had. `hasLoaded` says what that is:
 * a full list that may be out of date, or (if no SELECT has succeeded yet)
 * only the rows realtime has delivered. The public map ignores both
 * (unknown = open); the Ops Center must show the error.
 *
 * `isLive` is false once the subscription has been down for DOWN_GRACE_MS,
 * so `statuses` may be missing changes. A connection that dies silently is
 * only noticed by the client's heartbeat, which can take another 30 s or so.
 *
 * Pattern mirrors useTrackingSubscription — same channel + cleanup
 * lifecycle, different subscription source (postgres_changes vs.
 * broadcast).
 */
export function usePoiStatuses(eventId: string | null, enabled: boolean = true) {
  const [statuses, setStatuses] = useState<Map<string, PoiStatus>>(new Map());
  const [loadError, setLoadError] = useState<unknown>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLive, setIsLive] = useState(true);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const loadRef = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    setLoadError(null);
    setHasLoaded(false);
    setIsLive(true);
    if (!eventId || !enabled) {
      setStatuses(new Map());
      return;
    }

    let cancelled = false;
    // Markers changed by realtime while a SELECT is in flight. The SELECT
    // may have read them before the change, so realtime wins for these and
    // the SELECT wins for the rest. Arrival order decides, not updated_at:
    // organizer overrides stamp that from the browser's clock.
    const changedDuringLoad = new Set<string>();

    // 1. Hydrate initial state. Anon RLS allows SELECT on poi_statuses
    // so this works from the public map without auth.
    const load = async () => {
      changedDuringLoad.clear();
      const { data, error } = await supabase
        .from('poi_statuses')
        .select('*')
        .eq('event_id', eventId);
      if (cancelled) return;
      if (error) {
        console.warn('[usePoiStatuses] fetch failed', error);
        setLoadError(error);
        return;
      }
      const rows = (data ?? []) as PoiStatus[];
      const keep = new Set(changedDuringLoad);
      setStatuses((prev) => {
        const next = new Map(rows.map((row) => [row.poi_id, row]));
        for (const id of keep) {
          const live = prev.get(id);
          if (live) next.set(id, live);
          else next.delete(id); // deleted while we were loading
        }
        return next;
      });
      setLoadError(null);
      setHasLoaded(true);
    };
    // Set when the subscription goes live during a load. That load may have
    // read the table too early, so it needs another one after it.
    let loadAgain = false;
    const loadUntilCurrent = async () => {
      do {
        loadAgain = false;
        await load();
      } while (loadAgain && !cancelled);
    };
    // A retry while one is already running joins it, so changedDuringLoad
    // only ever belongs to one load.
    let inFlight: Promise<void> | null = null;
    loadRef.current = () => (inFlight ??= loadUntilCurrent().finally(() => { inFlight = null; }));
    // Don't wait for the subscription: it can be slow, or never connect.
    void loadRef.current();

    let downTimer: ReturnType<typeof setTimeout> | undefined;
    const markDown = () => {
      if (cancelled) return;
      // Every failed rejoin reports again; count from the first one.
      downTimer ??= setTimeout(() => setIsLive(false), DOWN_GRACE_MS);
    };
    const markLive = () => {
      clearTimeout(downTimer);
      downTimer = undefined;
      setIsLive(true);
    };
    markDown(); // Not joined yet.

    // 2. Subscribe to realtime changes.
    const channel = supabase
      .channel(`poi-statuses:${eventId}`)
      // 3. Reload when changes start flowing. The server sends this message
      // after every join, and after re-subscribing on its own. subscribe()'s
      // SUBSCRIBED status is too early: it comes before changes flow.
      .on('system', {}, (message: { extension?: string; status?: string }) => {
        if (cancelled || message.extension !== 'postgres_changes') return;
        if (message.status !== 'ok') {
          markDown();
          return;
        }
        markLive();
        loadAgain = true;
        void loadRef.current();
      })
      .on(
        // @ts-expect-error — supabase-js v2 typings for postgres_changes
        // expect a narrow literal and get picky; runtime is correct.
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'poi_statuses',
          filter: `event_id=eq.${eventId}`,
        },
        (payload: {
          eventType: 'INSERT' | 'UPDATE' | 'DELETE';
          new: PoiStatus | null;
          old: PoiStatus | null;
        }) => {
          const changedId = (payload.eventType === 'DELETE' ? payload.old : payload.new)?.poi_id;
          if (changedId) changedDuringLoad.add(changedId);
          setStatuses((prev) => {
            const next = new Map(prev);
            if (payload.eventType === 'DELETE') {
              const id = payload.old?.poi_id;
              if (id) next.delete(id);
            } else if (payload.new) {
              next.set(payload.new.poi_id, payload.new);
            }
            return next;
          });
        },
      );

    channel.subscribe((status) => {
      // SUBSCRIBED doesn't mean live yet: see the system message above.
      if (status !== 'SUBSCRIBED') markDown();
    });
    channelRef.current = channel;

    return () => {
      cancelled = true;
      clearTimeout(downTimer);
      loadRef.current = () => Promise.resolve();
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [eventId, enabled]);

  const retry = useCallback(() => loadRef.current(), []);

  return { statuses, loadError, hasLoaded, isLive, retry };
}
