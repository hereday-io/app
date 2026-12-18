// Builds one Resend message for send-event-update.
//
// Kept apart from index.ts so it runs under Node as well as Deno
// (message.test.ts): no Deno globals and no runtime imports.

export interface RenderedMessage {
  to: string;
  html: string;
  text: string;
  /** This recipient's signed unsubscribe token. */
  token: string;
}

export interface MessageContext {
  from: string;
  replyTo: string | null;
  subject: string;
  supabaseUrl: string;
}

/**
 * RFC 8058 one-click: when someone presses the mail app's own Unsubscribe
 * button, it POSTs to this URL and expects that alone to work. So it
 * points at the unsubscribe function, with this person's token in the
 * path. The site's /unsubscribe page only runs in a browser and can't
 * answer a POST; the link in the email body still goes there.
 */
export function oneClickUnsubscribeUrl(supabaseUrl: string, token: string): string {
  return `${supabaseUrl}/functions/v1/unsubscribe/${token}`;
}

export function buildMessage(r: RenderedMessage, ctx: MessageContext) {
  return {
    from: ctx.from,
    to: [r.to],
    reply_to: ctx.replyTo ?? undefined,
    subject: ctx.subject,
    html: r.html,
    text: r.text,
    headers: {
      "List-Unsubscribe": `<${oneClickUnsubscribeUrl(ctx.supabaseUrl, r.token)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
