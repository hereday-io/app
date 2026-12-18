import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Deal, DealDetail } from '@/lib/crm/types';

/**
 * Does the CRM mount, list deals and open one from the URL — for an admin
 * and for a sales rep? The RPCs are faked; the SQL behind them is tested
 * separately against real Postgres.
 */

const state = vi.hoisted(() => ({ role: 'admin' as 'admin' | 'sales' | null }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u-me', email: 'me@hereday.io' }, loading: false, signOut: vi.fn() }),
}));
vi.mock('@/hooks/useStaffRole', () => ({
  useStaffRole: () => ({ role: state.role, loading: false }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const baseDeal = (over: Partial<Deal>): Deal => ({
  id: 'd-1',
  slug: 'glenview-gobbler',
  race_name: 'Glenview Gobbler',
  race_date: '2026-11-26',
  date_verified: true,
  town: 'Glenview',
  tier: 1,
  priority: 1,
  source: 'leads_csv',
  stage: 'sent',
  effective_stage: 'sent',
  stage_changed_at: '2026-10-01T12:00:00Z',
  outcome: null,
  closed_at: null,
  owner_id: 'u-kevin',
  owner_name: 'Kevin',
  claimed_at: '2026-10-01T12:00:00Z',
  claim_open: false,
  claim_expires_at: null,
  is_mine: false,
  can_view_details: false,
  channel: 'email',
  sent_at: '2026-10-01',
  followed_up_at: null,
  next_step_at: '2026-10-08',
  is_due: true,
  is_dnc: false,
  email_opted_out_at: null,
  fit_flags: [],
  map_type: 'image',
  course_map_url: null,
  hereday_link: 'https://hereday.io/event/glenview-gobbler-5k',
  race_url: null,
  results_url: null,
  date_source_url: null,
  has_contact_form: false,
  has_draft: false,
  draft_play: null,
  account_id: null,
  account_name: null,
  org_type: null,
  has_email: true,
  has_phone: false,
  previous_deal_id: null,
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-10-01T12:00:00Z',
  map_built: true,
  map_published: true,
  customer_owns_event: false,
  customer_published: false,
  signed_up_at: null,
  paid_at: null,
  comped: false,
  refunded: false,
  handed_off_at: null,
  last_activity_at: '2026-10-01T12:00:00Z',
  handoff_requested_at: null,
  handoff_pending: false,
  ...over,
});

const deals: Deal[] = [
  baseDeal({}),
  baseDeal({
    id: 'd-2',
    slug: 'pool-race',
    race_name: 'Pool Race',
    stage: 'new',
    effective_stage: 'new',
    owner_id: null,
    owner_name: null,
    claim_open: true,
    is_due: false,
    next_step_at: null,
    map_built: false,
    map_published: false,
    source: 'discovered',
    race_url: 'https://runsignup.com/Race/IL/Glenview/PoolRace',
    results_url: 'https://runsignup.com/Race/Results/1',
    date_source_url: 'https://runsignup.com/Race/IL/Glenview/PoolRace',
    has_contact_form: true,
    hereday_link: null,
    fit_flags: ['has_published_map', 'no_named_contact', 'other'],
    has_draft: true,
    draft_play: 'built',
  }),
  baseDeal({
    id: 'd-3',
    slug: 'paid-race',
    fit_flags: ['has_published_map', 'no_named_contact'],
    race_name: 'Paid Race',
    effective_stage: 'paid',
    owner_id: 'u-me',
    owner_name: 'Me',
    is_mine: true,
    can_view_details: true,
    contact_name: 'Dana',
    contact_email: 'dana@example.org',
    contact_form_url: 'https://paidrace.org/contact',
    has_contact_form: true,
    notes: 'Asked about Pro. Thread: https://example.org/thread/1.',
    paid_at: '2026-10-05T12:00:00Z',
    is_due: false,
  }),
  baseDeal({
    id: 'd-4',
    slug: 'drafted-race',
    race_name: 'Drafted Race',
    race_date: '2027-03-20',
    stage: 'new',
    effective_stage: 'new',
    owner_id: 'u-me',
    owner_name: 'Me',
    is_mine: true,
    can_view_details: true,
    is_due: false,
    next_step_at: null,
    has_draft: true,
    draft_play: 'built',
    hereday_link: null,
  }),
  baseDeal({
    id: 'd-5',
    slug: 'opted-out-race',
    race_name: 'Opted Out Race',
    race_date: '2027-04-10',
    stage: 'new',
    effective_stage: 'new',
    owner_id: 'u-me',
    owner_name: 'Me',
    is_mine: true,
    can_view_details: true,
    contact_email: 'lee@example.org',
    is_due: false,
    next_step_at: null,
    sent_at: null,
    has_draft: true,
    draft_play: 'built',
    gmail_draft_id: 'r-1',
    email_opted_out_at: '2026-12-18T18:00:00Z',
  }),
];

const detailFor = (deal: Deal): DealDetail => ({
  deal,
  account: null,
  contact: {
    id: 'c-1', has_email: true, has_phone: false, do_not_contact: false, dnc_at: null, signed_up_at: null, other_deal_count: 0,
    ...(deal.can_view_details ? { full_name: deal.contact_name ?? null, email: deal.contact_email ?? null, email_source: 'https://example.org' } : {}),
  },
  events: [],
  timeline: [],
  allowed: {
    view_details: deal.can_view_details,
    edit: deal.can_view_details,
    claim: deal.claim_open,
    release: deal.can_view_details,
    assign: state.role === 'admin',
    mark_dnc: deal.can_view_details,
    link_event: deal.can_view_details,
    unlink_event: state.role === 'admin',
    void: state.role === 'admin',
  },
});

vi.mock('@/lib/crm/rpc', async () => {
  const actual = await vi.importActual<typeof import('@/lib/crm/rpc')>('@/lib/crm/rpc');
  return {
    ...actual,
    crmRpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      switch (name) {
        case 'crm_list_deals':
          return deals;
        case 'crm_list_staff':
          return [{ user_id: 'u-kevin', email: 'k@x.io', display_name: 'Kevin', role: 'admin' }];
        case 'crm_list_signups':
          return [{ user_id: 'u-x', email: 'x@y.z', display_name: null, organization_name: null, signed_up_at: '2026-10-01', utm_source: null, first_referrer: null, email_opted_out_at: '2026-12-18T18:00:00Z', events: [], suggestions: [] }];
        case 'crm_get_draft':
          return {
            deal_id: args.p_deal_id, play: 'built', subject: 'Made you a course map for Drafted Race',
            body: 'Hi Lee,\n\n{{opening}}, and I made one:\n\n{{map_link}}\n\n{{rep_name}}\nhereday.io',
            notes: 'Routes: 5K', written_by: 'kevin', written_at: '2026-12-21T15:00:00Z', updated_by: 'kevin', updated_at: '2026-12-21T15:00:00Z',
            rep_name: 'Me', opening: 'I work on Hereday, a mapping tool for race directors', map_link: null,
          };
        case 'crm_get_deal':
          return detailFor(deals.find((d) => d.slug === args.p_slug)!);
        default:
          throw new Error(`unexpected rpc ${name}`);
      }
    }),
  };
});

import AdminCrm from './AdminCrm';

const renderAt = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/crm" element={<AdminCrm />} />
          <Route path="/admin/crm/:slug" element={<AdminCrm />} />
          <Route path="/dashboard" element={<p>dashboard</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('AdminCrm', () => {
  beforeEach(() => {
    state.role = 'admin';
  });

  it('lists open deals for an admin, with the signups count', async () => {
    renderAt('/admin/crm');
    expect(await screen.findByText('Glenview Gobbler')).toBeInTheDocument();
    expect(screen.getByText('Pool Race')).toBeInTheDocument();
    expect(screen.getByText('Paid Race')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Signups/ })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: /Import/ })).toBeInTheDocument();
  });

  it('filters to follow-ups due', async () => {
    renderAt('/admin/crm');
    await screen.findByText('Glenview Gobbler');
    fireEvent.click(screen.getByRole('button', { name: 'Follow-ups due' }));
    expect(screen.getByText('Glenview Gobbler')).toBeInTheDocument();
    expect(screen.queryByText('Pool Race')).not.toBeInTheDocument();
  });

  it('opens the deal named in the URL', async () => {
    renderAt('/admin/crm/pool-race');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Pool Race')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Claim/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/Claim the deal to see them/)).toBeInTheDocument();
  });

  it('lists due follow-ups first, and the In conversation card shows only deals in conversation', async () => {
    renderAt('/admin/crm');
    await screen.findByText('Glenview Gobbler');
    const names = () => screen.getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/admin/crm/')).map((a) => a.textContent);
    expect(names()[0]).toBe('Glenview Gobbler');
    // The stat card, not the filter chip of the same name: the card selects the chip.
    const [card, chip] = screen.getAllByText('In conversation');
    fireEvent.click(card.closest('button')!);
    expect(names()).toEqual(['Glenview Gobbler']);
    expect(chip).toHaveClass('bg-primary');
  });

  it("orders a lead's panel by who to reach, and a customer's by what they've done", async () => {
    const headings = (dialog: HTMLElement) => within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    const lead = renderAt('/admin/crm/pool-race');
    let dialog = await screen.findByRole('dialog');
    expect(headings(dialog)).toEqual(['Contact', 'Draft', 'Details', 'On Hereday']);
    expect(within(dialog).getByText(/Nothing yet: no map built/)).toBeInTheDocument();
    lead.unmount();

    renderAt('/admin/crm/paid-race');
    dialog = await screen.findByRole('dialog');
    expect(headings(dialog).slice(0, 3)).toEqual(['On Hereday', 'Contact', 'Details']);
  });

  it('names only real fit concerns on a row, not flags shown elsewhere', async () => {
    renderAt('/admin/crm');
    await screen.findByText('Pool Race');
    expect(screen.getAllByText('check fit')).toHaveLength(1);
    expect(screen.getByText('check fit')).toHaveAttribute('title', 'Other concern');
    // The Fit concerns view agrees: Paid Race's routine flags don't put it there.
    fireEvent.click(screen.getByRole('button', { name: 'Fit concerns' }));
    expect(screen.getByText('Pool Race')).toBeInTheDocument();
    expect(screen.queryByText('Paid Race')).not.toBeInTheDocument();
  });

  it('shows a claimed lead its draft filled in, and an unclaimed one only that it exists', async () => {
    const own = renderAt('/admin/crm/drafted-race');
    let dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Subject:/)).toBeInTheDocument();
    expect(within(dialog).getByText('Made you a course map for Drafted Race')).toBeInTheDocument();
    const body = within(dialog).getByText(/I work on Hereday, a mapping tool for race directors, and I made one/);
    expect(body.textContent).toContain('[map link: build the map, then Link map]');
    expect(body.textContent).toMatch(/\nMe\nhereday\.io$/);
    expect(body.textContent).not.toContain('{{');
    expect(within(dialog).getByText(/No map linked yet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Open Gmail/ })).toHaveAttribute('href', 'https://mail.google.com/mail/?view=cm&fs=1');
    own.unmount();

    renderAt('/admin/crm/pool-race');
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/built map email is written and waiting. Claim the deal to read it/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Subject:/)).not.toBeInTheDocument();
  });

  it('marks rows with a draft waiting, and filters to them', async () => {
    renderAt('/admin/crm');
    await screen.findByText('Drafted Race');
    expect(screen.getAllByText('draft ready')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Draft ready' }));
    expect(screen.queryByText('Glenview Gobbler')).not.toBeInTheDocument();
    expect(screen.getByText('Pool Race')).toBeInTheDocument();
  });

  it('flags someone who unsubscribed, and offers no way to email them', async () => {
    const list = renderAt('/admin/crm');
    const row = (await screen.findByText('Opted Out Race')).closest('tr')!;
    expect(within(row).getByText('No email')).toBeInTheDocument();
    expect(within(row).queryByText('draft ready')).not.toBeInTheDocument();
    list.unmount();

    renderAt('/admin/crm/opted-out-race');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Unsubscribed from Hereday emails on Dec 18, 2026/)).toHaveTextContent(/Calls are OK\. Delete the draft waiting in Gmail\./);
    expect(within(dialog).queryByRole('heading', { name: 'Draft' })).not.toBeInTheDocument();
    expect(within(dialog).getByText('lee@example.org')).toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: 'lee@example.org' })).not.toBeInTheDocument();
    // Calls stay open, so the deal can still be worked.
    expect(within(dialog).getByRole('button', { name: /Log activity/ })).toBeEnabled();
  });

  it('shows who unsubscribed under Signups', async () => {
    renderAt('/admin/crm');
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /Signups/ }), { button: 0 });
    expect(await screen.findByText(/· unsubscribed/)).toBeInTheDocument();
  });

  it('makes each race name a real link to its deal', async () => {
    renderAt('/admin/crm');
    const link = await screen.findByRole('link', { name: 'Pool Race' });
    expect(link).toHaveAttribute('href', '/admin/crm/pool-race');
    fireEvent.click(link);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Pool Race' })).toBeInTheDocument();
  });

  it('puts the researched links at the top of the deal, one per URL', async () => {
    renderAt('/admin/crm/pool-race');
    const dialog = await screen.findByRole('dialog');
    const nav = within(dialog).getByRole('navigation', { name: 'Links for this deal' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['Race page', "Last year's results"]);
    expect(links[0]).toHaveAttribute('href', 'https://runsignup.com/Race/IL/Glenview/PoolRace');
    expect(links[0]).toHaveAttribute('target', '_blank');
    // Masked until claimed, but the rep is told it exists.
    expect(within(dialog).getByText(/Has an email and a contact form/)).toBeInTheDocument();
  });

  it('offers a web search when no race page is saved, and links URLs in notes', async () => {
    renderAt('/admin/crm/paid-race');
    const dialog = await screen.findByRole('dialog');
    const nav = within(dialog).getByRole('navigation', { name: 'Links for this deal' });
    expect(within(nav).getByRole('link', { name: /Contact form/ })).toHaveAttribute('href', 'https://paidrace.org/contact');
    expect(within(nav).getByRole('link', { name: /Search the web/ }).getAttribute('href')).toMatch(/^https:\/\/www\.google\.com\/search\?q=Paid%20Race/);
    expect(within(dialog).getByRole('link', { name: 'https://example.org/thread/1' })).toHaveAttribute('href', 'https://example.org/thread/1');
    expect(within(dialog).getByRole('link', { name: 'dana@example.org' })).toHaveAttribute('href', 'mailto:dana@example.org');
  });

  it("starts a sales rep on their own deals and hides admin tools", async () => {
    state.role = 'sales';
    renderAt('/admin/crm');
    expect(await screen.findByText('Paid Race')).toBeInTheDocument();
    expect(screen.queryByText('Pool Race')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Signups/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Handoffs' })).not.toBeInTheDocument();
  });

  it("shows a rep someone else's deal without its contact details", async () => {
    state.role = 'sales';
    renderAt('/admin/crm/glenview-gobbler');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Kevin owns this deal/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Log activity/ })).not.toBeInTheDocument();
  });

  it('keeps non-staff out', async () => {
    state.role = null;
    renderAt('/admin/crm');
    expect(await screen.findByText('dashboard')).toBeInTheDocument();
  });
});
