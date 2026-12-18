import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  Crown,
  ExternalLink,
  Eye,
  ListChecks,
  Lock,
  Megaphone,
  Navigation,
  Pencil,
  QrCode,
  Radio,
  Settings,
  TrendingUp,
  Trash2,
  Users,
} from 'lucide-react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { useAuth } from '@/hooks/useAuth';
import { useCheckoutReturn } from '@/hooks/useCheckoutReturn';
import { useToast } from '@/hooks/use-toast';
import { useEventAnalytics } from '@/hooks/useEventAnalytics';
import { usePoiStatuses } from '@/hooks/usePoiStatuses';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { poiTone } from '@/lib/pois';
import { isPro as isEventPro } from '@/lib/eventStatus';
import { unwrap } from '@/lib/unwrap';
import { STATUS_DOT_COLORS } from '@/lib/mapMarkers';
import { logEvent } from '@/lib/analytics';
import { errorToast, userFacingError } from '@/lib/userFacingError';
import type { EventRoute, PoiStatusState, RoutePoi, VolunteerEntry } from '@/types/mapEditor';
import StatusTokenDialog from '@/components/editor/StatusTokenDialog';
import UpgradeModal, { PAYMENTS_LIVE } from '@/components/UpgradeModal';
import ProWaitlistCapture from '@/components/ProWaitlistCapture';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import { PRO_PRICE } from '@/lib/plans';

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────
interface EventRow {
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

interface ActivityItem {
  id: string;
  kind: 'status' | 'subscriber' | 'scouted';
  title: string;
  sub: string;
  icon: 'status' | 'subscriber' | 'scouted';
  at: number;
}

const STATUS_LABEL: Record<PoiStatusState, string> = {
  open: 'Open',
  low: 'Low',
  closed: 'Closed',
  moved: 'Moved',
};

const STATUS_RANK: Record<PoiStatusState, number> = {
  closed: 0, // most urgent
  low: 1,
  moved: 2,
  open: 3, // least urgent
};

const chartConfig: ChartConfig = {
  count: { label: 'Views', color: 'hsl(var(--primary))' },
};

function formatAgo(input: string | number | null | undefined): string {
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

function formatDate(value: string | null): string {
  if (!value) return '';
  const d = new Date(value.includes('T') ? value : value + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDay(day: string): string {
  return new Date(day + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ────────────────────────────────────────────────────────────────────
// Page
// ────────────────────────────────────────────────────────────────────
const EventOpsCenter = () => {
  const { id: eventId } = useParams<{ id: string }>();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [event, setEvent] = useState<EventRow | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [checklistLoading, setChecklistLoading] = useState(false);

  // Redirect unauthed users
  useEffect(() => {
    if (!authLoading && !user) navigate('/login');
  }, [authLoading, user, navigate]);

  // Fetch event (owner-only via RLS)
  const fetchEvent = useCallback(async () => {
    if (!user || !eventId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('events')
      .select('id, name, city, event_date, start_time, status, slug, paid_at, plan, pois, routes, scouted_pois, emergency_contacts, user_id, volunteer_roster, volunteer_active_minutes, volunteer_idle_hours')
      .eq('id', eventId)
      .maybeSingle();
    setLoading(false);
    if (error) {
      setLoadError(userFacingError(error, { action: 'open this event', logLabel: 'OpsCenter load' }).description);
      return;
    }
    if (!data) {
      // RLS hides events this account doesn't own, so "missing" and
      // "not yours" look the same from here.
      setLoadError("It may have been deleted, or moved to another account.");
      return;
    }
    setEvent(data as unknown as EventRow);
  }, [user, eventId]);

  useEffect(() => {
    fetchEvent();
  }, [fetchEvent]);

  // Back from Stripe Checkout: patch paid_at in place rather than
  // refetching, which would flash the loading screen.
  useCheckoutReturn((paidEventId, row) => {
    setEvent((prev) => (prev && prev.id === paidEventId ? { ...prev, paid_at: row.paid_at } : prev));
  });

  useEffect(() => {
    if (!user) return;
    supabase
      .from('profiles')
      .select('display_name')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(unwrap)
      .then(
        (data) => { if (data?.display_name) setDisplayName(data.display_name); },
        // Only feeds the checklist PDF's organizer name (shown as '—', with
        // the email line still present), so log rather than interrupt ops.
        (err) => console.error('[OpsCenter] display name load failed', err),
      );
  }, [user]);

  useEffect(() => {
    if (event?.id) logEvent('ops_center_viewed', event.id);
  }, [event?.id]);

  const handleDownloadChecklist = useCallback(async () => {
    if (!event || checklistLoading) return;
    setChecklistLoading(true);
    logEvent('checklist_pdf_downloaded', event.id, {
      plan: event.paid_at ? 'pro' : 'free',
      source: 'ops_center',
    });
    try {
      const { renderRaceDayChecklistPdf } = await import('@/lib/pdf/generateRaceDayChecklist');
      const blob = await renderRaceDayChecklistPdf({
        event: {
          id: event.id,
          name: event.name,
          city: event.city,
          event_date: event.event_date,
          start_time: event.start_time ?? null,
          slug: event.slug,
          paid_at: event.paid_at ?? null,
          routes: event.routes ?? [],
          pois: event.pois ?? [],
          emergency_contacts: event.emergency_contacts ?? null,
        },
        organizer: { displayName, email: user?.email ?? null },
        publicBaseUrl: window.location.origin,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${event.name.replace(/[^\w-]+/g, '-') || 'event'}-race-day-checklist.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('[OpsCenter] checklist failed', err);
      toast({
        title: 'Could not generate checklist',
        description: 'Please try again in a moment.',
        variant: 'destructive',
      });
    } finally {
      setChecklistLoading(false);
    }
  }, [event, checklistLoading, displayName, user, toast]);

  // ── Gating ─────────────────────────────────────────────────────────
  const isPublished = event?.status === 'published';
  const isPro = !!event && isEventPro(event);

  if (authLoading || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">Loading…</div>
      </div>
    );
  }
  if (loadError || !event) {
    return (
      <LoadErrorState
        message={loadError ?? "It may have been deleted, or moved to another account."}
        onReload={() => window.location.reload()}
        onBack={() => navigate('/dashboard')}
      />
    );
  }

  if (!isPublished) {
    return <PublishFirstState event={event} onBack={() => navigate('/dashboard')} />;
  }
  if (!isPro) {
    return (
      <LockedPreviewState
        event={event}
        onBack={() => navigate('/dashboard')}
        onUpgrade={() => setUpgradeModalOpen(true)}
        upgradeModalOpen={upgradeModalOpen}
        onCloseUpgrade={() => setUpgradeModalOpen(false)}
      />
    );
  }

  // ── Full ops center (published + pro) ──────────────────────────────
  return (
    <>
      <OpsCenterContent
        event={event}
        onBack={() => navigate('/dashboard')}
        onOpenStatusDialog={() => setStatusDialogOpen(true)}
        onEventUpdated={fetchEvent}
        onDownloadChecklist={handleDownloadChecklist}
        checklistLoading={checklistLoading}
      />
      {user && (
        <StatusTokenDialog
          open={statusDialogOpen}
          onOpenChange={setStatusDialogOpen}
          eventId={event.id}
          userId={user.id}
        />
      )}
    </>
  );
};

export default EventOpsCenter;

// ────────────────────────────────────────────────────────────────────
// Gating screens
// ────────────────────────────────────────────────────────────────────
const LoadErrorState = ({ message, onReload, onBack }: { message: string; onReload: () => void; onBack: () => void }) => (
  <div className="min-h-screen bg-background flex items-center justify-center px-6">
    <div className="max-w-md text-center space-y-3">
      <div className="w-12 h-12 mx-auto rounded-xl bg-destructive/10 text-destructive flex items-center justify-center">
        <BarChart3 className="h-6 w-6" />
      </div>
      <h1 className="text-xl font-display font-bold text-foreground">We couldn't open this event</h1>
      <p className="text-sm text-muted-foreground">{message}</p>
      <div className="flex items-center justify-center gap-2">
        <Button size="sm" onClick={onReload}>
          Reload
        </Button>
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
          Back to dashboard
        </Button>
      </div>
    </div>
  </div>
);

const PublishFirstState = ({ event, onBack }: { event: EventRow; onBack: () => void }) => {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-6">
      <div className="max-w-md text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
          <Radio className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-display font-bold text-foreground">Publish this event first</h1>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto">
            The Ops Center shows live volunteer activity, subscriber growth, and analytics — all of
            which start once <strong>{event.name}</strong> is published.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
            Back
          </Button>
          <Button size="sm" onClick={() => navigate(`/editor?id=${event.id}`)}>
            Open editor
          </Button>
        </div>
      </div>
    </div>
  );
};

const LockedPreviewState = ({
  event,
  onBack,
  onUpgrade,
  upgradeModalOpen,
  onCloseUpgrade,
}: {
  event: EventRow;
  onBack: () => void;
  onUpgrade: () => void;
  upgradeModalOpen: boolean;
  onCloseUpgrade: () => void;
}) => (
  <>
    <div className="min-h-screen bg-background">
      <Header event={event} onBack={onBack} locked />
      <main className="max-w-[1180px] mx-auto px-6 py-10">
        <div
          className="rounded-2xl border border-border bg-card p-8 max-w-2xl mx-auto text-center space-y-4"
          style={{
            background: 'linear-gradient(180deg, hsl(var(--card)) 0%, hsl(var(--muted) / 0.3) 100%)',
          }}
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-display font-bold text-foreground">Open the Ops Center for {event.name}</h1>
            <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
              Unlock Pro to follow live volunteer updates, scouted markers, and race-day analytics — all
              in one place.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-md mx-auto pt-2">
            <FeatureChip icon={Radio} label="Live marker statuses" />
            <FeatureChip icon={BarChart3} label="Analytics + sponsors" />
            <FeatureChip icon={Users} label="Subscriber tracking" />
            <FeatureChip icon={Megaphone} label="Activity feed" />
          </div>
          {PAYMENTS_LIVE ? (
            <Button onClick={onUpgrade} className="gap-2 mt-2">
              <Crown className="h-4 w-4" />
              Unlock Pro — {PRO_PRICE}
            </Button>
          ) : (
            <div className="max-w-sm mx-auto w-full pt-1">
              <ProWaitlistCapture
                variant="card"
                eventId={event.id}
                trigger="ops_center_lock"
              />
            </div>
          )}
        </div>
      </main>
    </div>
    <UpgradeModal
      open={upgradeModalOpen}
      onClose={onCloseUpgrade}
      trigger="ops"
      eventId={event.id}
    />
  </>
);

const FeatureChip = ({ icon: Icon, label }: { icon: typeof Radio; label: string }) => (
  <div className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-[12.5px] text-foreground">
    <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
    <span className="truncate">{label}</span>
  </div>
);

// ────────────────────────────────────────────────────────────────────
// Header
// ────────────────────────────────────────────────────────────────────
const Header = ({
  event,
  onBack,
  locked,
  onOpenStatusDialog,
  onDownloadChecklist,
  checklistLoading,
}: {
  event: EventRow;
  onBack: () => void;
  locked?: boolean;
  onOpenStatusDialog?: () => void;
  onDownloadChecklist?: () => void;
  checklistLoading?: boolean;
}) => {
  // Hide Checklist for past events — a race-day checklist for a race
  // that already happened has no value. Matches the same gate on the
  // Dashboard card button.
  const today = new Date().toISOString().slice(0, 10);
  const isPastEvent = !!event.event_date && event.event_date < today;
  const { toast } = useToast();
  const publicUrl = event.slug ? `${window.location.origin}/event/${event.slug}` : null;

  const handleCopy = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast({ title: 'Share link copied!' });
    } catch {
      toast({ title: "Couldn't copy the link", description: publicUrl, variant: 'destructive' });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/85 backdrop-blur-md">
      <div className="max-w-[1180px] mx-auto px-6 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <button
            onClick={onBack}
            aria-label="Back to dashboard"
            className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Radio className="h-3 w-3" />
              Ops Center
            </div>
            <h1 className="font-display font-bold text-[18px] leading-tight text-foreground truncate">
              {event.name}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11.5px] text-muted-foreground">
              {event.event_date && <span>{formatDate(event.event_date)}</span>}
              {event.city && <span>· {event.city}</span>}
              <span
                className="ml-1 font-display font-semibold text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                style={
                  event.status === 'published'
                    ? { background: 'hsl(152 60% 42%)', color: 'white' }
                    : { background: 'hsl(210 15% 93%)', color: 'hsl(215 20% 45%)' }
                }
              >
                {event.status === 'published' ? 'Live' : 'Draft'}
              </span>
              <span
                className="font-display font-semibold text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                style={
                  event.paid_at
                    ? {
                        background: 'hsl(217 91% 50% / 0.1)',
                        color: 'hsl(217 91% 40%)',
                        border: '1px solid hsl(217 91% 50% / 0.2)',
                      }
                    : { background: 'hsl(45 93% 94%)', color: 'hsl(32 65% 35%)' }
                }
              >
                {event.paid_at ? 'Pro' : 'Free'}
              </span>
            </div>
          </div>
        </div>

        {!locked && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Button variant="outline" size="sm" className="h-8 gap-1.5" asChild>
              <Link to={`/editor?id=${event.id}`}>
                <ExternalLink className="h-3 w-3" />
                Editor
              </Link>
            </Button>
            {publicUrl && (
              <>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={handleCopy}>
                  <Copy className="h-3 w-3" />
                  Copy link
                </Button>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" asChild>
                  <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                    <Navigation className="h-3 w-3" />
                    View live
                  </a>
                </Button>
              </>
            )}
            {onOpenStatusDialog && (
              <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={onOpenStatusDialog}>
                <Radio className="h-3 w-3" />
                Volunteer link
              </Button>
            )}
            {onDownloadChecklist && !isPastEvent && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={onDownloadChecklist}
                disabled={checklistLoading}
              >
                <ListChecks className="h-3 w-3" />
                {checklistLoading ? 'Preparing…' : 'Checklist'}
              </Button>
            )}
          </div>
        )}
      </div>
    </header>
  );
};

// ────────────────────────────────────────────────────────────────────
// Full Ops Center (Pro + Published)
// ────────────────────────────────────────────────────────────────────
const OpsCenterContent = ({
  event,
  onBack,
  onOpenStatusDialog,
  onEventUpdated,
  onDownloadChecklist,
  checklistLoading,
}: {
  event: EventRow;
  onBack: () => void;
  onOpenStatusDialog: () => void;
  onEventUpdated: () => void;
  onDownloadChecklist: () => void;
  checklistLoading: boolean;
}) => {
  const statuses = usePoiStatuses(event.id);
  const { data: analytics, loading: analyticsLoading, error: analyticsError, retry: retryAnalytics } = useEventAnalytics(event.id);
  const scoutedPois = event.scouted_pois ?? [];

  return (
    <div className="min-h-screen bg-background">
      <Header
        event={event}
        onBack={onBack}
        onOpenStatusDialog={onOpenStatusDialog}
        onDownloadChecklist={onDownloadChecklist}
        checklistLoading={checklistLoading}
      />

      <main className="max-w-[1180px] mx-auto px-6 py-8 space-y-6">
        <div className="grid gap-6 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* LEFT column */}
          <div className="space-y-5">
            <LiveStatusesPanel
              event={event}
              statuses={statuses}
              onOpenStatusDialog={onOpenStatusDialog}
            />
            <VolunteerRosterPanel event={event} onEventUpdated={onEventUpdated} />
            <OrganizerOverridePanel event={event} statuses={statuses} />
            <StatusHistoryPanel event={event} />
            <ScoutedPoisPanel
              event={event}
              scoutedPois={scoutedPois}
              onUpdated={onEventUpdated}
            />
          </div>

          {/* RIGHT column */}
          <aside className="space-y-5">
            <AnalyticsColumn analytics={analytics} loading={analyticsLoading} error={analyticsError} onRetry={retryAnalytics} />
            <SubscribersPanel event={event} />
          </aside>
        </div>

        <ActivityFeed event={event} scoutedPois={scoutedPois} />
      </main>
    </div>
  );
};

// ────────────────────────────────────────────────────────────────────
// Live statuses panel
// ────────────────────────────────────────────────────────────────────
const LiveStatusesPanel = ({
  event,
  statuses,
  onOpenStatusDialog,
}: {
  event: EventRow;
  statuses: Map<string, { state: string; note: string | null; updated_by_name: string | null; updated_at: string; poi_id: string }>;
  onOpenStatusDialog: () => void;
}) => {
  const navigate = useNavigate();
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
          {rows.length} update{rows.length === 1 ? '' : 's'} · live
        </span>
      </header>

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

// ────────────────────────────────────────────────────────────────────
// Volunteer roster panel — organizer-registered crew + activity state
// ────────────────────────────────────────────────────────────────────
type VolunteerActivityState = 'active' | 'idle' | 'silent';

interface VolunteerDerived {
  entry: VolunteerEntry;
  state: VolunteerActivityState;
  lastSeenAt: number | null; // ms epoch; null = never
}

const VolunteerRosterPanel = ({
  event,
  onEventUpdated,
}: {
  event: EventRow;
  onEventUpdated: () => void;
}) => {
  const { toast } = useToast();
  const [history, setHistory] = useState<Array<{ updated_by_name: string | null; created_at: string }>>([]);
  const [historyError, setHistoryError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingOpen, setAddingOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mutating, setMutating] = useState(false);

  const activeMinutes = event.volunteer_active_minutes ?? 60;
  const idleHours = event.volunteer_idle_hours ?? 6;
  const roster = useMemo<VolunteerEntry[]>(
    () => event.volunteer_roster ?? [],
    [event.volunteer_roster],
  );
  const assignableMarkers = useMemo(
    () => event.pois.filter((p) => !p.id.startsWith('auto-start-') && !p.id.startsWith('auto-finish-')),
    [event.pois],
  );

  // Pull the most recent history rows once per panel mount + every 60s.
  // We could share with StatusHistoryPanel, but two cheap queries/min is
  // trivial at this scale and keeps the components independent.
  // On failure keep the last good rows: replacing them with [] would flip
  // every volunteer to "Silent" mid-race over a network blip.
  const fetchHistory = useCallback(async () => {
    try {
      const data = unwrap(await supabase
        .from('poi_status_history')
        .select('updated_by_name, created_at')
        .eq('event_id', event.id)
        .order('created_at', { ascending: false })
        .limit(200));
      setHistory(data ?? []);
      setHistoryError(false);
    } catch (err) {
      console.error('[OpsCenter] volunteer activity fetch failed', err);
      setHistoryError(true);
    }
  }, [event.id]);

  useEffect(() => {
    fetchHistory();
    const t = setInterval(() => { void fetchHistory(); }, 60_000);
    return () => clearInterval(t);
  }, [fetchHistory]);

  // Derive state per roster entry from the history rows.
  const derived = useMemo<VolunteerDerived[]>(() => {
    const activeMs = activeMinutes * 60_000;
    const idleMs = idleHours * 3_600_000;
    const now = Date.now();
    return roster.map((entry) => {
      const match = entry.name.trim().toLowerCase();
      let lastSeenAt: number | null = null;
      for (const row of history) {
        const who = (row.updated_by_name ?? '').trim().toLowerCase();
        if (who === match) {
          const at = Date.parse(row.created_at);
          if (!Number.isFinite(at)) continue;
          if (lastSeenAt === null || at > lastSeenAt) lastSeenAt = at;
        }
      }
      let state: VolunteerActivityState;
      if (lastSeenAt === null) {
        state = 'silent';
      } else {
        const age = now - lastSeenAt;
        if (age <= activeMs) state = 'active';
        else if (age <= idleMs) state = 'idle';
        else state = 'silent';
      }
      return { entry, state, lastSeenAt };
    });
  }, [roster, history, activeMinutes, idleHours]);

  const visible = expanded ? derived : derived.slice(0, 5);
  const hiddenCount = derived.length - visible.length;

  const persistRoster = async (next: VolunteerEntry[]) => {
    setMutating(true);
    const { error } = await supabase
      .from('events')
      .update({ volunteer_roster: next as unknown as Json })
      .eq('id', event.id);
    setMutating(false);
    if (error) {
      toast(errorToast(error, { action: 'save the volunteer list', logLabel: 'OpsCenter roster persist' }));
      return false;
    }
    onEventUpdated();
    return true;
  };

  const handleAdd = async (name: string, email: string, assignedPoiIds: string[]) => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast({ title: 'Name required', variant: 'destructive' });
      return;
    }
    const entry: VolunteerEntry = {
      id: crypto.randomUUID(),
      name: trimmed,
      email: email.trim() || undefined,
      assignedPoiIds,
      createdAt: new Date().toISOString(),
    };
    const ok = await persistRoster([...roster, entry]);
    if (ok) {
      setAddingOpen(false);
      logEvent('volunteer_roster_added', event.id, { marker_count: assignedPoiIds.length });
    }
  };

  const handleEdit = async (id: string, name: string, email: string, assignedPoiIds: string[]) => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast({ title: 'Name required', variant: 'destructive' });
      return;
    }
    const next = roster.map((e) =>
      e.id === id ? { ...e, name: trimmed, email: email.trim() || undefined, assignedPoiIds } : e,
    );
    const ok = await persistRoster(next);
    if (ok) setEditingId(null);
  };

  const handleRemove = async (id: string) => {
    const target = roster.find((r) => r.id === id);
    if (!target) return;
    if (!window.confirm(`Remove ${target.name} from the roster?`)) return;
    const next = roster.filter((e) => e.id !== id);
    await persistRoster(next);
  };

  const handleSaveSettings = async (nextActive: number, nextIdle: number) => {
    setMutating(true);
    const { error } = await supabase
      .from('events')
      .update({
        volunteer_active_minutes: nextActive,
        volunteer_idle_hours: nextIdle,
      })
      .eq('id', event.id);
    setMutating(false);
    if (error) {
      toast(errorToast(error, { action: 'save these settings', logLabel: 'OpsCenter thresholds' }));
      return;
    }
    onEventUpdated();
    setSettingsOpen(false);
  };

  return (
    <section
      className="rounded-[14px] border border-border bg-card overflow-hidden"
      style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}
    >
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Volunteer roster
          </h2>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11.5px] text-muted-foreground font-display">
            {roster.length} on roster
          </span>
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-label="Activity thresholds"
            title="Activity thresholds"
            className="h-6 w-6 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {settingsOpen && (
        <ThresholdsEditor
          activeMinutes={activeMinutes}
          idleHours={idleHours}
          onCancel={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
          saving={mutating}
        />
      )}

      <p className="px-5 pt-3 pb-1 text-[11.5px] text-muted-foreground leading-snug">
        Register crew ahead of race day. Activity is matched against volunteer name — share links like{' '}
        <code className="text-[11px] font-mono bg-muted px-1 rounded">/v/TOKEN?name=Kevin</code> so names auto-match.
      </p>

      {historyError && (
        <p role="alert" className="mx-5 mt-2 rounded-md bg-destructive/10 px-3 py-2 text-[11.5px] text-destructive">
          Couldn't refresh volunteer activity. Statuses below may be out of date; retrying every minute.
        </p>
      )}

      {addingOpen && (
        <VolunteerFormRow
          markers={assignableMarkers}
          onCancel={() => setAddingOpen(false)}
          onSave={handleAdd}
          saving={mutating}
        />
      )}

      {derived.length === 0 ? (
        <div className="px-5 py-6 text-center">
          <p className="text-[12.5px] text-muted-foreground">
            No volunteers on the roster yet.
          </p>
          {!addingOpen && (
            <Button size="sm" variant="outline" className="mt-3 gap-1.5" onClick={() => setAddingOpen(true)}>
              + Add volunteer
            </Button>
          )}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {visible.map((row) => (
              <li key={row.entry.id}>
                {editingId === row.entry.id ? (
                  <VolunteerFormRow
                    initial={row.entry}
                    markers={assignableMarkers}
                    onCancel={() => setEditingId(null)}
                    onSave={(name, email, assignedPoiIds) =>
                      handleEdit(row.entry.id, name, email, assignedPoiIds)
                    }
                    saving={mutating}
                  />
                ) : (
                  <VolunteerDisplayRow
                    row={row}
                    markers={assignableMarkers}
                    onEdit={() => setEditingId(row.entry.id)}
                    onRemove={() => handleRemove(row.entry.id)}
                  />
                )}
              </li>
            ))}
          </ul>
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="w-full px-5 py-2 text-[12px] text-muted-foreground hover:text-foreground hover:bg-muted/40 border-t border-border transition-colors"
            >
              Show {hiddenCount} more volunteer{hiddenCount === 1 ? '' : 's'} →
            </button>
          )}
          {!addingOpen && (
            <div className="px-5 py-2.5 border-t border-border">
              <Button size="sm" variant="ghost" className="h-8 w-full text-[12px] gap-1.5" onClick={() => setAddingOpen(true)}>
                + Add volunteer
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
};

const VOLUNTEER_STATE_META: Record<VolunteerActivityState, { label: string; color: string; dotClass: string }> = {
  active: { label: 'Active', color: 'hsl(152 60% 42%)', dotClass: 'bg-emerald-500' },
  idle: { label: 'Idle', color: 'hsl(38 92% 50%)', dotClass: 'bg-amber-500' },
  silent: { label: 'Silent', color: 'hsl(215 15% 55%)', dotClass: 'bg-muted-foreground/50' },
};

const VolunteerDisplayRow = ({
  row,
  markers,
  onEdit,
  onRemove,
}: {
  row: VolunteerDerived;
  markers: RoutePoi[];
  onEdit: () => void;
  onRemove: () => void;
}) => {
  const meta = VOLUNTEER_STATE_META[row.state];
  const assigned = row.entry.assignedPoiIds
    .map((id) => markers.find((m) => m.id === id))
    .filter((m): m is RoutePoi => !!m);
  const lastSeenLabel =
    row.lastSeenAt === null ? 'never' : relTime(row.lastSeenAt);

  return (
    <div className="px-5 py-3 flex items-start gap-3">
      <span
        className={`w-2.5 h-2.5 rounded-full shrink-0 mt-[7px] ${meta.dotClass}`}
        aria-label={meta.label}
        title={meta.label}
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-[13.5px] font-semibold text-foreground truncate">{row.entry.name}</p>
          <span
            className="text-[9.5px] font-display font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full text-white"
            style={{ background: meta.color }}
          >
            {meta.label}
          </span>
        </div>
        <p className="text-[11.5px] text-muted-foreground mt-0.5 truncate">
          {assigned.length > 0
            ? assigned.map((m) => m.title || poiTone(m.type).label).join(' · ')
            : 'No assignments'}
        </p>
        <p className="text-[10.5px] text-muted-foreground mt-0.5">
          {row.state === 'silent' && row.lastSeenAt === null
            ? 'No activity yet'
            : `Last seen ${lastSeenLabel}`}
          {row.entry.email ? ` · ${row.entry.email}` : ''}
        </p>
      </div>
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={onEdit}
          aria-label="Edit volunteer"
          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove volunteer"
          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};

const VolunteerFormRow = ({
  initial,
  markers,
  onCancel,
  onSave,
  saving,
}: {
  initial?: VolunteerEntry;
  markers: RoutePoi[];
  onCancel: () => void;
  onSave: (name: string, email: string, assignedPoiIds: string[]) => void;
  saving: boolean;
}) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [assigned, setAssigned] = useState<Set<string>>(new Set(initial?.assignedPoiIds ?? []));

  const toggleMarker = (id: string) => {
    setAssigned((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="px-5 py-3 bg-muted/30 border-t border-border space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name"
          autoFocus
          className="h-9 px-2.5 rounded-md border border-border bg-background text-[13px] focus:border-primary outline-none"
        />
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          type="email"
          placeholder="Email (optional)"
          className="h-9 px-2.5 rounded-md border border-border bg-background text-[13px] focus:border-primary outline-none"
        />
      </div>
      <div>
        <p className="text-[10.5px] uppercase tracking-wider font-display font-semibold text-muted-foreground mb-1">
          Assigned markers
        </p>
        {markers.length === 0 ? (
          <p className="text-[11.5px] text-muted-foreground">No markers on this event yet.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {markers.map((m) => {
              const tone = poiTone(m.type);
              const on = assigned.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleMarker(m.id)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-full text-[11.5px] font-medium transition-colors ${
                    on
                      ? 'bg-primary/10 text-foreground ring-1 ring-primary/30'
                      : 'text-muted-foreground bg-secondary/60 hover:bg-secondary'
                  }`}
                >
                  <span>{tone.emoji}</span>
                  <span className="max-w-[100px] truncate">{m.title || tone.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" className="h-8" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-8"
          disabled={saving || !name.trim()}
          onClick={() => onSave(name, email, Array.from(assigned))}
        >
          {saving ? 'Saving…' : initial ? 'Save' : 'Add'}
        </Button>
      </div>
    </div>
  );
};

const ThresholdsEditor = ({
  activeMinutes,
  idleHours,
  onCancel,
  onSave,
  saving,
}: {
  activeMinutes: number;
  idleHours: number;
  onCancel: () => void;
  onSave: (activeMinutes: number, idleHours: number) => void;
  saving: boolean;
}) => {
  const [active, setActive] = useState(String(activeMinutes));
  const [idle, setIdle] = useState(String(idleHours));

  return (
    <div className="px-5 py-3 bg-muted/30 border-b border-border space-y-2">
      <p className="text-[11.5px] font-semibold text-foreground">Activity thresholds</p>
      <p className="text-[10.5px] text-muted-foreground leading-snug">
        Volunteers go <span className="font-semibold">Idle</span> after their last update exceeds the active window,
        then <span className="font-semibold">Silent</span> after the idle window. Matches your race cadence.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11px] font-display font-semibold uppercase tracking-wider text-muted-foreground">
          Active window (min)
          <input
            type="number"
            min={1}
            max={1440}
            value={active}
            onChange={(e) => setActive(e.target.value)}
            className="mt-1 h-9 w-full px-2.5 rounded-md border border-border bg-background text-[13px] font-normal normal-case tracking-normal text-foreground focus:border-primary outline-none"
          />
        </label>
        <label className="text-[11px] font-display font-semibold uppercase tracking-wider text-muted-foreground">
          Idle window (hrs)
          <input
            type="number"
            min={1}
            max={72}
            value={idle}
            onChange={(e) => setIdle(e.target.value)}
            className="mt-1 h-9 w-full px-2.5 rounded-md border border-border bg-background text-[13px] font-normal normal-case tracking-normal text-foreground focus:border-primary outline-none"
          />
        </label>
      </div>
      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" className="h-8" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-8"
          disabled={saving || !active || !idle}
          onClick={() => {
            const a = Math.max(1, Math.min(1440, parseInt(active, 10) || 60));
            const i = Math.max(1, Math.min(72, parseInt(idle, 10) || 6));
            onSave(a, i);
          }}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
};

function relTime(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

// ────────────────────────────────────────────────────────────────────
// Organizer override panel — set any marker's status directly
// ────────────────────────────────────────────────────────────────────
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
}: {
  event: EventRow;
  statuses: Map<string, { state: string; poi_id: string }>;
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

// ────────────────────────────────────────────────────────────────────
// Subscribers panel — organizer-only list of captured emails
// ────────────────────────────────────────────────────────────────────
interface SubscriberRow {
  id: number;
  email: string;
  source: string | null;
  created_at: string;
  unsubscribed_at: string | null;
}

const SubscribersPanel = ({ event }: { event: EventRow }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<SubscriberRow[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mutating, setMutating] = useState<number | null>(null);

  const fetchRows = useCallback(async () => {
    const { data, error } = await supabase
      .from('event_subscribers')
      .select('id, email, source, created_at, unsubscribed_at')
      .eq('event_id', event.id)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      console.warn('[OpsCenter] subscribers fetch failed', error);
      setRows([]);
      return;
    }
    setRows((data ?? []) as SubscriberRow[]);
  }, [event.id]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const active = useMemo(() => (rows ?? []).filter((r) => !r.unsubscribed_at), [rows]);
  const visible = expanded ? (rows ?? []) : (rows ?? []).slice(0, 5);

  const handleUnsub = async (row: SubscriberRow) => {
    if (!window.confirm(`Unsubscribe ${row.email}? They won't receive future updates.`)) return;
    setMutating(row.id);
    const { error } = await supabase
      .from('event_subscribers')
      .update({ unsubscribed_at: new Date().toISOString() })
      .eq('id', row.id);
    setMutating(null);
    if (error) {
      toast(errorToast(error, { action: 'unsubscribe this person', logLabel: 'OpsCenter unsubscribe' }));
      return;
    }
    toast({ title: 'Unsubscribed' });
    fetchRows();
  };

  if (rows === null) {
    return (
      <Card>
        <CardContent className="p-4"><Skeleton className="h-24 w-full" /></CardContent>
      </Card>
    );
  }
  if (rows.length === 0) return null;

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-xs font-medium text-muted-foreground">Subscribers</span>
          </div>
          <span className="text-[10px] text-muted-foreground">
            {active.length} active
          </span>
        </div>
        <ul className="space-y-1.5">
          {visible.map((row) => {
            const isUnsub = !!row.unsubscribed_at;
            return (
              <li
                key={row.id}
                className="flex items-center gap-2 py-1.5 border-b border-border/40 last:border-b-0"
              >
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-[12px] truncate ${isUnsub ? 'text-muted-foreground line-through' : 'text-foreground'}`}
                    title={row.email}
                  >
                    {row.email}
                  </p>
                  <p className="text-[10px] text-muted-foreground font-display">
                    {row.source ? `via ${row.source}` : 'direct'}
                    {' · '}
                    {new Date(row.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </p>
                </div>
                {!isUnsub && (
                  <button
                    type="button"
                    onClick={() => handleUnsub(row)}
                    disabled={mutating === row.id}
                    title="Unsubscribe this email"
                    className="text-[10px] text-muted-foreground hover:text-destructive transition-colors px-1.5 py-0.5 rounded disabled:opacity-50"
                  >
                    {mutating === row.id ? '…' : 'Unsub'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {rows.length > 5 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="w-full mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            {expanded ? 'Collapse' : `Show ${rows.length - 5} more →`}
          </button>
        )}
      </CardContent>
    </Card>
  );
};

// ────────────────────────────────────────────────────────────────────
// Status history panel
// ────────────────────────────────────────────────────────────────────
interface StatusHistoryRow {
  id: number;
  poi_id: string;
  state: PoiStatusState;
  note: string | null;
  updated_by_name: string | null;
  created_at: string;
}

const StatusHistoryPanel = ({ event }: { event: EventRow }) => {
  const [rows, setRows] = useState<StatusHistoryRow[] | null>(null);
  const [expanded, setExpanded] = useState(false);

  const fetchRows = useCallback(async () => {
    const { data, error } = await supabase
      .from('poi_status_history')
      .select('id, poi_id, state, note, updated_by_name, created_at')
      .eq('event_id', event.id)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      console.warn('[OpsCenter] history fetch failed', error);
      setRows([]);
      return;
    }
    setRows((data ?? []) as StatusHistoryRow[]);
  }, [event.id]);

  useEffect(() => {
    fetchRows();
    // Refresh every 60s — history is append-only so polling the
    // newest row is cheap and avoids a second realtime channel.
    const t = setInterval(() => { void fetchRows(); }, 60_000);
    return () => clearInterval(t);
  }, [fetchRows]);

  // Group by YYYY-MM-DD in the viewer's timezone so "Today /
  // Yesterday / Apr 16" reads right regardless of UTC drift.
  const grouped = useMemo(() => {
    const result: Array<{ dayLabel: string; dayKey: string; rows: StatusHistoryRow[] }> = [];
    (rows ?? []).forEach((r) => {
      const d = new Date(r.created_at);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const existing = result.find((g) => g.dayKey === key);
      if (existing) {
        existing.rows.push(r);
      } else {
        result.push({ dayKey: key, dayLabel: labelForDay(d), rows: [r] });
      }
    });
    return result;
  }, [rows]);

  const visible = expanded ? grouped : grouped.slice(0, 2);
  const total = rows?.length ?? 0;
  const hiddenDays = grouped.length - visible.length;

  if (rows === null) {
    return (
      <section className="rounded-[14px] border border-border bg-card p-5" style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
        <Skeleton className="h-16 w-full" />
      </section>
    );
  }
  if (rows.length === 0) return null;

  return (
    <section
      className="rounded-[14px] border border-border bg-card overflow-hidden"
      style={{ boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}
    >
      <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-display font-semibold text-[15px] tracking-tight text-foreground">
            Status history
          </h2>
        </div>
        <span className="text-[11.5px] text-muted-foreground font-display">
          {total} update{total === 1 ? '' : 's'}
        </span>
      </header>
      <div className="divide-y divide-border">
        {visible.map((group) => (
          <div key={group.dayKey}>
            <div className="px-5 py-1.5 text-[10.5px] uppercase tracking-wider font-display font-semibold text-muted-foreground bg-muted/40">
              {group.dayLabel}
            </div>
            <ul className="divide-y divide-border/60">
              {group.rows.map((r) => {
                const poi = event.pois.find((p) => p.id === r.poi_id);
                const tone = poi ? poiTone(poi.type) : null;
                const label = poi?.title || tone?.label || 'Unknown marker';
                const stateColor = STATUS_DOT_COLORS[r.state];
                return (
                  <li key={r.id} className="px-5 py-2.5 flex items-start gap-3">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0 mt-[7px]"
                      style={{ background: stateColor }}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-[12.5px] text-foreground leading-snug">
                        <span className="font-semibold">{r.updated_by_name || 'A volunteer'}</span>
                        {' marked '}
                        <span className="font-semibold">{label}</span>
                        {' '}
                        <span
                          className="inline-block text-[10px] font-display font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full text-white align-[1px]"
                          style={{ background: stateColor }}
                        >
                          {STATUS_LABEL[r.state] ?? r.state}
                        </span>
                      </p>
                      {r.note && (
                        <p className="text-[11.5px] text-muted-foreground italic leading-snug mt-0.5">
                          “{r.note}”
                        </p>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground shrink-0 font-display tabular-nums">
                      {formatTime(r.created_at)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {hiddenDays > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full px-5 py-2 text-[12px] text-muted-foreground hover:text-foreground hover:bg-muted/40 border-t border-border transition-colors"
        >
          Show {hiddenDays} more day{hiddenDays === 1 ? '' : 's'} →
        </button>
      )}
    </section>
  );
};

function labelForDay(d: Date): string {
  const today = new Date();
  const yest = new Date(today);
  yest.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, yest)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// ────────────────────────────────────────────────────────────────────
// Scouted POIs panel
// ────────────────────────────────────────────────────────────────────
const ScoutedPoisPanel = ({
  event,
  scoutedPois,
  onUpdated,
}: {
  event: EventRow;
  scoutedPois: ScoutedPoiRecord[];
  onUpdated: () => void;
}) => {
  const { toast } = useToast();
  const navigate = useNavigate();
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

// ────────────────────────────────────────────────────────────────────
// Analytics column
// ────────────────────────────────────────────────────────────────────
const AnalyticsColumn = ({
  analytics,
  loading,
  error,
  onRetry,
}: {
  analytics: ReturnType<typeof useEventAnalytics>['data'];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) => {
  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  }
  if (!analytics) {
    if (!error) return null;
    return (
      <div className="rounded-xl border border-border bg-card p-5 text-center">
        <p className="text-sm font-medium text-foreground">{error}</p>
        <p className="text-xs text-muted-foreground mt-1">Your public map isn't affected. Try again in a moment.</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  const chartData = analytics.views_by_day.map((d) => ({ day: formatDay(d.day), count: d.count }));

  return (
    <>
      {error && (
        <p className="text-xs text-muted-foreground mb-2" role="status">
          {error}. Showing the last numbers we loaded.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <StatCard
          icon={Eye}
          iconBg="bg-primary/10"
          iconColor="text-primary"
          label="Views"
          value={analytics.views_total}
          sub={`${analytics.views_runner} runner · ${analytics.views_spectator} spectator`}
        />
        <StatCard
          icon={Users}
          iconBg="bg-emerald-500/10"
          iconColor="text-emerald-500"
          label="Subscribers"
          value={analytics.subscribers_total}
          sub="Active emails"
        />
        <StatCard
          icon={QrCode}
          iconBg="bg-violet-500/10"
          iconColor="text-violet-500"
          label="QR Shares"
          value={analytics.qr_generated}
          sub={`${analytics.qr_downloaded} downloaded`}
        />
        <StatCard
          icon={Navigation}
          iconBg="bg-amber-500/10"
          iconColor="text-amber-500"
          label="Tracking"
          value={analytics.tracking_sessions}
          sub={`${analytics.tracking_runners} runners`}
        />
      </div>

      {chartData.length > 1 && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-xs font-medium text-muted-foreground">Views over time</span>
            </div>
            <ChartContainer config={chartConfig} className="h-[140px] w-full">
              <AreaChart data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="opsViewsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
                <XAxis
                  dataKey="day"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                  allowDecimals={false}
                />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="count"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  fill="url(#opsViewsFill)"
                />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {analytics.sponsors.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Megaphone className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-medium text-muted-foreground">Sponsors</span>
              </div>
              <span className="text-[10px] text-muted-foreground">
                {analytics.sponsors.length} sponsor{analytics.sponsors.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="space-y-2.5">
              {analytics.sponsors.map((s) => (
                <div
                  key={s.poi_id}
                  className="flex items-center gap-3 rounded-lg border border-border/60 px-2.5 py-2"
                >
                  <div
                    className="w-9 h-9 rounded-md bg-white border flex items-center justify-center overflow-hidden shrink-0"
                    style={{ borderColor: `${s.brand_color ?? '#2563eb'}40` }}
                  >
                    {s.logo_url ? (
                      <img src={s.logo_url} alt="" className="max-w-[85%] max-h-[85%] object-contain" />
                    ) : (
                      <Megaphone className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-foreground truncate">{s.title}</p>
                    <p className="text-[10.5px] text-muted-foreground font-display">
                      <span className="font-semibold text-foreground">{s.impressions}</span> impr ·{' '}
                      <span className="font-semibold text-foreground">{s.clicks}</span> clicks
                      {s.promo_copies > 0 && (
                        <>
                          {' · '}
                          <span className="font-semibold text-foreground">{s.promo_copies}</span> copies
                        </>
                      )}
                    </p>
                  </div>
                  {s.impressions > 0 && (
                    <div className="text-right shrink-0">
                      <div className="text-[9.5px] text-muted-foreground uppercase tracking-wider font-display font-semibold">
                        CTR
                      </div>
                      <div className="text-[12px] font-display font-bold text-foreground">
                        {Math.round((s.clicks / s.impressions) * 100)}%
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
};

const StatCard = ({
  icon: Icon,
  iconBg,
  iconColor,
  label,
  value,
  sub,
}: {
  icon: typeof Eye;
  iconBg: string;
  iconColor: string;
  label: string;
  value: number;
  sub: string;
}) => (
  <Card>
    <CardContent className="p-4">
      <div className="flex items-center gap-2 mb-2">
        <div className={`h-7 w-7 rounded-lg flex items-center justify-center ${iconBg}`}>
          <Icon className={`h-3.5 w-3.5 ${iconColor}`} />
        </div>
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="text-3xl font-display font-bold text-foreground">{value}</div>
      <p className="text-[10px] text-muted-foreground mt-1.5 truncate">{sub}</p>
    </CardContent>
  </Card>
);

// ────────────────────────────────────────────────────────────────────
// Activity feed
// ────────────────────────────────────────────────────────────────────
const ActivityFeed = ({
  event,
  scoutedPois,
}: {
  event: EventRow;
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
