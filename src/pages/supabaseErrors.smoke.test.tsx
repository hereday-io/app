import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
// Imported here, not inside a test: loading the page can take several
// seconds on a busy machine, and that would count against the test's timeout.
import Billing from './Billing';
import Dashboard from './Dashboard';

/**
 * Supabase resolves (never rejects) with `{ data: null, error }` on failure.
 * These pages used to read only `data`, so a failed load rendered the
 * "No events yet" empty state and a failed publish silently refetched. This
 * file drives the real page components against a scripted client to pin the
 * error paths down — they sit behind auth, so nothing else exercises them.
 */

type Result = { data: unknown; error: { message: string } | null };
type Op = { table: string; action: string };

// Per-test responder: decides what each awaited query resolves to.
let respond: (op: Op) => Result = () => ({ data: [], error: null });
const ops: Op[] = [];
const toast = vi.fn();

vi.mock('@/integrations/supabase/client', () => {
  const builder = (table: string) => {
    let action = 'select';
    const b: Record<string, unknown> = {};
    const self = () => b;
    for (const m of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) b[m] = self;
    for (const m of ['insert', 'update', 'upsert', 'delete']) {
      b[m] = () => { action = m; return b; };
    }
    const settle = () => {
      const op = { table, action };
      ops.push(op);
      return Promise.resolve(respond(op));
    };
    b.single = settle;
    b.maybeSingle = settle;
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => settle().then(res, rej);
    return b;
  };
  return {
    supabase: {
      from: (table: string) => builder(table),
      rpc: () => Promise.resolve({ data: null, error: null }),
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
      auth: { getSession: () => Promise.resolve({ data: { session: null }, error: null }) },
    },
  };
});

// One stable object: pages key useCallback/useEffect on `user`, so a fresh
// object per render would refetch in a loop. Mutable so a test can make
// the email unconfirmed.
const authUser = vi.hoisted(() => ({
  id: 'user-1',
  email: 't@example.invalid',
  email_confirmed_at: '2026-10-01T00:00:00Z' as string | null,
}));
vi.mock('@/hooks/useAuth', () => {
  const auth = { user: authUser, loading: false, signOut: () => {} };
  return { useAuth: () => auth };
});
vi.mock('@/hooks/useStaffRole', () => ({ useStaffRole: () => ({ role: null, loading: false }) }));
vi.mock('@/hooks/use-toast', () => {
  const api = { toast: (...args: unknown[]) => toast(...args) };
  return { useToast: () => api, toast: api.toast };
});
vi.mock('@/lib/analytics', () => ({ logEvent: vi.fn(), identifyUser: vi.fn(), resetUser: vi.fn() }));
const reportError = vi.fn();
vi.mock('@/lib/posthog', () => ({ reportError: (...args: unknown[]) => reportError(...args) }));

const draftEvent = {
  id: 'evt-1',
  name: 'Test 5K',
  city: null,
  event_date: null,
  status: 'draft',
  slug: 'test-5k',
  route_count: 1,
  poi_count: 1,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  // One drawable route, so the dashboard's publish guard lets it through.
  routes: [{ waypoints: [[-97.74, 30.27], [-97.73, 30.28]] }],
  paid_at: null,
};

const eventSelects = () => ops.filter((o) => o.table === 'events' && o.action === 'select').length;
const eventUpdates = () => ops.filter((o) => o.table === 'events' && o.action === 'update').length;

beforeEach(() => {
  ops.length = 0;
  toast.mockReset();
  reportError.mockReset();
  authUser.email_confirmed_at = '2026-10-01T00:00:00Z';
  respond = () => ({ data: [], error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('Dashboard', () => {
  const renderDashboard = () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
  };

  it('shows an error state, not the empty state, when events fail to load', async () => {
    respond = ({ table }) =>
      table === 'events'
        ? { data: null, error: { message: 'connection reset' } }
        : { data: null, error: null };
    renderDashboard();
    expect(await screen.findByText("Couldn't load your events")).toBeTruthy();
    // Friendly copy, never the raw PostgREST message.
    expect(screen.getByText(/Check your connection and try again/)).toBeTruthy();
    expect(screen.queryByText(/connection reset/)).toBeNull();
    expect(screen.queryByText('No events yet')).toBeNull();
  });

  const Where = () => { const { pathname, search } = useLocation(); return <p data-testid="where">{pathname + search}</p>; };
  const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><Dashboard /><Where /></MemoryRouter>);

  it("opens the editor's publish step instead of going live from here", async () => {
    respond = ({ table }) => (table === 'events' ? { data: [draftEvent], error: null } : { data: null, error: null });
    renderAt('/dashboard');
    const [publish] = await screen.findAllByRole('button', { name: /^Publish$/ });
    fireEvent.click(publish);
    expect(screen.getByTestId('where')).toHaveTextContent('/editor?id=evt-1&publish=1');
    expect(eventUpdates()).toBe(0);
    expect(toast).not.toHaveBeenCalled();
  });

  it('starts the first event for someone who just signed up', async () => {
    respond = ({ table }) => (table === 'events' ? { data: [], error: null } : { data: null, error: null });
    renderAt('/dashboard?new=1');
    expect(await screen.findByRole('dialog', { name: /new event|create/i })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/dashboard');
  });

  it("doesn't when they already have one", async () => {
    respond = ({ table }) => (table === 'events' ? { data: [draftEvent], error: null } : { data: null, error: null });
    renderAt('/dashboard?new=1');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/dashboard'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('blocks publishing until the email is confirmed, like the editor', async () => {
    authUser.email_confirmed_at = null;
    respond = ({ table }) => (table === 'events' ? { data: [draftEvent], error: null } : { data: null, error: null });
    renderDashboard();
    const [publish] = await screen.findAllByRole('button', { name: /^Publish$/ });
    fireEvent.click(publish);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0]).toMatchObject({ title: 'Verify your email to publish' });
    expect(eventUpdates()).toBe(0);
  });

  it('blocks publishing an event with no drawn route, like the editor', async () => {
    respond = ({ table }) =>
      table === 'events' ? { data: [{ ...draftEvent, routes: [] }], error: null } : { data: null, error: null };
    renderDashboard();
    const [publish] = await screen.findAllByRole('button', { name: /^Publish$/ });
    fireEvent.click(publish);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0]).toMatchObject({ title: 'Draw a route first' });
    expect(eventUpdates()).toBe(0);
  });

  it('labels a past published event "Unpublish" and asks before unpublishing', async () => {
    // Past + published: not "live", but still published — the menu used to
    // say "Publish" here and then unpublish it.
    const pastPublished = { ...draftEvent, status: 'published', event_date: '2020-01-01' };
    respond = ({ table, action }) => {
      if (table === 'events' && action === 'update') return { data: [{ id: 'evt-1' }], error: null };
      if (table === 'events') return { data: [pastPublished], error: null };
      return { data: null, error: null };
    };
    renderDashboard();
    const [more] = await screen.findAllByRole('button', { name: 'More actions' });
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Unpublish/ }));
    expect(await screen.findByText('Unpublish Test 5K?')).toBeTruthy();
    expect(eventUpdates()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(eventUpdates()).toBe(1));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Test 5K is unpublished' })),
    );
  });

  it.each([
    ['an error', { data: null, error: { message: 'permission denied' } }, "Couldn't unpublish"],
    ['no row', { data: [], error: null }, "Can't unpublish: you no longer have access to this event"],
  ])('keeps the event live when unpublishing meets %s', async (_what, result, title) => {
    respond = ({ table, action }) => {
      if (table === 'events' && action === 'update') return result;
      if (table === 'events') return { data: [{ ...draftEvent, status: 'published' }], error: null };
      return { data: null, error: null };
    };
    renderDashboard();
    const [more] = await screen.findAllByRole('button', { name: 'More actions' });
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Unpublish/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0]).toMatchObject({ title, variant: 'destructive' });
    expect(JSON.stringify(toast.mock.calls[0][0])).not.toMatch(/permission denied/);
    // No refetch, so nothing on screen claims it came down.
    expect(eventSelects()).toBe(1);
  });
});

describe('Billing', () => {
  it('never claims a $49 charge or a pending receipt for a comped event', async () => {
    respond = ({ table }) => table === 'events'
      ? {
          data: [{
            ...draftEvent, paid_at: '2026-10-01T00:00:00Z', stripe_session_id: null, stripe_payment_id: null,
          }],
          error: null,
        }
      : { data: null, error: null };
    render(<MemoryRouter><Billing /></MemoryRouter>);
    expect(await screen.findByText('Complimentary · no charge')).toBeTruthy();
    expect(screen.queryByText('Receipt pending')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Receipt' })).toBeNull();
    expect(await screen.findByText('$0.00')).toBeTruthy();
    // The empty purchase history doesn't offer a free first event.
    expect(await screen.findByText(/^No purchases yet\./)).toBeTruthy();
    expect(screen.queryByText(/on the house/)).toBeNull();
  });

  it('shows an error state, not "No events yet", when events fail to load', async () => {
    respond = ({ table }) =>
      table === 'events'
        ? { data: null, error: { message: 'connection reset' } }
        : { data: null, error: null };
    render(<MemoryRouter><Billing /></MemoryRouter>);
    expect(await screen.findByText("Couldn't load your events")).toBeTruthy();
    expect(screen.queryByText(/No events yet/)).toBeNull();
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'connection reset' }),
      { area: 'billing', action: 'load_events' },
    );
  });

  it('reports failed Stripe lookups that the page otherwise shows as empty', async () => {
    const fnError = Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: { status: 500 } });
    const invoke = vi.spyOn(supabase.functions, 'invoke').mockResolvedValue({ data: null, error: fnError } as never);
    render(<MemoryRouter><Billing /></MemoryRouter>);
    await waitFor(() => expect(reportError).toHaveBeenCalledTimes(2));
    expect(reportError).toHaveBeenCalledWith(fnError, { area: 'billing', action: 'list_charges' });
    expect(reportError).toHaveBeenCalledWith(fnError, { area: 'billing', action: 'get_payment_method' });
    invoke.mockRestore();
  });
});
