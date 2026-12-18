import { describe, expect, it } from 'vitest';
import { signatureHtml, signatureText } from './emailSignature';

const rep = { name: 'Pat Rivera', title: 'Partnerships', email: 'pat@hereday.io', phone: '(512) 555-0100' };

describe('email signature', () => {
  it('has the logo, name, title, contact and site link', () => {
    const html = signatureHtml(rep);
    expect(html).toContain('src="https://hereday.io/email/hereday-logo.png"');
    expect(html).toContain('alt="Hereday"');
    expect(html).toContain('Pat Rivera');
    expect(html).toContain('Partnerships, Hereday');
    expect(html).toContain('href="mailto:pat@hereday.io"');
    expect(html).toContain('href="tel:5125550100"');
    expect(html).toContain('utm_source=email_signature');
    expect(html).toContain('href="https://hereday.io/event/hereday-sample-5k-10k?utm_source=email_signature&amp;utm_medium=email"');
  });

  it('uses inline styles only, for Gmail', () => {
    const html = signatureHtml(rep);
    expect(html).not.toMatch(/<style|class=/);
    expect([...html.matchAll(/<img /g)]).toHaveLength(1);
  });

  it('leaves out what is blank', () => {
    const html = signatureHtml({ name: 'Sam', title: '', email: 'sam@hereday.io' });
    expect(html).not.toContain('tel:');
    expect(html).toContain('>Hereday</div>');
    expect(signatureText({ name: 'Sam', title: '', email: 'sam@hereday.io' })).toBe(
      'Sam\nHereday\nsam@hereday.io\nhereday.io · See a live race map: https://hereday.io/event/hereday-sample-5k-10k?utm_source=email_signature&utm_medium=email',
    );
  });

  it('escapes what was typed', () => {
    const html = signatureHtml({ ...rep, name: '<b>Pat</b>', email: '"><script>x</script>' });
    expect(html).not.toContain('<b>Pat</b>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;b&gt;Pat&lt;/b&gt;');
  });

  it('only links a phone number that looks like one', () => {
    expect(signatureHtml({ ...rep, phone: 'ask me' })).not.toContain('tel:');
  });
});
