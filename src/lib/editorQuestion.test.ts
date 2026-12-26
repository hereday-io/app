import { expect, it } from 'vitest';
import { questionContext } from './editorQuestion';
import type { EventRoute, RoutePoi } from '@/types/mapEditor';

const mile: EventRoute = {
  id: 'r1', name: '5K', color: '#000', visible: true,
  waypoints: [[-87.73, 42], [-87.7105, 42]], routeCoords: [[-87.73, 42], [-87.7105, 42]],
};
const pois = [{ id: 'auto-start-r1' }, { id: 'm1' }] as RoutePoi[];

it('says how far they got', () => {
  expect(questionContext({ routes: [{ ...mile, waypoints: [], routeCoords: [] }], pois: [], finishedRouteIds: new Set(), published: false, doing: 'drawing the course' }))
    .toBe('drawing the course, no course yet, 0 markers, draft');
  expect(questionContext({ routes: [mile], pois, finishedRouteIds: new Set(), published: false, doing: 'drawing the course' }))
    .toBe('drawing the course, 1.0 mi (not finished), 1 marker, draft');
  expect(questionContext({ routes: [mile], pois, finishedRouteIds: new Set(['r1']), published: true, doing: 'on markers' }))
    .toBe('on markers, 1.0 mi, 1 marker, live');
});
