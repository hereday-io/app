import { useMemo } from 'react';
import { Radio } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { poiTone } from '@/lib/pois';
import { STATUS_DOT_COLORS } from '@/lib/mapMarkers';
import type { PoiStatusState, RoutePoi } from '@/types/mapEditor';
import { PanelLoadError } from './GatingScreens';
import { type OpsEvent, STATUS_LABEL, formatAgo } from './shared';

const STATUS_RANK: Record<PoiStatusState, number> = {
  closed: 0, // most urgent
  low: 1,
  moved: 2,
  open: 3, // least urgent
};

const LiveStatusesPanel = ({
  event,
  statuses,
  loadError,
  hasLoaded,
  isLive,
  onRetry,
  onOpenStatusDialog,
}: {
  event: OpsEvent;
  statuses: Map<string, { state: string; note: string | null; updated_by_name: string | null; updated_at: string; poi_id: string }>;
  loadError: string | null;
  /** The full list has loaded before, so an error means it may be out of date. */
  hasLoaded: boolean;
  /** False while the realtime connection is down, so changes aren't arriving. */
  isLive: boolean;
  onRetry: () => Promise<void>;
  onOpenStatusDialog: () => void;
}) => {
  const rows = useMemo(() => {
    const out: Array<{
      poi: RoutePoi | null;
      status: { state: PoiStatusState; note: string | null; updated_by_name: string | null; updated_at: string };
    }> = [];
    statuses.forEach((s) => {
      const poi = event.pois.find((p) => p.id === s.poi_id) ?? null;
      out.push({
        poi,
        status: {
          state: s.state as PoiStatusState,
          note: s.note,
          updated_by_name: s.updated_by_name,
          updated_at: s.updated_at,
        },
      });
    });
    return out.sort((a, b) => {
      const rankDiff = STATUS_RANK[a.status.state] - STATUS_RANK[b.status.state];
      if (rankDiff !== 0) return rankDiff;
      return Date.parse(b.status.updated_at) - Date.parse(a.status.updated_at);
    });
  }, [statuses, event.pois]);

  const needsAttention = rows.filter((r) => r.status.state !== 'open');
  const reported = rows.filter((r) => r.status.state === 'open');

  if (loadError && rows.length === 0) {
    return (
      <section className="rounded-[14px] border border-border bg-card p-5" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
        <PanelLoadError title="Couldn't load live statuses" message={loadError} onRetry={onRetry} />
      </section>
    );
  }

  return (
    <section className="rounded-[14px] border border-border bg-card overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2 min-w-0">
          <Radio className="h-4 w-4 text-primary shrink-0" />
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Live statuses
          </h2>
          {needsAttention.length > 0 && (
            <span
              className="font-display font-semibold text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 rounded-full"
              style={{ background: 'hsl(0 72% 55%)', color: 'white' }}
            >
              {needsAttention.length} needs attention
            </span>
          )}
        </div>
        <span className="text-[11.5px] text-muted-foreground font-display">
          {rows.length} update{rows.length === 1 ? '' : 's'} ·{' '}
          <span role="status" className={isLive ? undefined : 'font-semibold text-amber-700'}>
            {isLive ? 'live' : 'reconnecting…'}
          </span>
        </span>
      </header>

      {/* If the list never loaded, the rows here all arrived live. */}
      {loadError && (
        <PanelLoadError
          inline
          className="px-5 py-2.5 border-b border-border"
          title={hasLoaded ? "Couldn't refresh live statuses" : "Couldn't load earlier statuses"}
          message={`${hasLoaded ? 'This list may be out of date.' : 'This list is incomplete.'} ${loadError}`}
          onRetry={onRetry}
        />
      )}
      {rows.length === 0 ? (
        <div className="px-5 py-7 text-center space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              Waiting for the first volunteer update
            </p>
            <p className="text-[12.5px] text-muted-foreground max-w-xs mx-auto leading-snug">
              Create a volunteer link and share it with your course marshals — updates land here in real time.
            </p>
          </div>
          <Button size="sm" onClick={onOpenStatusDialog} className="gap-1.5">
            <Radio className="h-3 w-3" />
            Generate volunteer link
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {needsAttention.map((r) => (
            <StatusRow
              key={`na-${r.status.updated_at}-${r.poi?.id ?? 'unknown'}`}
              poi={r.poi}
              status={r.status}
              onFlyTo={() => window.open(`/editor?id=${event.id}&focus=${r.poi?.id ?? ''}`, '_blank', 'noopener,noreferrer')}
            />
          ))}
          {reported.length > 0 && needsAttention.length > 0 && (
            <li className="px-5 py-1.5 text-[10.5px] uppercase tracking-wider font-display font-semibold text-muted-foreground bg-muted/40">
              Reported open
            </li>
          )}
          {reported.map((r) => (
            <StatusRow
              key={`o-${r.status.updated_at}-${r.poi?.id ?? 'unknown'}`}
              poi={r.poi}
              status={r.status}
              onFlyTo={() => window.open(`/editor?id=${event.id}&focus=${r.poi?.id ?? ''}`, '_blank', 'noopener,noreferrer')}
              muted
            />
          ))}
        </ul>
      )}
    </section>
  );
};

const StatusRow = ({
  poi,
  status,
  onFlyTo,
  muted,
}: {
  poi: RoutePoi | null;
  status: { state: PoiStatusState; note: string | null; updated_by_name: string | null; updated_at: string };
  onFlyTo: () => void;
  muted?: boolean;
}) => {
  const tone = poi ? poiTone(poi.type) : null;
  const label = poi?.title || tone?.label || 'Unknown marker';
  const color = STATUS_DOT_COLORS[status.state];

  return (
    <li className={`flex items-start gap-3 px-5 py-3 ${muted ? 'opacity-70' : ''}`}>
      <div
        className="w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0 border-2"
        style={tone ? { background: `${tone.dot}15`, borderColor: `${tone.dot}40` } : {}}
      >
        {tone?.emoji ?? '📍'}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-[14px] font-semibold text-foreground truncate">{label}</p>
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-display font-semibold uppercase tracking-wider text-white"
            style={{ background: color }}
          >
            <span className="inline-block w-1 h-1 rounded-full bg-white" />
            {STATUS_LABEL[status.state]}
          </span>
        </div>
        <p className="text-[11.5px] text-muted-foreground mt-0.5">
          updated {formatAgo(status.updated_at)}
          {status.updated_by_name ? ` by ${status.updated_by_name}` : ''}
        </p>
        {status.note && (
          <p className="text-[12.5px] text-foreground/85 leading-snug mt-1 italic">
            “{status.note}”
          </p>
        )}
      </div>
      {poi && (
        <Button variant="ghost" size="sm" className="h-9 sm:h-7 text-[11.5px]" onClick={onFlyTo}>
          Open in editor
        </Button>
      )}
    </li>
  );
};

export default LiveStatusesPanel;
