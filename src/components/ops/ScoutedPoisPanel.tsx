import { useMemo, useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { poiTone } from '@/lib/pois';
import { logEvent } from '@/lib/analytics';
import { errorToast } from '@/lib/userFacingError';
import type { RoutePoi } from '@/types/mapEditor';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import { type OpsEvent, formatAgo } from './shared';

const ScoutedPoisPanel = ({
  event,
  scoutedPois,
  onUpdated,
}: {
  event: OpsEvent;
  scoutedPois: ScoutedPoiRecord[];
  onUpdated: () => void;
}) => {
  const { toast } = useToast();
  const [mutating, setMutating] = useState<string | null>(null);

  const ordered = useMemo(
    () => [...scoutedPois].sort((a, b) => Date.parse(b.scouted_at) - Date.parse(a.scouted_at)),
    [scoutedPois],
  );

  const persist = async (nextPois: RoutePoi[], nextScouted: ScoutedPoiRecord[]) => {
    const { error } = await supabase
      .from('events')
      .update({
        pois: nextPois as unknown as Json,
        scouted_pois: nextScouted as unknown as Json,
        poi_count: nextPois.length,
      })
      .eq('id', event.id);
    if (error) throw error;
  };

  const handleAccept = async (poi: ScoutedPoiRecord) => {
    setMutating(poi.id);
    try {
      // Strip scouted_* fields when promoting into events.pois
      const { scouted_at: _, scouted_via_token: __, ...clean } = poi as ScoutedPoiRecord & {
        scouted_at: string;
        scouted_via_token: string;
      };
      const nextPois = [...event.pois, clean as RoutePoi];
      const nextScouted = scoutedPois.filter((p) => p.id !== poi.id);
      await persist(nextPois, nextScouted);
      onUpdated();
      toast({ title: 'Accepted — marker added to your event' });
      logEvent('scouted_poi_accepted', event.id, { poi_id: poi.id });
    } catch (err) {
      toast(errorToast(err, { action: 'add this marker', logLabel: 'OpsCenter accept scouted' }));
    } finally {
      setMutating(null);
    }
  };

  const handleReject = async (poi: ScoutedPoiRecord) => {
    setMutating(poi.id);
    try {
      const nextScouted = scoutedPois.filter((p) => p.id !== poi.id);
      await persist(event.pois, nextScouted);
      onUpdated();
      toast({ title: 'Dismissed' });
      logEvent('scouted_poi_rejected', event.id, { poi_id: poi.id });
    } catch (err) {
      toast(errorToast(err, { action: 'dismiss this marker', logLabel: 'OpsCenter reject scouted' }));
    } finally {
      setMutating(null);
    }
  };

  if (ordered.length === 0) return null;

  return (
    <section className="rounded-[14px] border border-border bg-card overflow-hidden" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-amber-500/10 text-amber-600 flex items-center justify-center">
            <span className="text-[13px]">🧭</span>
          </div>
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Scouted markers
          </h2>
          <span
            className="font-display font-semibold text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 rounded-full"
            style={{ background: 'hsl(38 92% 50%)', color: 'white' }}
          >
            {ordered.length} pending
          </span>
        </div>
      </header>
      <ul className="divide-y divide-border">
        {ordered.map((poi) => {
          const tone = poiTone(poi.type);
          const isMut = mutating === poi.id;
          return (
            <li key={poi.id} className="px-5 py-3 flex items-start gap-3">
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0 border-2"
                style={{ background: `${tone.dot}15`, borderColor: `${tone.dot}40` }}
              >
                {tone.emoji}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-semibold text-foreground truncate">
                  {poi.title || tone.label}
                </p>
                <p className="text-[11.5px] text-muted-foreground">
                  {tone.label} · scouted {formatAgo(poi.scouted_at)}
                </p>
                {poi.description && (
                  <p className="text-[12.5px] text-foreground/85 leading-snug mt-1">{poi.description}</p>
                )}
                <div className="flex items-center gap-2 mt-2">
                  <Button
                    size="sm"
                    className="h-9 sm:h-7 gap-1.5 text-[12px]"
                    onClick={() => handleAccept(poi)}
                    disabled={isMut}
                  >
                    <Check className="h-3 w-3" />
                    Accept
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 sm:h-7 text-[12px] text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    onClick={() => handleReject(poi)}
                    disabled={isMut}
                  >
                    <Trash2 className="h-3 w-3 mr-1" />
                    Dismiss
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 sm:h-7 text-[12px] ml-auto"
                    onClick={() => window.open(`/editor?id=${event.id}&focus=${poi.id}`, '_blank', 'noopener,noreferrer')}
                  >
                    Open in editor →
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default ScoutedPoisPanel;
