import { useCallback, useEffect, useState } from 'react';
import { Radio, TrendingUp, Users } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';
import { poiTone } from '@/lib/pois';
import type { PoiStatusState } from '@/types/mapEditor';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import { type OpsEvent, STATUS_LABEL, formatAgo } from './shared';

interface ActivityItem {
  id: string;
  kind: 'status' | 'subscriber' | 'scouted';
  title: string;
  sub: string;
  icon: 'status' | 'subscriber' | 'scouted';
  at: number;
}

const ActivityFeed = ({
  event,
  scoutedPois,
}: {
  event: OpsEvent;
  scoutedPois: ScoutedPoiRecord[];
}) => {
  const [items, setItems] = useState<ActivityItem[] | null>(null);

  const fetchItems = useCallback(async () => {
    if (!event.id) return;
    const [historyRes, subsRes] = await Promise.all([
      supabase
        .from('poi_status_history')
        .select('id, poi_id, state, note, updated_by_name, created_at')
        .eq('event_id', event.id)
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('event_subscribers')
        .select('id, email, created_at, source')
        .eq('event_id', event.id)
        .is('unsubscribed_at', null)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    const list: ActivityItem[] = [];

    (historyRes.data ?? []).forEach((h) => {
      const typedH = h as {
        id: number;
        poi_id: string;
        state: string;
        note: string | null;
        updated_by_name: string | null;
        created_at: string;
      };
      const poi = event.pois.find((p) => p.id === typedH.poi_id);
      const label = poi?.title || poiTone(poi?.type ?? 'custom').label || 'Marker';
      const who = typedH.updated_by_name || 'A volunteer';
      list.push({
        id: `status-${typedH.id}`,
        kind: 'status',
        title: `${who} marked ${label} ${STATUS_LABEL[typedH.state as PoiStatusState] ?? typedH.state}`,
        sub: typedH.note ? `“${typedH.note}”` : '',
        icon: 'status',
        at: Date.parse(typedH.created_at),
      });
    });

    (subsRes.data ?? []).forEach((s) => {
      const typedS = s as { id: number; email: string; created_at: string; source: string | null };
      list.push({
        id: `sub-${typedS.id}`,
        kind: 'subscriber',
        title: `New subscriber: ${typedS.email}`,
        sub: typedS.source ? `via ${typedS.source}` : '',
        icon: 'subscriber',
        at: Date.parse(typedS.created_at),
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
    setItems(list.slice(0, 50));
  }, [event.id, event.pois, scoutedPois]);

  useEffect(() => {
    fetchItems();
    // Poll every 30s — feed is organizer-only, low-volume, and
    // the per-event query is cheap. Keeps the surface feeling alive
    // during a race without subscribing to three separate tables.
    const t = setInterval(() => { void fetchItems(); }, 30_000);
    return () => clearInterval(t);
  }, [fetchItems]);

  return (
    <section className="rounded-[14px] border border-border bg-card overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Activity
          </h2>
          <span className="inline-flex items-center gap-1 text-[10px] font-display font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
            Live
          </span>
        </div>
        <span className="text-[11.5px] text-muted-foreground font-display">
          {items === null ? '…' : `last ${items.length}`}
        </span>
      </header>
      {items === null ? (
        <div className="p-5"><Skeleton className="h-20 w-full" /></div>
      ) : items.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">
          No activity yet. Updates will appear here as volunteers report statuses and runners subscribe.
        </p>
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
