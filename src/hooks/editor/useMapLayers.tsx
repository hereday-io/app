import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useNavigate } from 'react-router-dom';
import mapboxgl from 'mapbox-gl';
import PoiEditPopover from '@/components/editor/PoiEditPopover';
import type { ScoutedPoiRecord } from '@/components/editor/ScoutReviewPanel';
import { VERTEX_LAYER } from '@/hooks/editor/layers';
import { getMileMarkers, getSnappedRoute, snapToNearestRoute } from '@/lib/geo';
import { FREE_LIMITS } from '@/lib/plans';
import { poiTone } from '@/lib/pois';
import { countsFor } from '@/lib/routeEdit';
import { hasSponsorContent } from '@/lib/sponsors';
import type { Coord, EventRoute, PoiType, RoutePoi } from '@/types/mapEditor';

/**
 * Draws routes, point handles, mile markers, POIs and scouted POIs, and
 * redraws all of them when any of the values in the dependency list change
 * or a basemap switch wipes the style.
 *
 * Handle with care: rewriting this effect has broken loading of existing
 * events before (a2c3b13). The dependency list leaves out some values the
 * markers read (selectedPoiId, poiSnapToRoute, mapboxToken, eventIsPro), so
 * they are picked up at the next redraw. Adding one adds a full redraw,
 * which closes an open marker popover.
 */
export function useMapLayers({
  mapRef, newPoiIdRef, isSnappingRef,
  routes, pois, scoutedPois, activeRouteId, selectedBasemap, mapReady,
  highlightedPoiType, finishedRouteIds, pendingPoiType,
  selectedPoiId, poiSnapToRoute, mapboxToken, eventIsPro, eventId,
  setRoutes, setPois, setSelectedPoiId, setIsSnapping,
  deletePoiWithUndo, onUnlockSponsors, onGenerateStatusLink, touch,
}: {
  mapRef: MutableRefObject<mapboxgl.Map | null>;
  newPoiIdRef: MutableRefObject<string | null>;
  isSnappingRef: MutableRefObject<boolean>;
  routes: EventRoute[];
  pois: RoutePoi[];
  scoutedPois: ScoutedPoiRecord[];
  activeRouteId: string;
  selectedBasemap: string;
  mapReady: boolean;
  highlightedPoiType: PoiType | null;
  finishedRouteIds: Set<string>;
  pendingPoiType: PoiType | null;
  selectedPoiId: string | null;
  poiSnapToRoute: boolean;
  mapboxToken: string;
  eventIsPro: boolean;
  eventId: string | null;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  setPois: Dispatch<SetStateAction<RoutePoi[]>>;
  setSelectedPoiId: Dispatch<SetStateAction<string | null>>;
  setIsSnapping: Dispatch<SetStateAction<boolean>>;
  deletePoiWithUndo: (poiId: string) => void;
  onUnlockSponsors: () => void;
  onGenerateStatusLink: () => void;
  /**
   * Set in the phone editor. Markers then stay put under a finger that is
   * only panning past them, and a tap reports the marker instead of opening
   * a popover on it. Point handles are drawn by useTouchEditing.
   */
  touch?: { onTapPoi: (poiId: string) => void; onTapScouted: () => void };
}) {
  const navigate = useNavigate();
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const scoutedMarkersRef = useRef<mapboxgl.Marker[]>([]);
  // Track React roots mounted into Mapbox popup DOM nodes so we can
  // cleanly unmount them on popup close / marker rebuild and avoid
  // leaking one root per POI click.
  const popoverRootsRef = useRef<Map<string, Root>>(new Map());
  // Track route IDs that have Mapbox layers so we can clean up deleted routes
  const renderedRouteIdsRef = useRef<Set<string>>(new Set());
  // Read through a ref so a new callback never forces a full redraw.
  const touchRef = useRef(touch);
  touchRef.current = touch;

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
      if (!touchRef.current && editing?.visible && editing.waypoints.length > 1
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

        if (touchRef.current) {
          // 28px drawn, 44px tappable.
          el.style.padding = '8px';
          el.style.cursor = 'pointer';
          el.setAttribute('role', 'button');
          el.setAttribute('aria-label', `Edit ${poi.title || tone.label}`);
          el.addEventListener('click', () => touchRef.current?.onTapPoi(poi.id));
          const pin = new mapboxgl.Marker({ element: el }).setLngLat(poi.coordinates).addTo(map);
          if (newPoiIdRef.current === poi.id) {
            inner.classList.add('poi-drop-in');
            newPoiIdRef.current = null;
          }
          markersRef.current.push(pin);
          return;
        }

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
              onUpgradeClick={() => { popup.remove(); onUnlockSponsors(); }}
              onGenerateStatusLink={onGenerateStatusLink}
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
          if (touchRef.current) {
            touchRef.current.onTapScouted();
            return;
          }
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

    // Not gated on isStyleLoaded(): that is also false while tiles or a line
    // we just added are loading, and waiting for 'style.load' then means
    // waiting for an event that already fired. A marker placed at such a
    // moment stayed invisible until the next edit. If the style really isn't
    // there yet, addSource throws and the listener below draws it instead.
    try {
      render();
    } catch (err) {
      if (map.isStyleLoaded()) throw err;
    }

    // Also re-render when style changes (basemap switch)
    map.on('style.load', render);
    return () => {
      map.off('style.load', render);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see the note above
  }, [routes, pois, scoutedPois, activeRouteId, selectedBasemap, mapReady, highlightedPoiType, finishedRouteIds, pendingPoiType]);
}
