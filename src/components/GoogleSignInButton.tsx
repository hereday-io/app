import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { userFacingError } from '@/lib/userFacingError';
import { logEvent } from '@/lib/analytics';
import { attributionProperties } from '@/lib/attribution';
import {
  CONTINUE_PARAM, continueWithGoogleUrl, copyText, detectInAppBrowser, openOutsideHref, useInAppBrowser,
  type InAppBrowser,
} from '@/lib/inAppBrowser';

const BUTTON =
  'w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-white text-foreground text-[13.5px] font-medium hover:bg-[hsl(210_20%_99%)] transition-colors disabled:opacity-60 disabled:cursor-not-allowed';

const GoogleLogo = () => (
  <svg width="16" height="16" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <g fill="none" fillRule="evenodd">
      <path d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
      <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
      <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
      <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
    </g>
  </svg>
);

/** How long the phone's browser gets to open before we show the way by hand. */
const HANDOFF_MS = 1200;

/** Google won't sign anyone in inside these apps, so this opens the page in
 *  the phone's own browser, which carries on to Google by itself. */
const OpenOutside = ({ browser }: { browser: InAppBrowser }) => {
  // Already on the page we hand over, but still in the app: that didn't work.
  const [stuck, setStuck] = useState(() => new URLSearchParams(window.location.search).get(CONTINUE_PARAM) === 'google');
  const [copied, setCopied] = useState(false);
  const url = continueWithGoogleUrl(browser);
  const href = openOutsideHref(browser, url);

  const handleOpen = (e: React.MouseEvent) => {
    logEvent('signup_google_clicked', null, { in_app: browser.app, ...attributionProperties() });
    // The app's own menu opens whatever address it's on: make it this one.
    window.history.replaceState(window.history.state, '', url);
    setTimeout(() => setStuck(true), HANDOFF_MS);
    // Facebook and Messenger on iPhone follow this address only from a new window.
    if (href.startsWith('x-safari-')) {
      e.preventDefault();
      window.open(href, '_blank');
    }
  };

  return (
    <div className="space-y-3">
      <a href={href} onClick={handleOpen} className={BUTTON}>
        <GoogleLogo />
        Continue with Google
        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      </a>
      <p className="text-[12.5px] text-muted-foreground leading-[1.5]">
        Google doesn't allow sign in inside {browser.app}, so this opens your browser. An email and password
        work right here.
      </p>
      <div role="status">
        {stuck && (
          <div className="rounded-lg border border-border bg-secondary/50 px-4 py-3 text-[13px] leading-[1.5] text-foreground">
            <p className="font-semibold">Browser didn't open?</p>
            <p className="mt-1">
              Tap the <b className="font-semibold">⋯</b> in the corner of this window and choose the option that opens your
              browser, like "Open in external browser". Or copy the link and paste it there.
            </p>
            <button
              type="button"
              onClick={async () => setCopied(await copyText(url))}
              className="mt-2 h-11 w-full rounded-lg border border-border bg-white text-[13.5px] font-medium"
            >
              {copied ? 'Link copied' : 'Copy link'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

/** `onStart` runs just before the trip to Google. */
const GoogleSignInButton = ({ onStart }: { onStart?: () => void }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inApp = useInAppBrowser();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const handleGoogleSignIn = async (from?: { resumed: true }) => {
    setError(null);
    setLoading(true);
    onStart?.();
    logEvent('signup_google_clicked', null, { ...from, ...attributionProperties() });
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/dashboard`,
      },
    });
    if (oauthError) {
      setError(userFacingError(oauthError, { action: 'continue with Google', flow: 'oauth' }).description);
      setLoading(false);
    }
    // On success, browser redirects — no need to setLoading(false)
  };

  // They tapped Google inside an app and this browser opened for it: carry
  // on. The param goes first, so Back from Google doesn't send them again.
  // Reads the browser directly, as `inApp` is still null while hydrating.
  const resumed = useRef(false);
  useEffect(() => {
    if (searchParams.get(CONTINUE_PARAM) !== 'google') return;
    if (resumed.current || detectInAppBrowser(navigator.userAgent)) return;
    resumed.current = true;
    const next = new URLSearchParams(searchParams);
    next.delete(CONTINUE_PARAM);
    setSearchParams(next, { replace: true });
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) { await handleGoogleSignIn({ resumed: true }); return; }
      onStart?.();
      navigate('/dashboard', { replace: true });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  if (inApp) return <OpenOutside browser={inApp} />;

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void handleGoogleSignIn()} disabled={loading} className={BUTTON}>
        <GoogleLogo />
        {loading ? 'Redirecting…' : 'Continue with Google'}
      </button>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

export default GoogleSignInButton;
