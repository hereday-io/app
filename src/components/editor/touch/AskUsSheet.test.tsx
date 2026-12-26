import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AskUsSheet from './AskUsSheet';

const { invoke, logEvent } = vi.hoisted(() => ({ invoke: vi.fn(), logEvent: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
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
  invoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  logEvent.mockReset();
});

describe('AskUsSheet', () => {
  it('sends the question with where they were, and says where the answer goes', async () => {
    show();
    type('  How do I show two laps?  ');
    send();
    expect(await screen.findByText("We've got your question")).toBeInTheDocument();
    expect(screen.getByText('director@example.org')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('editor-question', {
      body: {
        eventId: 'evt-1',
        question: 'How do I show two laps?',
        context: 'drawing the course, 1.2 mi (not finished), 0 markers, draft',
      },
    });
  });

  it('asks for a question before sending', () => {
    show();
    send();
    expect(screen.getByRole('alert')).toHaveTextContent('Type your question first.');
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    ['the email could not be sent', () => invoke.mockResolvedValue({ data: null, error: new Error('Edge Function returned a non-2xx status code') })],
    ['the phone is offline', () => invoke.mockRejectedValue(new TypeError('Failed to fetch'))],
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
