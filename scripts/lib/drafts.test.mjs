import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDraft } from './drafts.mjs';

const good = {
  slug: 'frosty-five-2027',
  play: 'built',
  subject: 'Made you a course map for Frosty Five',
  body: 'Hi Lee,\n\n{{opening}}, and I made one for the Frosty Five:\n\n{{map_link}}\n\n{{rep_name}}\nhereday.io',
};

test('a well-formed draft passes', () => {
  assert.deepEqual(validateDraft(good), []);
  assert.deepEqual(validateDraft({ ...good, play: 'offer', body: 'Hi Lee,\n\n{{opening}}.\n\n{{rep_name}}' }), []);
});

test('catches the campaign rules', () => {
  const has = (row, text) => assert.ok(validateDraft(row).some((e) => e.includes(text)), `${text}: ${validateDraft(row)}`);
  has({ ...good, body: good.body.replace(',', ' \u2014') }, 'dash');
  has({ ...good, subject: 'Map \u2013 free' }, 'dash');
  has({ ...good, play: 'rebuilt', body: 'Hi,\n{{opening}}\n{{rep_name}}' }, '{{map_link}}');
  has({ ...good, body: good.body.replace('{{rep_name}}', 'Kevin') }, '{{rep_name}}');
  has({ ...good, body: good.body.replace('{{opening}}', 'I built a tool') }, '{{opening}}');
  has({ ...good, body: `${good.body}\n{{director}}` }, 'unknown token');
  has({ ...good, body: `${good.body}\n{Opening line}` }, 'placeholder');
  has({ ...good, play: 'sent' }, 'play must be');
  has({ ...good, slug: '' }, 'slug');
});
