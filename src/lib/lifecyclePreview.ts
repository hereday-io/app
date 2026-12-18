import type { LifecycleSettings } from '@/hooks/useLifecycleEmails';
import {
  type RenderedEmail,
  type TemplateOverrides,
  type VariantId,
  chicagoToday,
  renderLifecycleEmail,
  sampleCandidate,
} from '@/lib/lifecycleTemplates';

/**
 * One version of a lifecycle email rendered with sample data, in the
 * browser, by the same code the edge function sends with. Uses the real
 * sending settings (postal address, feedback form, reply-to) so the
 * preview matches the inbox.
 */
export function renderSample(
  id: VariantId,
  settings: Pick<LifecycleSettings, 'postal_address' | 'feedback_url' | 'reply_to'>,
  templates: TemplateOverrides,
  opts: { noViews?: boolean } = {},
): RenderedEmail {
  const today = chicagoToday();
  const candidate = sampleCandidate(id, 'you@example.com', today);
  if (opts.noViews) candidate.view_count = 0;
  return renderLifecycleEmail(candidate, {
    baseUrl: 'https://hereday.io',
    today,
    unsubscribeUrl: 'https://hereday.io/unsubscribe/preview',
    postalAddress: settings.postal_address,
    feedbackUrl: settings.feedback_url,
    replyTo: settings.reply_to,
    templates,
  });
}
