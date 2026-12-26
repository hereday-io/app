import { describe, expect, it } from "vitest";
import { MAX_QUESTION as CLIENT_MAX, SUPPORT_EMAIL as CLIENT_EMAIL } from "@/lib/editorQuestion";
import { MAX_QUESTION, SUPPORT_EMAIL, buildQuestionEmail, readQuestion } from "./message";

const ID = "0b9e6f0e-6a53-4c57-9d0b-3f1f6f6f0a11";
const event = { name: "Spring Fling 5K", event_date: "2027-04-10", city: "Lakeview", status: "draft", slug: "spring-fling-5k" };
const build = (over = {}) => buildQuestionEmail("Hereday <noreply@hereday.io>", {
  question: "How do I show two laps?",
  context: "drawing the course, 1.2 mi",
  event,
  asker: { email: "director@example.org", name: "Dana Director" },
  baseUrl: "https://hereday.io",
  ...over,
});

describe("readQuestion", () => {
  it("trims the question and keeps the context to one short line", () => {
    expect(readQuestion({ eventId: ID, question: "  Two laps?\nHow?  ", context: ` drawing\n${"x".repeat(300)}` }))
      .toEqual({ eventId: ID, question: "Two laps?\nHow?", context: `drawing ${"x".repeat(192)}` });
  });

  it.each([
    [null], [{}], [{ eventId: "1", question: "Hi" }], [{ eventId: ID, question: "  " }],
    [{ eventId: ID, question: "x".repeat(MAX_QUESTION + 1) }],
  ])("refuses %j", (body) => {
    expect(readQuestion(body)).toHaveProperty("error");
  });

  it("agrees with the app on the limit and the address", () => {
    expect([MAX_QUESTION, SUPPORT_EMAIL]).toEqual([CLIENT_MAX, CLIENT_EMAIL]);
  });
});

describe("buildQuestionEmail", () => {
  it("goes to us, and a reply goes to the organizer", () => {
    const m = build();
    expect(m.to).toEqual(["hello@hereday.io"]);
    expect(m.reply_to).toBe("director@example.org");
    expect(m.subject).toBe("Question about Spring Fling 5K");
    expect(m.text).toBe(
      "How do I show two laps?\n\n---\nFrom: Dana Director, director@example.org\n" +
      "Event: Spring Fling 5K, 2027-04-10, Lakeview\nWhere they were: drawing the course, 1.2 mi\n\n" +
      "Reply to this email and it goes straight to them.\n",
    );
  });

  it("links the map once it is live, and copes with missing details", () => {
    const m = build({ context: "", asker: { email: "d@example.org", name: null }, event: { ...event, name: " ", event_date: null, city: null, status: "published" } });
    expect(m.subject).toBe("Question about Untitled event");
    expect(m.text).toContain("From: d@example.org\nEvent: Untitled event\nMap: https://hereday.io/event/spring-fling-5k\n");
  });

  it("keeps line breaks in an event name out of the subject", () => {
    expect(build({ event: { ...event, name: "Fling\r\nBcc: x@example.org" } }).subject).toBe("Question about Fling Bcc: x@example.org");
  });
});
