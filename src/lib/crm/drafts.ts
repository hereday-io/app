import type { DealDraft, DraftPlay } from './types.ts';

export const PLAY_LABELS: Record<DraftPlay, string> = {
  built: 'Built map',
  rebuilt: 'Rebuilt map',
  offer: 'Pro offer',
};

export const PLAY_HINTS: Record<DraftPlay, string> = {
  built: 'They have no public map. Build one from their route, link it, then send.',
  rebuilt: 'They publish a map. Rebuild it as an interactive one, link it, then send.',
  offer: 'Nothing public shows the route. Ready to send as it is.',
};

export type MissingPart = 'name' | 'opening' | 'map';

/** What a token shows while it can't be filled, so it can't be sent by accident. */
const MARKERS: Record<MissingPart, string> = {
  name: '[your name]',
  opening: '[your opening line]',
  map: '[map link: build the map, then Link map]',
};

/**
 * The draft as the deal's owner would send it: their name, their opening
 * line and the linked map in place of the tokens. Anything that can't be
 * filled yet stays visible as a bracketed marker and is listed in
 * `missing`.
 */
export function fillDraft(draft: Pick<DealDraft, 'subject' | 'body' | 'rep_name' | 'opening' | 'map_link'>) {
  const missing = new Set<MissingPart>();
  const fill = (text: string) =>
    text
      .replace(/\{\{rep_name\}\}/g, () => draft.rep_name ?? (missing.add('name'), MARKERS.name))
      .replace(/\{\{opening\}\}/g, () => draft.opening ?? (missing.add('opening'), MARKERS.opening))
      .replace(/\{\{map_link\}\}/g, () => draft.map_link ?? (missing.add('map'), MARKERS.map));
  const subject = fill(draft.subject);
  const body = fill(draft.body);
  return { subject, body, missing: [...missing] };
}
