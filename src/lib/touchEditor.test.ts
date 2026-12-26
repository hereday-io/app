import { describe, expect, it } from 'vitest';
import {
  autoMarker, hasPlaceholderName, isClosingLoop, isLoop, markerSpot, nearestPointIndex, pointOnLine, TOUCH_POI_TYPES,
} from './touchEditor';
import { POI_TYPES } from './pois';
import type { Coord, EventRoute } from '@/types/mapEditor';

/** A map where 0.0001° is one pixel. */
const project = ([lng, lat]: Coord) => ({ x: lng * 10_000, y: -lat * 10_000 });
const at = (x: number, y: number): Coord => [x / 10_000, -y / 10_000];

const square = [at(0, 0), at(200, 0), at(200, 200), at(0, 200)];
const route = (waypoints: Coord[]): EventRoute =>
  ({ id: 'r1', name: '5K', color: '#000', visible: true, waypoints, routeCoords: waypoints });

describe('nearestPointIndex', () => {
  it('finds the point under a fingertip, not only an exact hit', () => {
    expect(nearestPointIndex(square, { x: 190, y: 12 }, project)).toBe(1);
  });
  it('ignores a tap that is nowhere near a point', () => {
    expect(nearestPointIndex(square, { x: 100, y: 100 }, project)).toBe(-1);
  });
  it('takes the closer of two points in reach', () => {
    expect(nearestPointIndex([at(0, 0), at(20, 0)], { x: 14, y: 0 }, project)).toBe(1);
  });
  it('takes the finish where a loop starts and ends', () => {
    expect(nearestPointIndex([...square, at(0, 0)], { x: 2, y: 2 }, project)).toBe(4);
  });
});

describe('isClosingLoop', () => {
  it('is true near the start, once there is a loop to close', () => {
    expect(isClosingLoop(square, { x: 10, y: 10 }, project)).toBe(true);
    expect(isClosingLoop(square, { x: 100, y: 10 }, project)).toBe(false);
    expect(isClosingLoop(square.slice(0, 2), { x: 0, y: 0 }, project)).toBe(false);
  });
  it('is false once the course is already back at the start', () => {
    expect(isClosingLoop([...square, at(3, 3)], { x: 0, y: 0 }, project)).toBe(false);
  });
});

describe('isLoop', () => {
  it('needs the ends to meet', () => {
    expect(isLoop(square)).toBe(false);
    expect(isLoop([...square, square[0]])).toBe(true);
  });
});

describe('pointOnLine', () => {
  it('returns the nearest spot on the line when the crosshair is close', () => {
    const on = pointOnLine(route(square), at(100, 8), { x: 100, y: 8 }, project);
    expect(project(on!).x).toBeCloseTo(100);
    expect(project(on!).y).toBeCloseTo(0);
  });
  it('returns nothing when it is off the line', () => {
    expect(pointOnLine(route(square), at(100, 100), { x: 100, y: 100 }, project)).toBeNull();
  });
  it('works on a hidden route: it is the one being edited', () => {
    expect(pointOnLine({ ...route(square), visible: false }, at(100, 0), { x: 100, y: 0 }, project)).not.toBeNull();
  });
});

describe('markerSpot', () => {
  const line = [route([[-87.73, 42], [-87.72, 42]])];
  const nearby: Coord = [-87.725, 42.0002]; // about 22m off the line
  it('puts a water stop on the course', () => {
    expect(markerSpot('water', nearby, line)[1]).toBeCloseTo(42, 6);
  });
  it('leaves parking exactly where it was placed', () => {
    expect(markerSpot('parking', nearby, line)).toEqual(nearby);
  });
  it('leaves a water stop alone when the course is not close', () => {
    const far: Coord = [-87.725, 42.001];
    expect(markerSpot('water', far, line)).toEqual(far);
  });
});

it('reads which end of which route a Start or Finish marker is', () => {
  expect(autoMarker('auto-finish-abc-1')).toEqual({ end: 'finish', routeId: 'abc-1' });
  expect(autoMarker('5f0c')).toBeNull();
});

it('offers every marker type the computer editor does', () => {
  expect([...TOUCH_POI_TYPES].sort()).toEqual([...POI_TYPES].sort());
});

it('knows a name we gave from one the organizer did', () => {
  for (const name of ['Route 1', 'route 12', 'Route', ' ', '']) expect(hasPlaceholderName(name)).toBe(true);
  for (const name of ['5K', 'Route 66 Run', 'Lake route', 'Router']) expect(hasPlaceholderName(name)).toBe(false);
});
