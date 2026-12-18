// Runs under Node via vitest (npm test).

import { describe, expect, it } from "vitest";
import { buildMessage } from "./message.ts";

const ctx = {
  from: "Hereday <noreply@hereday.io>",
  replyTo: "organizer@example.com",
  subject: "Parking has moved",
  supabaseUrl: "https://project.supabase.co",
};
const recipient = (to: string, token: string) => ({ to, token, html: "<p>Hi</p>", text: "Hi" });

describe("buildMessage", () => {
  it("gives each recipient a one-click unsubscribe URL with their own token", () => {
    const a = buildMessage(recipient("a@example.com", "v1.aaa.sig"), ctx);
    const b = buildMessage(recipient("b@example.com", "v1.bbb.sig"), ctx);
    expect(a.headers["List-Unsubscribe"]).toBe("<https://project.supabase.co/functions/v1/unsubscribe/v1.aaa.sig>");
    expect(b.headers["List-Unsubscribe"]).toBe("<https://project.supabase.co/functions/v1/unsubscribe/v1.bbb.sig>");
    expect(a.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("addresses one person and replies to the organizer", () => {
    const m = buildMessage(recipient("a@example.com", "t"), ctx);
    expect(m.to).toEqual(["a@example.com"]);
    expect(m.reply_to).toBe("organizer@example.com");
    expect(buildMessage(recipient("a@example.com", "t"), { ...ctx, replyTo: null }).reply_to).toBeUndefined();
  });
});
