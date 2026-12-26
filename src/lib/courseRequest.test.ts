import { beforeEach, describe, expect, it, vi } from 'vitest';
import { courseMailto, markCourseSent, parseCourseLink, wasCourseSent } from './courseRequest';

describe('parseCourseLink', () => {
  it.each([
    ['https://www.strava.com/routes/123', 'https://www.strava.com/routes/123'],
    ['  strava.com/routes/123 ', 'https://strava.com/routes/123'],
    ['Check out my route on Strava https://strava.app.link/abc', 'https://strava.app.link/abc'],
    ['HTTP://example.org/course.pdf', 'http://example.org/course.pdf'],
  ])('finds the address in %j', (input, expected) => {
    expect(parseCourseLink(input)).toBe(expected);
  });

  it.each(['', '   ', 'tbd', 'starts at the park', 'javascript:alert(1)', 'me@example.com', 'https://'])(
    'finds none in %j',
    (input) => {
      expect(parseCourseLink(input)).toBeNull();
    },
  );
});

describe('courseMailto', () => {
  it('carries over what was already typed', () => {
    const url = decodeURIComponent(courseMailto('Spring Fling 5K', 'strava.com/routes/1', 'Two water stops'));
    expect(url).toContain('mailto:hello@hereday.io?subject=Course for Spring Fling 5K');
    expect(url).toContain('Course: strava.com/routes/1');
    expect(url).toContain('Two water stops');
  });

  it('escapes an event name that would break the address', () => {
    expect(courseMailto('Run & Roll?')).toContain('subject=Course%20for%20Run%20%26%20Roll%3F&body=');
  });
});

describe('remembering a sent request', () => {
  beforeEach(() => localStorage.clear());

  it('is per event and lasts a week', () => {
    expect(wasCourseSent('evt-1')).toBe(false);
    markCourseSent('evt-1');
    expect(wasCourseSent('evt-1')).toBe(true);
    expect(wasCourseSent('evt-2')).toBe(false);

    vi.useFakeTimers({ now: Date.now() + 8 * 24 * 60 * 60 * 1000 });
    try {
      expect(wasCourseSent('evt-1')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
