import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

// Renders the real page and every panel in src/components/ops against a
// scripted client. The page sits behind auth and Pro, so nothing else
// exercises it.

type Op = { table: string; action: string; payload?: unknown };
const ops: Op[] = [];
let tables: Record<string, unknown> = {};

vi.mock('@/integrations/supabase/client', () => {
  const builder = (table: string) => {
    let action = 'select';
    let payload: unknown;
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) b[m] = () => b;
    for (const m of ['insert', 'update', 'upsert', 'delete']) {
      b[m] = (p: unknown) => { action = m; payload = p; return b; };
    }
    const settle = () => {
      ops.push({ table, action, payload });
      return Promise.resolve({ data: action === 'select' ? tables[table] ?? [] : null, error: null });
    };
    b.single = settle;
    b.maybeSingle = settle;
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => settle().then(res, rej);
    return b;
  };
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => {} };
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

const renderPage = async (overrides: Partial<Record<keyof typeof event, unknown>> = {}) => {
  tables = {
    events: { ...event, ...overrides },
    profiles: { display_name: 'Test Organizer' },
    poi_statuses: [{ event_id: 'evt-1', poi_id: 'w1', state: 'low', note: 'Two jugs left', updated_by_name: 'Sam', updated_at: at }],
    poi_status_history: [{ id: 1, poi_id: 'w1', state: 'low', note: null, updated_by_name: 'Sam', created_at: at }],
    event_subscribers: [{ id: 1, email: 'runner@example.invalid', source: 'public', created_at: at, unsubscribed_at: null }],
  };
  const { default: EventOpsCenter } = await import('./EventOpsCenter');
  return render(
    <MemoryRouter initialEntries={['/dashboard/events/evt-1']}>
      <Routes><Route path="/dashboard/events/:id" element={<EventOpsCenter />} /></Routes>
    </MemoryRouter>,
  );
};

beforeEach(() => { ops.length = 0; });

describe('EventOpsCenter', () => {
  it('shows every panel for a published Pro event', async () => {
    await renderPage();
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
    await renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Closed' }));
    await waitFor(() => expect(ops.some((o) => o.table === 'poi_status_history' && o.action === 'insert')).toBe(true));
    expect(ops.find((o) => o.table === 'poi_statuses' && o.action === 'upsert')?.payload)
      .toMatchObject({ poi_id: 'w1', state: 'closed', updated_by_name: 'Organizer' });
  });

  it('locks the page for a free event', async () => {
    await renderPage({ paid_at: null });
    expect(await screen.findByRole('button', { name: /Unlock Pro/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Volunteer roster' })).toBeNull();
  });

  it('asks for a draft to be published first', async () => {
    await renderPage({ status: 'draft' });
    expect(await screen.findByRole('heading', { name: 'Publish this event first' })).toBeTruthy();
  });
});
