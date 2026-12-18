import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { useToast } from '@/hooks/use-toast';
import { getSnappedRoute } from '@/lib/geo';
import {
  applyVertexMove, applyVertexInsert, applyVertexDelete,
  moveAnchors, insertAnchors, deleteAnchors, segmentAt,
} from '@/lib/routeEdit';
import type { Coord, EventRoute } from '@/types/mapEditor';

/**
 * Moving, inserting and deleting points on a finished route.
 *
 * Drag a handle to move a point, click the line to insert one, Alt-click a
 * handle to delete it. Each operation re-resolves only the one or two
 * segments it touches, so the rest of the course — and in particular an
 * imported GPX trace — is left exactly as it was.
 *
 * Call this above the map hooks: they list these callbacks as effect
 * dependencies, and a `const` read before its declaration is a
 * temporal-dead-zone ReferenceError at render time, which takes the whole
 * editor down.
 */
export function useVertexEditing({
  routesRef, snapToRoads, mapboxToken, setRoutes, setIsSnapping, setStatusText,
}: {
  routesRef: MutableRefObject<EventRoute[]>;
  snapToRoads: boolean;
  mapboxToken: string;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  setIsSnapping: Dispatch<SetStateAction<boolean>>;
  setStatusText: Dispatch<SetStateAction<string>>;
}) {
  const { toast } = useToast();
  /** Set while a vertex commit is in flight — commits must not interleave. */
  const vertexBusyRef = useRef(false);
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
  }, [routesRef, setRoutes, setIsSnapping, setStatusText]);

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

  return { commitVertexMove, commitVertexInsert, commitVertexDelete, vertexUndoRef };
}
