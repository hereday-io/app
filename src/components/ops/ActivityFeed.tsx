import { useCallback, useEffect, useMemo, useState } from 'react';
import { Radio, TrendingUp, Users } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';
import { poiTone } from '@/lib/pois';
import { unwrap } from '@/lib/unwrap';
import { userFacingError } from '@/lib/userFacingError';
import type { PoiStatusState } from '@/types/mapEditor';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import { PanelLoadError } from './GatingScreens';
import { type OpsEvent, STATUS_LABEL, formatAgo } from './shared';

interface ActivityItem {
  id: string;
  kind: 'status' | 'subscriber' | 'scouted';
  title: string;
  sub: string;
  icon: 'status' | 'subscriber' | 'scouted';
  at: number;
}

interface HistoryRow {
  id: number;
  poi_id: string;
  state: string;
  note: string | null;
  updated_by_name: string | null;
  created_at: string;
}

interface SubscriberRow {
  id: number;
  email: string;
  created_at: string;
  source: string | null;
}

const ActivityFeed = ({
  event,
  scoutedPois,
}: {
  event: OpsEvent;
  scoutedPois: ScoutedPoiRecord[];
}) => {
  // null = never loaded. The two sources succeed or fail separately, so
  // one bad query doesn't hide what the other returned.
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [subscribers, setSubscribers] = useState<SubscriberRow[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [subscribersError, setSubscribersError] = useState<string | null>(null);

  const fetchItems = useCallback(async () => {
    if (!event.id) return;
    const [historyRes, subsRes] = await Promise.allSettled([
      supabase
        .from('poi_status_history')
        .select('id, poi_id, state, note, updated_by_name, created_at')
        .eq('event_id', event.id)
        .order('created_at', { ascending: false })
        .limit(50)
        .then(unwrap),
      supabase
        .from('event_subscribers')
        .select('id, email, created_at, source')
        .eq('event_id', event.id)
        .is('unsubscribed_at', null)
        .order('created_at', { ascending: false })
        .limit(50)
        .then(unwrap),
    ]);

    // On failure keep the rows we already have and flag them instead.
    if (historyRes.status === 'fulfilled') {
      setHistory((historyRes.value ?? []) as HistoryRow[]);
      setHistoryError(null);
    } else {
      setHistoryError(userFacingError(historyRes.reason, { action: 'load recent activity', logLabel: 'OpsCenter activity history' }).description);
    }
    if (subsRes.status === 'fulfilled') {
      setSubscribers((subsRes.value ?? []) as SubscriberRow[]);
      setSubscribersError(null);
    } else {
      setSubscribersError(userFacingError(subsRes.reason, { action: 'load recent activity', logLabel: 'OpsCenter activity subscribers' }).description);
    }
  }, [event.id]);

  useEffect(() => {
    fetchItems();
    // Poll every 30s — feed is organizer-only, low-volume, and
    // the per-event query is cheap. Keeps the surface feeling alive
    // during a race without subscribing to three separate tables.
    const t = setInterval(() => { void fetchItems(); }, 30_000);
    return () => clearInterval(t);
  }, [fetchItems]);

  const items = useMemo(() => {
    const list: ActivityItem[] = [];

    (history ?? []).forEach((h) => {
      const poi = event.pois.find((p) => p.id === h.poi_id);
      const label = poi?.title || poiTone(poi?.type ?? 'custom').label || 'Marker';
      const who = h.updated_by_name || 'A volunteer';
      list.push({
        id: `status-${h.id}`,
        kind: 'status',
        title: `${who} marked ${label} ${STATUS_LABEL[h.state as PoiStatusState] ?? h.state}`,
        sub: h.note ? `“${h.note}”` : '',
        icon: 'status',
        at: Date.parse(h.created_at),
      });
    });

    (subscribers ?? []).forEach((s) => {
      list.push({
        id: `sub-${s.id}`,
        kind: 'subscriber',
        title: `New subscriber: ${s.email}`,
        sub: s.source ? `via ${s.source}` : '',
        icon: 'subscriber',
        at: Date.parse(s.created_at),
      });
    });

    scoutedPois.forEach((p) => {
      list.push({
        id: `scout-${p.id}`,
        kind: 'scouted',
        title: `Scouted: ${p.title || poiTone(p.type).label}`,
        sub: `pending review`,
        icon: 'scouted',
        at: Date.parse(p.scouted_at),
      });
    });

    list.sort((a, b) => b.at - a.at);
    return list.slice(0, 50);
  }, [history, subscribers, event.pois, scoutedPois]);

  const loading = (history === null && !historyError) || (subscribers === null && !subscribersError);
  const loadError = historyError ?? subscribersError;

  // Say which source failed, and whether it's absent or just old.
  const failed = [
    ...(historyError ? [{ name: 'status updates', stale: !!history?.length }] : []),
    ...(subscribersError ? [{ name: 'subscribers', stale: !!subscribers?.length }] : []),
  ];
  const missing = failed.filter((f) => !f.stale).map((f) => f.name).join(' or ');
  const errorTitle = missing ? `Couldn't load ${missing}` : `Couldn't refresh ${failed.map((f) => f.name).join(' or ')}`;
  const errorNote = missing ? 'This list is incomplete.' : 'This list may be out of date.';

  return (
    <section className="rounded-[14px] border border-border bg-card overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Activity
          </h2>
          {!loadError && (
            <span className="inline-flex items-center gap-1 text-[10px] font-display font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
              </span>
              Live
            </span>
          )}
        </div>
        <span className="text-[11.5px] text-muted-foreground font-display">
          {loading ? '…' : loadError && items.length === 0 ? '' : `last ${items.length}`}
        </span>
      </header>
      {!loading && loadError && (
        <PanelLoadError
          inline={items.length > 0}
          className={items.length > 0 ? 'px-5 py-2.5 border-b border-border' : 'px-5 py-8'}
          title={errorTitle}
          message={items.length > 0 ? `${errorNote} ${loadError}` : loadError}
          onRetry={fetchItems}
        />
      )}
      {loading ? (
        <div className="p-5"><Skeleton className="h-20 w-full" /></div>
      ) : items.length === 0 ? (
        !loadError && (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            No activity yet. Updates will appear here as volunteers report statuses and runners subscribe.
          </p>
        )
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="px-5 py-3 flex items-start gap-3">
              <ActivityIcon kind={item.icon} />
              <div className="flex-1 min-w-0">
                <p className="text-[13px] text-foreground leading-snug">{item.title}</p>
                {item.sub && (
                  <p className="text-[11.5px] text-muted-foreground mt-0.5 leading-snug">{item.sub}</p>
                )}
              </div>
              <span className="text-[11px] text-muted-foreground shrink-0 font-display">{formatAgo(item.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

const ActivityIcon = ({ kind }: { kind: 'status' | 'subscriber' | 'scouted' }) => {
  if (kind === 'status') {
    return (
      <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
        <Radio className="h-3.5 w-3.5" />
      </div>
    );
  }
  if (kind === 'subscriber') {
    return (
      <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
        <Users className="h-3.5 w-3.5" />
      </div>
    );
  }
  return (
    <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0 mt-0.5">
      <span className="text-[13px]">🧭</span>
    </div>
  );
};

export default ActivityFeed;
