import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type mapboxgl from 'mapbox-gl';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { logEvent } from '@/lib/analytics';
import { getSnappedRoute, ROUTE_COLORS, totalDistanceMiles } from '@/lib/geo';
import { makeRoute } from '@/lib/makeRoute';
import { FREE_LIMITS } from '@/lib/plans';
import { parseRouteFile, trackToRoute, type ParsedTrack } from '@/lib/routeImport';
import { hasPlaceholderName } from '@/lib/touchEditor';
import type { Coord, EventRoute, RoutePoi } from '@/types/mapEditor';

/** Add, import, delete, undo and clear, for the sidebar, top bar and
 *  keyboard shortcuts. */
export function useRouteActions({
  mapRef, routesRef, vertexUndoRef, isSnappingRef,
  eventId, routes, pois, activeRoute, activeRouteId, finishedRouteIds,
  snapToRoads, mapboxToken, canAddRoute, autoPlaceStartFinish, isTouch, onPaywall,
  setRoutes, setPois, setActiveRouteId, setFinishedRouteIds, setIsSnapping, setStatusText,
}: {
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  routesRef: MutableRefObject<EventRoute[]>;
  vertexUndoRef: MutableRefObject<{ routeId: string; route: EventRoute }[]>;
  isSnappingRef: MutableRefObject<boolean>;
  eventId: string | null;
  routes: EventRoute[];
  pois: RoutePoi[];
  activeRoute: EventRoute | undefined;
  activeRouteId: string;
  finishedRouteIds: Set<string>;
  snapToRoads: boolean;
  mapboxToken: string;
  canAddRoute: (currentCount: number) => boolean;
  autoPlaceStartFinish: (routeId: string, waypoints: Coord[]) => void;
  /** Phones and tablets, where nothing on the map drags. */
  isTouch: boolean;
  onPaywall: () => void;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  setPois: Dispatch<SetStateAction<RoutePoi[]>>;
  setActiveRouteId: Dispatch<SetStateAction<string>>;
  setFinishedRouteIds: Dispatch<SetStateAction<Set<string>>>;
  setIsSnapping: Dispatch<SetStateAction<boolean>>;
  setStatusText: Dispatch<SetStateAction<string>>;
}) {
  const { toast } = useToast();

  const addRoute = () => {
    if (!canAddRoute(routes.length)) {
      logEvent('paywall_hit', eventId, { trigger: 'routes', current_count: routes.length });
      onPaywall();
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
   *
   * A route nobody has drawn in is filled first. Every event starts with an
   * empty "Route 1", and left beside the import it would use up a free route
   * and show runners a course that isn't there.
   */
  const importRoutes = async (files: FileList) => {
    const errors: string[] = [];
    const found: { track: ParsedTrack; name: string }[] = [];
    for (const file of Array.from(files)) {
      try {
        const tracks = parseRouteFile(await file.text(), file.name);
        const base = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        tracks.forEach((track, i) => found.push({ track, name: track.name || (tracks.length > 1 ? `${base} ${i + 1}` : base) }));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `${file.name} could not be read.`);
      }
    }

    // Read now, not before the files: a course may have been started since.
    const current = routesRef.current;
    const empty = current.filter((r) => r.waypoints.length === 0 && r.routeCoords.length === 0)
      .sort((a, b) => Number(b.id === activeRouteId) - Number(a.id === activeRouteId));
    const added: EventRoute[] = [];
    let count = current.length;
    let hitPaywall = false;
    for (const { track, name } of found) {
      const slot = empty.shift();
      if (slot) {
        // It keeps its color, and its name if the organizer gave it one.
        added.push({ ...trackToRoute(track, hasPlaceholderName(slot.name) ? name || slot.name : slot.name, slot.color), id: slot.id });
        continue;
      }
      if (!canAddRoute(count)) { hitPaywall = true; break; }
      added.push(trackToRoute(track, name || `Route ${count + 1}`, ROUTE_COLORS[count % ROUTE_COLORS.length]));
      count++;
    }

    if (added.length > 0) {
      setRoutes((prev) => [
        ...prev.map((r) => added.find((a) => a.id === r.id) ?? r),
        ...added.filter((a) => !prev.some((r) => r.id === a.id)),
      ]);
      // An undo from before the import would bring the empty route back.
      vertexUndoRef.current = vertexUndoRef.current.filter((u) => !added.some((a) => a.id === u.routeId));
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
      onPaywall();
    } else if (errors.length > 0) {
      toast({
        title: added.length > 0 ? 'Some files could not be imported' : "Couldn't import that file",
        description: errors.join(' '),
        variant: 'destructive',
      });
    } else if (added.length > 0) {
      toast({
        title: `Imported ${added.length} route${added.length === 1 ? '' : 's'}`,
        description: !isTouch ? 'Drag any point to adjust it, or click the line to add one.'
          : added.length > 1 ? 'Tap the route name at the top to switch between them.'
            : 'Tap Edit course if anything needs to move.',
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
  }, [
    activeRoute, activeRouteId, snapToRoads, mapboxToken,
    // Refs and state setters, which never change:
    routesRef, vertexUndoRef, isSnappingRef, setRoutes, setActiveRouteId,
    setFinishedRouteIds, setIsSnapping, setStatusText,
  ]);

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

  return { addRoute, importRoutes, deleteRoute, undoLastWaypoint, clearActiveRoute };
}
