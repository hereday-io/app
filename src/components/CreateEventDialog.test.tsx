import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { insertMock } = vi.hoisted(() => ({ insertMock: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      insert: (row: unknown) => {
        insertMock(row);
        return { select: () => ({ single: () => Promise.resolve({ data: { id: 'e1' }, error: null }) }) };
      },
    }),
  },
}));
vi.mock('@/hooks/useMapboxToken', () => ({ useMapboxToken: () => ({ token: '' }) }));

import CreateEventDialog from './CreateEventDialog';

const desktopWidth = window.innerWidth;
const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
const show = () => {
  const onCreated = vi.fn();
  render(<CreateEventDialog open onOpenChange={vi.fn()} userId="u1" onCreated={onCreated} />);
  return onCreated;
};

beforeEach(() => insertMock.mockClear());
afterEach(() => { cleanup(); setWidth(desktopWidth); });

describe('CreateEventDialog', () => {
  it('leaves the keyboard down on a phone until a field is tapped', () => {
    setWidth(390);
    show();
    expect(document.activeElement?.tagName).not.toBe('INPUT');
  });

  it("does not create the event from the phone keyboard's Done key", () => {
    setWidth(390);
    show();
    const name = screen.getByLabelText(/event name/i);
    fireEvent.change(name, { target: { value: 'Spring Fling 5K' } });
    // False means the key's default, submitting the form, was stopped.
    expect(fireEvent.keyDown(name, { key: 'Enter' })).toBe(false);
  });

  it('saves the date and time picked on a phone, and shows them', async () => {
    setWidth(390);
    const onCreated = show();
    fireEvent.change(screen.getByLabelText(/event name/i), { target: { value: 'Spring Fling 5K' } });
    fireEvent.change(screen.getByLabelText('Event date'), { target: { value: '2027-04-10' } });
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '07:30' } });
    expect(screen.getByText('Apr 10, 2027')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create Event' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('e1', null));
    expect(insertMock).toHaveBeenCalledWith(expect.objectContaining({ event_date: '2027-04-10', start_time: '07:30' }));
  });

  it('keeps the centered window with Cancel on a computer', () => {
    show();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.getByLabelText(/event name/i)).toHaveFocus();
  });
});
