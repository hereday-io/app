import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import type { Coord, EventRoute, RoutePoi, PoiType } from '@/types/mapEditor';
import { totalDistanceMiles, ROUTE_COLORS } from '@/lib/geo';
import { poiTone } from '@/lib/pois';
import { uploadPendingImages, withUploadedImages } from '@/lib/poiImageUpload';
import { makeRoute } from '@/lib/makeRoute';
import { logEvent } from '@/lib/analytics';
import { rememberReturnTo } from '@/lib/returnTo';
import { isPro } from '@/lib/eventStatus';
import EditorTopBar from '@/components/editor/EditorTopBar';
import RouteBuilderToolbar from '@/components/editor/RouteBuilderToolbar';
import MapBottomSheet from '@/components/map/MapBottomSheet';
import EditorCoachMark from '@/components/editor/EditorCoachMark';
import SnapModePill from '@/components/editor/SnapModePill';
import TouchEditor from '@/components/editor/touch/TouchEditor';
import ScoutLinkDialog from '@/components/editor/ScoutLinkDialog';
import StatusTokenDialog from '@/components/editor/StatusTokenDialog';
import { type ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import EditorTour from '@/components/editor/EditorTour';
import KeyboardShortcutsOverlay from '@/components/editor/KeyboardShortcutsOverlay';
import UpgradeModal, { type UpgradeTrigger } from '@/components/UpgradeModal';
import EventLiveModal from '@/components/editor/EventLiveModal';
import type { PublishResult } from '@/components/editor/PublishConfirmPopover';
import { isUniqueViolation } from '@/lib/slug';
import { usePaywall } from '@/hooks/usePaywall';
import { useCheckoutReturn } from '@/hooks/useCheckoutReturn';
import { useAppendPoint } from '@/hooks/editor/useAppendPoint';
import { useAutosave } from '@/hooks/editor/useAutosave';
import { useEditorMap } from '@/hooks/editor/useEditorMap';
import { useElevationMarker } from '@/hooks/editor/useElevationMarker';
import { useMapClicks } from '@/hooks/editor/useMapClicks';
import { useMapCursorHint } from '@/hooks/editor/useMapCursorHint';
import { useMapLayers } from '@/hooks/editor/useMapLayers';
import { useRouteActions } from '@/hooks/editor/useRouteActions';
import { useTouchEditing } from '@/hooks/editor/useTouchEditing';
import { useVertexEditing } from '@/hooks/editor/useVertexEditing';
import { useVertexGestures } from '@/hooks/editor/useVertexGestures';
import { autoMarker, isTouchScreen } from '@/lib/touchEditor';
import { errorToast } from '@/lib/userFacingError';

// Mapbox token fetched from backend at runtime
const MAPBOX_TOKEN_FALLBACK = import.meta.env.VITE_MAPBOX_TOKEN as string || '';

const RouteEditor = () => {
  const [searchParams] = useSearchParams();
  const eventId = searchParams.get('id');
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  // Coming back to the tab refreshes the session and hands us a new `user`
  // object. Effects that load data key on the id, or every app switch on a
  // phone would reload the event over whatever was just drawn.
  const userId = user?.id;
  const { toast } = useToast();
  // Decided once: swapping editors mid-edit would drop the map underneath.
  const [isTouch] = useState(isTouchScreen);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  // ID of a just-placed POI so the render effect can apply the drop-in animation
  const newPoiIdRef = useRef<string | null>(null);

  const [eventName, setEventName] = useState('Untitled Event');
  const [eventDate, setEventDate] = useState('');
  const [city, setCity] = useState('');
  const [routes, setRoutes] = useState<EventRoute[]>([makeRoute('Route 1', ROUTE_COLORS[0])]);
  const [activeRouteId, setActiveRouteId] = useState('');
  const [pois, setPois] = useState<RoutePoi[]>([]);
  const [pendingPoiType, setPendingPoiType] = useState<PoiType | null>(null);
  // When true, the picker stays armed after each placement so the user
  // can drop multiple of the same type without re-opening the dropdown.
  // Set by Shift-clicking a type in the sidebar. Cleared by Esc.
  const [keepPoiTypeArmed, setKeepPoiTypeArmed] = useState(false);
  // Currently selected POI (for keyboard delete + visual selection ring).
  // Set when a marker is clicked; cleared on Esc or background click.
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null);
  const [snapToRoads, setSnapToRoads] = useState(true);
  const [poiSnapToRoute, setPoiSnapToRoute] = useState(true);
  const [isSnapping, setIsSnapping] = useState(false);
  const isSnappingRef = useRef(false);
  const [statusText, setStatusText] = useState('Click on the map to start building your route.');
  const [isLoading, setIsLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedBasemap, setSelectedBasemap] = useState('light');
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 1024);
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_TOKEN_FALLBACK);
  const [tourActive, setTourActive] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [scoutLinkDialogOpen, setScoutLinkDialogOpen] = useState(false);
  const [statusTokenDialogOpen, setStatusTokenDialogOpen] = useState(false);
  const [scoutedPois, setScoutedPois] = useState<ScoutedPoiRecord[]>([]);
  const [eventStatus, setEventStatus] = useState('draft');
  const initialLoadCompleteRef = useRef(false);
  const [eventSlug, setEventSlug] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [finishedRouteIds, setFinishedRouteIds] = useState<Set<string>>(new Set());
  const [highlightedPoiType, setHighlightedPoiType] = useState<PoiType | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [brandingStyle, setBrandingStyle] = useState<'none' | 'corner' | 'banner' | 'both'>('none');
  const [eventIsPro, setEventIsPro] = useState(false);
  const [trackingStart, setTrackingStart] = useState<string | null>(null);
  const [trackingEnd, setTrackingEnd] = useState<string | null>(null);
  const [upgradeModalTrigger, setUpgradeModalTrigger] = useState<UpgradeTrigger | null>(null);
  const [liveModalOpen, setLiveModalOpen] = useState(false);
  // Bumped by the "find where your race starts" hint to open the search.
  const [searchOpenSignal, setSearchOpenSignal] = useState(0);

  /** Live routes, so the map hooks need not depend on `routes` and tear
   *  themselves down mid-drag every time an edit lands. */
  const routesRef = useRef(routes);
  routesRef.current = routes;
  /** Set by a vertex gesture, read by the click handler: Mapbox emits a
   *  synthetic click after any sub-3px press/release, which would run the
   *  insert path on top of a drag or an Alt-click delete. */
  const suppressClickRef = useRef(false);
  const { commitVertexMove, commitVertexInsert, commitVertexDelete, vertexUndoRef } = useVertexEditing({
    routesRef, snapToRoads, mapboxToken, setRoutes, setIsSnapping, setStatusText,
  });

  // Fetch Mapbox token from backend
  useEffect(() => {
    if (mapboxToken) return; // already have it from env
    supabase.functions.invoke('get-mapbox-token').then(({ data, error }) => {
      if (!error && data?.token) setMapboxToken(data.token);
    });
  }, [mapboxToken]);

  // Back from Stripe Checkout: confirm Pro once the webhook lands.
  useCheckoutReturn((paidEventId) => {
    if (paidEventId === eventId) setEventIsPro(true);
  });

  useEffect(() => {
    if (!activeRouteId && routes.length > 0) setActiveRouteId(routes[0].id);
  }, [routes, activeRouteId]);

  const activeRoute = useMemo(() => routes.find((r) => r.id === activeRouteId), [routes, activeRouteId]);

  // Adapter: MapBottomSheet takes `hiddenRouteIds: Set<string>`, but
  // the editor tracks visibility as `route.visible` on each route
  // object. Derive the set on the fly and flip the flag in-place when
  // the bottom sheet's legend toggles a row.
  const hiddenRouteIdsForLegend = useMemo(
    () => new Set(routes.filter((r) => !r.visible).map((r) => r.id)),
    [routes],
  );
  const toggleRouteVisible = useCallback((id: string) => {
    setRoutes((prev) => prev.map((r) => r.id === id ? { ...r, visible: !r.visible } : r));
  }, []);

  const handleElevationHover = useElevationMarker(mapRef, activeRoute?.color);

  useEffect(() => {
    if (!authLoading && !user) {
      rememberReturnTo(`${window.location.pathname}${window.location.search}`);
      navigate('/login');
    }
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (!eventId || !userId) return;
    setIsLoading(true);
    supabase
      .from('events')
      .select('*')
      .eq('id', eventId)
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          toast({ title: 'Could not load event', variant: 'destructive' });
          setLoadFailed(true);
          setIsLoading(false);
          return;
        }
        setEventName(data.name);
        setEventDate(data.event_date ?? '');
        setCity(data.city ?? '');

        const rawRoutes = data.routes as unknown;
        const loadedRoutes = Array.isArray(rawRoutes) && (rawRoutes as EventRoute[]).length > 0
          ? (rawRoutes as EventRoute[])
          : [makeRoute('Route 1', ROUTE_COLORS[0])];
        setRoutes(loadedRoutes);
        setActiveRouteId(loadedRoutes[0]?.id ?? '');
        const rawPois = data.pois as unknown;
        const loadedPois = Array.isArray(rawPois) ? (rawPois as RoutePoi[]) : [];
        setPois(loadedPois);
        // Mark routes with existing waypoints as finished. Phones drop a page
        // that has been in the background a while, so there a draft with no
        // Finish yet was most likely cut off mid-drawing: let it carry on.
        const cutOff = (r: EventRoute) => isTouch && data.status !== 'published'
          && !loadedPois.some((p) => p.id === `auto-finish-${r.id}`);
        const finished = new Set<string>();
        loadedRoutes.forEach((r) => { if (r.waypoints.length >= 2 && !cutOff(r)) finished.add(r.id); });
        setFinishedRouteIds(finished);
        const rawScouted = (data as { scouted_pois?: unknown }).scouted_pois;
        setScoutedPois(Array.isArray(rawScouted) ? (rawScouted as ScoutedPoiRecord[]) : []);

        setEventStatus(data.status ?? 'draft');
        setEventSlug(data.slug ?? null);
        setLogoUrl(data.logo_url ?? null);
        setBrandingStyle((data.branding_style as 'none' | 'corner' | 'banner' | 'both') ?? 'none');
        setEventIsPro(isPro(data));
        setTrackingStart(data.tracking_start ?? null);
        setTrackingEnd(data.tracking_end ?? null);
        setStatusText('Event loaded.');
        setIsLoading(false);
        // Defer one tick so the state updates above commit before the
        // autosave dirty-tracking effect starts observing.
        setTimeout(() => { initialLoadCompleteRef.current = true; }, 0);

        // Fit map to route data or geocode city — run after data is in hand,
        // whether or not the map style has finished loading yet.
        if (!searchParams.get('lng')) {
          const allCoords = loadedRoutes.flatMap((r) => r.routeCoords ?? []);
          const fitMap = () => {
            const map = mapRef.current;
            if (!map) return;
            if (allCoords.length >= 2) {
              const bounds = new mapboxgl.LngLatBounds();
              allCoords.forEach((c) => bounds.extend(c as [number, number]));
              // duration: 0 — jump instantly so users don't wait on a
              // globe-to-route zoom animation when opening the editor.
              map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 0 });
            } else if (data.city) {
              fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(data.city)}.json?access_token=${MAPBOX_TOKEN_FALLBACK}&types=place&limit=1`)
                .then((r) => r.json())
                .then((geo) => {
                  const feature = geo?.features?.[0];
                  if (feature?.center) {
                    map.jumpTo({ center: feature.center as [number, number], zoom: 13 });
                  }
                })
                .catch(() => {});
            } else {
              // No route data, no city — don't leave the user staring at
              // a continental zoom-4 view. Try the last editor center
              // from localStorage first (instant, no prompt), then fall
              // back to navigator.geolocation (async, requires consent).
              // The continental default stays as the absolute last resort.
              try {
                const last = localStorage.getItem('hereday:lastEditorCenter');
                if (last) {
                  const parsed = JSON.parse(last) as { lng: number; lat: number };
                  if (Number.isFinite(parsed.lng) && Number.isFinite(parsed.lat)) {
                    map.jumpTo({ center: [parsed.lng, parsed.lat], zoom: 13 });
                    return;
                  }
                }
              } catch {
                // Ignore parse errors — fall through to geolocation.
              }
              if (typeof navigator !== 'undefined' && navigator.geolocation) {
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    const m = mapRef.current;
                    if (!m) return;
                    m.jumpTo({
                      center: [pos.coords.longitude, pos.coords.latitude],
                      zoom: 13,
                    });
                  },
                  () => {
                    // Permission denied or unavailable — stay put.
                  },
                  { timeout: 5000, maximumAge: 60_000 },
                );
              }
            }
          };
          const map = mapRef.current;
          if (map) {
            if (map.isStyleLoaded()) fitMap();
            else map.once('load', fitMap);
          }
        }
      });
  }, [eventId, userId, isTouch, toast]);

  const { mapReady, mapZoomedOut } = useEditorMap({
    touch: isTouch, mapRef, mapContainerRef, mapboxToken, authLoading, searchParams, selectedBasemap,
  });

  useMapCursorHint({ enabled: !isTouch, mapRef, activeRouteId, pendingPoiType, routes, finishedRouteIds });

  // Helper to auto-place start/finish POIs for a route
  const autoPlaceStartFinish = useCallback((routeId: string, waypoints: Coord[]) => {
    if (waypoints.length < 2) return;
    const startCoord = waypoints[0];
    const finishCoord = waypoints[waypoints.length - 1];

    setPois((prev) => {
      // Remove any existing auto-placed start/finish for this route
      const filtered = prev.filter(
        (p) => !(p.id.startsWith(`auto-start-${routeId}`) || p.id.startsWith(`auto-finish-${routeId}`))
      );
      // Finishing again only moves them: keep what's been written on them.
      const written = (end: 'start' | 'finish') => prev.find((p) => p.id === `auto-${end}-${routeId}`);
      return [
        ...filtered,
        {
          id: `auto-start-${routeId}`,
          type: 'start' as PoiType,
          title: 'Start',
          description: '',
          ...written('start'),
          coordinates: startCoord,
        },
        {
          id: `auto-finish-${routeId}`,
          type: 'finish' as PoiType,
          title: 'Finish',
          description: '',
          ...written('finish'),
          coordinates: finishCoord,
        },
      ];
    });
  }, []);

  /** Places Start and Finish and stops the route taking new points. */
  const finishRoute = useCallback((route: EventRoute) => {
    if (route.waypoints.length < 2) return;
    autoPlaceStartFinish(route.id, route.waypoints);
    setFinishedRouteIds((prev) => new Set(prev).add(route.id));
    setStatusText(`Route finished · ${totalDistanceMiles(route.routeCoords).toFixed(2)} mi — Start & Finish added`);
  }, [autoPlaceStartFinish]);

  const appendPoint = useAppendPoint({
    routes, activeRouteId, snapToRoads, mapboxToken, isSnappingRef, vertexUndoRef,
    setRoutes, setIsSnapping, setStatusText,
  });

  useVertexGestures({
    enabled: !isTouch, mapRef, routesRef, suppressClickRef, activeRouteId, finishedRouteIds, pendingPoiType,
    commitVertexMove, commitVertexDelete, setRoutes, setStatusText,
  });

  useMapClicks({
    enabled: !isTouch, mapRef, suppressClickRef, newPoiIdRef,
    routes, activeRouteId, finishedRouteIds, pendingPoiType, keepPoiTypeArmed,
    poiSnapToRoute, appendPoint, autoPlaceStartFinish, commitVertexInsert,
    setPois, setPendingPoiType, setSelectedPoiId, setFinishedRouteIds, setStatusText,
  });

  useMapLayers({
    mapRef, newPoiIdRef, isSnappingRef,
    routes, pois, scoutedPois, activeRouteId, selectedBasemap, mapReady,
    highlightedPoiType, finishedRouteIds, pendingPoiType,
    selectedPoiId, poiSnapToRoute, mapboxToken, eventIsPro, eventId,
    setRoutes, setPois, setSelectedPoiId, setIsSnapping,
    deletePoiWithUndo: (poiId) => deletePoiWithUndo(poiId),
    onUnlockSponsors: () => setUpgradeModalTrigger('sponsors'),
    onGenerateStatusLink: () => setStatusTokenDialogOpen(true),
    touch: isTouch
      ? { onTapPoi: (id) => touch.tapMarker(id), onTapScouted: () => navigate(`/dashboard/events/${eventId}`) }
      : undefined,
  });

  // Materializes any POI images that are still base64 data URLs into the
  // poi-images storage bucket. Returns a POI array safe to persist (no
  // base64 payloads) and, as a side effect, updates in-memory state so
  // the next autosave doesn't re-upload the same bytes. Handles two
  // image slots per POI: the main photo (imageDataUrl) and the optional
  // sponsor logo (sponsor.logoDataUrl).
  const materializePoiImages = useCallback(async (input: RoutePoi[]): Promise<RoutePoi[]> => {
    if (!userId || !eventId) return input;
    const { pois: out, changed, failed } = await uploadPendingImages(input, userId, eventId);
    if (changed) {
      // Uploading takes seconds on a phone, so only swap the images: a
      // marker added, moved or renamed meanwhile must survive.
      const before = new Map(input.map((p) => [p.id, p]));
      const after = new Map(out.map((p) => [p.id, p]));
      setPois((prev) => prev.map((p) => withUploadedImages(p, before.get(p.id), after.get(p.id))));
    }
    if (failed > 0) {
      toast({
        title: failed === 1 ? "A photo didn't upload" : `${failed} photos didn't upload`,
        description: 'Everything else is fine. Add it again when you have a better signal.',
        variant: 'destructive',
      });
    }
    return out;
  }, [userId, eventId, toast]);

  const { handleSave, isSaving, saveState, lastSavedAt, retryCountdown } = useAutosave({
    eventId, eventName, city, eventDate, routes, pois, scoutedPois,
    logoUrl, brandingStyle, trackingStart, trackingEnd,
    initialLoadCompleteRef, materializePoiImages, setStatusText,
  });

  // Delete a POI with an Undo toast. Both the popover trash button and
  // the keyboard Delete/Backspace handler funnel through here so neither
  // can destroy work with a single click. Matches the Gmail / Notion
  // pattern — destructive, instantly reversible for 5s. The snapshot +
  // original index are captured inside a functional setState so the
  // callback is stable even when it's called from a stale closure
  // (e.g. the Mapbox popup built during an earlier render).
  const deletePoiWithUndo = useCallback((poiId: string) => {
    let snapshot: RoutePoi | null = null;
    let snapshotIndex = -1;
    setPois((prev) => {
      snapshotIndex = prev.findIndex((p) => p.id === poiId);
      if (snapshotIndex < 0) return prev;
      snapshot = prev[snapshotIndex];
      return prev.filter((p) => p.id !== poiId);
    });
    setSelectedPoiId((curr) => (curr === poiId ? null : curr));
    // Defer the toast a tick so the above state update flushes first —
    // prevents the "setState during render" warning that can fire when
    // deletePoiWithUndo is invoked from inside a React event inside a
    // Mapbox popup.
    setTimeout(() => {
      if (!snapshot) return;
      const restored: RoutePoi = snapshot;
      const restoredIndex = snapshotIndex;
      toast({
        title: 'Marker deleted',
        description: restored.title || undefined,
        action: (
          <ToastAction
            altText="Undo delete"
            onClick={() => {
              setPois((prev) => {
                // Idempotent: if the same POI id is already back, skip.
                if (prev.some((p) => p.id === restored.id)) return prev;
                const next = [...prev];
                next.splice(Math.min(restoredIndex, next.length), 0, restored);
                return next;
              });
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    }, 0);
  }, [toast]);

  // Pre-publish validation: an event must have at least one route with
  // ≥2 waypoints before we expose it to the public. Without this, the
  // share flow surfaces a blank map to the organizer's audience at the
  // exact moment first impressions matter most. Unpublish (published →
  // draft) is always allowed so the organizer can yank a live event
  // regardless of its current content.
  const canPublish = useMemo(
    () => routes.some((r) => (r.waypoints?.length ?? 0) >= 2),
    [routes],
  );

  // newSlug comes from the publish step (PublishConfirmPopover) when a
  // draft goes live; unpublishing passes nothing. The result tells the
  // popover whether to close or say "that link is taken".
  const handlePublish = useCallback(async (newSlug?: string): Promise<PublishResult> => {
    if (!eventId) return 'failed';
    // Block publishing for unverified email users
    if (eventStatus !== 'published' && user && !user.email_confirmed_at) {
      toast({
        title: 'Verify your email to publish',
        description: 'Check your inbox for the confirmation link, then try again.',
        variant: 'destructive',
      });
      return 'failed';
    }
    // Going live? Enforce validation. Unpublishing always allowed.
    if (eventStatus !== 'published' && !canPublish) {
      toast({
        title: 'Draw a route first',
        description: 'Your event needs at least one route with 2+ points before it can go live.',
        variant: 'destructive',
      });
      return 'failed';
    }
    setIsPublishing(true);
    // Save first, then publish
    const newStatus = eventStatus === 'published' ? 'draft' : 'published';
    // Only a draft going live can change its link (see PublishConfirmPopover).
    const slugChanged = newStatus === 'published' && !!newSlug && newSlug !== eventSlug;
    const cleanPois = await materializePoiImages(pois);
    const { data: publishedRows, error } = await supabase.from('events')
      .update({
        name: eventName,
        city: city || null,
        event_date: eventDate || null,
        routes: JSON.parse(JSON.stringify(routes)),
        pois: JSON.parse(JSON.stringify(cleanPois)),
        scouted_pois: JSON.parse(JSON.stringify(scoutedPois)),
        route_count: routes.length,
        poi_count: cleanPois.length,
        status: newStatus,
        logo_url: logoUrl,
        branding_style: brandingStyle,
        tracking_start: trackingStart,
        tracking_end: trackingEnd,
        ...(slugChanged ? { slug: newSlug } : {}),
      })
      .eq('id', eventId)
      .select('id, slug');

    let result: PublishResult = 'failed';
    if (error && slugChanged && isUniqueViolation(error)) {
      // Nothing was written; the publish step says the link is taken.
      result = 'slug-taken';
    } else if (error) {
      toast(errorToast(error, {
        action: newStatus === 'published' ? 'publish' : 'unpublish',
        logLabel: 'RouteEditor publish',
      }));
    } else if ((publishedRows?.length ?? 0) === 0) {
      // Same as handleSave: RLS matched no row, so this account no
      // longer owns the event.
      toast({
        title: "Can't publish: you no longer have access to this event",
        description: 'It may have been moved to another account. Reload to check.',
        variant: 'destructive',
      });
    } else {
      result = 'ok';
      setEventStatus(newStatus);
      // The update returns the slug, so a first publish can show the
      // share link without a second round trip that could fail on its own.
      const publishedSlug = publishedRows?.[0]?.slug;
      if (publishedSlug && publishedSlug !== eventSlug) setEventSlug(publishedSlug);
      if (newStatus === 'published') {
        logEvent('event_published', eventId, {
          route_count: routes.length,
          poi_count: cleanPois.length,
          branding_style: brandingStyle,
        });
        // The live screen leads with sharing (link, QR, preview). Pro
        // events also get the Ops Center; Free events get one quiet
        // unlock line inside it instead of a second modal.
        setLiveModalOpen(true);
      } else {
        logEvent('event_unpublished', eventId);
        toast({ title: 'Event unpublished' });
      }
    }
    setIsPublishing(false);
    return result;
  }, [eventId, eventName, city, eventDate, routes, pois, scoutedPois, eventStatus, eventSlug, toast, logoUrl, brandingStyle, trackingStart, trackingEnd, materializePoiImages]);

  const handleResumeRoute = useCallback((id: string) => {
    setFinishedRouteIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    // Remove the auto-finish POI — it'll be re-placed on the next double-click to finish
    setPois((prev) => prev.filter((p) => p.id !== `auto-finish-${id}`));
    setActiveRouteId(id);
    setStatusText('Route re-opened for editing.');
  }, []);

  const isPaid = eventIsPro;
  const { canAddRoute, canAddPoi } = usePaywall({ isPaid });

  const { addRoute, importRoutes, deleteRoute, undoLastWaypoint, clearActiveRoute } = useRouteActions({
    mapRef, routesRef, vertexUndoRef, isSnappingRef,
    eventId, routes, pois, activeRoute, activeRouteId, finishedRouteIds,
    snapToRoads, mapboxToken, canAddRoute, autoPlaceStartFinish, isTouch,
    onPaywall: () => setUpgradeModalTrigger('routes'),
    setRoutes, setPois, setActiveRouteId, setFinishedRouteIds, setIsSnapping, setStatusText,
  });

  const markerCount = pois.filter((p) => !autoMarker(p.id)).length;
  const touch = useTouchEditing({
    enabled: isTouch, mapRef, mapReady, routesRef, vertexUndoRef, newPoiIdRef,
    eventId, routes, pois, activeRoute, finishedRouteIds, isSnapping, selectedBasemap,
    canAddMarker: () => canAddPoi(markerCount),
    appendPoint, commitVertexMove, commitVertexInsert, commitVertexDelete, undoLastWaypoint,
    finishRoute: () => { if (activeRoute) finishRoute(activeRoute); },
    onMarkerLimit: (type) => {
      logEvent('paywall_hit', eventId, { trigger: 'pois', poi_type: type });
      setUpgradeModalTrigger('pois');
    },
    setPois, setActiveRouteId,
  });

  const handlePlacePicked = (center: [number, number]) => {
    mapRef.current?.flyTo({ center, zoom: isTouch ? 15.5 : 14, duration: 1500 });
    // Fill an empty City from the searched spot. The result's own
    // name may be a park or street, so ask for the town (types=place).
    if (!city.trim() && mapboxToken) {
      fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${center[0]},${center[1]}.json?types=place&limit=1&access_token=${mapboxToken}`)
        .then((r) => r.json())
        .then((geo: { features?: { text?: string }[] }) => {
          const town = geo?.features?.[0]?.text;
          if (town) setCity((prev) => (prev.trim() ? prev : town));
        })
        .catch(() => { /* City stays empty; the organizer can type it. */ });
    }
  };

  // The "your map is live" email links here with ?share=1. The top bar
  // handles that on a computer.
  const shareOnLoad = isTouch && searchParams.get('share') === '1' && eventStatus === 'published' && !!eventSlug;
  useEffect(() => {
    if (shareOnLoad) setLiveModalOpen(true);
  }, [shareOnLoad]);

  // The dashboard's Publish button links here with ?publish=1, so an event
  // goes live from one place: with Start and Finish on the map, a look at
  // the link first, and the share screen after.
  const wantsPublish = useRef(searchParams.get('publish') === '1');
  const [publishOnLoad, setPublishOnLoad] = useState(false);
  useEffect(() => {
    if (!wantsPublish.current || isLoading || !eventSlug) return;
    wantsPublish.current = false;
    // Drop the param so a refresh doesn't repeat it. Not navigate(), and
    // keeping history.state: see useCheckoutReturn.
    const url = new URL(window.location.href);
    url.searchParams.delete('publish');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    // After the load has settled, so the markers added here count as edits.
    setTimeout(() => {
      const ownFinish = pois.some((p) => p.type === 'finish' && !autoMarker(p.id));
      if (!isTouch && eventStatus !== 'published' && !ownFinish) {
        routes.filter((r) => !pois.some((p) => p.id === `auto-finish-${r.id}`)).forEach(finishRoute);
      }
      setPublishOnLoad(true);
    }, 0);
  }, [isLoading, eventSlug, eventStatus, isTouch, routes, pois, finishRoute]);

  useEffect(() => {
    if (isTouch && userId && eventId) logEvent('editor_opened', eventId, { surface: 'touch' });
  }, [isTouch, userId, eventId]);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        undoLastWaypoint();
        return;
      }

      if (isInput) return;

      if (e.key === 's' || e.key === 'S') {
        setSnapToRoads(prev => !prev);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        // Prefer deleting a selected POI over clearing the active route —
        // matches the "click-to-select, Delete to remove" desktop editor
        // convention. Falls through to route clear if nothing is selected.
        if (selectedPoiId) {
          deletePoiWithUndo(selectedPoiId);
          setStatusText('Marker removed.');
          return;
        }
        clearActiveRoute();
        return;
      }
      if (e.key === 'Escape') {
        // Priority ordering: dismiss the most intrusive overlay first,
        // then step down to local interaction state. Each level only
        // fires if the one above it is inactive, so repeated Escape
        // presses peel layers off in a predictable order.
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (tourActive) {
          setTourActive(false);
          return;
        }
        if (pendingPoiType) {
          setPendingPoiType(null);
          setKeepPoiTypeArmed(false);
          return;
        }
        if (selectedPoiId) {
          setSelectedPoiId(null);
          return;
        }
        return;
      }
      if (e.key === '?') {
        setShortcutsOpen(true);
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave, undoLastWaypoint, clearActiveRoute, selectedPoiId, shortcutsOpen, tourActive, pendingPoiType]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">Loading editor…</div>
      </div>
    );
  }

  // Shared by both editors.
  const dialogs = (
    <>
      <UpgradeModal
        open={upgradeModalTrigger !== null}
        onClose={() => setUpgradeModalTrigger(null)}
        trigger={upgradeModalTrigger ?? 'routes'}
        eventId={eventId}
        onBeforeRedirect={async () => { await handleSave({ silent: true }); }}
      />
      {eventSlug && (
        <EventLiveModal
          open={liveModalOpen}
          onClose={() => setLiveModalOpen(false)}
          publicUrl={`${window.location.origin}/event/${eventSlug}`}
          eventName={eventName}
          eventId={eventId}
          isPro={eventIsPro}
          touch={isTouch}
          onOpenOpsCenter={() => navigate(`/dashboard/events/${eventId}`)}
          onUnlockPro={() => {
            setLiveModalOpen(false);
            setUpgradeModalTrigger('manual');
          }}
        />
      )}
      {eventId && user && (
        <ScoutLinkDialog
          open={scoutLinkDialogOpen}
          onOpenChange={setScoutLinkDialogOpen}
          eventId={eventId}
          userId={user.id}
        />
      )}
      {eventId && user && (
        <StatusTokenDialog
          open={statusTokenDialogOpen}
          onOpenChange={setStatusTokenDialogOpen}
          eventId={eventId}
          userId={user.id}
        />
      )}
    </>
  );

  if (isTouch) {
    return (
      <>
        {dialogs}
        <TouchEditor
          mapRef={mapRef}
          mapContainerRef={mapContainerRef}
          touch={touch}
          mapboxToken={mapboxToken}
          mapZoomedOut={mapZoomedOut}
          isLoading={isLoading}
          loadFailed={loadFailed || !eventId}
          eventId={eventId ?? ''}
          userId={userId ?? ''}
          userEmail={user?.email}
          eventName={eventName}
          setEventName={setEventName}
          eventDate={eventDate}
          setEventDate={setEventDate}
          city={city}
          setCity={setCity}
          onPlacePicked={handlePlacePicked}
          routes={routes}
          activeRoute={activeRoute}
          finishedRouteIds={finishedRouteIds}
          setRoutes={setRoutes}
          onSelectRoute={setActiveRouteId}
          onAddRoute={addRoute}
          onImportRoutes={(files) => void importRoutes(files)}
          onDeleteRoute={deleteRoute}
          onKeepDrawing={() => handleResumeRoute(activeRouteId)}
          snapToRoads={snapToRoads}
          setSnapToRoads={setSnapToRoads}
          isSnapping={isSnapping}
          pois={pois}
          onPatchPoi={(id, patch) => setPois((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))}
          onDeletePoi={deletePoiWithUndo}
          selectedBasemap={selectedBasemap}
          setSelectedBasemap={setSelectedBasemap}
          logoUrl={logoUrl}
          setLogoUrl={setLogoUrl}
          brandingStyle={brandingStyle}
          setBrandingStyle={setBrandingStyle}
          isPaid={isPaid}
          onUpgrade={setUpgradeModalTrigger}
          saveState={saveState}
          onSave={handleSave}
          onLeave={navigate}
          onCloseWindow={() => {
            if (upgradeModalTrigger !== null) setUpgradeModalTrigger(null);
            else if (scoutLinkDialogOpen) setScoutLinkDialogOpen(false);
            else if (statusTokenDialogOpen) setStatusTokenDialogOpen(false);
            else if (liveModalOpen) setLiveModalOpen(false);
            else return false;
            return true;
          }}
          slug={eventSlug}
          isPublished={eventStatus === 'published'}
          isPublishing={isPublishing}
          canPublish={canPublish}
          // Drafts often stop here: drawn, never finished, never live. So
          // publishing finishes the course instead of asking for it.
          onBeforePublish={() => routes.filter((r) => !finishedRouteIds.has(r.id)).forEach(finishRoute)}
          publishOnLoad={publishOnLoad}
          onPublish={handlePublish}
          onShare={() => setLiveModalOpen(true)}
          scoutedCount={scoutedPois.length}
          onScoutLink={() => setScoutLinkDialogOpen(true)}
          onVolunteerLink={() => setStatusTokenDialogOpen(true)}
        />
      </>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-background overflow-hidden">
      <EditorTour active={tourActive} onEnd={() => setTourActive(false)} />
      <KeyboardShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {dialogs}
      {/* Scout review was intentionally removed from the editor —
          the organizer reviews scouted markers in the Ops Center now
          (see agents/prd_organizer_experience.md). The editor shows
          the pulsing scouted pin on the map + a topbar breadcrumb. */}

      <EditorTopBar
        eventName={eventName}
        setEventName={setEventName}
        city={city}
        setCity={setCity}
        eventDate={eventDate}
        setEventDate={setEventDate}
        isSaving={isSaving}
        isSnapping={isSnapping}
        mapboxToken={mapboxToken}
        onSave={() => handleSave()}
        saveState={saveState}
        lastSavedAt={lastSavedAt}
        retryCountdown={retryCountdown}
        onBack={() => navigate('/dashboard')}
        onUndo={undoLastWaypoint}
        onClearRoute={clearActiveRoute}
        onLocationSelect={handlePlacePicked}
        searchOpenSignal={searchOpenSignal}
        onHelp={() => setTourActive(true)}
        onScoutLink={() => setScoutLinkDialogOpen(true)}
        onPublish={handlePublish}
        // Only once the event has loaded, so a Pro event never flashes it.
        onUnlockPro={eventSlug && !eventIsPro ? () => setUpgradeModalTrigger('manual') : undefined}
        isPublishing={isPublishing}
        isPublished={eventStatus === 'published'}
        openShareOnLoad={searchParams.get('share') === '1'}
        openPublishOnLoad={publishOnLoad}
        canPublish={canPublish}
        pendingScoutedCount={scoutedPois.length}
        onReviewScouts={() => navigate(`/dashboard/events/${eventId}`)}
        publicUrl={eventSlug ? `${window.location.origin}/event/${eventSlug}` : undefined}
        eventSlug={eventSlug}
        eventId={eventId}
        canFinishRoute={!!activeRoute && activeRoute.waypoints.length >= 3 && !finishedRouteIds.has(activeRouteId)}
        onFinishRoute={() => { if (activeRoute) finishRoute(activeRoute); }}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
      />


      <div className="flex-1 flex overflow-hidden">

        {/* ── Persistent sidebar ──────────────────────────────────────── */}
        {sidebarOpen && (
          <div className="w-60 shrink-0 overflow-hidden">
            <RouteBuilderToolbar
              routes={routes}
              activeRouteId={activeRouteId}
              setActiveRouteId={setActiveRouteId}
              setRoutes={setRoutes}
              onAddRoute={addRoute}
              onImportRoutes={importRoutes}
              onDeleteRoute={deleteRoute}
              pendingPoiType={pendingPoiType}
              setPendingPoiType={(type) => {
                if (type !== null && !canAddPoi(pois.filter(p => !p.id.startsWith('auto-')).length)) {
                  logEvent('paywall_hit', eventId, { trigger: 'pois', poi_type: type });
                  setUpgradeModalTrigger('pois');
                  return;
                }
                setPendingPoiType(type);
              }}
              keepPoiTypeArmed={keepPoiTypeArmed}
              setKeepPoiTypeArmed={setKeepPoiTypeArmed}
              pois={pois}
              setPois={setPois}
              selectedBasemap={selectedBasemap}
              setSelectedBasemap={setSelectedBasemap}
              poiSnapToRoute={poiSnapToRoute}
              setPoiSnapToRoute={setPoiSnapToRoute}
              isPaid={isPaid}
              onUnlockPro={() => { logEvent('paywall_hit', eventId, { trigger: 'branding' }); setUpgradeModalTrigger('branding'); }}
              finishedRouteIds={finishedRouteIds}
              onResumeRoute={handleResumeRoute}
              logoUrl={logoUrl}
              brandingStyle={brandingStyle}
              // logo_url / branding_style are part of handleSave's payload, so
              // the autosave effect persists them (with its error chip and
              // retries) — no separate fire-and-forget write.
              onLogoChange={setLogoUrl}
              onBrandingStyleChange={setBrandingStyle}
              eventId={eventId || ''}
              userId={user?.id || ''}
            />
          </div>
        )}

        {/* ── Map canvas ──────────────────────────────────────────────── */}
        <div className="flex-1 relative" data-tour="map-area">
          <div ref={mapContainerRef} className="w-full h-full" />

          {user && (
            <EditorCoachMark
              userId={user.id}
              hasRouteWaypoints={routes.some((r) => r.waypoints.length > 0)}
              hasFinishedRoute={finishedRouteIds.size > 0}
              isPublished={eventStatus === 'published'}
              zoomedOut={mapZoomedOut}
              onFindStart={() => setSearchOpenSignal((n) => n + 1)}
            />
          )}

          <SnapModePill snapToRoads={snapToRoads} onToggle={setSnapToRoads} />

          {/* Persistent route indicator — shows when the sidebar is
              collapsed so the organizer can still see route context +
              switch the active route without re-opening the sidebar.
              Sits below the SnapModePill (top-4) at top-[64px].
              Hidden when sidebar is open (redundant with the Routes
              panel there) or when there are no routes yet. */}
          {!sidebarOpen && routes.length > 0 && (
            <div className="absolute left-4 top-[64px] z-20 flex items-center gap-1 rounded-full bg-card/90 backdrop-blur-xl border border-border shadow-lg p-1 max-w-[calc(100vw-2rem)] overflow-x-auto">
              <span className="px-2 text-[10px] font-display font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
                Route
              </span>
              {routes.map((r) => {
                const isActive = r.id === activeRouteId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setActiveRouteId(r.id)}
                    title={r.name || 'Route'}
                    className={`h-7 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[11.5px] font-medium transition-all shrink-0 ${
                      isActive
                        ? 'bg-primary/10 text-foreground ring-1 ring-primary/30'
                        : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: r.color }}
                    />
                    <span className="max-w-[120px] truncate">{r.name || 'Route'}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Status toast — transient feedback from map actions */}
          {statusText && !statusText.startsWith('Click on the map') && (
            <div className="absolute bottom-4 right-4 z-10 bg-background/95 backdrop-blur border border-border rounded-lg px-3 py-2 text-xs text-foreground shadow-sm max-w-xs">
              {statusText}
            </div>
          )}

          {isLoading && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
              <div className="animate-pulse text-muted-foreground">Loading event…</div>
            </div>
          )}

          <MapBottomSheet
            routes={routes}
            pois={pois}
            hiddenRouteIds={hiddenRouteIdsForLegend}
            onToggleRoute={toggleRouteVisible}
            highlightedPoiType={highlightedPoiType}
            onHighlightPoiType={setHighlightedPoiType}
            activeRoute={activeRoute}
            mapboxToken={mapboxToken}
            routeColor={activeRoute?.color ?? '#2563eb'}
            onHoverPoint={handleElevationHover}
            eventDate={eventDate || null}
            weatherCoord={
              activeRoute?.routeCoords?.[0]
                ? [activeRoute.routeCoords[0][0], activeRoute.routeCoords[0][1]]
                : null
            }
            eventName={eventName}
            eventLocation={city}
            viewMode="editor"
          />

          {pendingPoiType && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-10 bg-background border border-border rounded-full px-4 py-2 text-sm font-medium shadow-sm flex items-center gap-2">
              <span>{poiTone(pendingPoiType).emoji}</span>
              Click map to place {poiTone(pendingPoiType).label.toLowerCase()}
              <button
                onClick={() => setPendingPoiType(null)}
                className="ml-2 text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  );
};

export default RouteEditor;
