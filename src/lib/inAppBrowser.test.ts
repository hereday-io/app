import { beforeEach, describe, expect, it, vi } from 'vitest';
import { continueWithGoogleUrl, detectInAppBrowser, openOutsideHref } from './inAppBrowser';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP4A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0.0.0 Mobile Safari/537.36';

describe('detectInAppBrowser', () => {
  it.each([
    [`${IOS} Mobile/22G86 Instagram 390.0.0.28.85 (iPhone15,2; iOS 18_6; en_US; en; scale=3.00; 1179x2556)`, 'Instagram', 'ios'],
    [`${ANDROID} Instagram 390.0.0.43.81 Android (35/15; 420dpi; 1080x2400; Google/google; Pixel 8)`, 'Instagram', 'android'],
    [`${IOS} Mobile/22G86 [FBAN/FBIOS;FBAV/520.0.0.38.101;FBDV/iPhone15,2;FBMD/iPhone]`, 'Facebook', 'ios'],
    [`${ANDROID} [FB_IAB/FB4A;FBAV/520.0.0.43.80;]`, 'Facebook', 'android'],
    [`${IOS} Mobile/22G86 [FBAN/MessengerForiOS;FBAV/520.0.0.38.101;FBDV/iPhone15,2]`, 'Messenger', 'ios'],
    [`${ANDROID} [FB_IAB/MESSENGER;FBAV/520.0.0.43.80;]`, 'Messenger', 'android'],
    [`${IOS} Mobile/22G86 Barcelona 390.0.0.28.85 (iPhone15,2; iOS 18_6)`, 'Threads', 'ios'],
  ])('knows %s', (userAgent, app, os) => {
    expect(detectInAppBrowser(userAgent)).toEqual({ app, os });
  });

  it.each([
    `${IOS} Version/18.6 Mobile/15E148 Safari/604.1`,
    `${IOS} CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1`,
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    '',
  ])('leaves %s alone', (userAgent) => {
    expect(detectInAppBrowser(userAgent)).toBeNull();
  });
});

describe('openOutsideHref', () => {
  const url = 'https://hereday.io/signup?continue=google&utm_source=ig';
  it.each([
    ['Instagram', 'ios', 'instagram://extbrowser/?url=https%3A%2F%2Fhereday.io%2Fsignup%3Fcontinue%3Dgoogle%26utm_source%3Dig'],
    ['Threads', 'ios', 'barcelona://extbrowser/?url=https%3A%2F%2Fhereday.io%2Fsignup%3Fcontinue%3Dgoogle%26utm_source%3Dig'],
    ['Facebook', 'ios', 'x-safari-https://hereday.io/signup?continue=google&utm_source=ig'],
    ['Messenger', 'ios', 'x-safari-https://hereday.io/signup?continue=google&utm_source=ig'],
    ['Instagram', 'android', 'intent://hereday.io/signup?continue=google&utm_source=ig#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Fhereday.io%2Fsignup%3Fcontinue%3Dgoogle%26utm_source%3Dig;end'],
    ['Facebook', 'android', 'intent://hereday.io/signup?continue=google&utm_source=ig#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Fhereday.io%2Fsignup%3Fcontinue%3Dgoogle%26utm_source%3Dig;end'],
  ] as const)('%s on %s', (app, os, href) => {
    expect(openOutsideHref({ app, os }, url)).toBe(href);
  });
});

describe('continueWithGoogleUrl', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/signup?fbclid=abc');
  });
  const params = () => Object.fromEntries(new URL(continueWithGoogleUrl({ app: 'Instagram', os: 'ios' })).searchParams);

  it('takes the ad along to the other browser', () => {
    localStorage.setItem('hd_first_touch', JSON.stringify({ utm_source: 'ig', utm_campaign: 'spring 5k', ref: null }));
    expect(params()).toEqual({ continue: 'google', utm_source: 'ig', utm_campaign: 'spring 5k' });
  });

  it('still says which app when nothing else is known', () => {
    expect(params()).toEqual({ continue: 'google', ref: 'instagram' });
  });
});
