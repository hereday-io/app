import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAutosave } from './useAutosave';
import type { RoutePoi } from '@/types/mapEditor';

const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ update: (row: unknown) => ({ eq: () => ({ select: () => update(row) }) }) }) },
}));

const saved = { data: [{ id: 'evt-1' }], error: null };
const base = {
  eventId: 'evt-1', city: '', eventDate: '', routes: [], pois: [], scoutedPois: [],
  logoUrl: null, brandingStyle: 'none' as const, trackingStart: null, trackingEnd: null,
  initialLoadCompleteRef: { current: true },
  materializePoiImages: async (p: RoutePoi[]) => p,
  setStatusText: () => {},
};
const setup = () => renderHook(({ eventName }) => useAutosave({ ...base, eventName }), { initialProps: { eventName: 'A' } });
const names = () => update.mock.calls.map(([row]) => row.name);
const hide = () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  update.mockReset().mockResolvedValue(saved);
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

describe('useAutosave', () => {
  it('saves an edit that was made while another save was on its way', async () => {
    const { rerender, result } = setup();
    await act(() => vi.advanceTimersByTimeAsync(2100));
    update.mockClear();

    // The next save takes 1.5s, and the last edit lands in the middle of it.
    update.mockImplementationOnce(() => new Promise((r) => { setTimeout(() => r(saved), 1500); }));
    rerender({ eventName: 'B' });
    await act(() => vi.advanceTimersByTimeAsync(2500));
    rerender({ eventName: 'C' });
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(names()).toEqual(['B', 'C']);
    expect(result.current.saveState).toBe('saved');
  });

  it('saves at once when the phone switches apps', async () => {
    const { rerender } = setup();
    await act(() => vi.advanceTimersByTimeAsync(2100));
    update.mockClear();

    rerender({ eventName: 'B' });
    await act(async () => hide());
    expect(names()).toEqual(['B']);
  });

  it('does not save on the way out when nothing changed', async () => {
    setup();
    await act(() => vi.advanceTimersByTimeAsync(2100));
    update.mockClear();
    await act(async () => hide());
    expect(update).not.toHaveBeenCalled();
  });

  it('tells the caller whether the save went through', async () => {
    const { result } = setup();
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.handleSave({ silent: true }); });
    expect(ok).toBe(true);
    update.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await act(async () => { ok = await result.current.handleSave({ silent: true }); });
    expect(ok).toBe(false);
  });
});
