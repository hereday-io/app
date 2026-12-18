import type { EventRoute } from '@/types/mapEditor';

/** An empty route, ready to draw into. */
export function makeRoute(name: string, color: string): EventRoute {
  return {
    id: crypto.randomUUID(),
    name,
    color,
    visible: true,
    waypoints: [],
    routeCoords: [],
  };
}
