/**
 * The Hereday email signature reps paste into Gmail once (CRM →
 * Signature). Same mark and colors as the lifecycle emails, built for
 * Gmail's signature editor: one table, inline styles only, one hosted
 * image with alt text, so it still reads right with images off. The
 * image is the transparent app-icon mark, which looks right on a light
 * or a dark (Gmail dark mode) background.
 *
 * Outreach bodies stay plain text on purpose (agents/outreach_plan.md);
 * the signature is where the brand shows.
 */

export interface SignatureInfo {
  name: string;
  /** e.g. "Founder" or "Partnerships". ", Hereday" is added. */
  title: string;
  email: string;
  phone?: string;
}

const BASE = 'https://hereday.io';
const UTM = 'utm_source=email_signature&utm_medium=email';
const SITE = `${BASE}/?${UTM}`;
/** The public sample map the homepage links to. */
const SAMPLE = `${BASE}/event/hereday-sample-5k-10k?${UTM}`;
const LOGO = `${BASE}/email/hereday-mark.png`; // 132×132, shown at 44×44
const NAVY = '#0F2A5C';
const BLUE = '#2563EB';
const ORANGE = '#FA832E';
const MUTED = '#64748B';
const FONT = 'Arial,Helvetica,sans-serif';
export const SAMPLE_LABEL = 'See a live race map';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Digits, spaces and + ( ) - . only, for the tel: link. */
function telHref(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 7 ? `tel:${digits}` : null;
}

export function signatureHtml(info: SignatureInfo): string {
  const name = clean(info.name);
  const title = clean(info.title);
  const email = clean(info.email);
  const phone = clean(info.phone);
  const tel = phone ? telHref(phone) : null;
  const line = `font-family:${FONT};font-size:13px;line-height:19px;`;
  const link = `color:${BLUE};text-decoration:none;`;

  const contact = [
    email ? `<a href="mailto:${esc(email)}" style="${link}">${esc(email)}</a>` : '',
    phone ? (tel ? `<a href="${esc(tel)}" style="${link}">${esc(phone)}</a>` : esc(phone)) : '',
  ].filter(Boolean).join(`<span style="color:${MUTED};">&nbsp;&middot;&nbsp;</span>`);

  return [
    `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">`,
    `<tr>`,
    `<td style="padding:2px 12px 2px 0;vertical-align:middle;border-right:2px solid ${ORANGE};">`,
    `<a href="${esc(SITE)}" style="text-decoration:none;"><img src="${LOGO}" width="44" height="44" alt="Hereday" style="display:block;border:0;width:44px;height:44px;font-family:${FONT};font-size:16px;font-weight:bold;color:${NAVY};"></a>`,
    `</td>`,
    `<td style="padding:2px 0 2px 14px;vertical-align:middle;">`,
    name ? `<div style="${line}font-size:14px;line-height:20px;font-weight:bold;color:${NAVY};">${esc(name)}</div>` : '',
    `<div style="${line}color:${MUTED};">${title ? `${esc(title)}, ` : ''}Hereday</div>`,
    contact ? `<div style="${line}">${contact}</div>` : '',
    `<div style="${line}"><a href="${esc(SITE)}" style="${link}font-weight:bold;">hereday.io</a><span style="color:${MUTED};">&nbsp;&middot;&nbsp;</span><a href="${esc(SAMPLE)}" style="${link}">${SAMPLE_LABEL}</a></div>`,
    `</td>`,
    `</tr>`,
    `</table>`,
  ].join('');
}

/** The same signature for plain-text emails. */
export function signatureText(info: SignatureInfo): string {
  const title = clean(info.title);
  return [
    clean(info.name),
    `${title ? `${title}, ` : ''}Hereday`,
    [clean(info.email), clean(info.phone)].filter(Boolean).join(' · '),
    `hereday.io · ${SAMPLE_LABEL}: ${SAMPLE}`,
  ].filter(Boolean).join('\n');
}
