import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AskUsSheet from './AskUsSheet';

const { rpc, logEvent } = vi.hoisted(() => ({ rpc: vi.fn(), logEvent: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/lib/analytics', () => ({ logEvent }));

const show = () => render(
  <AskUsSheet
    open
    onClose={() => {}}
    eventId="evt-1"
    eventName="Spring Fling 5K"
    userEmail="director@example.org"
    context="drawing the course, 1.2 mi (not finished), 0 markers, draft"
  />,
);
const type = (value: string) => fireEvent.change(screen.getByLabelText(/your question/i), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send' }));

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  logEvent.mockReset();
});

describe('AskUsSheet', () => {
  it('sends the question with where they were, and says where the answer goes', async () => {
    show();
    type('  How do I show two laps?  ');
    send();
    expect(await screen.findByText("We've got your question")).toBeInTheDocument();
    expect(screen.getByText('director@example.org')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('ask_editor_question', {
      p_event_id: 'evt-1',
      p_question: 'How do I show two laps?',
      p_context: 'drawing the course, 1.2 mi (not finished), 0 markers, draft',
    });
  });

  it('asks for a question before sending', () => {
    show();
    send();
    expect(screen.getByRole('alert')).toHaveTextContent('Type your question first.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['the database has no such function yet', () => rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'nope' } })],
    ['the phone is offline', () => rpc.mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('keeps the words and offers email when %s', async (_, arrange) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    arrange();
    show();
    type('How do I show two laps?');
    send();
    const link = await screen.findByRole('link', { name: /email it to hello@hereday\.io/i });
    expect(decodeURIComponent(link.getAttribute('href') ?? '')).toBe(
      'mailto:hello@hereday.io?subject=Question about Spring Fling 5K&body=How do I show two laps?',
    );
    expect(screen.getByLabelText(/your question/i)).toHaveValue('How do I show two laps?');
  });
});
