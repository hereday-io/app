// Lifecycle email copy: every email renders, links carry the tracking
// param and deep-link to the right place, names and years read naturally,
// and nothing user-supplied reaches the HTML unescaped.

import { describe, expect, it } from "vitest";
import {
  LIFECYCLE_KEYS,
  LIFECYCLE_VARIANTS,
  VARIANT_IDS,
  checkTemplate,
  defaultTemplate,
  resolveTemplate,
  sampleCandidate,
  variantFor,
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
      expect(imgs[0]).toContain('src="https://hereday.io/email/hereday-logo-white.png"');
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

  it("covers every key, and every sample lands on its own variant", () => {
    const samples = sampleCandidates("k@x.io", TODAY);
    expect(new Set(samples.map((c) => c.email_key))).toEqual(new Set(LIFECYCLE_KEYS));
    for (const id of VARIANT_IDS) expect(variantFor(sampleCandidate(id, "k@x.io", TODAY))).toBe(id);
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

describe("templates", () => {
  const nudge = cand({ email_key: "publish_nudge", event_date: "2026-12-22" });

  it("every built-in template passes its own check", () => {
    for (const v of LIFECYCLE_VARIANTS) {
      expect(checkTemplate(v.id, v.defaults), v.id).toEqual({ errors: [], warnings: [] });
    }
  });

  it("uses a saved edit, with placeholders filled in", () => {
    const r = renderLifecycleEmail(nudge, {
      ...ctx,
      templates: {
        publish_nudge: {
          ...defaultTemplate("publish_nudge"),
          subject: "{{race}} is {{days_until}}",
          body: "Hey, **{{race}}** is on {{race_day}}.\n\n- one\n- two",
          button: "Go publish",
        },
      },
    });
    expect(r.subject).toBe("Lakeside 10K is in 5 days");
    expect(r.text).toContain("Hey, Lakeside 10K is on Tuesday, December 22.");
    expect(r.html).toContain("<ul");
    expect(r.text).toContain("Go publish: https://hereday.io/editor?id=e1&src=lc_publish_nudge");
  });

  it("keeps the old words when a saved edit is broken", () => {
    const r = renderLifecycleEmail(nudge, {
      ...ctx,
      templates: { publish_nudge: { ...defaultTemplate("publish_nudge"), subject: "{{nope}} hi" } },
    });
    expect(r.subject).toBe("Lakeside 10K is Tuesday. Your map isn't live yet");
    expect(resolveTemplate("publish_nudge", { publish_nudge: { subject: "{{nope}}" } }).custom).toBe(false);
  });

  it("sections show or hide on whether there are views", () => {
    const templates = {
      "race_week.free": {
        ...defaultTemplate("race_week.free"),
        subject: "{{#views}}Seen {{views}}{{/views}}{{^views}}Not seen yet{{/views}}: {{race}}",
      },
    };
    const seen = renderLifecycleEmail(cand({ email_key: "race_week", event_date: "2026-12-22", view_count: 3 }), { ...ctx, templates });
    const unseen = renderLifecycleEmail(cand({ email_key: "race_week", event_date: "2026-12-22" }), { ...ctx, templates });
    expect(seen.subject).toBe("Seen 3 times: Lakeside 10K");
    expect(unseen.subject).toBe("Not seen yet: Lakeside 10K");
  });

  it("a race named like a placeholder stays text", () => {
    const r = renderLifecycleEmail(cand({ email_key: "race_week", event_date: "2026-12-22", event_name: "{{views}} Run" }), ctx);
    expect(r.subject).toBe("Race week for {{views}} Run: a quick checklist");
  });

  it("link placeholders become real links", () => {
    const r = renderLifecycleEmail(cand({ email_key: "race_week", event_date: "2026-12-22" }), ctx);
    expect(r.html).toContain('href="https://hereday.io/pro?src=lc_race_week"');
  });

  describe("checkTemplate", () => {
    const base = defaultTemplate("race_week.free");
    const errors = (patch: Partial<typeof base>, id: Parameters<typeof checkTemplate>[0] = "race_week.free") =>
      checkTemplate(id, { ...base, ...patch }).errors;

    it("refuses a placeholder the email doesn't have", () => {
      expect(errors({ subject: "Hi {{next_year}}" })[0]).toContain("{{next_year}} isn't available");
      expect(errors({ subject: "Hi {{rce}}" })[0]).toContain("{{rce}} isn't available");
    });
    it("refuses an optional placeholder outside its section", () => {
      expect(errors({ preheader: "Opened {{views}}" })[0]).toContain("Put it inside {{#views}}");
    });
    it("refuses unbalanced sections and stray braces", () => {
      expect(errors({ preheader: "{{#views}}x" })[0]).toContain("never closed");
      expect(errors({ preheader: "x{{/views}}" })[0]).toContain("doesn't close");
      expect(errors({ subject: "{{race} week" })[0]).toContain("stray");
    });
    it("refuses sections on placeholders that always have a value", () => {
      expect(errors({ subject: "{{#race}}x{{/race}}" })[0]).toContain("always has a value");
    });
    it("refuses empty required fields and multi-line subjects", () => {
      expect(errors({ subject: " " })).toContain("Subject can't be empty.");
      expect(errors({ button: "" })).toContain("Button can't be empty.");
      expect(errors({ subject: "a\nb" })).toContain("Subject has to be one line.");
      expect(errors({ preheader: "" })).toEqual([]);
    });
    it("only allows https links or link placeholders", () => {
      expect(errors({ body: "See [this](http://x.example)" })[0]).toContain("https://");
      expect(errors({ body: "See [this]({{race}})" })[0]).toContain("https://");
      expect(errors({ body: "See [this](https://x.example) and [Pro]({{pro_url}}) for {{race}}" })).toEqual([]);
    });
    it("warns, without blocking, when the race isn't named", () => {
      const r = checkTemplate("race_week.free", { ...base, subject: "Race week", body: "Good luck." });
      expect(r.errors).toEqual([]);
      expect(r.warnings).toHaveLength(1);
    });
    it("checks the form-link text only where there is one", () => {
      expect(checkTemplate("post_race.views", { ...defaultTemplate("post_race.views"), link: "" }).errors)
        .toContain("Form link text can't be empty.");
      expect(errors({ link: "" })).toEqual([]);
    });
  });
});

describe("dark mode", () => {
  const all = VARIANT_IDS.map((id) => renderLifecycleEmail(sampleCandidate(id, "pat@example.com", TODAY), ctx));

  it("opts in to dark mode and has a rule for every dark class it uses", () => {
    for (const r of all) {
      expect(r.html).toContain('<meta name="color-scheme" content="light dark">');
      expect(r.html).toContain("@media (prefers-color-scheme: dark)");
      const used = new Set([...r.html.matchAll(/class="(dm-[a-z-]+)"/g)].map((m) => m[1]));
      for (const cls of used) {
        expect(r.html, cls).toMatch(new RegExp(`@media \\(prefers-color-scheme: dark\\)[\\s\\S]*\\.${cls} \\{`));
        expect(r.html, cls).toContain(`[data-ogsc] .${cls},`);
      }
    }
  });

  it("gives every light-only color a dark override", () => {
    // Anything with a set text or background color must carry a dm-
    // class, except what looks the same in both modes: the masthead and
    // accent bar (locked with background-image), the button, the logo,
    // and the hidden preheader.
    const fixed = /linear-gradient|#FFFFFF;text-decoration:none|class="btn|<img |display:none|bgcolor="#2563EB"/;
    for (const r of all) {
      const body = r.html.slice(r.html.indexOf("<body"));
      let checked = 0;
      for (const [tag] of body.matchAll(/<[a-z]+ [^>]*style="(?:[^"]*;)?\s*(?:color|background-color):[^>]*>/g)) {
        if (fixed.test(tag)) continue;
        checked++;
        expect(tag).toMatch(/class="[^"]*dm-/);
      }
      expect(checked).toBeGreaterThan(8);
    }
  });

  it("locks the masthead so Gmail's color inversion leaves it navy", () => {
    const r = all[0];
    expect(r.html).toMatch(/bgcolor="#0F2A5C" style="[^"]*background-image:linear-gradient\(#0F2A5C,#0F2A5C\)/);
  });
});
