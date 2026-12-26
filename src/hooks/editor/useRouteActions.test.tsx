import { act, renderHook } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventRoute } from '@/types/mapEditor';
import { useRouteActions } from './useRouteActions';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/analytics', () => ({ logEvent: vi.fn() }));

// jsdom's File has no text().
const gpx = (name: string) => ({
  name: `${name}.gpx`,
  text: async () => `<gpx><trk><name>${name}</name><trkseg><trkpt lat="42" lon="-87"/><trkpt lat="42.01" lon="-87"/><trkpt lat="42.02" lon="-87.01"/></trkseg></trk></gpx>`,
});
const files = (...names: string[]) => names.map(gpx) as unknown as FileList;
const empty = (id: string, name: string): EventRoute => ({ id, name, color: `#${id}`, visible: true, waypoints: [], routeCoords: [] });
const drawn = (id: string, name: string, points = 2): EventRoute => {
  const line = [[-87, 41], [-87, 41.01]].slice(0, points) as [number, number][];
  return { ...empty(id, name), waypoints: line, routeCoords: line, segmentCoordCounts: line.map(() => 1) };
};

const setup = (start: EventRoute[], isTouch = true) => {
  const onPaywall = vi.fn();
  const { result } = renderHook(() => {
    const [routes, setRoutes] = useState(start);
    const [activeRouteId, setActiveRouteId] = useState(start[0].id);
    const [finishedRouteIds, setFinishedRouteIds] = useState(new Set<string>());
    const routesRef = useRef(routes);
    routesRef.current = routes;
    const actions = useRouteActions({
      mapRef: useRef(null), routesRef, vertexUndoRef: useRef([]), isSnappingRef: useRef(false),
      eventId: 'evt-1', routes, pois: [], activeRoute: routes.find((r) => r.id === activeRouteId), activeRouteId, finishedRouteIds,
      snapToRoads: false, mapboxToken: '', canAddRoute: (n) => n < 3, autoPlaceStartFinish: vi.fn(), isTouch, onPaywall,
      setRoutes, setPois: vi.fn(), setActiveRouteId, setFinishedRouteIds, setIsSnapping: vi.fn(), setStatusText: vi.fn(),
    });
    return { routes, activeRouteId, finishedRouteIds, ...actions };
  });
  return { result, onPaywall };
};

beforeEach(() => toast.mockReset());

describe('importing a course', () => {
  it('fills the empty Route 1 every event starts with', async () => {
    const { result } = setup([empty('111', 'Route 1')]);
    await act(() => result.current.importRoutes(files('Lakeside 5K')));
    expect(result.current.routes).toHaveLength(1);
    expect(result.current.routes[0]).toMatchObject({ id: '111', name: 'Lakeside 5K', color: '#111' });
    expect(result.current.finishedRouteIds.has('111')).toBe(true);
    expect(toast.mock.calls[0][0].description).not.toMatch(/drag|click/i);
  });

  it('fits a 5K, a 10K and a half on a free event', async () => {
    const { result, onPaywall } = setup([empty('111', 'Route 1')]);
    await act(() => result.current.importRoutes(files('5K', '10K', 'Half')));
    expect(result.current.routes.map((r) => r.name)).toEqual(['5K', '10K', 'Half']);
    expect(onPaywall).not.toHaveBeenCalled();
    await act(() => result.current.importRoutes(files('Marathon')));
    expect(result.current.routes).toHaveLength(3);
    expect(onPaywall).toHaveBeenCalledOnce();
  });

  it('never replaces a course someone has started, or a name they gave', async () => {
    const start = [drawn('111', 'Route 1', 1), drawn('222', 'Route 2'), empty('333', 'Kids mile')];
    const { result } = setup(start);
    await act(() => result.current.importRoutes(files('Morning run')));
    expect(result.current.routes.slice(0, 2)).toEqual(start.slice(0, 2));
    expect(result.current.routes[2].name).toBe('Kids mile');
    expect(result.current.routes[2].waypoints.length).toBeGreaterThan(1);
  });

  it('keeps the words about dragging for computers', async () => {
    const { result } = setup([empty('111', 'Route 1')], false);
    await act(() => result.current.importRoutes(files('5K')));
    expect(toast.mock.calls[0][0].description).toMatch(/Drag any point/);
  });
});
