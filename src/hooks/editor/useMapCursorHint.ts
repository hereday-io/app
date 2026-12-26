import { useEffect, type MutableRefObject } from 'react';
import type mapboxgl from 'mapbox-gl';
import { VERTEX_LAYER } from '@/hooks/editor/layers';
import { poiTone } from '@/lib/pois';
import type { EventRoute, PoiType } from '@/types/mapEditor';

/** The crosshair, and the tip by the mouse that says what a click will do. */
export function useMapCursorHint({
  enabled, mapRef, activeRouteId, pendingPoiType, routes, finishedRouteIds,
}: {
  /** False in the phone editor: there's no mouse to follow. */
  enabled: boolean;
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  activeRouteId: string;
  pendingPoiType: PoiType | null;
  routes: EventRoute[];
  finishedRouteIds: Set<string>;
}) {
  // Cursor style + tooltip that follows the mouse
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !enabled) return;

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
  }, [enabled, mapRef, activeRouteId, pendingPoiType, routes, finishedRouteIds]);
}
