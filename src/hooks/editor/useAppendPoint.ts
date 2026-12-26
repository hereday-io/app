import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { useToast } from '@/hooks/use-toast';
import { getSnappedRoute, haversine, totalDistanceMiles } from '@/lib/geo';
import type { Coord, EventRoute } from '@/types/mapEditor';

/** How far a point may move to sit on the road it snapped to (about 80m).
 *  Further than that, the road isn't the one the organizer meant. */
const SETTLE_MAX_MILES = 0.05;

/**
 * Extends the route being drawn by one point: straight in freeform, along
 * the roads in snap mode. Clicks on a computer and the phone editor's Add
 * point button both end up here.
 */
export function useAppendPoint({
  routes, activeRouteId, snapToRoads, mapboxToken, isSnappingRef, vertexUndoRef,
  setRoutes, setIsSnapping, setStatusText,
}: {
  routes: EventRoute[];
  activeRouteId: string;
  snapToRoads: boolean;
  mapboxToken: string;
  isSnappingRef: MutableRefObject<boolean>;
  vertexUndoRef: MutableRefObject<{ routeId: string; route: EventRoute }[]>;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  setIsSnapping: Dispatch<SetStateAction<boolean>>;
  setStatusText: Dispatch<SetStateAction<string>>;
}) {
  const { toast } = useToast();

  /**
   * `settle` puts the point on the road it snapped to instead of leaving it
   * where it was aimed. A thumb on a small map aims less exactly than a
   * mouse, and a point floating beside its own line looks like a mistake.
   */
  return useCallback(async (rawCoord: Coord, { settle = false }: { settle?: boolean } = {}) => {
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
      const waypoints = [...nextWaypoints];
      let coordsSoFar = route.routeCoords;
      if (settle) {
        const near = (a: Coord, b: Coord) => haversine(a, b) <= SETTLE_MAX_MILES;
        const end = snappedSegment[snappedSegment.length - 1];
        if (near(end, rawCoord)) waypoints[waypoints.length - 1] = end;
        // The first point had no road to snap to until now.
        const start = snappedSegment[0];
        if (route.waypoints.length === 1 && near(start, prevWaypoint)) {
          waypoints[0] = start;
          coordsSoFar = [start];
        }
      }
      // Append snapped segment; skip its first coord (already end of existing path)
      const tail = snappedSegment.slice(coordsSoFar.length > 0 ? 1 : 0);
      const newCoords = [...coordsSoFar, ...tail];
      const prevCounts = route.segmentCoordCounts ?? route.waypoints.map(() => 1);
      setRoutes((prev) =>
        prev.map((r) =>
          r.id === activeRouteId
            ? { ...r, waypoints, routeCoords: newCoords, segmentCoordCounts: [...prevCounts, tail.length || 1] }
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
  }, [
    routes, activeRouteId, snapToRoads, mapboxToken, toast,
    // Refs and state setters, which never change:
    isSnappingRef, vertexUndoRef, setRoutes, setIsSnapping, setStatusText,
  ]);
}
