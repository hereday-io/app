import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import type { PoiStatus } from '@/types/mapEditor';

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
 *
 * Returns `statuses`, a Map keyed by poi_id. Consumers look up their
 * POI's status and update marker overlays / popover copy accordingly.
 *
 * If the SELECT fails, `loadError` holds the raw error until a `retry`
 * succeeds. Realtime rows still arrive meanwhile, so `statuses` can be
 * partly filled while `loadError` is set. The public map ignores it
 * (unknown = open); the Ops Center must show it.
 *
 * Pattern mirrors useTrackingSubscription — same channel + cleanup
 * lifecycle, different subscription source (postgres_changes vs.
 * broadcast).
 */
export function usePoiStatuses(eventId: string | null, enabled: boolean = true) {
  const [statuses, setStatuses] = useState<Map<string, PoiStatus>>(new Map());
  const [loadError, setLoadError] = useState<unknown>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const loadRef = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    setLoadError(null);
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
    };
    // A retry while one is already running joins it, so the set above only
    // ever belongs to one load.
    let inFlight: Promise<void> | null = null;
    loadRef.current = () => (inFlight ??= load().finally(() => { inFlight = null; }));
    void loadRef.current();

    // 2. Subscribe to realtime changes.
    const channel = supabase
      .channel(`poi-statuses:${eventId}`)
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

    channel.subscribe();
    channelRef.current = channel;

    return () => {
      cancelled = true;
      loadRef.current = () => Promise.resolve();
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [eventId, enabled]);

  const retry = useCallback(() => loadRef.current(), []);

  return { statuses, loadError, retry };
}
