import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSearchParams, useNavigate } from 'react-router-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import type { Coord, EventRoute, RoutePoi, PoiType } from '@/types/mapEditor';
import { totalDistanceMiles, getSnappedRoute, getMileMarkers, snapToNearestRoute, ROUTE_COLORS, BASEMAP_OPTIONS } from '@/lib/geo';
import { poiTone, POI_TYPES } from '@/lib/pois';
import { uploadPoiImage, isDataUrl } from '@/lib/poiImageUpload';
import { hasSponsorContent } from '@/lib/sponsors';
import { parseRouteFile, trackToRoute } from '@/lib/routeImport';
import {
  applyVertexMove, applyVertexInsert, applyVertexDelete,
  moveAnchors, insertAnchors, deleteAnchors, segmentAt,
  countsFor, waypointOffsets,
} from '@/lib/routeEdit';
import { logEvent } from '@/lib/analytics';
import { rememberReturnTo } from '@/lib/returnTo';
import { isPro } from '@/lib/eventStatus';
import EditorTopBar from '@/components/editor/EditorTopBar';
import RouteBuilderToolbar from '@/components/editor/RouteBuilderToolbar';
import MapBottomSheet from '@/components/map/MapBottomSheet';
import EditorCoachMark from '@/components/editor/EditorCoachMark';
import SnapModePill from '@/components/editor/SnapModePill';
import MobileEditorGate from '@/components/editor/MobileEditorGate';
import ScoutLinkDialog from '@/components/editor/ScoutLinkDialog';
import StatusTokenDialog from '@/components/editor/StatusTokenDialog';
import { type ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import EditorTour from '@/components/editor/EditorTour';
import KeyboardShortcutsOverlay from '@/components/editor/KeyboardShortcutsOverlay';
import PoiEditPopover from '@/components/editor/PoiEditPopover';
import UpgradeModal, { type UpgradeTrigger } from '@/components/UpgradeModal';
import EventLiveModal from '@/components/editor/EventLiveModal';
import type { PublishResult } from '@/components/editor/PublishConfirmPopover';
import { isUniqueViolation } from '@/lib/slug';
import { usePaywall } from '@/hooks/usePaywall';
import { FREE_LIMITS } from '@/lib/plans';
import { useCheckoutReturn } from '@/hooks/useCheckoutReturn';
import { errorToast } from '@/lib/userFacingError';

// Mapbox token fetched from backend at runtime
const MAPBOX_TOKEN_FALLBACK = import.meta.env.VITE_MAPBOX_TOKEN as string || '';

/** Single layer id — only the active route ever shows vertex handles. */
const VERTEX_LAYER = 'route-vertices';

function makeRoute(name: string, color: string): EventRoute {
  return {
    id: crypto.randomUUID(),
    name,
    color,
    visible: true,
    waypoints: [],
    routeCoords: [],
  };
}

const RouteEditor = () => {
  const [searchParams] = useSearchParams();
  const eventId = searchParams.get('id');
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const scoutedMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const currentBasemapRef = useRef('light');
  // Track React roots mounted into Mapbox popup DOM nodes so we can
  // cleanly unmount them on popup close / marker rebuild and avoid
  // leaking one root per POI click.
  const popoverRootsRef = useRef<Map<string, Root>>(new Map());

  const elevMarkerRef = useRef<mapboxgl.Marker | null>(null);
  // Track route IDs that have Mapbox layers so we can clean up deleted routes
  const renderedRouteIdsRef = useRef<Set<string>>(new Set());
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
  // Set by Shift-clicking a type in the MapToolbar. Cleared by Esc.
  const [keepPoiTypeArmed, setKeepPoiTypeArmed] = useState(false);
  // Currently selected POI (for keyboard delete + visual selection ring).
  // Set when a marker is clicked; cleared on Esc or background click.
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null);
  const [snapToRoads, setSnapToRoads] = useState(true);
  const [poiSnapToRoute, setPoiSnapToRoute] = useState(true);
  const [isSnapping, setIsSnapping] = useState(false);
  const isSnappingRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [statusText, setStatusText] = useState('Click on the map to start building your route.');
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedBasemap, setSelectedBasemap] = useState('light');
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 1024);
  const [mapboxToken, setMapboxToken] = useState(MAPBOX_TOKEN_FALLBACK);
  const [tourActive, setTourActive] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [scoutLinkDialogOpen, setScoutLinkDialogOpen] = useState(false);
  const [statusTokenDialogOpen, setStatusTokenDialogOpen] = useState(false);
  const [scoutedPois, setScoutedPois] = useState<ScoutedPoiRecord[]>([]);
  const [eventStatus, setEventStatus] = useState('draft');
  const [saveState, setSaveState] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle');
  // Countdown (seconds) until the next auto-retry of a failed save.
  // Drives the "Retrying in Ns…" chip label. Null when no retry is
  // pending — either never failed, already recovered, or we've run
  // out of auto-retries and now need the user to click.
  const [retryCountdown, setRetryCountdown] = useState<number | null>(null);
  const retryAttemptRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const isDirtyRef = useRef(false);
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
  // True while the map is still at country zoom; drives the
  // "find where your race starts" hint. searchOpenSignal opens the search.
  const [mapZoomedOut, setMapZoomedOut] = useState(false);
  const [searchOpenSignal, setSearchOpenSignal] = useState(0);

  // ── Vertex editing ──────────────────────────────────────────────────────
  // Drag a handle to move a point, click the line to insert one, Alt-click a
  // handle to delete it. Each operation re-resolves only the one or two
  // segments it touches, so the rest of the course — and in particular an
  // imported GPX trace — is left exactly as it was.
  //
  // Declared here rather than beside the other route helpers because the
  // gesture effect below lists these callbacks as dependencies; a `const`
  // read before its declaration is a temporal-dead-zone ReferenceError at
  // render time, which takes the whole editor down.

  /** Live routes, so the gesture effect need not depend on `routes` and
   *  tear itself down mid-drag every time an edit lands. */
  const routesRef = useRef(routes);
  routesRef.current = routes;
  /** Set while a vertex commit is in flight — commits must not interleave. */
  const vertexBusyRef = useRef(false);
  /** Mapbox emits a synthetic click after any sub-3px press/release, which
   *  would run the insert path on top of a drag or an Alt-click delete. */
  const suppressClickRef = useRef(false);
  /** Base cursor stashed while hovering a handle; a ref so it survives an
   *  effect re-run rather than stranding the map on 'grab'. */
  const vertexCursorRef = useRef<string | null>(null);
  /**
   * Pre-edit route snapshots, newest last. Ctrl+Z pops this before falling
   * through to undoLastWaypoint — which only knows how to remove the *last*
   * waypoint, so without this, undoing an insert made mid-course would lop
   * the end off the route and re-open it for drawing.
   *
   * Cleared whenever a point is appended by drawing, so the two undo notions
   * can't interleave out of order.
   */
  const vertexUndoRef = useRef<{ routeId: string; route: EventRoute }[]>([]);

  /** Resolve a segment between two points, honouring the snap-to-roads toggle. */
  const resolveSegment = useCallback(async (a: Coord, b: Coord): Promise<Coord[]> => {
    if (!snapToRoads) return [a, b];
    try {
      const snapped = await getSnappedRoute([a, b], mapboxToken);
      return snapped.length >= 2 ? snapped : [a, b];
    } catch {
      // Straight line rather than a failed edit. Matches how the draw path
      // degrades when Directions is unavailable.
      return [a, b];
    }
  }, [snapToRoads, mapboxToken]);

  /**
   * Run a vertex edit against the *current* route, not a snapshot.
   *
   * Anchors are read at call time and the splice is applied inside the state
   * updater, but a Directions round-trip sits in between — so the updater also
   * re-checks that the waypoint count hasn't changed underneath (a POI
   * start/finish drag rewrites waypoints too). If it has, the edit is dropped
   * rather than applied against geometry it was never computed for.
   */
  const runVertexEdit = useCallback(async (
    routeId: string,
    plan: (route: EventRoute) => Promise<((r: EventRoute) => EventRoute) | null>,
    status: string,
  ) => {
    if (vertexBusyRef.current) return;
    const route = routesRef.current.find((r) => r.id === routeId);
    if (!route) return;
    const expected = route.waypoints.length;

    vertexBusyRef.current = true;
    setIsSnapping(true);
    try {
      const apply = await plan(route);
      if (!apply) return;

      // Snapshot the route as it stands right now (not as captured before the
      // Directions round-trip), under the same guard the updater applies.
      const pre = routesRef.current.find((r) => r.id === routeId);
      if (pre && pre.waypoints.length === expected) {
        vertexUndoRef.current = [...vertexUndoRef.current.slice(-19), { routeId, route: pre }];
      }

      setRoutes((all) => all.map((r) => {
        if (r.id !== routeId) return r;
        if (r.waypoints.length !== expected) return r;
        return apply(r);
      }));
      setStatusText(status);
    } finally {
      vertexBusyRef.current = false;
      setIsSnapping(false);
    }
  }, []);

  const commitVertexMove = useCallback((routeId: string, index: number, pos: Coord) =>
    runVertexEdit(routeId, async (route) => {
      if (index < 0 || index >= route.waypoints.length) return null;
      const { prev, next } = moveAnchors(route, index);
      const [before, after] = await Promise.all([
        prev ? resolveSegment(prev, pos) : Promise.resolve(null),
        next ? resolveSegment(pos, next) : Promise.resolve(null),
      ]);
      return (r) => applyVertexMove(r, index, pos, before, after);
    }, 'Point moved.'), [runVertexEdit, resolveSegment]);

  const commitVertexInsert = useCallback((routeId: string, pos: Coord) =>
    runVertexEdit(routeId, async (route) => {
      const at = segmentAt(route, pos);
      const { prev, next } = insertAnchors(route, at);
      if (!prev || !next) return null;
      const [before, after] = await Promise.all([resolveSegment(prev, pos), resolveSegment(pos, next)]);
      return (r) => applyVertexInsert(r, at, pos, before, after);
    }, 'Point added.'), [runVertexEdit, resolveSegment]);

  const commitVertexDelete = useCallback((routeId: string, index: number) =>
    runVertexEdit(routeId, async (route) => {
      if (route.waypoints.length <= 2) {
        toast({ title: 'Keep at least two points', description: 'Delete the route instead if you want to start over.' });
        return null;
      }
      const { prev, next } = deleteAnchors(route, index);
      const joined = prev && next ? await resolveSegment(prev, next) : null;
      return (r) => applyVertexDelete(r, index, joined);
    }, 'Point removed.'), [runVertexEdit, resolveSegment, toast]);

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

  const handleElevationHover = useCallback((coord: Coord | null) => {
    if (elevMarkerRef.current) {
      elevMarkerRef.current.remove();
      elevMarkerRef.current = null;
    }
    if (coord && mapRef.current) {
      const color = activeRoute?.color ?? '#2563eb';
      const el = document.createElement('div');
      el.style.cssText = `position:relative;width:20px;height:20px;pointer-events:none;`;

      // Pulse ring
      const pulse = document.createElement('div');
      pulse.style.cssText = `position:absolute;inset:-6px;border-radius:50%;border:2px solid ${color};opacity:0.5;animation:elevPulse 1.2s ease-out infinite;`;
      el.appendChild(pulse);

      // Outer white ring
      const ring = document.createElement('div');
      ring.style.cssText = `position:absolute;inset:-3px;border-radius:50%;background:white;box-shadow:0 2px 8px rgba(0,0,0,0.35);`;
      el.appendChild(ring);

      // Inner colored dot
      const dot = document.createElement('div');
      dot.style.cssText = `position:absolute;inset:3px;border-radius:50%;background:${color};`;
      el.appendChild(dot);

      // Inject keyframes once
      if (!document.getElementById('elev-pulse-style')) {
        const style = document.createElement('style');
        style.id = 'elev-pulse-style';
        style.textContent = `@keyframes elevPulse{0%{transform:scale(1);opacity:0.6}70%{transform:scale(1.8);opacity:0}100%{transform:scale(1.8);opacity:0}}`;
        document.head.appendChild(style);
      }

      elevMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: 'center' })
        .setLngLat(coord)
        .addTo(mapRef.current);
    }
  }, [activeRoute?.color]);

  useEffect(() => {
    if (!authLoading && !user) {
      rememberReturnTo(`${window.location.pathname}${window.location.search}`);
      navigate('/login');
    }
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (!eventId || !user) return;
    setIsLoading(true);
    supabase
      .from('events')
      .select('*')
      .eq('id', eventId)
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          toast({ title: 'Could not load event', variant: 'destructive' });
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
        // Mark routes with existing waypoints as finished
        const finished = new Set<string>();
        loadedRoutes.forEach((r) => { if (r.waypoints.length >= 2) finished.add(r.id); });
        setFinishedRouteIds(finished);
        const rawPois = data.pois as unknown;
        setPois(Array.isArray(rawPois) ? (rawPois as RoutePoi[]) : []);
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
  }, [eventId, user, toast]);

  useEffect(() => {
    // Wait until auth has resolved — while authLoading is true the map
    // container div isn't in the DOM (a loading placeholder is shown
    // instead), so mapContainerRef.current would be null and the effect
    // would silently bail. Without authLoading in the deps the effect
    // never re-runs once the real editor mounts.
    if (authLoading) return;
    if (!mapContainerRef.current || !mapboxToken) return;
    mapboxgl.accessToken = mapboxToken;

    const lng = parseFloat(searchParams.get('lng') || '') || -98.5;
    const lat = parseFloat(searchParams.get('lat') || '') || 39.8;
    const initialZoom = searchParams.get('lng') ? 13 : 4;

    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: BASEMAP_OPTIONS.find((b) => b.id === selectedBasemap)?.style ?? BASEMAP_OPTIONS[2].style,
      center: [lng, lat],
      zoom: initialZoom,
    });

    // Compass only: zoom buttons already sit by the bottom sheet, and two
    // sets of +/- on one map read as two different controls.
    map.addControl(new mapboxgl.NavigationControl({ showZoom: false }), 'top-right');
    // Country-level zoom means there's no start location yet (see
    // EditorCoachMark). jumpTo/fitBounds/flyTo all end in zoomend.
    setMapZoomedOut(initialZoom < 9);
    map.on('zoomend', () => setMapZoomedOut(map.getZoom() < 9));
    mapRef.current = map;
    map.once('load', () => setMapReady(true));

    // Remember where the user last looked so the next cold-start of a
    // new cityless event can warp there instead of a continental view.
    // Debounced to keep the write cost minimal on repeated pan/zoom.
    let persistCenterTimer: ReturnType<typeof setTimeout> | null = null;
    const handleMoveEnd = () => {
      if (persistCenterTimer) clearTimeout(persistCenterTimer);
      persistCenterTimer = setTimeout(() => {
        try {
          const c = map.getCenter();
          if (map.getZoom() >= 8) {
            localStorage.setItem(
              'hereday:lastEditorCenter',
              JSON.stringify({ lng: c.lng, lat: c.lat }),
            );
          }
        } catch {
          // localStorage unavailable — silently drop.
        }
      }, 500);
    };
    map.on('moveend', handleMoveEnd);

    return () => {
      if (persistCenterTimer) clearTimeout(persistCenterTimer);
      map.off('moveend', handleMoveEnd);
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapboxToken, authLoading]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (selectedBasemap === currentBasemapRef.current) return;
    currentBasemapRef.current = selectedBasemap;
    const style = BASEMAP_OPTIONS.find((b) => b.id === selectedBasemap)?.style;
    if (style) map.setStyle(style);
  }, [selectedBasemap]);

  // Keep the map sized to its container. Mapbox does not auto-resize when the
  // parent flex container changes (e.g. when the sidebar is toggled), which
  // can leave the canvas with stale/zero dimensions and make the map appear
  // blank. A ResizeObserver fixes this reliably.
  useEffect(() => {
    const container = mapContainerRef.current;
    const map = mapRef.current;
    if (!container || !map) return;
    const observer = new ResizeObserver(() => {
      map.resize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [mapReady]);

  // Cursor style + tooltip that follows the mouse
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Custom 32×32 crosshair — the native CSS `crosshair` is tiny on
    // most OSes. SVG data-URI with a 1.5px stroke, centered at 16,16.
    const crosshairSvg = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Cline x1='16' y1='4' x2='16' y2='28' stroke='%23222' stroke-width='1.5' stroke-linecap='round'/%3E%3Cline x1='4' y1='16' x2='28' y2='16' stroke='%23222' stroke-width='1.5' stroke-linecap='round'/%3E%3Ccircle cx='16' cy='16' r='3' fill='none' stroke='%23222' stroke-width='1.5'/%3E%3C/svg%3E") 16 16, crosshair`;
    const canvas = map.getCanvas();
    if (pendingPoiType || (activeRouteId && !finishedRouteIds.has(activeRouteId))) {
      canvas.style.cursor = crosshairSvg;
    } else {
      canvas.style.cursor = '';
    }

    const tooltip = document.createElement('div');
    tooltip.style.cssText =
      'position:absolute;pointer-events:none;z-index:50;padding:4px 10px;border-radius:6px;font-size:12px;font-weight:500;white-space:nowrap;background:hsl(var(--card));color:hsl(var(--foreground));border:1px solid hsl(var(--border));box-shadow:0 2px 8px rgba(0,0,0,0.15);opacity:0;transition:opacity 0.15s;';
    map.getContainer().appendChild(tooltip);

    const onMouseMove = (e: mapboxgl.MapMouseEvent) => {
      const point = e.point;
      tooltip.style.left = `${point.x + 16}px`;
      tooltip.style.top = `${point.y - 12}px`;

      if (pendingPoiType) {
        tooltip.textContent = `Click to place ${poiTone(pendingPoiType).label.toLowerCase()}`;
        tooltip.style.opacity = '1';
      } else if (activeRouteId && !finishedRouteIds.has(activeRouteId)) {
        const route = routes.find((r) => r.id === activeRouteId);
        const wpCount = route?.waypoints.length ?? 0;
        if (wpCount === 0) {
          tooltip.textContent = 'Click to start your route';
        } else {
          tooltip.textContent = 'Click to add point · Double-click to finish';
        }
        tooltip.style.opacity = '1';
      } else if (activeRouteId && finishedRouteIds.has(activeRouteId)) {
        // Editing affordances for a completed route.
        const lineId = `route-${activeRouteId}`;
        const overVertex = map.getLayer(VERTEX_LAYER)
          && map.queryRenderedFeatures(point, { layers: [VERTEX_LAYER] }).length > 0;
        const overLine = !overVertex && map.getLayer(lineId)
          && map.queryRenderedFeatures(point, { layers: [lineId] }).length > 0;

        if (overVertex) {
          tooltip.textContent = 'Drag to move · Alt-click to remove';
          tooltip.style.opacity = '1';
        } else if (overLine) {
          tooltip.textContent = 'Click to add a point here';
          tooltip.style.opacity = '1';
        } else {
          tooltip.style.opacity = '0';
        }
      } else {
        tooltip.style.opacity = '0';
      }
    };

    const onMouseLeave = () => {
      tooltip.style.opacity = '0';
    };

    map.on('mousemove', onMouseMove);
    map.getContainer().addEventListener('mouseleave', onMouseLeave);

    return () => {
      map.off('mousemove', onMouseMove);
      map.getContainer().removeEventListener('mouseleave', onMouseLeave);
      tooltip.remove();
      canvas.style.cursor = '';
    };
  }, [activeRouteId, pendingPoiType, routes, finishedRouteIds]);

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
      return [
        ...filtered,
        {
          id: `auto-start-${routeId}`,
          type: 'start' as PoiType,
          title: 'Start',
          description: '',
          coordinates: startCoord,
        },
        {
          id: `auto-finish-${routeId}`,
          type: 'finish' as PoiType,
          title: 'Finish',
          description: '',
          coordinates: finishCoord,
        },
      ];
    });
  }, []);

  /**
   * Vertex gestures: drag a handle to move it, Alt-click to remove it.
   *
   * Deliberately does not depend on `routes` — that changes on every edit,
   * which would tear the effect down and re-register it mid-gesture. The live
   * route is read from a ref instead.
   *
   * Handles are live only on a finished route with no POI type armed. While
   * drawing, a click near an existing handle must extend the line (including
   * closing a loop back onto the start); while placing a POI, the click
   * belongs to the POI.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!activeRouteId || !finishedRouteIds.has(activeRouteId) || pendingPoiType) return;

    const canvas = map.getCanvas();
    let dragIdx: number | null = null;

    const currentRoute = () => routesRef.current.find((r) => r.id === activeRouteId) ?? null;

    const hit = (e: mapboxgl.MapMouseEvent) =>
      map.getLayer(VERTEX_LAYER)
        ? map.queryRenderedFeatures(e.point, { layers: [VERTEX_LAYER] })
        : [];

    // The cursor effect owns the base cursor; stash and restore rather than
    // clearing, or hovering a handle would wipe the draw crosshair.
    const grabCursor = (next: string) => {
      if (vertexCursorRef.current === null) vertexCursorRef.current = canvas.style.cursor;
      canvas.style.cursor = next;
    };
    const releaseCursor = () => {
      if (vertexCursorRef.current === null) return;
      canvas.style.cursor = vertexCursorRef.current;
      vertexCursorRef.current = null;
    };

    /** Straight-line preview while dragging — the real snap happens on drop. */
    const preview = (pos: Coord) => {
      const route = currentRoute();
      if (!route || dragIdx === null) return;

      (map.getSource(VERTEX_LAYER) as mapboxgl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: route.waypoints.map((coord, idx) => ({
          type: 'Feature' as const,
          properties: { idx },
          geometry: { type: 'Point' as const, coordinates: idx === dragIdx ? pos : coord },
        })),
      });

      const lineSrc = map.getSource(`route-${route.id}`) as mapboxgl.GeoJSONSource | undefined;
      if (!lineSrc) return;
      const offs = waypointOffsets(countsFor(route));
      const before = dragIdx === 0 ? [] : route.routeCoords.slice(0, offs[dragIdx - 1] + 1);
      const after = dragIdx === route.waypoints.length - 1
        ? []
        : route.routeCoords.slice(offs[dragIdx + 1]);
      lineSrc.setData({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: [...before, pos, ...after] },
      });
    };

    const onMove = (e: mapboxgl.MapMouseEvent) => preview([e.lngLat.lng, e.lngLat.lat]);

    /**
     * Ends on a window listener, not map.once('mouseup'). Mapbox only emits
     * its own mouseup for releases over the canvas container, so letting go
     * over the sidebar or outside the window would strand the gesture: panning
     * left disabled, and an armed handler that teleports the waypoint to
     * wherever the user next clicked.
     */
    const onWindowUp = (ev: MouseEvent) => {
      window.removeEventListener('mouseup', onWindowUp);
      map.off('mousemove', onMove);
      map.dragPan.enable();
      releaseCursor();

      const idx = dragIdx;
      dragIdx = null;
      const route = currentRoute();
      if (idx === null || !route) return;

      const rect = canvas.getBoundingClientRect();
      const inside = ev.clientX >= rect.left && ev.clientX <= rect.right
        && ev.clientY >= rect.top && ev.clientY <= rect.bottom;

      if (!inside) {
        // Snap the preview back rather than committing to a point the user
        // can't see. Re-rendering from state does that for free.
        setRoutes((all) => [...all]);
        setStatusText('Move cancelled — released off the map.');
        return;
      }

      const ll = map.unproject([ev.clientX - rect.left, ev.clientY - rect.top]);
      void commitVertexMove(route.id, idx, [ll.lng, ll.lat]);
    };

    const onDown = (e: mapboxgl.MapMouseEvent) => {
      const hits = hit(e);
      if (hits.length === 0) return;
      const idx = Number(hits[0].properties?.idx);
      if (!Number.isInteger(idx)) return;
      const route = currentRoute();
      if (!route) return;

      e.preventDefault();
      // Mapbox fires a synthetic click after any sub-3px press/release, which
      // would run the insert path on top of this gesture.
      suppressClickRef.current = true;

      if ((e.originalEvent as MouseEvent).altKey) {
        void commitVertexDelete(route.id, idx);
        return;
      }

      dragIdx = idx;
      map.dragPan.disable();
      grabCursor('grabbing');
      map.on('mousemove', onMove);
      window.addEventListener('mouseup', onWindowUp);
    };

    // Hover affordance, so the handles read as grabbable.
    const onHover = (e: mapboxgl.MapMouseEvent) => {
      if (dragIdx !== null) return;
      if (hit(e).length > 0) grabCursor('grab');
      else releaseCursor();
    };

    map.on('mousedown', onDown);
    map.on('mousemove', onHover);

    return () => {
      map.off('mousedown', onDown);
      map.off('mousemove', onHover);
      map.off('mousemove', onMove);
      window.removeEventListener('mouseup', onWindowUp);
      map.dragPan.enable();
      releaseCursor();
      dragIdx = null;
    };
  }, [activeRouteId, finishedRouteIds, pendingPoiType, commitVertexMove, commitVertexDelete]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Disable default double-click zoom so our handler works
    map.doubleClickZoom.disable();

    const onClick = async (e: mapboxgl.MapMouseEvent) => {
      // Guard the click/dblclick race. On a double-click, browsers (and
      // Mapbox) emit click → click → dblclick. Without this check the
      // second click silently adds a stray waypoint at the finish
      // coordinate right before the dblclick handler auto-places
      // Start/Finish. `detail === 2` is set on the real OS event for
      // that second click — ignore it.
      if (e.originalEvent && (e.originalEvent as MouseEvent).detail > 1) return;

      // A vertex gesture just consumed this press. Mapbox still emits click
      // after a sub-3px press/release, and preventDefault() on the mousedown
      // does not suppress it, so without this an Alt-click delete would be
      // followed immediately by an insert at the same point.
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }

      const rawCoord: Coord = [e.lngLat.lng, e.lngLat.lat];

      if (pendingPoiType) {
        const coord = poiSnapToRoute ? snapToNearestRoute(rawCoord, routes) : rawCoord;
        const tone = poiTone(pendingPoiType);
        const newPoi: RoutePoi = {
          id: crypto.randomUUID(),
          type: pendingPoiType,
          title: tone.label,
          description: '',
          coordinates: coord,
        };
        newPoiIdRef.current = newPoi.id;
        setPois((prev) => [...prev, newPoi]);
        // Shift-click on the picker arms batch mode — the type stays
        // selected after each placement until the user presses Esc or
        // picks a different type.
        if (!keepPoiTypeArmed) setPendingPoiType(null);
        setStatusText(keepPoiTypeArmed ? `${tone.label} placed. Click to add another.` : `${tone.label} placed.`);
        return;
      }

      // Click on empty map (no pending type, not drawing) — clear
      // any POI selection so Delete doesn't accidentally remove it.
      if (!activeRouteId) {
        setSelectedPoiId(null);
        return;
      }

      // "Finished" gates appending, not adjusting. Clicking a finished
      // route's line inserts a point there. Without this, every route
      // reloaded from the database would be permanently uneditable — the
      // loader marks all of them finished.
      if (finishedRouteIds.has(activeRouteId)) {
        // A click that landed on a POI marker belongs to that marker — markers
        // live in the canvas container, so this handler runs for them too.
        // Clearing the selection here would close the popover the user just
        // opened, and inserting a waypoint under it is worse.
        const target = e.originalEvent?.target as HTMLElement | null;
        if (target?.closest('.mapboxgl-marker')) return;

        // Handles sit on the line, so a press on one also hits it.
        const onVertex = !!map.getLayer(VERTEX_LAYER)
          && map.queryRenderedFeatures(e.point, { layers: [VERTEX_LAYER] }).length > 0;
        if (onVertex) return;

        setSelectedPoiId(null);
        const lineId = `route-${activeRouteId}`;
        const onLine = map.getLayer(lineId)
          ? map.queryRenderedFeatures(e.point, { layers: [lineId] })
          : [];
        if (onLine.length > 0) await commitVertexInsert(activeRouteId, rawCoord);
        return;
      }

      const route = routes.find((r) => r.id === activeRouteId);
      if (!route) return;

      // Drawing a new point supersedes any pending vertex-edit undos —
      // keeping both stacks would make Ctrl+Z undo them out of order.
      vertexUndoRef.current = [];

      const nextWaypoints = [...route.waypoints, rawCoord];

      // ── Freeform: append coord directly ────────────────────────────────
      if (!snapToRoads) {
        const newCoords = [...route.routeCoords, rawCoord];
        const prevCounts = route.segmentCoordCounts ?? route.waypoints.map(() => 1);
        setRoutes((prev) =>
          prev.map((r) =>
            r.id === activeRouteId
              ? { ...r, waypoints: nextWaypoints, routeCoords: newCoords, segmentCoordCounts: [...prevCounts, 1] }
              : r
          )
        );
        return;
      }

      // ── First snap point: record it, snapping needs ≥2 waypoints ───────
      if (nextWaypoints.length < 2) {
        setRoutes((prev) =>
          prev.map((r) =>
            r.id === activeRouteId
              ? { ...r, waypoints: nextWaypoints, routeCoords: [rawCoord], segmentCoordCounts: [1] }
              : r
          )
        );
        return;
      }

      // ── Snap mode: snap only the new segment and append ─────────────────
      // This preserves any freeform segments already drawn and avoids
      // re-snapping the whole route when the user switches modes mid-draw.
      if (isSnappingRef.current) return;
      const prevWaypoint = route.waypoints[route.waypoints.length - 1];

      setRoutes((prev) =>
        prev.map((r) =>
          r.id === activeRouteId ? { ...r, waypoints: nextWaypoints } : r
        )
      );

      isSnappingRef.current = true;
      setIsSnapping(true);
      setStatusText('Snapping to roads...');
      try {
        const snappedSegment = await getSnappedRoute([prevWaypoint, rawCoord], mapboxToken);
        // Append snapped segment; skip its first coord (already end of existing path)
        const tail = snappedSegment.slice(route.routeCoords.length > 0 ? 1 : 0);
        const newCoords = [...route.routeCoords, ...tail];
        const prevCounts = route.segmentCoordCounts ?? route.waypoints.map(() => 1);
        setRoutes((prev) =>
          prev.map((r) =>
            r.id === activeRouteId
              ? { ...r, waypoints: nextWaypoints, routeCoords: newCoords, segmentCoordCounts: [...prevCounts, tail.length || 1] }
              : r
          )
        );
        setStatusText(`${nextWaypoints.length} waypoints · ${totalDistanceMiles(newCoords).toFixed(2)} mi`);
      } catch {
        const newCoords = route.routeCoords.length > 0
          ? [...route.routeCoords, rawCoord]
          : nextWaypoints;
        const prevCounts = route.segmentCoordCounts ?? route.waypoints.map(() => 1);
        setRoutes((prev) =>
          prev.map((r) =>
            r.id === activeRouteId
              ? { ...r, waypoints: nextWaypoints, routeCoords: newCoords, segmentCoordCounts: [...prevCounts, 1] }
              : r
          )
        );
        // Visible failure, not a silently-cleared status hint. Organizers
        // need to know when a segment went straight-line so they can
        // decide whether to retry (brief Directions outage) or rework
        // the waypoint (road missing from Mapbox's network).
        toast({
          title: 'Snapping unavailable',
          description: 'Drew a straight line for this segment. Undo and retry, or leave it as-is.',
          variant: 'destructive',
        });
        setStatusText('Segment drawn straight — road snap unavailable.');
      } finally {
        isSnappingRef.current = false;
        setIsSnapping(false);
      }
    };

    const onDblClick = (e: mapboxgl.MapMouseEvent) => {
      e.preventDefault();
      if (!activeRouteId) return;

      const route = routes.find((r) => r.id === activeRouteId);
      if (!route || route.waypoints.length < 2) return;

      // Auto-place start & finish POIs
      autoPlaceStartFinish(activeRouteId, route.waypoints);
      setFinishedRouteIds((prev) => new Set(prev).add(activeRouteId));
      setStatusText(`Route finished · ${totalDistanceMiles(route.routeCoords).toFixed(2)} mi — Start & Finish added`);
    };

    map.on('click', onClick);
    map.on('dblclick', onDblClick);
    return () => {
      map.off('click', onClick);
      map.off('dblclick', onDblClick);
      map.doubleClickZoom.enable();
    };
  }, [activeRouteId, pendingPoiType, keepPoiTypeArmed, poiSnapToRoute, snapToRoads, routes, autoPlaceStartFinish, finishedRouteIds, commitVertexInsert]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const render = () => {
      // Clean up existing route layers/sources — include previously
      // rendered IDs so deleted routes get removed from the map.
      const currentIds = new Set(routes.map((r) => r.id));
      const allIds = new Set([...currentIds, ...renderedRouteIdsRef.current]);
      allIds.forEach((id) => {
        const srcId = `route-${id}`;
        if (map.getLayer(srcId)) map.removeLayer(srcId);
        if (map.getSource(srcId)) map.removeSource(srcId);
      });
      if (map.getLayer(VERTEX_LAYER)) map.removeLayer(VERTEX_LAYER);
      if (map.getSource(VERTEX_LAYER)) map.removeSource(VERTEX_LAYER);
      renderedRouteIdsRef.current = currentIds;

      routes
        .filter((r) => r.visible && r.routeCoords.length > 1)
        .forEach((route) => {
          const srcId = `route-${route.id}`;
          map.addSource(srcId, {
            type: 'geojson',
            data: {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: route.routeCoords,
              },
            },
          });
          map.addLayer({
            id: srcId,
            type: 'line',
            source: srcId,
            paint: {
              'line-color': route.color,
              'line-width': route.id === activeRouteId ? 5 : 3,
              'line-opacity': route.id === activeRouteId ? 1 : 0.6,
            },
          });
        });

      // Vertex handles for the active route only — showing them for every
      // route would clutter the map and make it ambiguous which course a
      // drag belongs to. Only once the route is finished, and never while a
      // POI type is armed: nothing should be grabbable when the next click is
      // meant to place a marker or extend the line.
      const editing = routes.find((r) => r.id === activeRouteId);
      if (editing?.visible && editing.waypoints.length > 1
        && finishedRouteIds.has(editing.id) && !pendingPoiType) {
        map.addSource(VERTEX_LAYER, {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: editing.waypoints.map((coord, idx) => ({
              type: 'Feature' as const,
              properties: { idx },
              geometry: { type: 'Point' as const, coordinates: coord },
            })),
          },
        });
        map.addLayer({
          id: VERTEX_LAYER,
          type: 'circle',
          source: VERTEX_LAYER,
          paint: {
            'circle-radius': 5,
            'circle-color': '#ffffff',
            'circle-stroke-color': editing.color,
            'circle-stroke-width': 2,
          },
        });
      }

      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      scoutedMarkersRef.current.forEach((m) => m.remove());
      scoutedMarkersRef.current = [];

      // Mile markers for visible routes
      routes
        .filter((r) => r.visible && r.routeCoords.length > 1)
        .forEach((route) => {
          const miles = getMileMarkers(route.routeCoords);
          miles.forEach(({ mile, coord }) => {
            const el = document.createElement('div');
            el.style.cssText = `
              width: 22px; height: 22px; border-radius: 50%;
              background: ${route.color}; color: white;
              border: 2px solid white; box-shadow: 0 2px 6px rgba(0,0,0,0.3);
              display: flex; align-items: center; justify-content: center;
              font-size: 10px; font-weight: 700; line-height: 1;
              pointer-events: none;
            `;
            el.textContent = String(mile);
            const marker = new mapboxgl.Marker(el).setLngLat(coord).addTo(map);
            markersRef.current.push(marker);
          });
        });

      // POI markers — hide auto start/finish if their route is hidden.
      // Markers are always draggable now (see plan step 6) — the
      // separate "Move" button is gone. Click opens the React popover
      // for editing; drag repositions directly. The popover mounts
      // into a DOM node via React portal and is cleaned up on close
      // to avoid leaking roots across re-renders.
      const hiddenRouteIds = new Set(routes.filter((r) => !r.visible).map((r) => r.id));
      pois.forEach((poi) => {
        const autoMatch = poi.id.match(/^auto-(start|finish)-(.+)$/);
        if (autoMatch && hiddenRouteIds.has(autoMatch[2])) return;

        const tone = poiTone(poi.type);
        const isHighlighted = highlightedPoiType === null || highlightedPoiType === poi.type;
        const isSelected = selectedPoiId === poi.id;
        const el = document.createElement('div');
        el.style.cssText = `cursor:grab;display:flex;align-items:center;justify-content:center;`;
        const inner = document.createElement('div');
        const size = isHighlighted ? 28 : 24;
        const selectionRing = isSelected ? '0 0 0 3px hsl(var(--primary) / 0.4), ' : '';
        inner.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${tone.dot};border:3px solid ${isHighlighted ? 'white' : 'rgba(255,255,255,0.5)'};box-shadow:${selectionRing}0 2px 8px rgba(0,0,0,${isHighlighted ? 0.3 : 0.1});display:flex;align-items:center;justify-content:center;font-size:${isHighlighted ? 14 : 12}px;opacity:${isHighlighted ? 1 : 0.4};transition:transform 0.15s ease, box-shadow 0.2s;pointer-events:none;`;
        inner.textContent = tone.emoji;
        el.appendChild(inner);
        el.addEventListener('mouseenter', () => {
          inner.style.transform = 'scale(1.25)';
          inner.style.boxShadow = `${selectionRing}0 4px 12px rgba(0,0,0,0.35)`;
        });
        el.addEventListener('mouseleave', () => {
          inner.style.transform = 'scale(1)';
          inner.style.boxShadow = `${selectionRing}0 2px 8px rgba(0,0,0,${isHighlighted ? 0.3 : 0.1})`;
        });

        // The DOM node Mapbox anchors our React popover into.
        const popupHost = document.createElement('div');
        popupHost.style.fontFamily = '"DM Sans", system-ui, sans-serif';

        // Hide Mapbox's default X — PoiEditPopover renders its own
        // close button styled to match the rest of the card.
        const popup = new mapboxgl.Popup({ offset: 14, maxWidth: '320px', closeOnClick: false, closeButton: false });
        popup.setDOMContent(popupHost);

        popup.on('open', () => {
          // Fresh React root per open — cheaper than keeping them
          // around between interactions, and guarantees the popover
          // reads the latest POI data from the closure.
          const root = createRoot(popupHost);
          popoverRootsRef.current.set(poi.id, root);
          // Compute overflow lazily at open time — the set of sponsor
          // POIs can have changed since the marker was built. Soft
          // wall: POIs with index >= FREE_LIMITS.brandedSponsors in the
          // branded list get the upgrade hint on free events.
          const brandedSponsors = pois.filter(hasSponsorContent);
          const myBrandedIdx = brandedSponsors.findIndex((p) => p.id === poi.id);
          const sponsorOverflow = myBrandedIdx >= FREE_LIMITS.brandedSponsors;
          root.render(
            <PoiEditPopover
              poi={poi}
              isPro={eventIsPro}
              sponsorOverflow={sponsorOverflow}
              onUpgradeClick={() => { popup.remove(); setUpgradeModalTrigger('sponsors'); }}
              onGenerateStatusLink={() => setStatusTokenDialogOpen(true)}
              onSave={(patch) => {
                setPois((prev) => prev.map((p) => (p.id === poi.id ? { ...p, ...patch } : p)));
              }}
              onDelete={() => {
                // Defer the popup teardown past this React event tick
                // so the setPois update in deletePoiWithUndo finishes
                // before Mapbox's close event schedules the root
                // unmount. Otherwise the two setTimeout(0)s race and
                // the Undo toast can reference a stale closure.
                deletePoiWithUndo(poi.id);
                setTimeout(() => popup.remove(), 0);
              }}
              onClose={() => popup.remove()}
            />
          );
        });

        popup.on('close', () => {
          const root = popoverRootsRef.current.get(poi.id);
          if (root) {
            // Defer unmount to the next tick — React complains if you
            // unmount synchronously from within an event that was
            // itself dispatched from React's render cycle.
            setTimeout(() => root.unmount(), 0);
            popoverRootsRef.current.delete(poi.id);
          }
        });

        const marker = new mapboxgl.Marker({ element: el, draggable: true })
          .setLngLat(poi.coordinates)
          .setPopup(popup)
          .addTo(map);

        // Apply bounce animation to the inner circle, NOT the outer el.
        // Mapbox positions el via CSS transform — animating transform on
        // el would override that and send the marker to the top-left.
        if (newPoiIdRef.current === poi.id) {
          inner.classList.add('poi-drop-in');
          newPoiIdRef.current = null;
        }

        // Click to select (the popup auto-opens via setPopup binding,
        // but we also want to flag this POI as "selected" so keyboard
        // delete works).
        el.addEventListener('click', () => setSelectedPoiId(poi.id));

        // Always-on drag handling. Close any open popup on drag start
        // so it doesn't float stale above the marker, then on drag end
        // snap-to-route if enabled and commit the new position.
        marker.on('dragstart', () => {
          popup.remove();
          el.style.cursor = 'grabbing';
        });
        marker.on('dragend', async () => {
          const lngLat = marker.getLngLat();
          const snapped = poiSnapToRoute
            ? snapToNearestRoute([lngLat.lng, lngLat.lat] as Coord, routes)
            : ([lngLat.lng, lngLat.lat] as Coord);
          marker.setLngLat(snapped);
          setPois((prev) => prev.map((p) => (p.id === poi.id ? { ...p, coordinates: snapped } : p)));
          el.style.cursor = 'grab';

          // If this is an auto-placed Start or Finish, update only the
          // affected endpoint waypoint and re-snap just that one segment.
          const startMatch = poi.id.match(/^auto-start-(.+)$/);
          const finishMatch = poi.id.match(/^auto-finish-(.+)$/);
          const routeId = startMatch?.[1] ?? finishMatch?.[1];
          if (routeId) {
            const route = routes.find((r) => r.id === routeId);
            if (route && route.waypoints.length >= 2) {
              const wps = [...route.waypoints];
              // countsFor repairs a legacy or drifted array, so these two
              // paths can't be the thing that breaks the counts contract for
              // everything downstream.
              const counts = [...countsFor(route)];

              if (startMatch) {
                wps[0] = snapped;
                // Re-snap only the first segment (wp[0] → wp[1])
                try {
                  isSnappingRef.current = true;
                  setIsSnapping(true);
                  const seg = await getSnappedRoute([snapped, wps[1]], mapboxToken);
                  // Replace the first segment's coords, keep the rest
                  const firstSegLen = counts[1] ?? 1;
                  const rest = route.routeCoords.slice(firstSegLen);
                  const newCoords = [...seg, ...rest.slice(1)];
                  // counts[0] stays the placeholder 1; the new first segment
                  // contributes seg.length - 1 (its start coord is waypoint 0).
                  const newCounts = [1, seg.length - 1, ...counts.slice(2)];
                  setRoutes((prev) => prev.map((r) =>
                    r.id === routeId ? { ...r, waypoints: wps, routeCoords: newCoords, segmentCoordCounts: newCounts } : r
                  ));
                } catch {
                  setRoutes((prev) => prev.map((r) =>
                    r.id === routeId ? { ...r, waypoints: wps } : r
                  ));
                } finally {
                  isSnappingRef.current = false;
                  setIsSnapping(false);
                }
              }

              if (finishMatch) {
                wps[wps.length - 1] = snapped;
                // Re-snap only the last segment (wp[n-2] → wp[n-1])
                try {
                  isSnappingRef.current = true;
                  setIsSnapping(true);
                  const seg = await getSnappedRoute([wps[wps.length - 2], snapped], mapboxToken);
                  // Replace the last segment's coords, keep the rest
                  const lastSegLen = counts[counts.length - 1] ?? 1;
                  const rest = route.routeCoords.slice(0, route.routeCoords.length - lastSegLen);
                  const newCoords = [...rest, ...seg.slice(rest.length > 0 ? 1 : 0)];
                  // seg includes its shared start coord, which `rest` already
                  // holds — so the segment contributes seg.length - 1.
                  const newCounts = [...counts.slice(0, -1), seg.length - 1];
                  setRoutes((prev) => prev.map((r) =>
                    r.id === routeId ? { ...r, waypoints: wps, routeCoords: newCoords, segmentCoordCounts: newCounts } : r
                  ));
                } catch {
                  setRoutes((prev) => prev.map((r) =>
                    r.id === routeId ? { ...r, waypoints: wps } : r
                  ));
                } finally {
                  isSnappingRef.current = false;
                  setIsSnapping(false);
                }
              }
            }
          }
        });

        markersRef.current.push(marker);
      });

      // Scouted POIs — rendered with a distinct "pending review" style
      // (dashed amber ring + pulsing shadow) so organizers can visually
      // locate what they're about to accept or reject. Non-draggable,
      // non-editable; all interaction flows through the review panel.
      scoutedPois.forEach((poi) => {
        const tone = poiTone(poi.type);
        const el = document.createElement('div');
        el.style.cssText = 'cursor:pointer;display:flex;align-items:center;justify-content:center;';
        const inner = document.createElement('div');
        inner.style.cssText = `width:30px;height:30px;border-radius:50%;background:${tone.dot};border:2.5px dashed #f59e0b;box-shadow:0 2px 8px rgba(245,158,11,0.45);display:flex;align-items:center;justify-content:center;font-size:14px;pointer-events:none;animation:scoutPulse 2s ease-in-out infinite;`;
        inner.textContent = tone.emoji;
        el.appendChild(inner);
        el.addEventListener('click', () => {
          // Fly-to preview the scouted marker, then bounce to the
          // Ops Center where the organizer accepts/dismisses.
          mapRef.current?.flyTo({
            center: poi.coordinates,
            zoom: 16,
            duration: 800,
            offset: [-176, 0],
          });
          if (eventId) {
            setTimeout(() => navigate(`/dashboard/events/${eventId}`), 700);
          }
        });
        const marker = new mapboxgl.Marker({ element: el })
          .setLngLat(poi.coordinates)
          .addTo(map);
        scoutedMarkersRef.current.push(marker);
      });
    };

    if (map.isStyleLoaded()) {
      render();
    } else {
      map.once('style.load', render);
    }

    // Also re-render when style changes (basemap switch)
    map.on('style.load', render);
    return () => {
      map.off('style.load', render);
    };
  }, [routes, pois, scoutedPois, activeRouteId, selectedBasemap, mapReady, highlightedPoiType, finishedRouteIds, pendingPoiType]);

  // Materializes any POI images that are still base64 data URLs into the
  // poi-images storage bucket. Returns a POI array safe to persist (no
  // base64 payloads) and, as a side effect, updates in-memory state so
  // the next autosave doesn't re-upload the same bytes. Handles two
  // image slots per POI: the main photo (imageDataUrl) and the optional
  // sponsor logo (sponsor.logoDataUrl).
  const materializePoiImages = useCallback(async (input: RoutePoi[]): Promise<RoutePoi[]> => {
    if (!user || !eventId) return input;
    const out: RoutePoi[] = [];
    let mutated = false;
    for (const poi of input) {
      let next = poi;
      if (isDataUrl(next.imageDataUrl)) {
        try {
          const url = await uploadPoiImage(next.imageDataUrl!, user.id, eventId, next.id);
          next = { ...next, imageUrl: url, imageDataUrl: undefined };
          mutated = true;
        } catch (err) {
          // If upload fails, drop the base64 rather than persist it. The
          // user keeps the in-memory preview until the next edit.
          console.error('POI image upload failed', err);
          next = { ...next, imageDataUrl: undefined };
          mutated = true;
        }
      }
      if (isDataUrl(next.sponsor?.logoDataUrl)) {
        try {
          const url = await uploadPoiImage(
            next.sponsor!.logoDataUrl!,
            user.id,
            eventId,
            `${next.id}-sponsor`,
          );
          next = { ...next, sponsor: { ...next.sponsor!, logoUrl: url, logoDataUrl: undefined } };
          mutated = true;
        } catch (err) {
          console.error('Sponsor logo upload failed', err);
          next = { ...next, sponsor: { ...next.sponsor!, logoDataUrl: undefined } };
          mutated = true;
        }
      }
      out.push(next);
    }
    if (mutated) setPois(out);
    return out;
  }, [user, eventId]);

  // Clear any pending retry timers. Called on successful save, on
  // fresh user edits (so a dirty state restarts the clock), and on
  // unmount.
  const clearRetryTimers = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setRetryCountdown(null);
  }, []);

  const handleSave = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!eventId) return;
    // A manual click (non-silent) should cancel any pending auto-retry
    // — the user has decided to try now, not in 6s. Silent autosaves
    // triggered by the retry logic itself obviously must not wipe
    // their own scheduling; retryTimerRef has already fired by then
    // so there's nothing to cancel.
    if (!opts.silent) clearRetryTimers();
    setIsSaving(true);
    setSaveState('saving');
    if (!opts.silent) setStatusText('Saving...');

    const cleanPois = await materializePoiImages(pois);

    const { data: savedRows, error } = await supabase.from('events')
      .update({
        name: eventName,
        city: city || null,
        event_date: eventDate || null,
        routes: JSON.parse(JSON.stringify(routes)),
        pois: JSON.parse(JSON.stringify(cleanPois)),
        scouted_pois: JSON.parse(JSON.stringify(scoutedPois)),
        route_count: routes.length,
        poi_count: cleanPois.length,
        logo_url: logoUrl,
        branding_style: brandingStyle,
        tracking_start: trackingStart,
        tracking_end: trackingEnd,
      })
      .eq('id', eventId)
      .select('id');

    // No error but no row: RLS filtered the update because this account
    // no longer owns the event (e.g. an admin transferred it while this
    // tab was open). Retrying can't help, so say so instead of showing
    // "saved" over a write that went nowhere.
    if (!error && (savedRows?.length ?? 0) === 0) {
      isDirtyRef.current = false;
      retryAttemptRef.current = 0;
      clearRetryTimers();
      setSaveState('error');
      setStatusText('Save failed: no access.');
      toast({
        title: "Can't save: you no longer have access to this event",
        description: 'It may have been moved to another account. Reload to check.',
        variant: 'destructive',
      });
      setIsSaving(false);
      return;
    }

    if (error) {
      setSaveState('error');
      if (!opts.silent) {
        // Edits stay in memory, so the copy can promise nothing was lost.
        toast(errorToast(error, { action: 'save your changes', logLabel: 'RouteEditor save' }));
        setStatusText('Save failed.');
      }
      // Auto-retry: 3s → 6s → 12s. After three strikes, leave the
      // error chip in its clickable state so the user can take over.
      // Every retry rolls through this same handler, so a recovery
      // cleanly resets retryAttemptRef via the success branch below.
      const attempt = retryAttemptRef.current + 1;
      if (attempt <= 3) {
        retryAttemptRef.current = attempt;
        const delaySec = 3 * Math.pow(2, attempt - 1);
        setRetryCountdown(delaySec);
        // Visible 1hz countdown so the chip label feels alive instead
        // of stuck. The actual retry fires off the stored timeout.
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = setInterval(() => {
          setRetryCountdown((c) => (c !== null && c > 0 ? c - 1 : c));
        }, 1000);
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          if (countdownTimerRef.current) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          setRetryCountdown(null);
          // Retry is always silent — we don't want a parade of toasts.
          handleSave({ silent: true });
        }, delaySec * 1000);
      } else {
        // Out of automatic retries. Clear the countdown so the chip
        // switches back to "Save failed — retry" and waits for click.
        setRetryCountdown(null);
      }
    } else {
      isDirtyRef.current = false;
      retryAttemptRef.current = 0;
      clearRetryTimers();
      setSaveState('saved');
      setLastSavedAt(Date.now());
      if (!opts.silent) {
        toast({ title: 'Event saved' });
        setStatusText('Event saved.');
      }
    }
    setIsSaving(false);
  }, [eventId, eventName, city, eventDate, routes, pois, scoutedPois, logoUrl, brandingStyle, trackingStart, trackingEnd, toast, materializePoiImages, clearRetryTimers]);

  // ── Autosave ───────────────────────────────────────────────────────────
  // Mark dirty whenever editable state changes. The initialLoadCompleteRef
  // gate prevents the first load from flagging the event as dirty.
  useEffect(() => {
    if (!initialLoadCompleteRef.current) return;
    isDirtyRef.current = true;
    setSaveState('dirty');
    // A fresh edit means whatever retry was queued is stale — the
    // retry would have sent old state. Reset the attempt counter so
    // the new dirty cycle gets its full 3-strike budget.
    retryAttemptRef.current = 0;
    clearRetryTimers();
  }, [eventName, city, eventDate, routes, pois, scoutedPois, logoUrl, brandingStyle, clearRetryTimers]);

  // Tear down any pending retry timers on unmount so they don't fire
  // into a detached component and trigger a "setState on unmounted"
  // warning (or worse, a ghost network call).
  useEffect(() => () => clearRetryTimers(), [clearRetryTimers]);

  // Debounced autosave: whenever dirty, schedule a silent save in ~2s.
  useEffect(() => {
    if (saveState !== 'dirty' || !eventId) return;
    const timer = setTimeout(() => {
      handleSave({ silent: true });
    }, 2000);
    return () => clearTimeout(timer);
  }, [saveState, eventId, handleSave]);

  // beforeunload guard: only if there are truly-pending changes.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);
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

  const addRoute = () => {
    if (!canAddRoute(routes.length)) {
      logEvent('paywall_hit', eventId, { trigger: 'routes', current_count: routes.length });
      setUpgradeModalTrigger('routes');
      return;
    }
    const color = ROUTE_COLORS[routes.length % ROUTE_COLORS.length];
    const r = makeRoute(`Route ${routes.length + 1}`, color);
    setRoutes((prev) => [...prev, r]);
    setActiveRouteId(r.id);
  };

  /**
   * Import one or more courses from GPX / GeoJSON files.
   *
   * Imported geometry is used as-is — see the note in lib/routeImport.ts on
   * why it isn't re-snapped. Each imported route is marked finished so the
   * next map click doesn't get interpreted as "keep drawing this one".
   */
  const importRoutes = async (files: FileList) => {
    const added: EventRoute[] = [];
    const errors: string[] = [];
    let count = routes.length;
    let hitPaywall = false;

    for (const file of Array.from(files)) {
      try {
        const tracks = parseRouteFile(await file.text(), file.name);
        const base = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

        tracks.forEach((track, i) => {
          if (hitPaywall) return;
          if (!canAddRoute(count)) { hitPaywall = true; return; }
          const fallback = tracks.length > 1 ? `${base} ${i + 1}` : base;
          added.push(trackToRoute(
            track,
            track.name || fallback || `Route ${count + 1}`,
            ROUTE_COLORS[count % ROUTE_COLORS.length],
          ));
          count++;
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `${file.name} could not be read.`);
      }
    }

    if (added.length > 0) {
      setRoutes((prev) => [...prev, ...added]);
      setFinishedRouteIds((prev) => {
        const next = new Set(prev);
        added.forEach((r) => next.add(r.id));
        return next;
      });
      const last = added[added.length - 1];
      setActiveRouteId(last.id);
      added.forEach((r) => autoPlaceStartFinish(r.id, r.waypoints));
      logEvent('gpx_imported', eventId, { routes: added.length });

      // Frame the imported course so it's obvious the import landed.
      const all = added.flatMap((r) => r.routeCoords);
      if (mapRef.current && all.length > 1) {
        const lngs = all.map((c) => c[0]);
        const lats = all.map((c) => c[1]);
        mapRef.current.fitBounds(
          [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
          { padding: 80, duration: 800 },
        );
      }
    }

    if (hitPaywall) {
      logEvent('paywall_hit', eventId, { trigger: 'routes', current_count: count });
      setUpgradeModalTrigger('routes');
    } else if (errors.length > 0) {
      toast({
        title: added.length > 0 ? 'Some files could not be imported' : "Couldn't import that file",
        description: errors.join(' '),
        variant: 'destructive',
      });
    } else if (added.length > 0) {
      toast({
        title: `Imported ${added.length} route${added.length === 1 ? '' : 's'}`,
        description: 'Drag any point to adjust it, or click the line to add one.',
      });
    }
  };

  // Delete a route with an Undo toast, matching marker delete and Clear —
  // one click on the trash icon shouldn't be able to destroy a drawn course.
  const deleteRoute = (id: string) => {
    const index = routes.findIndex((r) => r.id === id);
    if (index < 0) return;
    const snapshot = routes[index];
    const wasActive = activeRouteId === id;
    const wasFinished = finishedRouteIds.has(id);
    const isAutoPoi = (p: RoutePoi) => p.id.startsWith(`auto-start-${id}`) || p.id.startsWith(`auto-finish-${id}`);
    const removedPois = pois.filter(isAutoPoi);

    const remaining = routes.filter((r) => r.id !== id);
    // Deleting the last route leaves an empty one to draw into.
    const placeholder = remaining.length > 0 ? null : makeRoute('Route 1', ROUTE_COLORS[0]);
    const next = placeholder ? [placeholder] : remaining;
    setRoutes(next);
    if (wasActive) setActiveRouteId(next[0].id);
    // Remove auto-placed start/finish POIs for this route
    setPois((prev) => prev.filter((p) => !isAutoPoi(p)));
    // Clear finished state
    setFinishedRouteIds((prev) => {
      const next2 = new Set(prev);
      next2.delete(id);
      return next2;
    });

    setTimeout(() => {
      toast({
        title: 'Route deleted',
        description: snapshot.name || undefined,
        action: (
          <ToastAction
            altText="Undo delete"
            onClick={() => {
              const current = routesRef.current;
              if (current.some((r) => r.id === snapshot.id)) return;
              // Drop the empty placeholder this delete created, unless
              // it's been drawn on since.
              const base = placeholder
                ? current.filter((r) => !(r.id === placeholder.id && r.waypoints.length === 0))
                : current;
              if (!canAddRoute(base.length)) {
                toast({
                  title: "Couldn't restore the route",
                  description: `Free events have up to ${FREE_LIMITS.routes} routes. Delete one, then try again.`,
                  variant: 'destructive',
                });
                return;
              }
              const restored = [...base];
              restored.splice(Math.min(index, restored.length), 0, snapshot);
              setRoutes(restored);
              if (removedPois.length > 0) {
                setPois((prev) => [...prev, ...removedPois.filter((p) => !prev.some((q) => q.id === p.id))]);
              }
              if (wasFinished) setFinishedRouteIds((prev) => new Set(prev).add(snapshot.id));
              if (wasActive) setActiveRouteId(snapshot.id);
              setStatusText('Route restored.');
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    }, 0);
  };

  const undoLastWaypoint = useCallback(async () => {
    // Vertex edits undo first, newest first. Snapshots for routes that have
    // since been deleted are discarded rather than resurrecting them.
    while (vertexUndoRef.current.length > 0) {
      const snap = vertexUndoRef.current[vertexUndoRef.current.length - 1];
      vertexUndoRef.current = vertexUndoRef.current.slice(0, -1);
      if (!routesRef.current.some((r) => r.id === snap.routeId)) continue;
      // Note: deliberately does NOT touch finishedRouteIds. Restoring a
      // point edit shouldn't drop the route back into drawing mode.
      setRoutes((prev) => prev.map((r) => (r.id === snap.routeId ? snap.route : r)));
      setActiveRouteId(snap.routeId);
      setStatusText('Point edit undone.');
      return;
    }

    if (!activeRoute || activeRoute.waypoints.length === 0) return;
    const nextWaypoints = activeRoute.waypoints.slice(0, -1);

    // Undoing always re-opens the route for editing
    setFinishedRouteIds((prev) => {
      const next = new Set(prev);
      next.delete(activeRouteId);
      return next;
    });

    if (nextWaypoints.length === 0) {
      setRoutes((prev) =>
        prev.map((r) => (r.id === activeRouteId ? { ...r, waypoints: [], routeCoords: [], segmentCoordCounts: [] } : r))
      );
      setStatusText('Route cleared.');
      return;
    }

    // If we have segment counts, trim routeCoords precisely — no re-snap needed.
    // This works correctly for mixed freeform+snap routes.
    const counts = activeRoute.segmentCoordCounts;
    if (counts && counts.length > 0) {
      const lastCount = counts[counts.length - 1];
      const newCoords = activeRoute.routeCoords.slice(0, -lastCount);
      setRoutes((prev) =>
        prev.map((r) => (r.id === activeRouteId
          ? { ...r, waypoints: nextWaypoints, routeCoords: newCoords, segmentCoordCounts: counts.slice(0, -1) }
          : r))
      );
      setStatusText('Undid last point.');
      return;
    }

    // Fallback for routes built before segmentCoordCounts was introduced
    if (snapToRoads && nextWaypoints.length >= 2) {
      isSnappingRef.current = true;
      setIsSnapping(true);
      try {
        const snapped = await getSnappedRoute(nextWaypoints, mapboxToken);
        setRoutes((prev) =>
          prev.map((r) => (r.id === activeRouteId ? { ...r, waypoints: nextWaypoints, routeCoords: snapped } : r))
        );
      } catch {
        setRoutes((prev) =>
          prev.map((r) => (r.id === activeRouteId ? { ...r, waypoints: nextWaypoints, routeCoords: nextWaypoints } : r))
        );
      } finally {
        isSnappingRef.current = false;
        setIsSnapping(false);
      }
    } else {
      setRoutes((prev) =>
        prev.map((r) => (r.id === activeRouteId ? { ...r, waypoints: nextWaypoints, routeCoords: nextWaypoints } : r))
      );
    }
    setStatusText('Undid last point.');
  }, [activeRoute, activeRouteId, snapToRoads]);

  const clearActiveRoute = () => {
    if (!activeRoute) return;

    // Clearing the route makes any pending vertex-edit snapshots meaningless;
    // this path has its own undo via the toast action.
    vertexUndoRef.current = [];

    // Snapshot for undo
    const snapshot = { ...activeRoute };
    const wasFinished = finishedRouteIds.has(activeRouteId);
    const removedPois = pois.filter((p) =>
      p.id.startsWith(`auto-start-${activeRouteId}`) || p.id.startsWith(`auto-finish-${activeRouteId}`)
    );

    setRoutes((prev) =>
      prev.map((r) => (r.id === activeRouteId ? { ...r, waypoints: [], routeCoords: [], segmentCoordCounts: undefined } : r))
    );
    // Remove auto-placed start/finish POIs for this route
    if (removedPois.length > 0) {
      setPois((prev) => prev.filter((p) =>
        !p.id.startsWith(`auto-start-${activeRouteId}`) && !p.id.startsWith(`auto-finish-${activeRouteId}`)
      ));
    }
    // Un-finish the route so the user can start drawing again
    setFinishedRouteIds((prev) => {
      const next = new Set(prev);
      next.delete(activeRouteId);
      return next;
    });
    setStatusText('Route cleared.');

    setTimeout(() => {
      toast({
        title: 'Route cleared',
        description: snapshot.name || undefined,
        action: (
          <ToastAction
            altText="Undo clear"
            onClick={() => {
              setRoutes((prev) =>
                prev.map((r) => (r.id === snapshot.id
                  ? { ...r, waypoints: snapshot.waypoints, routeCoords: snapshot.routeCoords, segmentCoordCounts: snapshot.segmentCoordCounts }
                  : r))
              );
              if (removedPois.length > 0) {
                setPois((prev) => [...prev, ...removedPois]);
              }
              if (wasFinished) {
                setFinishedRouteIds((prev) => new Set(prev).add(snapshot.id));
              }
              setStatusText(`Route restored · ${totalDistanceMiles(snapshot.routeCoords).toFixed(2)} mi`);
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    }, 0);
  };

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

  const activeDistance = activeRoute ? totalDistanceMiles(activeRoute.routeCoords) : 0;

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">Loading editor…</div>
      </div>
    );
  }

  // Desktop-only gate: editor needs precision pointer + sidebar. Phone users
  // see a friendly takeover rather than a broken layout.
  const isTouchDevice = typeof window !== 'undefined' && (
    window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768
  );
  if (isTouchDevice) {
    return (
      <MobileEditorGate
        onBack={() => navigate('/dashboard')}
        editorUrl={window.location.href}
        userEmail={user?.email ?? undefined}
      />
    );
  }

  return (
    <div className="h-screen flex flex-col bg-background overflow-hidden">
      <EditorTour active={tourActive} onEnd={() => setTourActive(false)} />
      <KeyboardShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <UpgradeModal
        open={upgradeModalTrigger !== null}
        onClose={() => setUpgradeModalTrigger(null)}
        trigger={upgradeModalTrigger ?? 'routes'}
        eventId={eventId}
        onBeforeRedirect={() => handleSave({ silent: true })}
      />
      {eventSlug && (
        <EventLiveModal
          open={liveModalOpen}
          onClose={() => setLiveModalOpen(false)}
          publicUrl={`${window.location.origin}/event/${eventSlug}`}
          eventName={eventName}
          eventId={eventId}
          isPro={eventIsPro}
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
        onLocationSelect={(center) => {
          mapRef.current?.flyTo({ center, zoom: 14, duration: 1500 });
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
        }}
        searchOpenSignal={searchOpenSignal}
        onHelp={() => setTourActive(true)}
        onScoutLink={() => setScoutLinkDialogOpen(true)}
        onPublish={handlePublish}
        // Only once the event has loaded, so a Pro event never flashes it.
        onUnlockPro={eventSlug && !eventIsPro ? () => setUpgradeModalTrigger('manual') : undefined}
        isPublishing={isPublishing}
        isPublished={eventStatus === 'published'}
        openShareOnLoad={searchParams.get('share') === '1'}
        canPublish={canPublish}
        pendingScoutedCount={scoutedPois.length}
        onReviewScouts={() => navigate(`/dashboard/events/${eventId}`)}
        publicUrl={eventSlug ? `${window.location.origin}/event/${eventSlug}` : undefined}
        eventSlug={eventSlug}
        eventId={eventId}
        canFinishRoute={!!activeRoute && activeRoute.waypoints.length >= 3 && !finishedRouteIds.has(activeRouteId)}
        onFinishRoute={() => {
          if (!activeRoute || activeRoute.waypoints.length < 2) return;
          autoPlaceStartFinish(activeRouteId, activeRoute.waypoints);
          setFinishedRouteIds((prev) => new Set(prev).add(activeRouteId));
          setStatusText(`Route finished · ${totalDistanceMiles(activeRoute.routeCoords).toFixed(2)} mi — Start & Finish added`);
        }}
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
