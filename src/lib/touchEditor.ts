import { haversine, snapToNearestRoute } from '@/lib/geo';
import type { Coord, EventRoute, PoiType } from '@/types/mapEditor';

/**
 * Decisions the phone editor makes, kept free of React and Mapbox so they
 * can be tested. Distances to things on the map are in screen pixels:
 * what matters to a thumb is how close something looks, not how many
 * metres away it is.
 */

/** Phones, tablets and very narrow windows get the touch editor. */
export function isTouchScreen(): boolean {
  return typeof window !== 'undefined'
    && (!!window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768);
}

export interface ScreenPoint { x: number; y: number }

/** A fingertip covers about 44px, so a tap this close counts as a hit. */
export const TAP_RADIUS_PX = 26;
/** How close the crosshair must be to snap to the start or onto the line. */
export const MAGNET_PX = 24;

const gap = (a: ScreenPoint, b: ScreenPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** The course point nearest a tap, or -1 when none is within reach. */
export function nearestPointIndex(
  waypoints: Coord[],
  tap: ScreenPoint,
  project: (c: Coord) => ScreenPoint,
  radius = TAP_RADIUS_PX,
): number {
  let best = -1;
  let bestGap = radius;
  waypoints.forEach((c, i) => {
    const d = gap(project(c), tap);
    // `<=` so that on a loop, where the first and last points coincide, a
    // tap picks up the last one: that's the end people drag about.
    if (d <= bestGap) { best = i; bestGap = d; }
  });
  return best;
}

/** True when the next point should close the loop back onto the start. */
export function isClosingLoop(
  waypoints: Coord[],
  crosshair: ScreenPoint,
  project: (c: Coord) => ScreenPoint,
): boolean {
  if (waypoints.length < 3) return false;
  const start = project(waypoints[0]);
  // Already back at the start: the next point leads somewhere else.
  if (gap(project(waypoints[waypoints.length - 1]), start) <= MAGNET_PX) return false;
  return gap(start, crosshair) <= MAGNET_PX;
}

/** True when a course ends where it starts, so its two end points are one
 *  spot to the organizer and have to move together. */
export function isLoop(waypoints: Coord[]): boolean {
  if (waypoints.length < 4) return false;
  return haversine(waypoints[0], waypoints[waypoints.length - 1]) < 0.003; // about 5m
}

/** Where on the route's line the crosshair sits, or null when it's off it. */
export function pointOnLine(
  route: EventRoute,
  center: Coord,
  crosshair: ScreenPoint,
  project: (c: Coord) => ScreenPoint,
): Coord | null {
  if (route.routeCoords.length < 2) return null;
  const on = snapToNearestRoute(center, [{ ...route, visible: true }], Infinity);
  return gap(project(on), crosshair) <= MAGNET_PX ? on : null;
}

/** Start and Finish markers placed for a route, e.g. "auto-start-<id>". */
export function autoMarker(poiId: string): { end: 'start' | 'finish'; routeId: string } | null {
  const m = /^auto-(start|finish)-(.+)$/.exec(poiId);
  return m ? { end: m[1] as 'start' | 'finish', routeId: m[2] } : null;
}

/** Markers a runner meets on the course belong on its line. Parking and
 *  restrooms rarely do, so those stay exactly where they were put. */
const ON_COURSE: ReadonlySet<PoiType> = new Set(['start', 'finish', 'aid-station', 'water', 'medical', 'sponsor']);
/** About 30m: enough to forgive a thumb, not enough to jump a block. */
const MARKER_SNAP_MILES = 0.02;

export function markerSpot(type: PoiType, center: Coord, routes: EventRoute[]): Coord {
  return ON_COURSE.has(type) ? snapToNearestRoute(center, routes, MARKER_SNAP_MILES) : center;
}

/** Picker order: what most races add first comes first. Start and Finish
 *  are placed for you when the course is done, so they come last. */
export const TOUCH_POI_TYPES: PoiType[] = [
  'water', 'aid-station', 'restroom', 'parking', 'registration',
  'medical', 'sponsor', 'custom', 'start', 'finish',
];

/** "Route 1" is what we call a course until its organizer does. */
export const hasPlaceholderName = (name: string): boolean => /^(route\s*\d*)?$/i.test(name.trim());

/** What most races call their courses, ready to tap. */
export const COURSE_NAMES = ['5K', '10K', 'Half marathon'];
