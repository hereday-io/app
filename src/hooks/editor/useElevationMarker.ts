import { useCallback, useRef, type MutableRefObject } from 'react';
import mapboxgl from 'mapbox-gl';
import type { Coord } from '@/types/mapEditor';

/** Returns a handler that shows a pulsing dot on the map at the point being
 *  hovered in the elevation chart, and removes it when passed null. */
export function useElevationMarker(
  mapRef: MutableRefObject<mapboxgl.Map | null>,
  routeColor: string | undefined,
) {
  const elevMarkerRef = useRef<mapboxgl.Marker | null>(null);

  return useCallback((coord: Coord | null) => {
    if (elevMarkerRef.current) {
      elevMarkerRef.current.remove();
      elevMarkerRef.current = null;
    }
    if (coord && mapRef.current) {
      const color = routeColor ?? '#2563eb';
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
  }, [mapRef, routeColor]);
}
