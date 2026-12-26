import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import {
  ArrowLeft, ChevronDown, CloudOff, Layers, Loader2, LocateFixed, MessageCircleQuestion, MoreHorizontal, Search,
} from 'lucide-react';
import mapboxgl from 'mapbox-gl';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import EditorCrosshair from '@/components/editor/touch/EditorCrosshair';
import PoiEditPopover from '@/components/editor/PoiEditPopover';
import PublishForm, { type PublishResult } from '@/components/editor/PublishForm';
import { useToast } from '@/hooks/use-toast';
import { useBackButton } from '@/hooks/editor/useBackButton';
import type { TouchEditing } from '@/hooks/editor/useTouchEditing';
import { questionContext } from '@/lib/editorQuestion';
import { totalDistanceMiles } from '@/lib/geo';
import { FREE_LIMITS } from '@/lib/plans';
import { poiTone } from '@/lib/pois';
import { hasSponsorContent } from '@/lib/sponsors';
import { autoMarker, hasPlaceholderName } from '@/lib/touchEditor';
import type { EventRoute, RoutePoi } from '@/types/mapEditor';
import AskUsSheet from './AskUsSheet';
import FindPlaceSheet from './FindPlaceSheet';
import MoreSheet from './MoreSheet';
import NameCourseSheet from './NameCourseSheet';
import RoutesSheet from './RoutesSheet';
import TouchPanel from './TouchPanel';
import TouchButton from './TouchButton';
import TouchSheet from './TouchSheet';

type Branding = 'none' | 'corner' | 'banner' | 'both';

interface TouchEditorProps {
  mapRef: RefObject<mapboxgl.Map | null>;
  mapContainerRef: RefObject<HTMLDivElement>;
  touch: TouchEditing;
  mapboxToken: string;
  mapZoomedOut: boolean;
  isLoading: boolean;
  /** The event couldn't be loaded, so there is nothing safe to edit. */
  loadFailed: boolean;

  eventId: string;
  userId: string;
  userEmail?: string;
  eventName: string;
  setEventName: (v: string) => void;
  eventDate: string;
  setEventDate: (v: string) => void;
  city: string;
  setCity: (v: string) => void;
  onPlacePicked: (center: [number, number]) => void;

  routes: EventRoute[];
  activeRoute: EventRoute | undefined;
  finishedRouteIds: Set<string>;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  onSelectRoute: (id: string) => void;
  onAddRoute: () => void;
  onImportRoutes: (files: FileList) => void;
  onDeleteRoute: (id: string) => void;
  onKeepDrawing: () => void;
  snapToRoads: boolean;
  setSnapToRoads: (v: boolean) => void;
  isSnapping: boolean;

  pois: RoutePoi[];
  onPatchPoi: (id: string, patch: Partial<RoutePoi>) => void;
  onDeletePoi: (id: string) => void;

  selectedBasemap: string;
  setSelectedBasemap: (id: string) => void;
  logoUrl: string | null;
  setLogoUrl: (url: string | null) => void;
  brandingStyle: Branding;
  setBrandingStyle: (style: Branding) => void;
  isPaid: boolean;
  onUpgrade: (trigger: 'manual' | 'branding' | 'sponsors') => void;

  saveState: 'idle' | 'dirty' | 'saving' | 'saved' | 'error';
  /** Resolves false when the save didn't go through. */
  onSave: (opts?: { silent?: boolean }) => Promise<boolean>;
  onLeave: (to: string) => void;
  /** Closes a window the editor doesn't own (upgrade, share, scout and
   *  volunteer links). False when none was open. */
  onCloseWindow: () => boolean;

  slug: string | null;
  isPublished: boolean;
  isPublishing: boolean;
  canPublish: boolean;
  /** Finishes any course that's drawn but not finished, before publishing. */
  onBeforePublish: () => void;
  /** Came from the dashboard's Publish button: go straight to that step. */
  publishOnLoad: boolean;
  onPublish: (slug?: string) => Promise<PublishResult>;
  onShare: () => void;

  scoutedCount: number;
  onScoutLink: () => void;
  onVolunteerLink: () => void;
}

/**
 * The route editor for phones and tablets. Same event, same data and the
 * same actions as on a computer; RouteEditor owns all of it. This only
 * arranges it for a thumb: map on top, one panel of big buttons below, and
 * full-screen sheets for anything with typing.
 */
const TouchEditor = (p: TouchEditorProps) => {
  const { touch, mapRef } = p;
  const { toast } = useToast();
  const [sheet, setSheet] = useState<'find' | 'routes' | 'more' | 'publish' | 'ask' | null>(null);
  const [locating, setLocating] = useState(false);
  /** Where they're going, while the last edits are being saved. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  const [unsavedLeave, setUnsavedLeave] = useState(false);
  /** Finished courses that still need a name runners will understand. */
  const [naming, setNaming] = useState<{ routeIds: string[]; thenPublish: boolean } | null>(null);
  const keptNameRef = useRef(new Set<string>());
  const meRef = useRef<mapboxgl.Marker | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const dismissMarkerRef = useRef<(() => void) | null>(null);
  const closeSheet = () => setSheet(null);

  const markerCount = useMemo(() => p.pois.filter((x) => !autoMarker(x.id)).length, [p.pois]);
  const editingPoi = p.pois.find((x) => x.id === touch.editingPoiId);
  const drawnMiles = p.routes.filter((r) => r.waypoints.length >= 2).map((r) => totalDistanceMiles(r.routeCoords));

  // Leave the browser's pull-to-refresh and page bounce out of map panning.
  useEffect(() => {
    const { overscrollBehavior } = document.documentElement.style;
    document.documentElement.style.overscrollBehavior = 'none';
    return () => { document.documentElement.style.overscrollBehavior = overscrollBehavior; };
  }, []);

  const locate = () => {
    if (locating) return;
    if (!navigator.geolocation) {
      toast({ title: 'Location unavailable on this device', variant: 'destructive' });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        const map = mapRef.current;
        if (!map) return;
        const at: [number, number] = [coords.longitude, coords.latitude];
        map.flyTo({ center: at, zoom: 16, duration: 800 });
        if (meRef.current) { meRef.current.setLngLat(at); return; }
        const el = document.createElement('div');
        el.className = 'h-4 w-4 rounded-full border-2 border-white bg-blue-500 shadow-lg pointer-events-none';
        meRef.current = new mapboxgl.Marker({ element: el }).setLngLat(at).addTo(map);
      },
      (err) => {
        setLocating(false);
        toast({
          title: "Couldn't find where you are",
          description: err.code === err.PERMISSION_DENIED
            ? 'Location is turned off for this site. Allow it in your browser settings, or search for the place.'
            : 'Try again in a moment, or search for the place.',
          variant: 'destructive',
        });
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 },
    );
  };

  // Leave only once everything is stored. That includes the line still being
  // fetched for the last point, which on a slow connection can take seconds.
  const latest = useRef(p);
  latest.current = p;
  useEffect(() => {
    if (!leaving || unsavedLeave || p.isSnapping) return;
    let stayed = false;
    void (async () => {
      // An edit made by the same tap (a marker closing, a point landing)
      // needs a moment to be counted as unsaved.
      await new Promise((r) => { setTimeout(r, 50); });
      if (stayed) return;
      const { saveState, loadFailed, onSave } = latest.current;
      const nothingToSave = saveState === 'idle' || saveState === 'saved' || loadFailed;
      const saved = nothingToSave || await onSave({ silent: true });
      if (stayed) return;
      if (!saved) { setUnsavedLeave(true); return; }
      setLeaving(null);
      leaving.go();
    })();
    return () => { stayed = true; };
  }, [leaving, unsavedLeave, p.isSnapping]);
  const leave = (go: () => void) => { if (!leaving) setLeaving({ go }); };

  // Back closes what's open first, then puts down what's in hand, then leaves.
  const goBack = useBackButton({
    enabled: true,
    onNowhereToGo: () => p.onLeave('/dashboard'),
    onBack: () => {
      if (unsavedLeave) { setUnsavedLeave(false); setLeaving(null); return; }
      if (leaving) return;
      if (p.onCloseWindow()) return;
      if (editingPoi) { closeMarker(); return; }
      if (naming) { setNaming(null); return; }
      if (sheet) { closeSheet(); return; }
      if (touch.tool.kind !== 'aim') { touch.cancel(); return; }
      leave(goBack);
    },
  });

  const closeMarker = () => (dismissMarkerRef.current ?? (() => touch.setEditingPoiId(null)))();

  /** Ask for a name when a course is finished: runners see "Route 1" too. */
  const unnamed = (routes: EventRoute[]) => routes
    .filter((r) => r.waypoints.length >= 2 && hasPlaceholderName(r.name) && !keptNameRef.current.has(r.id))
    .map((r) => r.id);
  const finishCourse = () => {
    touch.finishCourse();
    const routeIds = p.activeRoute ? unnamed([p.activeRoute]) : [];
    if (routeIds.length > 0) setNaming({ routeIds, thenPublish: false });
  };
  const doneNaming = () => {
    if (!naming) return;
    const routeIds = naming.routeIds.slice(1);
    if (routeIds.length > 0) { setNaming({ ...naming, routeIds }); return; }
    setNaming(null);
    if (naming.thenPublish) setSheet('publish');
  };
  const namingRoute = p.routes.find((r) => r.id === naming?.routeIds[0]);

  const openPublish = () => {
    if (p.isPublished) { p.onShare(); return; }
    p.onBeforePublish();
    const routeIds = unnamed(p.routes.filter((r) => !p.finishedRouteIds.has(r.id)));
    if (routeIds.length > 0) setNaming({ routeIds, thenPublish: true });
    else setSheet('publish');
  };
  const openPublishRef = useRef(openPublish);
  openPublishRef.current = openPublish;
  useEffect(() => { if (p.publishOnLoad) openPublishRef.current(); }, [p.publishOnLoad]);

  const status = (() => {
    if (p.saveState === 'error') return { text: 'Not saved. Tap to retry', tone: 'text-destructive' };
    if (p.saveState === 'saving' || p.saveState === 'dirty') return { text: 'Saving…', tone: 'text-muted-foreground' };
    return { text: p.isPublished ? 'Live, saved' : 'Draft, saved', tone: p.isPublished ? 'text-emerald-700' : 'text-muted-foreground' };
  })();

  // What to send with a question, in words a person can read at a glance.
  const doing = touch.tool.kind === 'place' ? `placing a ${poiTone(touch.tool.type).label.toLowerCase()}`
    : touch.tool.kind === 'adjust' || touch.tool.kind === 'move-point' ? 'editing the course'
      : touch.tool.kind === 'move-marker' || touch.tab === 'markers' ? 'on markers'
        : touch.isDrawing ? 'drawing the course' : 'course finished';

  if (p.loadFailed) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-5 bg-background px-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary text-muted-foreground"><CloudOff className="h-7 w-7" /></div>
        <div className="max-w-sm space-y-2">
          <h1 className="font-display text-xl font-bold text-foreground">We couldn't open this map</h1>
          <p className="text-[15px] leading-relaxed text-muted-foreground">Check your connection and try again. Nothing on the map has changed.</p>
        </div>
        <div className="flex w-full max-w-sm flex-col gap-3">
          <TouchButton className="text-base" onClick={() => window.location.reload()}>Try again</TouchButton>
          <TouchButton variant="outline" onClick={() => p.onLeave('/dashboard')}>Back to dashboard</TouchButton>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 flex select-none flex-col bg-card">
      {/* ── Top bar ───────────────────────────────────────────────────── */}
      <header className="z-20 flex shrink-0 items-center gap-1 border-b border-border bg-card px-1.5" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <button type="button" onClick={() => leave(() => p.onLeave('/dashboard'))} aria-label="Back to dashboard" className="flex h-14 w-11 shrink-0 items-center justify-center text-foreground">
          {leaving && !unsavedLeave ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowLeft className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={() => (p.saveState === 'error' ? void p.onSave() : setSheet('more'))}
          className="min-w-0 flex-1 py-2 text-left"
        >
          <span className="block truncate font-display text-[15px] font-bold leading-tight text-foreground">{p.eventName || 'Untitled event'}</span>
          <span className={`block truncate text-xs ${status.tone}`} role="status">{status.text}</span>
        </button>
        <button type="button" onClick={() => setSheet('more')} aria-label="Event settings" className="flex h-14 w-11 shrink-0 items-center justify-center text-foreground">
          <MoreHorizontal className="h-5 w-5" />
        </button>
        <Button
          className="mr-1.5 h-10 px-4"
          variant={p.canPublish ? 'default' : 'secondary'}
          disabled={p.isLoading || p.isPublishing}
          onClick={openPublish}
        >
          {p.isPublished ? 'Share' : 'Publish'}
        </Button>
      </header>

      {/* On its side a phone has no height to spare, so the panel moves
          from under the map to beside it. */}
      <div className="flex min-h-0 flex-1 flex-col [@media(max-height:500px)_and_(orientation:landscape)]:flex-row">
      {/* ── Map ───────────────────────────────────────────────────────── */}
      <div className="relative min-h-0 min-w-0 flex-1 bg-background">
        <div ref={p.mapContainerRef} className="h-full w-full" />
        {!p.isLoading && <EditorCrosshair tool={touch.tool} isDrawing={touch.isDrawing} aim={touch.aim} color={p.activeRoute?.color} pois={p.pois} />}

        <button
          type="button"
          onClick={() => setSheet('routes')}
          className="absolute left-3 top-3 flex h-10 max-w-[70%] items-center gap-2 rounded-full border border-border bg-card/95 pl-3 pr-2.5 text-sm font-medium text-foreground shadow-md"
        >
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: p.activeRoute?.color }} />
          <span className="truncate">{p.activeRoute?.name || 'Route'}</span>
          {p.routes.length > 1 && <span className="shrink-0 text-muted-foreground">{p.routes.findIndex((r) => r.id === p.activeRoute?.id) + 1} of {p.routes.length}</span>}
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>

        <div className="absolute right-3 top-3 flex flex-col gap-2">
          <MapButton label="Find a place" onClick={() => setSheet('find')}><Search className="h-5 w-5" /></MapButton>
          <MapButton label="Go to my location" onClick={locate}>
            {locating ? <Loader2 className="h-5 w-5 animate-spin" /> : <LocateFixed className="h-5 w-5" />}
          </MapButton>
          {/* On the shortest screens it would sit under "Ask us"; it's also
              in the settings. */}
          <MapButton
            className="[@media(max-height:560px)]:hidden"
            label={p.selectedBasemap === 'satellite' ? 'Show streets' : 'Show satellite'}
            pressed={p.selectedBasemap === 'satellite'}
            onClick={() => p.setSelectedBasemap(p.selectedBasemap === 'satellite' ? 'light' : 'satellite')}
          >
            <Layers className="h-5 w-5" />
          </MapButton>
        </div>

        <button
          type="button"
          onClick={() => setSheet('ask')}
          className="absolute bottom-8 right-3 flex h-11 items-center gap-2 rounded-full border border-border bg-card/95 pl-3 pr-4 text-sm font-semibold text-foreground shadow-md"
        >
          <MessageCircleQuestion className="h-5 w-5 text-primary" />
          Ask us
        </button>

        {p.isLoading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/80">
            <div className="animate-pulse text-muted-foreground">Loading your map…</div>
          </div>
        )}
      </div>

      {/* ── Panel ─────────────────────────────────────────────────────── */}
      <div
        className={`z-10 shrink-0 rounded-t-2xl border-t border-border bg-card shadow-[0_-4px_20px_rgba(0,0,0,0.06)] [@media(max-height:500px)_and_(orientation:landscape)]:w-[340px] [@media(max-height:500px)_and_(orientation:landscape)]:overflow-y-auto [@media(max-height:500px)_and_(orientation:landscape)]:rounded-none [@media(max-height:500px)_and_(orientation:landscape)]:border-l ${p.isLoading ? 'pointer-events-none opacity-50' : ''}`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <TouchPanel
          touch={touch}
          onTab={touch.setTab}
          route={p.activeRoute}
          markerCount={markerCount}
          isPaid={p.isPaid}
          isSnapping={p.isSnapping}
          snapToRoads={p.snapToRoads}
          onSnapToRoads={p.setSnapToRoads}
          zoomedOut={p.mapZoomedOut}
          onFindPlace={() => setSheet('find')}
          onImport={() => importRef.current?.click()}
          onFinish={finishCourse}
          onKeepDrawing={p.onKeepDrawing}
          isPublished={p.isPublished}
          onPublish={openPublish}
          onShare={p.onShare}
        />
        <input
          ref={importRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) p.onImportRoutes(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      </div>

      {/* ── Sheets ────────────────────────────────────────────────────── */}
      <FindPlaceSheet
        open={sheet === 'find'}
        onClose={closeSheet}
        token={p.mapboxToken}
        near={() => {
          const map = mapRef.current;
          if (!map || map.getZoom() < 6) return null;
          const c = map.getCenter();
          return [c.lng, c.lat];
        }}
        onPick={(center) => { closeSheet(); p.onPlacePicked(center); }}
        onUseMyLocation={() => { closeSheet(); locate(); }}
      />
      <RoutesSheet
        open={sheet === 'routes'}
        onClose={closeSheet}
        routes={p.routes}
        activeRouteId={p.activeRoute?.id ?? ''}
        isPaid={p.isPaid}
        setRoutes={p.setRoutes}
        onSelect={(id) => { touch.setTab('course'); p.onSelectRoute(id); closeSheet(); }}
        onAdd={() => { touch.setTab('course'); p.onAddRoute(); closeSheet(); }}
        onImport={(files) => { touch.setTab('course'); p.onImportRoutes(files); closeSheet(); }}
        onDelete={(id) => { touch.cancel(); p.onDeleteRoute(id); }}
      />
      <MoreSheet
        open={sheet === 'more'}
        onClose={closeSheet}
        eventId={p.eventId}
        userId={p.userId}
        eventName={p.eventName}
        setEventName={p.setEventName}
        eventDate={p.eventDate}
        setEventDate={p.setEventDate}
        city={p.city}
        setCity={p.setCity}
        selectedBasemap={p.selectedBasemap}
        setSelectedBasemap={p.setSelectedBasemap}
        logoUrl={p.logoUrl}
        brandingStyle={p.brandingStyle}
        setLogoUrl={p.setLogoUrl}
        setBrandingStyle={p.setBrandingStyle}
        isPaid={p.isPaid}
        onUnlockPro={() => { closeSheet(); p.onUpgrade('manual'); }}
        scoutedCount={p.scoutedCount}
        onOpenOpsCenter={() => { closeSheet(); leave(() => p.onLeave(`/dashboard/events/${p.eventId}`)); }}
        onScoutLink={() => { closeSheet(); p.onScoutLink(); }}
        onVolunteerLink={() => { closeSheet(); p.onVolunteerLink(); }}
        isPublished={p.isPublished}
        isPublishing={p.isPublishing}
        onUnpublish={() => void p.onPublish()}
      />
      <TouchSheet
        open={!!editingPoi}
        onClose={closeMarker}
        title={editingPoi ? poiTone(editingPoi.type).label : 'Marker'}
      >
        {editingPoi && (
          <PoiEditPopover
            key={editingPoi.id}
            poi={editingPoi}
            isPro={p.isPaid}
            sponsorOverflow={p.pois.filter(hasSponsorContent).findIndex((x) => x.id === editingPoi.id) >= FREE_LIMITS.brandedSponsors}
            onUpgradeClick={() => { touch.setEditingPoiId(null); p.onUpgrade('sponsors'); }}
            onGenerateStatusLink={p.onVolunteerLink}
            onSave={(patch) => p.onPatchPoi(editingPoi.id, patch)}
            onDelete={() => p.onDeletePoi(editingPoi.id)}
            onClose={() => touch.setEditingPoiId(null)}
            onMove={() => touch.startMovingMarker(editingPoi.id)}
            dismissRef={dismissMarkerRef}
          />
        )}
      </TouchSheet>
      <TouchSheet
        open={sheet === 'publish'}
        onClose={closeSheet}
        title="Publish"
        description={p.canPublish ? 'Anyone with the link can see your map. You can keep editing after it goes live.' : undefined}
      >
        {p.canPublish ? (
          <div className="space-y-6">
            <dl className="divide-y divide-border rounded-xl border border-border bg-card text-[15px]">
              <Fact label={drawnMiles.length > 1 ? `${drawnMiles.length} routes` : 'Course'} value={drawnMiles.map((m) => `${m.toFixed(2)} mi`).join(', ')} />
              <Fact label="Markers" value={markerCount === 0 ? 'None yet' : String(markerCount)} />
              <Fact label="Race day" value={p.eventDate ? new Date(`${p.eventDate}T00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : 'Not set'} />
            </dl>
            <PublishForm touch slug={p.slug} isPublishing={p.isPublishing} onConfirm={p.onPublish} onDone={closeSheet} />
            <p className="text-sm text-muted-foreground">After you publish, the link stays the same so QR codes and shared links keep working.</p>
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Draw the course first. Set the start, add a point at each turn, and your map is ready to share.
            </p>
            <TouchButton className="w-full text-base" onClick={() => { touch.setTab('course'); closeSheet(); }}>Draw the course</TouchButton>
          </div>
        )}
      </TouchSheet>
      <NameCourseSheet
        key={namingRoute?.id ?? 'none'}
        open={!!namingRoute}
        miles={totalDistanceMiles(namingRoute?.routeCoords ?? [])}
        taken={p.routes.map((r) => r.name)}
        onName={(name) => { p.setRoutes((prev) => prev.map((r) => (r.id === namingRoute?.id ? { ...r, name } : r))); doneNaming(); }}
        onSkip={() => { if (namingRoute) keptNameRef.current.add(namingRoute.id); doneNaming(); }}
      />
      <AskUsSheet
        open={sheet === 'ask'}
        onClose={closeSheet}
        eventId={p.eventId}
        eventName={p.eventName}
        userEmail={p.userEmail}
        context={questionContext({ routes: p.routes, pois: p.pois, finishedRouteIds: p.finishedRouteIds, published: p.isPublished, doing })}
      />

      {/* Shown only when saving takes more than a moment. */}
      {leaving && !unsavedLeave && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-background/90 px-6 text-center animate-in fade-in-0 fill-mode-both delay-300 duration-200" role="status">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
          <p className="text-base font-semibold text-foreground">Saving your map…</p>
          <TouchButton variant="outline" onClick={() => setLeaving(null)}>Keep editing</TouchButton>
        </div>
      )}

      <AlertDialog open={unsavedLeave} onOpenChange={(open) => { if (!open) { setUnsavedLeave(false); setLeaving(null); } }}>
        <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Your last changes aren't saved</AlertDialogTitle>
            <AlertDialogDescription>We couldn't reach the server. Stay here and we'll keep trying, or leave without them.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogAction className="h-12 bg-secondary text-secondary-foreground" onClick={() => leaving?.go()}>Leave anyway</AlertDialogAction>
            <AlertDialogCancel className="mt-0 h-12">Stay here</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

const MapButton = ({ label, onClick, pressed, className = '', children }: { label: string; onClick: () => void; pressed?: boolean; className?: string; children: ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    aria-pressed={pressed}
    className={`flex h-11 w-11 items-center justify-center rounded-full border border-border shadow-md ${pressed ? 'bg-primary text-primary-foreground' : 'bg-card/95 text-foreground'} ${className}`}
  >
    {children}
  </button>
);

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-4 px-4 py-3">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-right font-medium text-foreground">{value}</dd>
  </div>
);

export default TouchEditor;
