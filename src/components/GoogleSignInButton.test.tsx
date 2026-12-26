import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GoogleSignInButton from './GoogleSignInButton';

const { signInWithOAuth, getSession } = vi.hoisted(() => ({ signInWithOAuth: vi.fn(), getSession: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { signInWithOAuth, getSession } } }));
vi.mock('@/lib/analytics', () => ({ logEvent: vi.fn() }));

const INSTAGRAM = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22G86 Instagram 390.0.0.28.85 (iPhone15,2; iOS 18_6)';
const FACEBOOK = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22G86 [FBAN/FBIOS;FBAV/520.0;FBDV/iPhone15,2]';
const as = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);

const Where = () => { const { pathname, search } = useLocation(); return <p data-testid="where">{pathname + search}</p>; };
const open = (at: string, onStart?: () => void) =>
  render(<MemoryRouter initialEntries={[at]}><GoogleSignInButton onStart={onStart} /><Where /></MemoryRouter>);

beforeEach(() => {
  signInWithOAuth.mockReset().mockResolvedValue({ error: null });
  getSession.mockReset().mockResolvedValue({ data: { session: null } });
});
afterEach(() => { window.history.replaceState(null, '', '/'); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('in an ordinary browser', () => {
  it('goes to Google on a tap, and not before', async () => {
    open('/signup');
    expect(signInWithOAuth).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalledOnce());
  });

  it('carries on when an app handed the page over, once', async () => {
    const onStart = vi.fn();
    open('/signup?continue=google&utm_source=ig', onStart);
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalledOnce());
    expect(onStart).toHaveBeenCalledOnce();
    expect(screen.getByTestId('where')).toHaveTextContent('/signup?utm_source=ig');
  });

  it('skips Google when they are signed in here already', async () => {
    getSession.mockResolvedValue({ data: { session: { user: {} } } });
    open('/signup?continue=google');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/dashboard'));
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
});

describe("in an app's own browser", () => {
  it('hands over to the real browser and never starts Google', async () => {
    as(INSTAGRAM);
    open('/signup?continue=google');
    const link = screen.getByRole('link', { name: 'Continue with Google' });
    expect(link.getAttribute('href')).toMatch(/^instagram:\/\/extbrowser\/\?url=http/);
    expect(screen.getByText(/doesn't allow sign in inside Instagram/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(getSession).not.toHaveBeenCalled();
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });

  it('shows the way by hand at once when the handover came back to the app', () => {
    as(INSTAGRAM);
    window.history.replaceState(null, '', '/signup?continue=google');
    open('/signup?continue=google');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
  });

  it('shows the way by hand when nothing opens', async () => {
    vi.useFakeTimers();
    as(FACEBOOK);
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    open('/signup');
    fireEvent.click(screen.getByRole('link', { name: 'Continue with Google' }));
    expect(openWindow).toHaveBeenCalledWith(expect.stringMatching(/^x-safari-http/), '_blank');
    expect(screen.queryByText("Browser didn't open?")).toBeNull();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.getByText("Browser didn't open?")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
  });
});
