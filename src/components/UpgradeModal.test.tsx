import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FunctionsHttpError } from '@supabase/supabase-js';
import UpgradeModal from './UpgradeModal';

const invoke = vi.fn();
const reportError = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));
vi.mock('@/lib/posthog', () => ({ reportError: (...args: unknown[]) => reportError(...args) }));
vi.mock('@/lib/analytics', () => ({ logEvent: vi.fn() }));
vi.mock('@/components/ProWaitlistCapture', () => ({ default: () => null }));

const renderModal = () => render(
  <MemoryRouter>
    <UpgradeModal open onClose={() => {}} trigger="routes" eventId="evt-1" />
  </MemoryRouter>,
);

beforeEach(() => {
  invoke.mockReset();
  reportError.mockReset();
});

describe('UpgradeModal checkout', () => {
  it('tells the customer and reports it when create-checkout fails', async () => {
    const err = Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: { status: 500 } });
    invoke.mockResolvedValue({ data: null, error: err });
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /Unlock Pro for this event/ }));
    expect(await screen.findByText(/Couldn't open checkout/)).toBeTruthy();
    expect(reportError).toHaveBeenCalledWith(err, expect.objectContaining({
      area: 'billing', action: 'create_checkout', hereday_event_id: 'evt-1', trigger: 'routes',
    }));
    // The button is usable again for a retry.
    await waitFor(() => expect(screen.getByRole('button', { name: /Unlock Pro for this event/ })).not.toBeDisabled());
  });

  it('says the event is already Pro instead of failing, and does not report it', async () => {
    const res = new Response(JSON.stringify({ error: 'Event is already Pro' }), { status: 409 });
    invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(res) });
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /Unlock Pro for this event/ }));
    expect(await screen.findByText(/already on Pro, so there's nothing to pay/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Unlock Pro for this event/ })).toBeNull();
    expect(screen.queryByText(/Couldn't open checkout/)).toBeNull();
    expect(reportError).not.toHaveBeenCalled();
  });

  it('offers checkout again when the same modal opens for another event', async () => {
    const res = new Response(JSON.stringify({ error: 'Event is already Pro' }), { status: 409 });
    invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(res) });
    const modal = (eventId: string) => (
      <MemoryRouter><UpgradeModal open onClose={() => {}} eventId={eventId} /></MemoryRouter>
    );
    const { rerender } = render(modal('evt-1'));
    fireEvent.click(screen.getByRole('button', { name: /Unlock Pro for this event/ }));
    await screen.findByText(/already on Pro/);
    rerender(modal('evt-2'));
    expect(screen.getByRole('button', { name: /Unlock Pro for this event/ })).not.toBeDisabled();
  });

  it('reports a response with no checkout url', async () => {
    invoke.mockResolvedValue({ data: {}, error: null });
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /Unlock Pro for this event/ }));
    expect(await screen.findByText(/Couldn't open checkout/)).toBeTruthy();
    expect(reportError.mock.calls[0][0].message).toBe('create-checkout returned no url');
  });
});
