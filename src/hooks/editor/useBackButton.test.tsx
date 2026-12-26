import { act, fireEvent, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBackButton } from './useBackButton';

const back = () => act(async () => {
  await new Promise<void>((done) => {
    window.addEventListener('popstate', () => done(), { once: true });
    window.history.back();
  });
});
const tap = () => fireEvent.click(document.body);

describe('useBackButton', () => {
  beforeEach(() => {
    window.history.pushState({ idx: 0 }, '', '/dashboard');
    window.history.pushState({ idx: 1 }, '', '/editor?id=evt-1');
  });

  it('stays on the editor and asks what Back should do', async () => {
    const onBack = vi.fn();
    renderHook(() => useBackButton({ enabled: true, onBack, onNowhereToGo: vi.fn() }));
    tap();
    await back();
    await back();
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(window.location.pathname).toBe('/editor');
    // The router keeps its own keys in the state.
    expect(window.history.state.idx).toBe(1);
  });

  it('goes to the page before the editor when told to leave', async () => {
    const { result } = renderHook(() => useBackButton({ enabled: true, onBack: () => result.current(), onNowhereToGo: vi.fn() }));
    tap();
    await back();
    await vi.waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  });

  it('adds nothing to the history until something is tapped', () => {
    const before = window.history.length;
    renderHook(() => useBackButton({ enabled: true, onBack: vi.fn(), onNowhereToGo: vi.fn() }));
    expect(window.history.length).toBe(before);
  });
});
