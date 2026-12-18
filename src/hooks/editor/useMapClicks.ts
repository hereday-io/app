import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type mapboxgl from 'mapbox-gl';
import { useToast } from '@/hooks/use-toast';
import { VERTEX_LAYER } from '@/hooks/editor/layers';
import { getSnappedRoute, snapToNearestRoute, totalDistanceMiles } from '@/lib/geo';
import { poiTone } from '@/lib/pois';
import type { Coord, EventRoute, PoiType, RoutePoi } from '@/types/mapEditor';

/**
 * What a click on the map does. In order: place the armed marker type, add a
 * point to a finished route's line, or extend the route being drawn.
 * Double-click finishes the route.
 */
export function useMapClicks({
  mapRef, suppressClickRef, vertexUndoRef, newPoiIdRef, isSnappingRef,
  routes, activeRouteId, finishedRouteIds, pendingPoiType, keepPoiTypeArmed,
  poiSnapToRoute, snapToRoads, mapboxToken, autoPlaceStartFinish, commitVertexInsert,
  setRoutes, setPois, setPendingPoiType, setSelectedPoiId, setFinishedRouteIds,
  setIsSnapping, setStatusText,
}: {
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  suppressClickRef: MutableRefObject<boolean>;
  vertexUndoRef: MutableRefObject<{ routeId: string; route: EventRoute }[]>;
  newPoiIdRef: MutableRefObject<string | null>;
  isSnappingRef: MutableRefObject<boolean>;
  routes: EventRoute[];
  activeRouteId: string;
  finishedRouteIds: Set<string>;
  pendingPoiType: PoiType | null;
  keepPoiTypeArmed: boolean;
  poiSnapToRoute: boolean;
  snapToRoads: boolean;
  mapboxToken: string;
  autoPlaceStartFinish: (routeId: string, waypoints: Coord[]) => void;
  commitVertexInsert: (routeId: string, pos: Coord) => Promise<void>;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  setPois: Dispatch<SetStateAction<RoutePoi[]>>;
  setPendingPoiType: Dispatch<SetStateAction<PoiType | null>>;
  setSelectedPoiId: Dispatch<SetStateAction<string | null>>;
  setFinishedRouteIds: Dispatch<SetStateAction<Set<string>>>;
  setIsSnapping: Dispatch<SetStateAction<boolean>>;
  setStatusText: Dispatch<SetStateAction<string>>;
}) {
  const { toast } = useToast();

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
  }, [
    activeRouteId, pendingPoiType, keepPoiTypeArmed, poiSnapToRoute, snapToRoads, routes,
    autoPlaceStartFinish, finishedRouteIds, commitVertexInsert, mapboxToken, toast,
    // Refs and state setters, which never change:
    mapRef, suppressClickRef, vertexUndoRef, newPoiIdRef, isSnappingRef, setRoutes, setPois,
    setPendingPoiType, setSelectedPoiId, setFinishedRouteIds, setIsSnapping, setStatusText,
  ]);
}
