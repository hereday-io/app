import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// Imported here, not inside a test: loading the page can take several
// seconds on a busy machine, and that would count against the test's timeout.
import EventOpsCenter from './EventOpsCenter';

// Renders the real page and every panel in src/components/ops against a
// scripted client. The page sits behind auth and Pro, so nothing else
// exercises it.

type Op = { table: string; action: string; payload?: unknown };
const ops: Op[] = [];
let tables: Record<string, unknown> = {};
/** Tables whose selects come back as a Supabase error. */
const failing = new Set<string>();
/** Holds back poi_statuses selects until the test releases them. */
let statusesGate: Promise<void> | null = null;
type StatusChange = { eventType: 'INSERT' | 'UPDATE' | 'DELETE'; new: unknown; old: unknown };
/** Delivers a change the way the poi_statuses realtime channel would. */
let emitStatus: (change: StatusChange) => void = () => {};
/** Delivers a message from the realtime server about that channel. */
let emitSystem: (message: { extension: string; status: string }) => void = () => {};
/** Reports the channel's own state, as passed to subscribe()'s callback. */
let emitChannelState: (state: 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED') => void = () => {};

vi.mock('@/integrations/supabase/client', () => {
  const builder = (table: string) => {
    let action = 'select';
    let payload: unknown;
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) b[m] = () => b;
    for (const m of ['insert', 'update', 'upsert', 'delete']) {
      b[m] = (p: unknown) => { action = m; payload = p; return b; };
    }
    const settle = async () => {
      ops.push({ table, action, payload });
      // Read before waiting, like a response that was already on its way.
      const rows = tables[table] ?? [];
      const fails = failing.has(table);
      if (action === 'select' && table === 'poi_statuses' && statusesGate) await statusesGate;
      if (action === 'select' && fails) {
        return { data: null, error: { message: 'upstream timeout', code: '57014' } };
      }
      return { data: action === 'select' ? rows : null, error: null };
    };
    b.single = settle;
    b.maybeSingle = settle;
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => settle().then(res, rej);
    return b;
  };
  const channel = {
    on: (type: string, filter: { table?: string }, handler: (payload: unknown) => void) => {
      if (filter.table === 'poi_statuses') emitStatus = handler;
      if (type === 'system') emitSystem = handler;
      return channel;
    },
    subscribe: (callback?: typeof emitChannelState) => {
      emitChannelState = callback ?? (() => {});
      return channel;
    },
    unsubscribe: () => {},
  };
  return {
    supabase: {
      from: (table: string) => builder(table),
      channel: () => channel,
      removeChannel: () => {},
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
    },
  };
});

vi.mock('@/hooks/useAuth', () => {
  const auth = { user: { id: 'user-1', email: 't@example.invalid' }, loading: false };
  return { useAuth: () => auth };
});
vi.mock('@/hooks/useEventAnalytics', () => ({
  useEventAnalytics: () => ({
    data: {
      views_total: 412, views_runner: 300, views_spectator: 112, subscribers_total: 9,
      qr_generated: 4, qr_downloaded: 2, tracking_sessions: 0, tracking_runners: 0,
      views_by_day: [],
      sponsors: [{ poi_id: 's1', title: 'Corner Bakery', logo_url: null, brand_color: null, impressions: 50, clicks: 5, promo_copies: 1 }],
    },
    loading: false, error: null, retry: () => {},
  }),
}));
vi.mock('@/hooks/use-toast', () => {
  const api = { toast: vi.fn() };
  return { useToast: () => api, toast: api.toast };
});
vi.mock('@/lib/analytics', () => ({ logEvent: vi.fn() }));

const at = '2026-10-01T12:00:00Z';
const event = {
  id: 'evt-1', name: 'Test 5K', city: 'Austin', event_date: '2099-01-01', start_time: null,
  status: 'published', slug: 'test-5k', paid_at: at, plan: 'pro',
  pois: [{ id: 'w1', type: 'water', title: 'Water One', description: '', coordinates: [-97.7, 30.2] }],
  routes: [], emergency_contacts: null, user_id: 'user-1',
  scouted_pois: [{ id: 'sc1', type: 'parking', title: 'Back Lot', description: '', coordinates: [-97.7, 30.2], scouted_at: at, scouted_via_token: 't' }],
  volunteer_roster: [{ id: 'v1', name: 'Sam', assignedPoiIds: ['w1'], createdAt: at }],
  volunteer_active_minutes: 60, volunteer_idle_hours: 6,
};

const renderPage = (
  overrides: Partial<Record<keyof typeof event, unknown>> = {},
  rows: Record<string, unknown[]> = {},
) => {
  tables = {
    events: { ...event, ...overrides },
    profiles: { display_name: 'Test Organizer' },
    poi_statuses: [{ event_id: 'evt-1', poi_id: 'w1', state: 'low', note: 'Two jugs left', updated_by_name: 'Sam', updated_at: at }],
    poi_status_history: [{ id: 1, poi_id: 'w1', state: 'low', note: null, updated_by_name: 'Sam', created_at: at }],
    event_subscribers: [{ id: 1, email: 'runner@example.invalid', source: 'public', created_at: at, unsubscribed_at: null }],
    ...rows,
  };
  return render(
    <MemoryRouter initialEntries={['/dashboard/events/evt-1']}>
      <Routes><Route path="/dashboard/events/:id" element={<EventOpsCenter />} /></Routes>
    </MemoryRouter>,
  );
};

beforeEach(() => { ops.length = 0; failing.clear(); statusesGate = null; });
afterEach(() => { vi.useRealTimers(); });

/** The load-error box with this title, and its retry button. */
const findLoadError = async (title: string, scope: Pick<typeof screen, 'findByText'> = screen) => {
  const alert = (await scope.findByText(title)).closest<HTMLElement>('[role="alert"]')!;
  return { alert, retry: () => fireEvent.click(within(alert).getByRole('button', { name: 'Try again' })) };
};
const panel = async (heading: string) =>
  within((await screen.findByRole('heading', { name: heading })).closest('section')!);
const status = (over: Record<string, unknown> = {}) =>
  ({ event_id: 'evt-1', poi_id: 'w1', state: 'low', note: 'Two jugs left', updated_by_name: 'Sam', updated_at: at, ...over });
/** What the server sends once status changes start flowing, on every join. */
const statusesGoLive = () => emitSystem({ extension: 'postgres_changes', status: 'ok' });
const statusLoads = () => ops.filter((o) => o.table === 'poi_statuses' && o.action === 'select').length;
const activityFeed = async () =>
  within((await screen.findByRole('heading', { name: 'Activity' })).closest('section')!);

describe('EventOpsCenter', () => {
  it('shows every panel for a published Pro event', async () => {
    renderPage();
    for (const heading of ['Live statuses', 'Volunteer roster', 'Override status', 'Status history', 'Scouted markers', 'Activity']) {
      expect(await screen.findByRole('heading', { name: heading })).toBeTruthy();
    }
    expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
    expect(await screen.findByText('runner@example.invalid')).toBeTruthy();
    expect(screen.getByText('412')).toBeTruthy();
    expect(screen.getByText('Corner Bakery')).toBeTruthy();
    expect(screen.getByText('Back Lot')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Checklist/ })).toBeTruthy();
  });

  it('saves an organizer override', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Closed' }));
    await waitFor(() => expect(ops.some((o) => o.table === 'poi_status_history' && o.action === 'insert')).toBe(true));
    expect(ops.find((o) => o.table === 'poi_statuses' && o.action === 'upsert')?.payload)
      .toMatchObject({ poi_id: 'w1', state: 'closed', updated_by_name: 'Organizer' });
  });

  it('locks the page for a free event', async () => {
    renderPage({ paid_at: null });
    expect(await screen.findByRole('button', { name: /Unlock Pro/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Volunteer roster' })).toBeNull();
  });

  it('asks for a draft to be published first', async () => {
    renderPage({ status: 'draft' });
    expect(await screen.findByRole('heading', { name: 'Publish this event first' })).toBeTruthy();
  });

  describe('when the live connection joins', () => {
    it('picks up changes missed while it was down', async () => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      expect(statusLoads()).toBe(1);

      tables.poi_statuses = [status({ state: 'closed', note: 'Out of water' })];
      act(statusesGoLive);
      expect(await screen.findByText(/Out of water/)).toBeTruthy();
      expect(screen.queryByText(/Two jugs left/)).toBeNull();

      // And again on the next drop, this time with the status removed.
      tables.poi_statuses = [];
      act(statusesGoLive);
      expect(await screen.findByText('Waiting for the first volunteer update')).toBeTruthy();
      expect(statusLoads()).toBe(3);
    });

    it('loads again if it joins while the first load is running', async () => {
      let release = () => {};
      statusesGate = new Promise((resolve) => { release = resolve; });
      renderPage();
      await waitFor(() => expect(statusLoads()).toBe(1));
      // The first load has already read w1 as Low. It closes before the join.
      tables.poi_statuses = [status({ state: 'closed', note: 'Out of water' })];
      act(() => { statusesGoLive(); statusesGoLive(); });
      expect(statusLoads()).toBe(1);

      await act(async () => { release(); });
      expect(await screen.findByText(/Out of water/)).toBeTruthy();
      expect(screen.queryByText(/Two jugs left/)).toBeNull();
      expect(statusLoads()).toBe(2);
    });

    it('ignores messages that are not about status changes going live', async () => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      act(() => {
        emitSystem({ extension: 'postgres_changes', status: 'error' });
        emitSystem({ extension: 'system', status: 'ok' });
      });
      expect(statusLoads()).toBe(1);
    });
  });

  describe('the live label', () => {
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
    const label = async () => (await panel('Live statuses')).getByRole('status').textContent;
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'] as const)('says reconnecting after %s, until changes flow again', async (state) => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      act(statusesGoLive);
      await wait(60_000);
      expect(await label()).toBe('live');

      act(() => emitChannelState(state));
      await wait(6_000);
      expect(await label()).toBe('reconnecting…');
      expect(screen.getByText(/Two jugs left/)).toBeTruthy();

      act(() => emitChannelState('SUBSCRIBED'));
      expect(await label()).toBe('reconnecting…');
      act(statusesGoLive);
      expect(await label()).toBe('live');
      await wait(60_000);
      expect(await label()).toBe('live');
    });

    it('does not change for a short drop', async () => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      act(statusesGoLive);
      act(() => emitChannelState('CHANNEL_ERROR'));
      await wait(2_000);
      expect(await label()).toBe('live');
      act(statusesGoLive);
      await wait(60_000);
      expect(await label()).toBe('live');
    });

    it('counts from the first failure when rejoins keep failing', async () => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      act(statusesGoLive);
      for (let i = 0; i < 3; i++) {
        act(() => emitChannelState('CHANNEL_ERROR'));
        await wait(2_000);
      }
      expect(await label()).toBe('reconnecting…');
    });

    it('says reconnecting when the server stops sending status changes', async () => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      act(statusesGoLive);
      act(() => emitSystem({ extension: 'postgres_changes', status: 'error' }));
      await wait(6_000);
      expect(await label()).toBe('reconnecting…');
    });

    it('gives the first connection time, then says it is not live', async () => {
      renderPage();
      expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
      expect(await label()).toBe('live');
      await wait(6_000);
      expect(await label()).toBe('reconnecting…');
    });
  });

  describe('when a panel fails to load', () => {
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('says status history failed, then shows it on retry', async () => {
      failing.add('poi_status_history');
      renderPage();
      const { retry } = await findLoadError("Couldn't load status history");
      expect(screen.queryByRole('heading', { name: 'Status history' })).toBeNull();

      failing.clear();
      retry();
      expect(await screen.findByRole('heading', { name: 'Status history' })).toBeTruthy();
      expect(screen.queryByText("Couldn't load status history")).toBeNull();
    });

    it('says subscribers failed, then shows them on retry', async () => {
      failing.add('event_subscribers');
      renderPage();
      // The activity feed uses the same title, so look in the side column.
      const { retry } = await findLoadError("Couldn't load subscribers", within(await screen.findByRole('complementary')));
      expect(screen.queryByTitle('runner@example.invalid')).toBeNull();

      failing.clear();
      retry();
      expect(await screen.findByTitle('runner@example.invalid')).toBeTruthy();
    });

    it('lets a retry fail again', async () => {
      failing.add('poi_status_history');
      renderPage();
      const { alert, retry } = await findLoadError("Couldn't load status history");
      retry();
      expect(within(alert).getByRole<HTMLButtonElement>('button', { name: 'Trying…' }).disabled).toBe(true);
      expect(await within(alert).findByRole('button', { name: 'Try again' })).toBeTruthy();
    });

    it('shows no error when everything loads empty', async () => {
      renderPage({ scouted_pois: [] }, { poi_statuses: [], poi_status_history: [], event_subscribers: [] });
      expect(await screen.findByText(/No activity yet/)).toBeTruthy();
      expect(screen.getByText('Waiting for the first volunteer update')).toBeTruthy();
      expect(screen.getByText('Not yet reported')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Status history' })).toBeNull();
    });

    describe('live statuses', () => {
      const twoMarkers = { pois: [...event.pois, { ...event.pois[0], id: 'w2', title: 'Water Two' }] };
      const bothRows = { poi_statuses: [status(), status({ poi_id: 'w2', note: 'All good', state: 'open' })] };
      beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        failing.add('poi_statuses');
      });

      it('says they failed, then shows them on retry', async () => {
        renderPage();
        const { retry } = await findLoadError("Couldn't load live statuses");
        expect(screen.queryByText('Waiting for the first volunteer update')).toBeNull();
        const override = await panel('Override status');
        expect(override.getByText("Couldn't load current status")).toBeTruthy();
        expect(override.queryByText('Not yet reported')).toBeNull();

        failing.clear();
        retry();
        expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(override.getByText('Currently Low')).toBeTruthy();
      });

      it('keeps the error when the retry fails too', async () => {
        renderPage();
        const { alert, retry } = await findLoadError("Couldn't load live statuses");
        retry();
        expect(within(alert).getByRole<HTMLButtonElement>('button', { name: 'Trying…' }).disabled).toBe(true);
        expect(await within(alert).findByRole('button', { name: 'Try again' })).toBeTruthy();
      });

      it('keeps statuses that arrive live and says the list is incomplete', async () => {
        renderPage(twoMarkers, bothRows);
        await findLoadError("Couldn't load live statuses");
        act(() => emitStatus({ eventType: 'UPDATE', new: status(), old: null }));

        const { alert, retry } = await findLoadError("Couldn't load earlier statuses");
        expect(within(alert).getByText(/This list is incomplete\./)).toBeTruthy();
        expect(screen.getByText(/Two jugs left/)).toBeTruthy();
        const override = await panel('Override status');
        expect(override.getByText('Currently Low')).toBeTruthy();
        expect(override.getByText("Couldn't load current status")).toBeTruthy();

        failing.clear();
        retry();
        expect(await screen.findByText(/All good/)).toBeTruthy();
        expect(screen.getByText(/Two jugs left/)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('does not let a retry undo changes that arrive while it runs', async () => {
        renderPage(twoMarkers, bothRows);
        const { retry } = await findLoadError("Couldn't load live statuses");
        failing.clear();
        let release = () => {};
        statusesGate = new Promise((resolve) => { release = resolve; });
        retry();
        // The response on its way has w1 Low and w2 Open. Since then w1 closed
        // (stamped by a browser with a slow clock) and w2's status was removed.
        act(() => {
          emitStatus({ eventType: 'UPDATE', new: status({ state: 'closed', note: 'Out of water', updated_at: '2026-10-01T11:00:00Z' }), old: null });
          emitStatus({ eventType: 'DELETE', new: null, old: { event_id: 'evt-1', poi_id: 'w2' } });
        });
        // The box moved above the new row, so its button is live again.
        // Pressing it must not start a second load.
        (await findLoadError("Couldn't load earlier statuses")).retry();
        await act(async () => { release(); });

        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(screen.getByText(/Out of water/)).toBeTruthy();
        expect(screen.queryByText(/Two jugs left/)).toBeNull();
        expect(screen.queryByText(/All good/)).toBeNull();
        expect(statusLoads()).toBe(2);
      });

      it('says the list may be out of date when a reload fails', async () => {
        failing.clear();
        renderPage();
        expect(await screen.findByText(/Two jugs left/)).toBeTruthy();

        failing.add('poi_statuses');
        act(statusesGoLive);
        const { alert, retry } = await findLoadError("Couldn't refresh live statuses");
        expect(within(alert).getByText(/This list may be out of date\./)).toBeTruthy();
        expect(screen.getByText(/Two jugs left/)).toBeTruthy();
        expect((await panel('Override status')).getByText('Currently Low')).toBeTruthy();

        failing.clear();
        tables.poi_statuses = [status({ state: 'closed', note: 'Out of water' })];
        retry();
        expect(await screen.findByText(/Out of water/)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('recovers from a failed first load when the connection goes live', async () => {
        renderPage();
        await findLoadError("Couldn't load live statuses");
        failing.clear();
        act(statusesGoLive);
        expect(await screen.findByText(/Two jugs left/)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
      });
    });

    it.each([
      { table: 'poi_status_history', title: "Couldn't load status updates", shown: /New subscriber: runner@/, lost: /Sam marked Water One Low/ },
      { table: 'event_subscribers', title: "Couldn't load subscribers", shown: /Sam marked Water One Low/, lost: /New subscriber: runner@/ },
    ])('keeps the rest of the activity feed when $table fails', async ({ table, title, shown, lost }) => {
      failing.add(table);
      renderPage();
      const feed = await activityFeed();
      expect(await feed.findByText(title)).toBeTruthy();
      expect(feed.getByText(/This list is incomplete\./)).toBeTruthy();
      expect(feed.getByText(shown)).toBeTruthy();
      expect(feed.queryByText(lost)).toBeNull();

      failing.clear();
      fireEvent.click(feed.getByRole('button', { name: 'Try again' }));
      expect(await feed.findByText(lost)).toBeTruthy();
      expect(feed.queryByRole('alert')).toBeNull();
    });

    it('never calls the activity feed empty when both queries fail', async () => {
      failing.add('poi_status_history').add('event_subscribers');
      renderPage({ scouted_pois: [] });
      const feed = await activityFeed();
      expect(await feed.findByText("Couldn't load status updates or subscribers")).toBeTruthy();
      expect(feed.queryByText(/No activity yet/)).toBeNull();
    });

    it('keeps rows on screen when a background refresh fails', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderPage();
      const feed = await activityFeed();
      expect(await feed.findByText(/Sam marked Water One Low/)).toBeTruthy();
      const history = within((await screen.findByRole('heading', { name: 'Status history' })).closest('section')!);

      failing.add('poi_status_history').add('event_subscribers');
      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(history.getByText("Couldn't refresh status history")).toBeTruthy();
      expect(history.getByText('Water One')).toBeTruthy();
      expect(feed.getByText("Couldn't refresh status updates or subscribers")).toBeTruthy();
      expect(feed.getByText(/Sam marked Water One Low/)).toBeTruthy();
      expect(feed.getByText(/New subscriber: runner@/)).toBeTruthy();
    });

    it('keeps subscribers on screen when the refresh after an unsubscribe fails', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      renderPage();
      const unsub = await screen.findByRole('button', { name: 'Unsub' });
      failing.add('event_subscribers');
      fireEvent.click(unsub);
      await findLoadError("Couldn't refresh subscribers");
      expect(screen.getByTitle('runner@example.invalid')).toBeTruthy();
    });
  });
});
