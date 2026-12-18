import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useCheckoutReturn } from '@/hooks/useCheckoutReturn';
import { useToast } from '@/hooks/use-toast';
import { useEventAnalytics } from '@/hooks/useEventAnalytics';
import { usePoiStatuses } from '@/hooks/usePoiStatuses';
import { supabase } from '@/integrations/supabase/client';
import { isPro as isEventPro } from '@/lib/eventStatus';
import { unwrap } from '@/lib/unwrap';
import { logEvent } from '@/lib/analytics';
import { userFacingError } from '@/lib/userFacingError';
import StatusTokenDialog from '@/components/editor/StatusTokenDialog';
import ActivityFeed from '@/components/ops/ActivityFeed';
import AnalyticsColumn from '@/components/ops/AnalyticsColumn';
import { LoadErrorState, LockedPreviewState, PublishFirstState } from '@/components/ops/GatingScreens';
import LiveStatusesPanel from '@/components/ops/LiveStatusesPanel';
import OpsHeader from '@/components/ops/OpsHeader';
import OrganizerOverridePanel from '@/components/ops/OrganizerOverridePanel';
import ScoutedPoisPanel from '@/components/ops/ScoutedPoisPanel';
import StatusHistoryPanel from '@/components/ops/StatusHistoryPanel';
import SubscribersPanel from '@/components/ops/SubscribersPanel';
import VolunteerRosterPanel from '@/components/ops/VolunteerRosterPanel';
import type { OpsEvent } from '@/components/ops/shared';

const EventOpsCenter = () => {
  const { id: eventId } = useParams<{ id: string }>();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [event, setEvent] = useState<OpsEvent | null>(null);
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
    setEvent(data as unknown as OpsEvent);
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

// Full Ops Center (Pro + Published)
const OpsCenterContent = ({
  event,
  onBack,
  onOpenStatusDialog,
  onEventUpdated,
  onDownloadChecklist,
  checklistLoading,
}: {
  event: OpsEvent;
  onBack: () => void;
  onOpenStatusDialog: () => void;
  onEventUpdated: () => void;
  onDownloadChecklist: () => void;
  checklistLoading: boolean;
}) => {
  const { statuses, loadError: statusesError, hasLoaded: statusesHaveLoaded, isLive: statusesAreLive, retry: retryStatuses } = usePoiStatuses(event.id);
  // Memoized because userFacingError logs on every call.
  const statusesErrorMessage = useMemo(
    () => (statusesError ? userFacingError(statusesError, { action: 'load live statuses', logLabel: 'OpsCenter statuses' }).description : null),
    [statusesError],
  );
  const { data: analytics, loading: analyticsLoading, error: analyticsError, retry: retryAnalytics } = useEventAnalytics(event.id);
  const scoutedPois = event.scouted_pois ?? [];

  return (
    <div className="min-h-screen bg-background">
      <OpsHeader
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
              loadError={statusesErrorMessage}
              hasLoaded={statusesHaveLoaded}
              isLive={statusesAreLive}
              onRetry={retryStatuses}
              onOpenStatusDialog={onOpenStatusDialog}
            />
            <VolunteerRosterPanel event={event} onEventUpdated={onEventUpdated} />
            <OrganizerOverridePanel event={event} statuses={statuses} statusesFailed={statusesErrorMessage !== null} />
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

export default EventOpsCenter;
