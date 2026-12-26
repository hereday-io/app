import {
  useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction,
} from 'react';
import mapboxgl from 'mapbox-gl';
import { logEvent } from '@/lib/analytics';
import { poiTone } from '@/lib/pois';
import {
  autoMarker, isClosingLoop, isLoop, markerSpot, nearestPointIndex, pointOnLine, type ScreenPoint,
} from '@/lib/touchEditor';
import type { Coord, EventRoute, PoiType, RoutePoi } from '@/types/mapEditor';

/**
 * What the crosshair is for right now.
 *
 * - aim:         on the Course tab, draws the course while it's unfinished;
 *                otherwise nothing
 * - adjust:      tap a course point to pick it up, or add one on the line
 * - move-point:  the crosshair carries a course point
 * - place:       the crosshair carries a new marker
 * - move-marker: the crosshair carries an existing marker
 */
export type TouchTool =
  | { kind: 'aim' }
  | { kind: 'adjust' }
  | { kind: 'move-point'; index: number; from: Coord; then: 'adjust' | 'aim' }
  | { kind: 'place'; type: PoiType; placed: number }
  | { kind: 'move-marker'; poiId: string; from: Coord };

export type TouchTab = 'course' | 'markers';

/** What's under the crosshair, for wording and enabling the buttons. */
interface Aim { closesLoop: boolean; onLine: boolean; moved: boolean }
const NO_AIM: Aim = { closesLoop: false, onLine: false, moved: false };

const PREVIEW = 'touch-preview';
const POINTS = 'touch-points';
/** A second tap within this long is a double tap, which zooms in. */
const DOUBLE_TAP_MS = 280;

const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection =>
  ({ type: 'FeatureCollection', features });

/**
 * The phone editor's hands: a crosshair fixed in the middle of the map, and
 * the map moving under it.
 *
 * A finger covers what it touches, so dragging a point or marker directly
 * means dropping it blind. Here nothing on the map drags. Panning and
 * pinching always just move the map, whatever is under the finger, and one
 * button at the bottom acts on the spot under the crosshair.
 *
 * Call it after useMapLayers. That hook redraws the course on every edit,
 * and this one then puts its points back on top.
 */
export function useTouchEditing({
  enabled, mapRef, mapReady, routesRef, vertexUndoRef, newPoiIdRef,
  eventId, routes, pois, activeRoute, finishedRouteIds, isSnapping, selectedBasemap, canAddMarker,
  appendPoint, commitVertexMove, commitVertexInsert, commitVertexDelete, undoLastWaypoint,
  finishRoute, onMarkerLimit, setPois, setActiveRouteId,
}: {
  enabled: boolean;
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  mapReady: boolean;
  routesRef: MutableRefObject<EventRoute[]>;
  vertexUndoRef: MutableRefObject<{ routeId: string; route: EventRoute }[]>;
  newPoiIdRef: MutableRefObject<string | null>;
  eventId: string | null;
  routes: EventRoute[];
  pois: RoutePoi[];
  activeRoute: EventRoute | undefined;
  finishedRouteIds: Set<string>;
  isSnapping: boolean;
  selectedBasemap: string;
  /** Asked before every marker, so the free limit holds while adding several. */
  canAddMarker: () => boolean;
  appendPoint: (coord: Coord, opts?: { settle?: boolean }) => Promise<void>;
  commitVertexMove: (routeId: string, index: number, pos: Coord) => Promise<void>;
  commitVertexInsert: (routeId: string, pos: Coord) => Promise<void>;
  commitVertexDelete: (routeId: string, index: number) => Promise<void>;
  undoLastWaypoint: () => Promise<void>;
  finishRoute: () => void;
  onMarkerLimit: (type: PoiType) => void;
  setPois: Dispatch<SetStateAction<RoutePoi[]>>;
  setActiveRouteId: Dispatch<SetStateAction<string>>;
}) {
  const [tab, setTabState] = useState<TouchTab>('course');
  const [tool, setTool] = useState<TouchTool>({ kind: 'aim' });
  const [aim, setAim] = useState<Aim>(NO_AIM);
  const [editingPoiId, setEditingPoiId] = useState<string | null>(null);
  const [undoDepth, setUndoDepth] = useState(0);

  const isFinished = !!activeRoute && finishedRouteIds.has(activeRoute.id);
  const isDrawing = tab === 'course' && tool.kind === 'aim' && !!activeRoute && !isFinished;

  /** Both ends of a loop, held as one. */
  const holdsLoopEnd = tool.kind === 'move-point' && !!activeRoute && isLoop(activeRoute.waypoints)
    && (tool.index === 0 || tool.index === activeRoute.waypoints.length - 1);

  // Map listeners are registered once and read the latest state from here.
  const live = useRef({ tool, activeRoute, isDrawing, isSnapping });
  live.current = { tool, activeRoute, isDrawing, isSnapping };

  const centerOf = (map: mapboxgl.Map): Coord => {
    const c = map.getCenter();
    return [c.lng, c.lat];
  };

  // ── Drawing over the map ────────────────────────────────────────────────

  /** The dashed line from what's fixed to the crosshair. */
  const drawPreview = useCallback(() => {
    const map = mapRef.current;
    const source = map?.getSource(PREVIEW) as mapboxgl.GeoJSONSource | undefined;
    if (!map || !source) return;
    const { tool: t, activeRoute: route, isDrawing: drawing, isSnapping: snapping } = live.current;
    const center = centerOf(map);
    let line: Coord[] = [];
    if (drawing && route && route.waypoints.length > 0 && !snapping) {
      line = [route.waypoints[route.waypoints.length - 1], center];
    } else if (t.kind === 'move-point' && route) {
      const { waypoints } = route;
      const last = waypoints.length - 1;
      const loopEnd = isLoop(waypoints) && (t.index === 0 || t.index === last);
      line = [waypoints[loopEnd ? last - 1 : t.index - 1], center, waypoints[loopEnd ? 1 : t.index + 1]]
        .filter(Boolean) as Coord[];
    } else if (t.kind === 'move-marker') {
      line = [t.from, center];
    }
    source.setData(collection(line.length > 1
      ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }]
      : []));
  }, [mapRef]);

  const updateAim = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const { tool: t, activeRoute: route, isDrawing: drawing } = live.current;
    const project = (c: Coord): ScreenPoint => map.project(c);
    const center = centerOf(map);
    const crosshair = project(center);
    const next: Aim = {
      closesLoop: drawing && !!route && isClosingLoop(route.waypoints, crosshair, project),
      onLine: t.kind === 'adjust' && !!route && pointOnLine(route, center, crosshair, project) !== null,
      moved: (t.kind === 'move-point' || t.kind === 'move-marker')
        && Math.hypot(project(t.from).x - crosshair.x, project(t.from).y - crosshair.y) > 3,
    };
    setAim((prev) => (prev.closesLoop === next.closesLoop && prev.onLine === next.onLine && prev.moved === next.moved
      ? prev : next));
  }, [mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map || !mapReady) return;
    let frame = 0;
    const onMove = () => {
      drawPreview();
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; updateAim(); });
    };
    map.on('move', onMove);
    return () => {
      map.off('move', onMove);
      cancelAnimationFrame(frame);
    };
  }, [enabled, mapRef, mapReady, drawPreview, updateAim]);

  // Course points: all of them while drawing or adjusting, so there is
  // something to see after the very first tap and something to pick up later.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map || !mapReady) return;

    const draw = () => {
      for (const id of [PREVIEW, POINTS]) {
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: collection([]) });
      }
      const color = activeRoute?.color ?? '#2563eb';
      if (!map.getLayer(PREVIEW)) {
        map.addLayer({
          id: PREVIEW, type: 'line', source: PREVIEW,
          layout: { 'line-cap': 'round' },
          paint: { 'line-color': color, 'line-width': 3, 'line-opacity': 0.7, 'line-dasharray': [0.5, 2] },
        });
      }
      if (!map.getLayer(POINTS)) {
        map.addLayer({
          id: POINTS, type: 'circle', source: POINTS,
          paint: {
            'circle-radius': ['match', ['get', 'role'], 'held', 5, 'end', 8, 6],
            'circle-color': ['match', ['get', 'role'], 'end', color, '#ffffff'],
            'circle-opacity': ['match', ['get', 'role'], 'held', 0.4, 1],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': ['match', ['get', 'role'], 'end', '#ffffff', color],
            'circle-stroke-opacity': ['match', ['get', 'role'], 'held', 0.4, 1],
          },
        });
      }
      map.setPaintProperty(PREVIEW, 'line-color', color);
      map.setPaintProperty(POINTS, 'circle-color', ['match', ['get', 'role'], 'end', color, '#ffffff']);
      map.setPaintProperty(POINTS, 'circle-stroke-color', ['match', ['get', 'role'], 'end', '#ffffff', color]);
      map.moveLayer(PREVIEW);
      map.moveLayer(POINTS);

      const show = activeRoute && (isDrawing || tool.kind === 'adjust' || tool.kind === 'move-point');
      const last = (activeRoute?.waypoints.length ?? 0) - 1;
      (map.getSource(POINTS) as mapboxgl.GeoJSONSource).setData(collection(show
        ? activeRoute.waypoints.map((c, i) => ({
          type: 'Feature',
          properties: {
            role: tool.kind === 'move-point' && tool.index === i ? 'held'
              // While drawing, the start stands out; it's what a loop closes onto.
              : isDrawing && i === 0 && last > 0 ? 'end' : 'point',
          },
          geometry: { type: 'Point', coordinates: c },
        }))
        : []));
      drawPreview();
    };

    try { draw(); } catch { /* style still loading: drawn on style.load */ }
    updateAim();
    map.on('style.load', draw);
    return () => { map.off('style.load', draw); };
  }, [
    enabled, mapRef, mapReady, activeRoute, isDrawing, isSnapping, tool, drawPreview, updateAim,
    // useMapLayers redraws on these, which would leave our points underneath.
    routes, pois, finishedRouteIds, selectedBasemap,
  ]);

  // ── Taps ────────────────────────────────────────────────────────────────

  /** Where the map is gliding to after a tap, until it gets there. */
  const headingToRef = useRef<{ center: Coord; zoom: number } | null>(null);

  const goTo = useCallback((center: Coord, minZoom = 0) => {
    const map = mapRef.current;
    if (!map) return;
    const heading = { center, zoom: Math.max(map.getZoom(), minZoom) };
    map.easeTo({ ...heading, duration: 350 });
    // After easeTo, which ends any earlier glide and so clears this.
    headingToRef.current = heading;
  }, [mapRef]);

  // Picking something up also changes the panel below, and so the height of
  // the map. A glide interrupted by that ends beside its target instead of
  // on it, so set off again from there.
  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map || !mapReady) return;
    const onResize = () => { if (headingToRef.current) goTo(headingToRef.current.center, headingToRef.current.zoom); };
    const onArrive = () => { headingToRef.current = null; };
    map.on('resize', onResize);
    map.on('moveend', onArrive);
    return () => {
      map.off('resize', onResize);
      map.off('moveend', onArrive);
    };
  }, [enabled, mapRef, mapReady, goTo]);

  /**
   * Hold the map still and say what's under the crosshair. A flick still
   * coasting stops where it is; a glide to a tapped spot counts as arrived,
   * since that's the spot they tapped.
   */
  const takeAim = useCallback((map: mapboxgl.Map): Coord => {
    const heading = headingToRef.current;
    headingToRef.current = null;
    if (heading && map.isEasing()) map.jumpTo(heading);
    else map.stop();
    return centerOf(map);
  }, []);

  const pickUpPoint = useCallback((index: number, then: 'adjust' | 'aim' = 'adjust') => {
    const at = live.current.activeRoute?.waypoints[index];
    if (!at) return;
    setTool({ kind: 'move-point', index, from: at, then });
    goTo(at, 14);
  }, [goTo]);

  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map || !mapReady) return;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const cancel = () => { if (pending) clearTimeout(pending); pending = null; };

    const onClick = (e: mapboxgl.MapMouseEvent) => {
      const target = e.originalEvent?.target as HTMLElement | null;
      if (target?.closest?.('.mapboxgl-marker')) return;
      const { tool: t, activeRoute: route } = live.current;
      if (t.kind === 'adjust' && route) {
        const index = nearestPointIndex(route.waypoints, e.point, (c) => map.project(c));
        if (index >= 0) { cancel(); pickUpPoint(index); return; }
      }
      // Anywhere else, bring the tapped spot under the crosshair. Nothing is
      // placed by accident, and it shows where the button will act.
      cancel();
      const to: Coord = [e.lngLat.lng, e.lngLat.lat];
      pending = setTimeout(() => { pending = null; goTo(to); }, DOUBLE_TAP_MS);
    };
    const onDragStart = () => { cancel(); headingToRef.current = null; };
    map.on('click', onClick);
    map.on('dblclick', cancel);
    map.on('dragstart', onDragStart);
    return () => {
      cancel();
      map.off('click', onClick);
      map.off('dblclick', cancel);
      map.off('dragstart', onDragStart);
    };
  }, [enabled, mapRef, mapReady, goTo, pickUpPoint]);

  const tapMarker = useCallback((poiId: string) => {
    const { tool: t, activeRoute: route } = live.current;
    // Mid-carry, a marker underneath is just scenery.
    if (t.kind === 'place' || t.kind === 'move-marker' || t.kind === 'move-point') return;
    // While editing the course, a marker sitting on one of its points stands
    // for that point. Not only this route's own Start: distances often share
    // a start line, and then another route's marker is the one on top.
    const map = mapRef.current;
    const at = pois.find((p) => p.id === poiId)?.coordinates;
    if (t.kind === 'adjust' && route && map && at) {
      const index = nearestPointIndex(route.waypoints, map.project(at), (c) => map.project(c), 12);
      if (index >= 0) { pickUpPoint(index); return; }
    }
    setEditingPoiId(poiId);
  }, [mapRef, pois, pickUpPoint]);

  // ── Course ──────────────────────────────────────────────────────────────

  /** Start and Finish follow the ends of their course after an edit to it. */
  const [endsMoved, setEndsMoved] = useState<{ routeId: string } | null>(null);
  useEffect(() => {
    if (!endsMoved) return;
    const route = routesRef.current.find((r) => r.id === endsMoved.routeId);
    if (!route || route.waypoints.length < 2) return;
    setPois((prev) => prev.map((p) => {
      const auto = autoMarker(p.id);
      if (!auto || auto.routeId !== route.id) return p;
      const at = auto.end === 'start' ? route.waypoints[0] : route.waypoints[route.waypoints.length - 1];
      return p.coordinates[0] === at[0] && p.coordinates[1] === at[1] ? p : { ...p, coordinates: at };
    }));
  }, [endsMoved, routesRef, setPois]);

  const afterCourseEdit = useCallback((routeId: string) => {
    setUndoDepth(vertexUndoRef.current.length);
    setEndsMoved({ routeId });
  }, [vertexUndoRef]);

  const addPoint = useCallback(async () => {
    const map = mapRef.current;
    if (!map || !activeRoute || !isDrawing || isSnapping) return;
    const first = activeRoute.waypoints.length === 0;
    const project = (c: Coord): ScreenPoint => map.project(c);
    const center = takeAim(map);
    const closes = isClosingLoop(activeRoute.waypoints, project(center), project);
    if (first) {
      logEvent('first_waypoint_placed', eventId, { surface: 'touch' });
      // From a town-wide view the next corner is too small to aim at.
      goTo(center, 15.5);
    }
    setUndoDepth(0);
    await appendPoint(closes ? activeRoute.waypoints[0] : center, { settle: true });
  }, [mapRef, activeRoute, isDrawing, isSnapping, eventId, appendPoint, takeAim, goTo]);

  const finishCourse = useCallback(() => {
    if (!activeRoute || activeRoute.waypoints.length < 2) return;
    finishRoute();
    setTool({ kind: 'aim' });
    logEvent('route_finished', eventId, { surface: 'touch', points: activeRoute.waypoints.length });
    // Show the whole course, now that there is one. Next frame, once the
    // panel below has settled at its new height.
    const bounds = new mapboxgl.LngLatBounds();
    activeRoute.routeCoords.forEach((c) => bounds.extend(c));
    requestAnimationFrame(() => mapRef.current?.fitBounds(bounds, { padding: 64, maxZoom: 16, duration: 500 }));
  }, [mapRef, activeRoute, eventId, finishRoute]);

  const undo = useCallback(async () => {
    await undoLastWaypoint();
    if (activeRoute) afterCourseEdit(activeRoute.id);
  }, [undoLastWaypoint, activeRoute, afterCourseEdit]);

  const pickUpNewPointRef = useRef<Coord | null>(null);
  const insertPoint = useCallback(async () => {
    const map = mapRef.current;
    if (!map || !activeRoute) return;
    const project = (c: Coord): ScreenPoint => map.project(c);
    const center = takeAim(map);
    const at = pointOnLine(activeRoute, center, project(center), project);
    if (!at) return;
    pickUpNewPointRef.current = at;
    await commitVertexInsert(activeRoute.id, at);
    setUndoDepth(vertexUndoRef.current.length);
  }, [mapRef, activeRoute, commitVertexInsert, vertexUndoRef, takeAim]);

  // A point added on the line changes nothing until it moves, so hand it
  // straight to the crosshair.
  useEffect(() => {
    const at = pickUpNewPointRef.current;
    if (!at || !activeRoute) return;
    const index = activeRoute.waypoints.findIndex((c) => c[0] === at[0] && c[1] === at[1]);
    if (index < 0) return;
    pickUpNewPointRef.current = null;
    pickUpPoint(index);
  }, [activeRoute, pickUpPoint]);

  const dropPoint = useCallback(async () => {
    const map = mapRef.current;
    if (!map || !activeRoute || tool.kind !== 'move-point') return;
    const to = takeAim(map);
    const undosBefore = vertexUndoRef.current.length;
    setTool({ kind: tool.then });
    if (holdsLoopEnd) {
      await commitVertexMove(activeRoute.id, activeRoute.waypoints.length - 1, to);
      await commitVertexMove(activeRoute.id, 0, to);
      // One move to the organizer, so one undo.
      vertexUndoRef.current = vertexUndoRef.current.slice(0, undosBefore + 1);
    } else {
      await commitVertexMove(activeRoute.id, tool.index, to);
    }
    afterCourseEdit(activeRoute.id);
  }, [mapRef, activeRoute, tool, holdsLoopEnd, vertexUndoRef, commitVertexMove, afterCourseEdit, takeAim]);

  const removePoint = useCallback(async () => {
    if (!activeRoute || tool.kind !== 'move-point') return;
    setTool({ kind: tool.then });
    await commitVertexDelete(activeRoute.id, tool.index);
    afterCourseEdit(activeRoute.id);
  }, [activeRoute, tool, commitVertexDelete, afterCourseEdit]);

  // ── Markers ─────────────────────────────────────────────────────────────

  const startPlacing = useCallback((type: PoiType) => {
    if (!canAddMarker()) { onMarkerLimit(type); return; }
    setTool({ kind: 'place', type, placed: 0 });
  }, [canAddMarker, onMarkerLimit]);

  const placeMarker = useCallback(() => {
    const map = mapRef.current;
    if (!map || tool.kind !== 'place') return;
    if (!canAddMarker()) { onMarkerLimit(tool.type); return; }
    const poi: RoutePoi = {
      id: crypto.randomUUID(),
      type: tool.type,
      title: poiTone(tool.type).label,
      description: '',
      coordinates: markerSpot(tool.type, takeAim(map), routesRef.current),
    };
    newPoiIdRef.current = poi.id;
    setPois((prev) => [...prev, poi]);
    setTool({ ...tool, placed: tool.placed + 1 });
  }, [mapRef, tool, canAddMarker, onMarkerLimit, routesRef, newPoiIdRef, setPois, takeAim]);

  const startMovingMarker = useCallback((poiId: string) => {
    const poi = pois.find((p) => p.id === poiId);
    if (!poi) return;
    setEditingPoiId(null);
    // Start and Finish are the ends of a course, so moving one moves it too.
    const auto = autoMarker(poiId);
    const route = auto && routesRef.current.find((r) => r.id === auto.routeId);
    if (auto && route && route.waypoints.length >= 2) {
      const index = auto.end === 'start' ? 0 : route.waypoints.length - 1;
      setActiveRouteId(route.id);
      setTool({ kind: 'move-point', index, from: route.waypoints[index], then: 'aim' });
      goTo(route.waypoints[index], 14);
      return;
    }
    setTool({ kind: 'move-marker', poiId, from: poi.coordinates });
    goTo(poi.coordinates, 14);
  }, [pois, routesRef, setActiveRouteId, goTo]);

  const dropMarker = useCallback(() => {
    const map = mapRef.current;
    if (!map || tool.kind !== 'move-marker') return;
    const center = takeAim(map);
    setPois((prev) => prev.map((p) => (p.id === tool.poiId
      ? { ...p, coordinates: markerSpot(p.type, center, routesRef.current) }
      : p)));
    setTool({ kind: 'aim' });
  }, [mapRef, tool, routesRef, setPois, takeAim]);

  /** Back out of whatever the crosshair is doing, changing nothing. */
  const cancel = useCallback(() => {
    setTool((t) => (t.kind === 'move-point' ? { kind: t.then } : { kind: 'aim' }));
  }, []);

  const setTab = useCallback((next: TouchTab) => { cancel(); setTabState(next); }, [cancel]);

  return {
    tab, setTab, tool, aim, isDrawing, isFinished, undoDepth, holdsLoopEnd, editingPoiId, setEditingPoiId,
    goTo, tapMarker, cancel,
    addPoint, finishCourse, undo, insertPoint, dropPoint, removePoint,
    startAdjusting: useCallback(() => { setUndoDepth(vertexUndoRef.current.length); setTool({ kind: 'adjust' }); }, [vertexUndoRef]),
    startPlacing, placeMarker, startMovingMarker, dropMarker,
  };
}

export type TouchEditing = ReturnType<typeof useTouchEditing>;
