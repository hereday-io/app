// The organizer email template exists twice: here for the edge function
// and in src/lib for the browser. These run against both, and check that
// they render the same thing.

import { describe, expect, it } from "vitest";
import * as edge from "./emailTemplate.ts";
import * as browser from "../../../src/lib/emailTemplate.ts";

const input = (audience: edge.EmailAudience): edge.EmailTemplateInput => ({
  eventName: "Tom & Jo's 5K",
  subject: "Parking has moved",
  bodyMarkdown: "Use the **north lot**.\n\nSee [the map](https://hereday.io/e/x).",
  unsubscribeUrl: "https://hereday.io/unsubscribe/tok",
  organizerName: "Jo",
  audience,
});

describe.each([["edge", edge], ["browser", browser]])("%s organizer email footer", (_name, t) => {
  it("tells a subscriber they signed up", () => {
    expect(t.renderOrganizerEmailText(input("subscriber")))
      .toContain("because you signed up for updates about Tom & Jo's 5K on Hereday.");
    expect(t.renderOrganizerEmailHtml(input("subscriber")))
      .toContain("because you signed up for updates about Tom &amp; Jo&#39;s 5K on Hereday.");
  });

  it("tells a volunteer the organizer listed them, not that they signed up", () => {
    const text = t.renderOrganizerEmailText(input("volunteer"));
    const html = t.renderOrganizerEmailHtml(input("volunteer"));
    expect(text).toContain("because the organizer of Tom & Jo's 5K listed you as a volunteer on Hereday.");
    expect(html).toContain("because the organizer of Tom &amp; Jo&#39;s 5K listed you as a volunteer on Hereday.");
    expect(text + html).not.toContain("signed up");
  });
});

it("both copies render the same email", () => {
  for (const audience of ["subscriber", "volunteer"] as const) {
    expect(browser.renderOrganizerEmailHtml(input(audience))).toBe(edge.renderOrganizerEmailHtml(input(audience)));
    expect(browser.renderOrganizerEmailText(input(audience))).toBe(edge.renderOrganizerEmailText(input(audience)));
  }
});
