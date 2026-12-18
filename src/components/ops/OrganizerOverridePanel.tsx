import { useMemo, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { poiTone } from '@/lib/pois';
import { STATUS_DOT_COLORS } from '@/lib/mapMarkers';
import { logEvent } from '@/lib/analytics';
import { errorToast } from '@/lib/userFacingError';
import type { PoiStatusState, RoutePoi } from '@/types/mapEditor';
import { type OpsEvent, STATUS_LABEL } from './shared';

// Organizer override panel — set any marker's status directly
// No "Moved": a moved status needs the new location (poi_statuses has a
// CHECK for it) and this panel has no map to pick one on. Same call as
// VOLUNTEER_STATES on the volunteer page. A Moved status already on a
// marker still reads "Currently Moved" via STATUS_LABEL.
const OVERRIDE_STATES: Array<{ state: PoiStatusState; label: string; color: string }> = [
  { state: 'open', label: 'Open', color: STATUS_DOT_COLORS.open },
  { state: 'low', label: 'Low', color: STATUS_DOT_COLORS.low },
  { state: 'closed', label: 'Closed', color: STATUS_DOT_COLORS.closed },
];

const OrganizerOverridePanel = ({
  event,
  statuses,
  statusesFailed,
}: {
  event: OpsEvent;
  statuses: Map<string, { state: string; poi_id: string }>;
  /** Statuses didn't load, so a marker with none may still have been reported. */
  statusesFailed: boolean;
}) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [mutating, setMutating] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Skip auto-placed start/finish — the editor owns those. Organizer
  // shouldn't be flipping "race finish line is LOW" from an ops panel.
  const markers = useMemo(
    () => event.pois.filter((p) => !p.id.startsWith('auto-start-') && !p.id.startsWith('auto-finish-')),
    [event.pois],
  );

  if (markers.length === 0) return null;

  const visible = expanded ? markers : markers.slice(0, 3);
  const hiddenCount = markers.length - visible.length;

  const setStatus = async (poi: RoutePoi, state: PoiStatusState) => {
    if (!user) return;
    setMutating(poi.id);
    const nowIso = new Date().toISOString();
    try {
      // Upsert current state
      const { error: upsertErr } = await supabase
        .from('poi_statuses')
        .upsert(
          {
            event_id: event.id,
            poi_id: poi.id,
            state,
            note: null,
            moved_to_lng: null,
            moved_to_lat: null,
            updated_by_name: 'Organizer',
            updated_via_token: 'organizer',
            updated_at: nowIso,
          },
          { onConflict: 'event_id,poi_id' },
        );
      if (upsertErr) throw upsertErr;

      // Append to history
      const { error: histErr } = await supabase.from('poi_status_history').insert({
        event_id: event.id,
        poi_id: poi.id,
        state,
        note: null,
        moved_to_lng: null,
        moved_to_lat: null,
        updated_by_name: 'Organizer',
        updated_via_token: 'organizer',
      });
      if (histErr) console.warn('[OpsCenter] history insert failed (non-fatal)', histErr);

      logEvent('poi_status_organizer_override', event.id, { poi_id: poi.id, state });
      toast({
        title: `Marked ${poi.title || poiTone(poi.type).label} ${OVERRIDE_STATES.find((s) => s.state === state)?.label}`,
      });
    } catch (err) {
      toast(errorToast(err, { action: 'update this marker', logLabel: 'OpsCenter override' }));
    } finally {
      setMutating(null);
    }
  };

  return (
    <section
      className="rounded-[14px] border border-border bg-card overflow-hidden"
      style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}
    >
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2 min-w-0">
          <Megaphone className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Override status
          </h2>
        </div>
        <span className="text-[11.5px] text-muted-foreground font-display">
          {markers.length} marker{markers.length === 1 ? '' : 's'}
        </span>
      </header>
      <p className="px-5 pt-3 pb-1 text-[11.5px] text-muted-foreground leading-snug">
        Set a marker's status directly when no volunteer is at the station.
      </p>
      <ul className="divide-y divide-border">
        {visible.map((poi) => {
          const tone = poiTone(poi.type);
          const current = statuses.get(poi.id);
          const isMut = mutating === poi.id;
          return (
            <li key={poi.id} className="px-5 py-3 space-y-2">
              <div className="flex items-center gap-3">
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-base shrink-0 border-2"
                  style={{ background: `${tone.dot}15`, borderColor: `${tone.dot}40` }}
                >
                  {tone.emoji}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-foreground truncate">
                    {poi.title || tone.label}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {current
                      ? `Currently ${STATUS_LABEL[current.state as PoiStatusState] ?? current.state}`
                      : statusesFailed
                        ? "Couldn't load current status"
                        : 'Not yet reported'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {OVERRIDE_STATES.map((s) => {
                  const isActive = current?.state === s.state;
                  return (
                    <button
                      key={s.state}
                      type="button"
                      onClick={() => setStatus(poi, s.state)}
                      disabled={isMut}
                      className={`h-8 rounded-md text-[11.5px] font-display font-semibold transition-all disabled:opacity-50 ${
                        isActive
                          ? 'text-white shadow-sm'
                          : 'text-muted-foreground bg-secondary/60 hover:bg-secondary'
                      }`}
                      style={isActive ? { background: s.color } : undefined}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full px-5 py-2 text-[12px] text-muted-foreground hover:text-foreground hover:bg-muted/40 border-t border-border transition-colors"
        >
          Show {hiddenCount} more marker{hiddenCount === 1 ? '' : 's'} →
        </button>
      )}
    </section>
  );
};

export default OrganizerOverridePanel;
