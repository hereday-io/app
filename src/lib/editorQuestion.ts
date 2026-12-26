/**
 * "Ask us" in the phone editor. A question is filed in the CRM by the
 * ask_editor_question RPC (supabase/migrations/20261226170000_editor_questions.sql).
 */

import { totalDistanceMiles } from '@/lib/geo';
import { autoMarker } from '@/lib/touchEditor';
import type { EventRoute, RoutePoi } from '@/types/mapEditor';

export const SUPPORT_EMAIL = 'hello@hereday.io';

/** Matches the RPC's limit. */
export const MAX_QUESTION = 2000;

/** Where the organizer was when they asked, so the first reply can be an
 *  answer rather than "how far did you get?". */
export function questionContext(
  { routes, pois, finishedRouteIds, published, doing }:
  { routes: EventRoute[]; pois: RoutePoi[]; finishedRouteIds: Set<string>; published: boolean; doing: string },
): string {
  const drawn = routes.filter((r) => r.waypoints.length >= 2);
  const markers = pois.filter((p) => !autoMarker(p.id)).length;
  const course = drawn.length === 0
    ? 'no course yet'
    : drawn.map((r) => `${totalDistanceMiles(r.routeCoords).toFixed(1)} mi${finishedRouteIds.has(r.id) ? '' : ' (not finished)'}`).join(' + ');
  return [doing, course, `${markers} marker${markers === 1 ? '' : 's'}`, published ? 'live' : 'draft'].join(', ');
}

/** The same question as a ready-written email, for when sending fails. */
export function questionMailto(eventName: string, question: string): string {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Question about ${eventName}`)}&body=${encodeURIComponent(question.trim())}`;
}
