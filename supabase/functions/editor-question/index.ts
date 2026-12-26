// "Ask us" in the phone editor: emails an organizer's question to
// hello@hereday.io, with Reply-To set to the organizer.
//
// POST body: { eventId, question (<= 2,000 characters), context? }
// Returns: { ok: true }. Any error, and the app offers the same words as a
// ready-written email instead.
//
// Guardrails:
//   - Signed in, and only about an event the caller owns.
//   - The recipient is fixed in message.ts; nothing in the request changes
//     it. Reply-To is the address on the caller's account.
//   - 20 questions a day per person, counted from product_events. The row
//     holds no part of the question. Clients can add rows for themselves
//     but never delete one, so nobody can lower their own count.
//
// Secrets: RESEND_API_KEY, and EMAIL_FROM_ADDRESS if set (both shared with
// send-event-update).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getServiceClient } from "../_shared/db.ts";
import { corsHeaders, handler, json } from "../_shared/http.ts";
import { reportError } from "../_shared/report.ts";
import { buildQuestionEmail, readQuestion } from "./message.ts";

const FN = "editor-question";
const DAILY_LIMIT = 20;
const RECEIVED = "editor_question_received";
const FROM_ADDRESS = Deno.env.get("EMAIL_FROM_ADDRESS") ?? "Hereday <noreply@hereday.io>";
const PUBLIC_BASE_URL = Deno.env.get("PUBLIC_BASE_URL") ?? "https://hereday.io";

Deno.serve(handler(FN, async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, req);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Sign in first." }, 401, req);
  const caller = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user } } = await caller.auth.getUser();
  if (!user?.email) return json({ error: "Sign in first." }, 401, req);

  const q = readQuestion(await req.json().catch(() => null));
  if ("error" in q) return json({ error: q.error }, 400, req);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("RESEND_API_KEY not configured");

  const service = getServiceClient();
  // The same answer for "no such event" and "not yours".
  const { data: event, error: eventErr } = await service
    .from("events")
    .select("name, event_date, city, status, slug")
    .eq("id", q.eventId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (eventErr) throw eventErr;
  if (!event) return json({ error: "Event not found" }, 404, req);

  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count, error: countErr } = await service
    .from("product_events")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("event_type", RECEIVED)
    .gte("created_at", dayAgo);
  if (countErr) throw countErr;
  if ((count ?? 0) >= DAILY_LIMIT) {
    return json({ error: "Too many questions today.", code: "rate_limited" }, 429, req);
  }
  // Counted before sending, so a burst of requests can't slip past.
  const { error: logErr } = await service
    .from("product_events")
    .insert({ event_type: RECEIVED, user_id: user.id, event_id: q.eventId });
  if (logErr) throw logErr;

  const { data: profile } = await service
    .from("profiles")
    .select("display_name")
    .eq("user_id", user.id)
    .maybeSingle();

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(buildQuestionEmail(FROM_ADDRESS, {
      question: q.question,
      context: q.context,
      event,
      asker: { email: user.email, name: profile?.display_name ?? null },
      baseUrl: PUBLIC_BASE_URL,
    })),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 500);
    console.error(`[${FN}] Resend refused the email`, res.status, detail);
    reportError(FN, new Error("an editor question was not emailed"), {
      stage: "resend", userId: user.id, hereday_event_id: q.eventId, resend_status: res.status,
    });
    return json({ error: "Couldn't send the question." }, 502, req);
  }
  return json({ ok: true }, 200, req);
}));
