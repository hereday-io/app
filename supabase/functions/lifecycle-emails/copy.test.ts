// Lifecycle email copy: every email renders, links carry the tracking
// param and deep-link to the right place, names and years read naturally,
// and nothing user-supplied reaches the HTML unescaped.

import { describe, expect, it } from "vitest";
import {
  LIFECYCLE_KEYS,
  type LifecycleCandidate,
  type RenderContext,
  chicagoToday,
  cleanFirstName,
  daysBetween,
  nextYearName,
  renderLifecycleEmail,
  sampleCandidates,
} from "./copy.ts";

const TODAY = "2026-12-17"; // a Thursday
const ctx: RenderContext = {
  baseUrl: "https://hereday.io",
  today: TODAY,
  unsubscribeUrl: "https://hereday.io/unsubscribe/v1.abc.def",
  postalAddress: "100 Congress Ave, Austin, TX 78701",
  feedbackUrl: null,
};
const cand = (over: Partial<LifecycleCandidate>): LifecycleCandidate => ({
  user_id: "u1",
  event_id: "e1",
  email_key: "resume_draft",
  email: "pat@example.com",
  first_name: "Pat",
  event_name: "Lakeside 10K",
  event_date: "2027-01-16",
  event_slug: "lakeside-10k",
  is_pro: false,
  route_count: 1,
  poi_count: 4,
  view_count: 0,
  paywall_trigger: null,
  ...over,
});

describe("every email", () => {
  for (const c of sampleCandidates("kevin@hereday.io", TODAY)) {
    it(`${c.email_key} renders a complete letter`, () => {
      const r = renderLifecycleEmail(c, ctx);
      expect(r.subject.length).toBeGreaterThan(5);
      expect(r.subject.length).toBeLessThanOrEqual(70);
      expect(r.html).toContain("Hi Kevin,");
      expect(r.html).toContain("Founder, Hereday");
      expect(r.html).toContain(ctx.unsubscribeUrl);
      expect(r.html).toContain("100 Congress Ave");
      expect(r.text).toContain("Unsubscribe: https://hereday.io/unsubscribe/v1.abc.def");
      expect(r.text).not.toMatch(/\*\*|\]\(/); // no markdown left in plain text
      expect(r.html).not.toContain("undefined");
      expect(r.text).not.toContain("undefined");
      // The logo is the only image, from our own domain, with alt text.
      const imgs = [...r.html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
      expect(imgs).toHaveLength(1);
      expect(imgs[0]).toContain('src="https://hereday.io/email/hereday-logo.png"');
      expect(imgs[0]).toContain('alt="Hereday"');
      // Every email except the reply-only ones has a real button.
      expect(r.html).toContain('class="btn"');
      expect(r.html).toContain("Your race");
    });
  }

  it("reply buttons open a reply to Kevin and stay out of the plain text", () => {
    const r = renderLifecycleEmail(cand({ email_key: "never_published", event_date: "2026-12-12" }), {
      ...ctx,
      replyTo: "kevin@hereday.io",
    });
    expect(r.html).toContain('href="mailto:kevin@hereday.io?subject=Re%3A%20Quick%20question%20about%20Lakeside%2010K"');
    expect(r.html).toContain("Reply to Kevin");
    expect(r.text).not.toContain("mailto:");
  });

  it("the race panel shows where the map stands", () => {
    const draftR = renderLifecycleEmail(cand({ email_key: "publish_nudge", event_date: "2026-12-22" }), ctx);
    expect(draftR.html).toContain("Not live yet");
    expect(draftR.html).toContain("Race day: Tuesday, December 22 · in 5 days");
    const live = renderLifecycleEmail(cand({ email_key: "published" }), ctx);
    expect(live.html).toContain(">Live<");
    const after = renderLifecycleEmail(cand({ email_key: "post_race", event_date: "2026-12-12", view_count: 40 }), ctx);
    expect(after.html).toContain("40 map views");
  });

  it("escapes the race name in the panel", () => {
    const r = renderLifecycleEmail(cand({ event_name: "<b>Trot</b>" }), ctx);
    expect(r.html).not.toContain("<b>Trot</b>");
    expect(r.html).toContain("&lt;b&gt;Trot&lt;/b&gt;");
  });

  it("covers all nine keys", () => {
    expect(sampleCandidates("k@x.io", TODAY).map((c) => c.email_key)).toEqual(LIFECYCLE_KEYS);
  });

  it("tags every hereday link with its email key", () => {
    for (const c of sampleCandidates("k@x.io", TODAY)) {
      const r = renderLifecycleEmail(c, ctx);
      const links = [...r.html.matchAll(/href="(https:\/\/hereday\.io\/[^"]+)"/g)]
        .map((m) => m[1].replace(/&amp;/g, "&"))
        .filter((u) => !u.includes("/unsubscribe/") && !u.includes("/event/"));
      for (const u of links) expect(new URL(u).searchParams.get("src")).toBe(`lc_${c.email_key}`);
    }
  });

  it("leaves the address line out until one is set", () => {
    const r = renderLifecycleEmail(cand({}), { ...ctx, postalAddress: null });
    expect(r.html).not.toContain("Hereday LLC");
    expect(r.text).not.toContain("Hereday LLC");
  });
});

describe("resume_draft picks the next step", () => {
  it("no route → add the course", () => {
    const r = renderLifecycleEmail(cand({ route_count: 0, poi_count: 0 }), ctx);
    expect(r.text).toContain("haven't drawn the course yet");
    expect(r.text).toContain("Add the Lakeside 10K course: https://hereday.io/editor?id=e1&src=lc_resume_draft");
  });
  it("route, no markers → add aid stations", () => {
    expect(renderLifecycleEmail(cand({ poi_count: 0 }), ctx).text).toContain("aid stations");
  });
  it("route and markers → publish", () => {
    const r = renderLifecycleEmail(cand({ poi_count: 4 }), ctx);
    expect(r.text).toContain("has a course and 4 markers, so it's ready to publish");
    expect(r.subject).toBe("Your Lakeside 10K map is almost there");
  });
});

describe("dates", () => {
  it("publish_nudge names the weekday and how far off it is", () => {
    const r = renderLifecycleEmail(cand({ email_key: "publish_nudge", event_date: "2026-12-22" }), ctx);
    expect(r.subject).toBe("Lakeside 10K is Tuesday. Your map isn't live yet");
    expect(r.text).toContain("Tuesday, December 22, in 5 days");
  });
  it("daysBetween counts calendar days", () => {
    expect(daysBetween("2026-12-17", "2026-12-22")).toBe(5);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
  it("chicagoToday uses the Chicago date, not UTC", () => {
    // 03:00 UTC on the 18th is still the evening of the 17th in Chicago.
    expect(chicagoToday(new Date("2026-12-18T03:00:00Z"))).toBe("2026-12-17");
  });
});

describe("race_week", () => {
  it("free: mentions Pro once, links the checklist", () => {
    const r = renderLifecycleEmail(cand({ email_key: "race_week", event_date: "2026-12-22", view_count: 37 }), ctx);
    expect(r.text).toContain("opened 37 times so far");
    expect(r.text).toContain("See what Pro adds");
    expect(r.text).toContain("https://hereday.io/dashboard?checklist=e1&src=lc_race_week");
  });
  it("Pro: points at the Ops Center instead", () => {
    const r = renderLifecycleEmail(cand({ email_key: "race_week", event_date: "2026-12-22", is_pro: true }), ctx);
    expect(r.text).not.toContain("See what Pro adds");
    expect(r.text).toContain("/dashboard/events/e1");
  });
});

describe("post_race", () => {
  it("reply-only without a form URL", () => {
    const r = renderLifecycleEmail(cand({ email_key: "post_race", event_date: "2026-12-15" }), ctx);
    expect(r.subject).toBe("How did Lakeside 10K go?");
    expect(r.text).not.toContain("60-second form");
  });
  it("adds the form link when one is set, and leads with views", () => {
    const r = renderLifecycleEmail(cand({ email_key: "post_race", event_date: "2026-12-15", view_count: 1 }),
      { ...ctx, feedbackUrl: "https://forms.example.com/x" });
    expect(r.subject).toBe("Lakeside 10K: your map was opened 1 time");
    expect(r.text).toContain("60-second form: https://forms.example.com/x");
  });
});

describe("next_year", () => {
  it("rolls a year in the name forward", () => {
    expect(nextYearName("Turkey Trot 2026", "2026-11-26")).toEqual({ name: "Turkey Trot 2027", year: 2027 });
  });
  it("appends the year when the name has none", () => {
    expect(nextYearName("Turkey Trot", "2026-11-26")).toEqual({ name: "Turkey Trot 2027", year: 2027 });
  });
  it("links to duplicate", () => {
    const r = renderLifecycleEmail(cand({ email_key: "next_year", event_date: "2026-02-20" }), ctx);
    expect(r.subject).toBe("Planning Lakeside 10K 2027?");
    expect(r.text).toContain("https://hereday.io/dashboard?duplicate=e1&src=lc_next_year");
  });
});

describe("paywall", () => {
  it("names the limit they hit", () => {
    expect(renderLifecycleEmail(cand({ email_key: "paywall", paywall_trigger: "routes" }), ctx).text)
      .toContain("3-route limit");
    expect(renderLifecycleEmail(cand({ email_key: "paywall", paywall_trigger: "pois" }), ctx).text)
      .toContain("30-marker limit");
    expect(renderLifecycleEmail(cand({ email_key: "paywall", paywall_trigger: "branding" }), ctx).text)
      .toContain("sponsors");
  });
  it("doesn't advertise a discount", () => {
    const r = renderLifecycleEmail(cand({ email_key: "paywall", paywall_trigger: "routes" }), ctx);
    expect(r.text).not.toMatch(/discount|% off|coupon/i);
  });
});

describe("names", () => {
  it.each([
    ["Pat", "Pat"],
    ["pat", "Pat"],
    ["PAT", "Pat"],
    ["José", "José"],
    ["O'Neil", "O'Neil"],
    ["jsmith42", null],
    ["Running Club", null],
    ["", null],
    [null, null],
    ["X", null],
  ])("%s → %s", (raw, want) => {
    expect(cleanFirstName(raw)).toBe(want);
  });

  it("greets with Hi there when there's no usable name", () => {
    expect(renderLifecycleEmail(cand({ first_name: "jsmith42" }), ctx).text.startsWith("Hi there,")).toBe(true);
  });
});

describe("escaping", () => {
  it("escapes a hostile race name in HTML", () => {
    const r = renderLifecycleEmail(cand({ event_name: `<script>alert(1)</script> & "5K"` }), ctx);
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
  });
  it("a race name can't smuggle in a link", () => {
    const r = renderLifecycleEmail(cand({ event_name: "[click](https://evil.example)" }), ctx);
    expect(r.html).not.toContain('href="https://evil.example"');
  });
});
