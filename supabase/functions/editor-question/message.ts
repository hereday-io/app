// Checks the request and builds the email for editor-question.
//
// Kept apart from index.ts so it runs under Node as well as Deno
// (message.test.ts): no Deno globals and no runtime imports.

/** The only address this function ever writes to. */
export const SUPPORT_EMAIL = "hello@hereday.io";

/** Matches MAX_QUESTION in src/lib/editorQuestion.ts. */
export const MAX_QUESTION = 2000;

export interface Question {
  eventId: string;
  question: string;
  context: string;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** One line, cut to length: names and context come from the browser. */
const oneLine = (raw: unknown, max: number): string =>
  typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, max) : "";

export function readQuestion(body: unknown): Question | { error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const question = typeof b.question === "string" ? b.question.trim() : "";
  if (typeof b.eventId !== "string" || !UUID.test(b.eventId)) return { error: "eventId is required" };
  if (!question) return { error: "Type a question first." };
  if (question.length > MAX_QUESTION) return { error: `Keep the question under ${MAX_QUESTION} characters.` };
  return { eventId: b.eventId, question, context: oneLine(b.context, 200) };
}

export interface QuestionEmailInput {
  question: string;
  context: string;
  event: { name: string; event_date: string | null; city: string | null; status: string | null; slug: string | null };
  asker: { email: string; name: string | null };
  baseUrl: string;
}

/** Plain text on purpose: their words can't turn into markup. */
export function buildQuestionEmail(from: string, q: QuestionEmailInput) {
  const eventName = oneLine(q.event.name, 200) || "Untitled event";
  const askerName = oneLine(q.asker.name, 200);
  const details = [
    `From: ${askerName ? `${askerName}, ` : ""}${q.asker.email}`,
    `Event: ${[eventName, q.event.event_date, oneLine(q.event.city, 120)].filter(Boolean).join(", ")}`,
    q.context && `Where they were: ${q.context}`,
    q.event.status === "published" && q.event.slug && `Map: ${q.baseUrl}/event/${q.event.slug}`,
  ].filter(Boolean);
  return {
    from,
    to: [SUPPORT_EMAIL],
    reply_to: q.asker.email,
    subject: `Question about ${eventName}`,
    text: `${q.question}\n\n---\n${details.join("\n")}\n\nReply to this email and it goes straight to them.\n`,
  };
}
