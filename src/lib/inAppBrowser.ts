import { useMemo, useSyncExternalStore } from 'react';
import { getFirstTouch } from '@/lib/attribution';

/**
 * Meta's apps open links in a browser of their own. Google refuses to sign
 * anyone in there ("Use secure browsers" in its OAuth policies), so on those
 * the sign-up and sign-in pages send people to their real browser for Google.
 * Everything else, email sign-up included, works where they are.
 */
export interface InAppBrowser {
  app: 'Instagram' | 'Facebook' | 'Messenger' | 'Threads';
  os: 'ios' | 'android';
}

export function detectInAppBrowser(userAgent: string): InAppBrowser | null {
  const os = /iPhone|iPad|iPod|FBIOS|ForiOS/.test(userAgent) ? 'ios'
    : /Android/.test(userAgent) ? 'android' : null;
  if (!os) return null;
  if (/\bBarcelona\b/.test(userAgent)) return { app: 'Threads', os };
  if (/\bInstagram\b/.test(userAgent)) return { app: 'Instagram', os };
  if (/FBAN\/Messenger|FB_IAB\/(MESSENGER|Orca)/.test(userAgent)) return { app: 'Messenger', os };
  if (/FBAN|FBAV|FB_IAB/.test(userAgent)) return { app: 'Facebook', os };
  return null;
}

const never = () => () => {};

/** Null on the first render of a prerendered page, so hydration matches. */
export function useInAppBrowser(): InAppBrowser | null {
  const userAgent = useSyncExternalStore(never, () => navigator.userAgent, () => '');
  return useMemo(() => detectInAppBrowser(userAgent), [userAgent]);
}

/**
 * The address that hands an https page from the app to the phone's browser.
 * None of these is documented by Meta or Apple and any of them can stop
 * working, so never rely on one without showing the way by hand as well.
 */
export function openOutsideHref({ app, os }: InAppBrowser, url: string): string {
  const bare = url.replace(/^https?:\/\//, '');
  // The fallback loads in the app itself, where the page then shows the way by hand.
  if (os === 'android') return `intent://${bare}#Intent;scheme=https;S.browser_fallback_url=${encodeURIComponent(url)};end`;
  if (app === 'Instagram') return `instagram://extbrowser/?url=${encodeURIComponent(url)}`;
  if (app === 'Threads') return `barcelona://extbrowser/?url=${encodeURIComponent(url)}`;
  return `x-safari-https://${bare}`;
}

/** Set on the page we hand over: carry on to Google without a second tap. */
export const CONTINUE_PARAM = 'continue';

/**
 * This page, ready to carry on with Google in another browser. What brought
 * them here is remembered per browser, so the campaign has to travel along
 * or a sign-up from an ad would count as coming from nowhere.
 */
export function continueWithGoogleUrl({ app }: InAppBrowser): string {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set(CONTINUE_PARAM, 'google');
  const touch = getFirstTouch();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref'] as const) {
    const value = touch?.[key];
    if (value) url.searchParams.set(key, value);
  }
  if (!touch?.utm_source && !touch?.ref) url.searchParams.set('ref', app.toLowerCase());
  return url.toString();
}

/** Copies text, including where a webview withholds the clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.appendChild(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
    }
  }
}
