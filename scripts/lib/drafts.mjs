/**
 * Outreach drafts as /lead-drafts writes them and `crm.mjs save-drafts`
 * stores them (crm_save_draft). The server enforces the same rules; this
 * checks a whole file first so one run reports every problem at once.
 *
 * Tokens, filled per reader in the deal panel:
 *   {{opening}}   the rep's opening line
 *   {{rep_name}}  the rep's first name
 *   {{map_link}}  the deal's Hereday map, once linked
 */

export const PLAYS = ['built', 'rebuilt', 'offer'];
export const TOKENS = ['{{opening}}', '{{rep_name}}', '{{map_link}}'];

const DASH = /[\u2013\u2014]/;

/** Problems with one draft row, as sentences. Empty when it's fine. */
export function validateDraft(row) {
  const errors = [];
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const slug = text(row?.slug);
  const play = text(row?.play);
  const subject = text(row?.subject);
  const body = text(row?.body);
  const notes = text(row?.notes);

  if (!slug) errors.push('slug is missing.');
  if (!PLAYS.includes(play)) errors.push(`play must be one of ${PLAYS.join(', ')}.`);
  if (!subject) errors.push('subject is missing.');
  if (!body) errors.push('body is missing.');
  if (subject.length > 200) errors.push('subject is over 200 characters.');
  if (body.length > 8000 || notes.length > 8000) errors.push('body and notes are 8000 characters at most.');
  if (DASH.test(subject) || DASH.test(body)) errors.push('an em or en dash in the subject or body. Use a full stop, a comma or a colon.');
  if ((play === 'built' || play === 'rebuilt') && !body.includes('{{map_link}}')) {
    errors.push(`a ${play} draft needs {{map_link}} where the map goes.`);
  }
  if (body && !body.includes('{{rep_name}}')) errors.push('sign it with {{rep_name}}, not a name: whoever claims it sends it.');
  if (body && !body.includes('{{opening}}')) errors.push("open with {{opening}}: it's true for whoever sends it.");
  const stray = [...`${subject}\n${body}`.matchAll(/\{\{[^}]*\}\}/g)].map((m) => m[0]).filter((t) => !TOKENS.includes(t));
  if (stray.length) errors.push(`unknown token ${[...new Set(stray)].join(', ')}. Only ${TOKENS.join(', ')}.`);
  if (/\[[A-Z][A-Z ]+\]|\{[A-Z][A-Za-z ]+\}/.test(body)) errors.push('a template placeholder is left in the body.');
  return errors;
}
