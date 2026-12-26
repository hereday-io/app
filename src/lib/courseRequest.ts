/**
 * "Send us your course": what a phone visitor sends when they can't use
 * the route editor. The request is filed by the request_course_build RPC
 * (supabase/migrations/20261226120000_course_requests.sql).
 */

export const SUPPORT_EMAIL = 'hello@hereday.io';

/** Matches the RPC's limit. */
export const MAX_NOTES = 2000;

/**
 * The web address in whatever was typed or pasted, or null if there isn't
 * one. Share buttons on phones paste a sentence with the link inside it
 * ("Check out my route https://strava.app.link/abc"), and people type
 * addresses without the https://.
 */
export function parseCourseLink(input: string): string | null {
  const text = input.trim();
  const candidate = text.match(/https?:\/\/\S+/i)?.[0] ?? (/\s/.test(text) ? null : `https://${text}`);
  if (!text || !candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    // "https://tbd" parses, but it isn't a site; neither is "me@example.com".
    if (!/\.[a-z0-9-]{2,}$/i.test(url.hostname) || url.username) return null;
    return url.href.length <= 2000 ? url.href : null;
  } catch {
    return null;
  }
}

/** Opens a ready-written email, for a PDF or photo, or when sending fails. */
export function courseMailto(eventName: string, link = '', notes = ''): string {
  const body = [
    `Please build the map for ${eventName}.`,
    link.trim() && `Course: ${link.trim()}`,
    notes.trim(),
    'I have attached the course if it is a PDF or a photo.',
  ].filter(Boolean).join('\n\n');
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Course for ${eventName}`)}&body=${encodeURIComponent(body)}`;
}

// ── Remember a sent request ───────────────────────────────────────────
// So reopening the editor on the same phone says "we've got it" instead of
// asking again. A week covers the 2 business days with room to spare.

const SENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const sentKey = (eventId: string) => `hereday:courseRequest:${eventId}`;

export function markCourseSent(eventId: string): void {
  try {
    localStorage.setItem(sentKey(eventId), String(Date.now()));
  } catch {
    // Private mode or a full store: they just see the form again.
  }
}

export function wasCourseSent(eventId: string): boolean {
  try {
    const at = Number(localStorage.getItem(sentKey(eventId)));
    return at > 0 && Date.now() - at < SENT_TTL_MS;
  } catch {
    return false;
  }
}
