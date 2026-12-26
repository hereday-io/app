import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import mapboxgl from 'mapbox-gl';
import { BASEMAP_OPTIONS } from '@/lib/geo';

/** Creates the Mapbox map and keeps its basemap and size up to date. */
export function useEditorMap({
  touch, mapRef, mapContainerRef, mapboxToken, authLoading, searchParams, selectedBasemap,
}: {
  /** The phone editor: north stays up and there's no compass. */
  touch: boolean;
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  mapContainerRef: RefObject<HTMLDivElement>;
  mapboxToken: string;
  authLoading: boolean;
  searchParams: URLSearchParams;
  selectedBasemap: string;
}) {
  const currentBasemapRef = useRef('light');
  const [mapReady, setMapReady] = useState(false);
  // True while the map is still at country zoom; drives the
  // "find where your race starts" hint.
  const [mapZoomedOut, setMapZoomedOut] = useState(false);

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

    if (touch) {
      // Two fingers should only zoom. A map knocked off north is hard to
      // put right with a thumb, and nothing here needs it.
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.touchPitch.disable();
    }
    // Compass only: zoom buttons already sit by the bottom sheet, and two
    // sets of +/- on one map read as two different controls.
    else map.addControl(new mapboxgl.NavigationControl({ showZoom: false }), 'top-right');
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
  }, [mapRef, selectedBasemap]);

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
  }, [mapRef, mapContainerRef, mapReady]);

  return { mapReady, mapZoomedOut };
}
