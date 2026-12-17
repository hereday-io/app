import { describe, expect, it } from 'vitest';
import { fillDraft } from './drafts';

const draft = {
  subject: 'Made you a course map for Frosty Five',
  body: 'Hi Lee,\n\n{{opening}}, and I made one:\n\n{{map_link}}\n\n{{rep_name}}\nhereday.io',
  rep_name: 'Pat',
  opening: 'I work on Hereday, a mapping tool for race directors',
  map_link: 'https://hereday.io/e/frosty-five',
};

describe('fillDraft', () => {
  it("fills the owner's name, opening line and map", () => {
    const f = fillDraft(draft);
    expect(f.body).toBe(
      'Hi Lee,\n\nI work on Hereday, a mapping tool for race directors, and I made one:\n\nhttps://hereday.io/e/frosty-five\n\nPat\nhereday.io',
    );
    expect(f.missing).toEqual([]);
  });

  it('leaves a visible marker for what is not there yet', () => {
    const f = fillDraft({ ...draft, map_link: null, rep_name: null, opening: null });
    expect(f.body).toContain('[map link: build the map, then Link map]');
    expect(f.body).toContain('[your name]');
    expect(f.body).not.toContain('{{');
    expect(f.missing.sort()).toEqual(['map', 'name', 'opening']);
  });
});
