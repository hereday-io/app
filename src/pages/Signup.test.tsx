import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import Signup from './Signup';

const { signUp, toast } = vi.hoisted(() => ({ signUp: vi.fn(), toast: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { signUp } } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/analytics', () => ({ logEvent: vi.fn() }));

const Where = () => { const { pathname, search } = useLocation(); return <p data-testid="where">{pathname + search}</p>; };
const submit = () => {
  render(<MemoryRouter initialEntries={['/signup']}><Signup /><Where /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alex Garcia' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alex@example.org' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Lakeside-2027' } });
  fireEvent.click(screen.getByRole('button', { name: /Create account/ }));
};
const user = { identities: [{ id: '1' }] };

beforeEach(() => { signUp.mockReset(); toast.mockReset(); });

it('goes straight to the first event and promises no email', async () => {
  signUp.mockResolvedValue({ data: { user, session: {} }, error: null });
  submit();
  expect(screen.queryByText(/confirmation email/i)).toBeNull();
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/dashboard?new=1'));
  expect(toast).not.toHaveBeenCalled();
});

it('asks to confirm only when there really is an email to open', async () => {
  signUp.mockResolvedValue({ data: { user, session: null }, error: null });
  submit();
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Confirm your email' })));
});
