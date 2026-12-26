import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type mapboxgl from 'mapbox-gl';
import { VERTEX_LAYER } from '@/hooks/editor/layers';
import { countsFor, waypointOffsets } from '@/lib/routeEdit';
import type { Coord, EventRoute, PoiType } from '@/types/mapEditor';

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
export function useVertexGestures({
  enabled, mapRef, routesRef, suppressClickRef, activeRouteId, finishedRouteIds, pendingPoiType,
  commitVertexMove, commitVertexDelete, setRoutes, setStatusText,
}: {
  /** False in the phone editor, which moves points under a fixed crosshair. */
  enabled: boolean;
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  routesRef: MutableRefObject<EventRoute[]>;
  suppressClickRef: MutableRefObject<boolean>;
  activeRouteId: string;
  finishedRouteIds: Set<string>;
  pendingPoiType: PoiType | null;
  commitVertexMove: (routeId: string, index: number, pos: Coord) => Promise<void>;
  commitVertexDelete: (routeId: string, index: number) => Promise<void>;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  setStatusText: Dispatch<SetStateAction<string>>;
}) {
  /** Base cursor stashed while hovering a handle; a ref so it survives an
   *  effect re-run rather than stranding the map on 'grab'. */
  const vertexCursorRef = useRef<string | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !enabled) return;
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
  }, [
    enabled, mapRef, routesRef, suppressClickRef, activeRouteId, finishedRouteIds, pendingPoiType,
    commitVertexMove, commitVertexDelete, setRoutes, setStatusText,
  ]);
}
