import type { EventRoute, PoiStatusState, RoutePoi, VolunteerEntry } from '@/types/mapEditor';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';

export interface OpsEvent {
  id: string;
  name: string;
  city: string | null;
  event_date: string | null;
  start_time: string | null;
  status: string;
  slug: string | null;
  paid_at: string | null;
  plan: string;
  pois: RoutePoi[];
  routes: EventRoute[];
  scouted_pois: ScoutedPoiRecord[];
  emergency_contacts: Record<string, string> | null;
  user_id: string;
  volunteer_roster: VolunteerEntry[];
  volunteer_active_minutes: number;
  volunteer_idle_hours: number;
}

export const STATUS_LABEL: Record<PoiStatusState, string> = {
  open: 'Open',
  low: 'Low',
  closed: 'Closed',
  moved: 'Moved',
};

export function formatAgo(input: string | number | null | undefined): string {
  if (input == null) return '';
  const ms = typeof input === 'string' ? Date.parse(input) : input;
  if (!Number.isFinite(ms)) return '';
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}
