// Copy and layout for the organizer lifecycle emails
// (agents/email_lifecycle_strategy.md). Pure functions, no Deno globals,
// so vitest covers them (copy.test.ts) and the edge function, the admin
// preview and the test send all render the same thing.
//
// Format: a branded card that still reads as a note from Kevin. Light
// page, one bordered white card with a navy masthead holding the Hereday
// logo over a blue-to-orange accent bar, a small "your race" panel with its status, the note
// itself, one blue button, Kevin's sign-off, and a footer with the
// unsubscribe link and postal address. The logo is the only image and
// every image-off client still gets the alt text and the button. It has a
// dark mode too (see DARK below).
//
// The words are templates (see "Templates" below) that Kevin can edit
// from /admin/emails; saved edits arrive in RenderContext.templates.

export type LifecycleKey =
  | "resume_draft"
  | "publish_nudge"
  | "publish_nudge_2"
  | "published"
  | "race_week"
  | "post_race"
  | "never_published"
  | "next_year"
  | "paywall";

export const LIFECYCLE_KEYS: LifecycleKey[] = [
  "resume_draft", "publish_nudge", "publish_nudge_2", "published", "race_week",
  "post_race", "never_published", "next_year", "paywall",
];

export const LIFECYCLE_LABELS: Record<LifecycleKey, string> = {
  resume_draft: "E1 · Pick up where you left off",
  publish_nudge: "E2 · Race is close, map isn't live",
  publish_nudge_2: "E2b · Second publish nudge",
  published: "E3 · Your map is live",
  race_week: "E4 · Race-week checklist",
  post_race: "E5a · How did race day go?",
  never_published: "E5b · What got in the way?",
  next_year: "E6 · Planning next year?",
  paywall: "P1 · Hit a free-plan limit",
};

/** One candidate row from lifecycle_email_candidates(). */
export interface LifecycleCandidate {
  user_id: string;
  event_id: string;
  email_key: LifecycleKey;
  email: string;
  first_name: string | null;
  event_name: string;
  event_date: string | null; // YYYY-MM-DD
  event_slug: string | null;
  is_pro: boolean;
  route_count: number;
  poi_count: number;
  view_count: number;
  paywall_trigger: string | null;
}

export interface RenderContext {
  baseUrl: string; // https://hereday.io
  today: string; // YYYY-MM-DD, America/Chicago
  unsubscribeUrl: string;
  postalAddress: string | null;
  feedbackUrl: string | null;
  /** Where the "Reply to Kevin" button writes to. Defaults to kevin@hereday.io. */
  replyTo?: string;
  /** Edits saved from /admin/emails. Variants without one use the built-in words. */
  templates?: TemplateOverrides | null;
}

export interface RenderedEmail {
  variant: VariantId;
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

// Copies of the values in api/_shared/plans.ts, which Deno can't import.
// src/lib/plans.test.ts checks they match.
const FREE_ROUTES = 3;
const FREE_MARKERS = 30;

// ── Small helpers ─────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

function utcNoon(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((utcNoon(to).getTime() - utcNoon(from).getTime()) / DAY_MS);
}

export function chicagoToday(now = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

function weekday(date: string): string {
  return utcNoon(date).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

function longDate(date: string): string {
  return utcNoon(date).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  });
}

function inDays(n: number): string {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  return `in ${n} days`;
}

/**
 * A first name we'd say out loud, or null for "Hi there". Rejects email
 * local parts and handles ("jsmith42", "runclub"), fixes all-lowercase.
 */
export function cleanFirstName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").trim();
  if (!/^\p{L}[\p{L}'’-]{1,24}$/u.test(name)) return null;
  if (name === name.toLowerCase()) return name[0].toUpperCase() + name.slice(1);
  if (name === name.toUpperCase() && name.length > 2) {
    return name[0] + name.slice(1).toLowerCase();
  }
  return name;
}

/** "Turkey Trot 2026" → "Turkey Trot 2027"; "Turkey Trot" → "Turkey Trot 2027". */
export function nextYearName(name: string, eventDate: string | null): { name: string; year: number } {
  const eventYear = eventDate ? Number(eventDate.slice(0, 4)) : new Date().getUTCFullYear();
  const year = eventYear + 1;
  const re = new RegExp(`\\b${eventYear}\\b`);
  return { name: re.test(name) ? name.replace(re, String(year)) : `${name} ${year}`, year };
}

function link(ctx: RenderContext, key: LifecycleKey, path: string): string {
  const url = new URL(path, ctx.baseUrl);
  url.searchParams.set("src", `lc_${key}`);
  return url.toString();
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

// ── Templates ─────────────────────────────────────────────────────────
// The words of every email are editable from /admin/emails. Each email
// key has one or more variants (the situation it goes out in), and each
// variant has a subject, preview text, body and button label written
// with {{placeholders}}. Layout, links, the race panel, the greeting,
// the sign-off and the footer stay in code, so an edit can't break a
// link, the click tracking or the unsubscribe footer.
//
// Bodies are a tiny markdown: blank-line paragraphs, **bold**,
// [text](https://…), "- " bullets and "1. " numbered lists.
// A placeholder that can be empty only appears inside a section:
// {{#views}}shown when there are views{{/views}}{{^views}}otherwise{{/views}}.

export type PlaceholderName =
  | "race"
  | "race_day"
  | "race_weekday"
  | "days_until"
  | "markers"
  | "views"
  | "map_url"
  | "map_address"
  | "pro_url"
  | "ops_url"
  | "next_name"
  | "next_year"
  | "limit";

export const PLACEHOLDERS: Record<PlaceholderName, { label: string; example: string; url?: boolean }> = {
  race: { label: "Race name", example: "Riverside Turkey Trot" },
  race_day: { label: "Race date", example: "Wednesday, December 23" },
  race_weekday: { label: "Race weekday", example: "Wednesday" },
  days_until: { label: "How soon", example: "in 6 days" },
  markers: { label: "Marker count", example: "9 markers" },
  views: { label: "Map views", example: "214 times" },
  map_url: { label: "Public map link", example: "https://hereday.io/event/riverside-turkey-trot", url: true },
  map_address: { label: "Public map address", example: "hereday.io/event/riverside-turkey-trot" },
  pro_url: { label: "Pro page link", example: "https://hereday.io/pro", url: true },
  ops_url: { label: "Ops Center link", example: "https://hereday.io/dashboard/events/…", url: true },
  next_name: { label: "Next year's race", example: "Riverside Turkey Trot 2027" },
  next_year: { label: "Next year", example: "2027" },
  limit: { label: "Limit they hit", example: "3-route limit" },
};

export type VariantId =
  | "resume_draft.no_course"
  | "resume_draft.no_markers"
  | "resume_draft.ready"
  | "publish_nudge"
  | "publish_nudge_2"
  | "published"
  | "race_week.free"
  | "race_week.pro"
  | "post_race.views"
  | "post_race.no_views"
  | "never_published"
  | "next_year"
  | "paywall.limit"
  | "paywall.branding"
  | "paywall.feature";

export interface TemplateFields {
  subject: string;
  preheader: string;
  body: string;
  button: string;
  /** post_race only: the feedback-form link under the button. */
  link?: string;
}

/** Saved edits, by variant. A missing variant uses the built-in words. */
export type TemplateOverrides = Partial<Record<VariantId, Partial<TemplateFields>>>;

export interface VariantInfo {
  id: VariantId;
  key: LifecycleKey;
  /** The situation, e.g. "No course yet". */
  name: string;
  /** When this version goes out, for the editor. */
  when: string;
  placeholders: PlaceholderName[];
  /** Placeholders that can be empty here, so only work inside a section. */
  optional: PlaceholderName[];
  /** The button replies to Kevin instead of opening Hereday. */
  replyButton: boolean;
  /** Has the feedback-form link (shown only when a form URL is set). */
  hasLink: boolean;
  defaults: TemplateFields;
}

interface VariantDef extends VariantInfo {
  cta: (c: LifecycleCandidate, ctx: RenderContext, subject: string) => string;
}

const STUCK = "If something stopped you, hit reply and tell me. I read every one.";
const PRO_PRICE = "It's $49 for this event, one time, not a subscription.";
const PRICE_ASK = "If the price is what's in the way, reply and tell me about your race.";
const CHECKLIST = [
  "Race-week checklist:",
  [
    "- Download the race-day checklist PDF for your crew",
    "- Print QR codes for the start, finish and aid stations",
    "- Send volunteers the map link",
  ].join("\n"),
].join("\n\n");
const POST_RACE_QUESTIONS = [
  "Two quick questions, if you have a minute. Just hit reply with a sentence or two:",
  [
    "1. Did runners or volunteers actually use the map on race day?",
    "2. What's the one thing you wish it had done?",
  ].join("\n"),
  "And if it helped, a sentence I can quote on the site would mean a lot. Just add \"OK to quote\".",
].join("\n\n");

const editorUrl = (c: LifecycleCandidate, ctx: RenderContext) => link(ctx, c.email_key, `/editor?id=${c.event_id}`);
const reply = (_c: LifecycleCandidate, ctx: RenderContext, subject: string) => replyUrl(ctx, subject);
const proUrl = (c: LifecycleCandidate, ctx: RenderContext) => link(ctx, c.email_key, "/pro");
const checklistUrl = (c: LifecycleCandidate, ctx: RenderContext) =>
  link(ctx, c.email_key, `/dashboard?checklist=${c.event_id}`);

const RACE_WEEK_PLACEHOLDERS: PlaceholderName[] = ["race", "race_day", "race_weekday", "days_until", "views"];
const raceWeek = (pro: boolean): TemplateFields => ({
  subject: "Race week for {{race}}: a quick checklist",
  preheader:
    "{{#views}}Your map's been opened {{views}} so far.{{/views}}{{^views}}Checklist PDF, QR codes, and the volunteer link.{{/views}}",
  body: [
    "**{{race}}** is on {{race_weekday}}.{{#views}} Your map has been opened {{views}} so far.{{/views}}",
    CHECKLIST,
    pro
      ? "Your Ops Center is ready for race morning: [open it]({{ops_url}})."
      : "On race morning, Pro adds live runner tracking, a live Ops Center, volunteer check-ins on the public map, and a way to email everyone who subscribed. [See what Pro adds]({{pro_url}}).",
    "Good luck on {{race_weekday}}.",
  ].join("\n\n"),
  button: "Download the race-day checklist",
});

const VARIANT_DEFS: VariantDef[] = [
  {
    id: "resume_draft.no_course",
    key: "resume_draft",
    name: "No course yet",
    when: "A draft left alone for a day, with no course drawn or imported yet.",
    placeholders: ["race"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: editorUrl,
    defaults: {
      subject: "Your {{race}} map is waiting for a course",
      preheader: "Import a GPX file or trace it right on the map.",
      body: [
        "You started a map for **{{race}}** but haven't drawn the course yet. The quickest way is to import the GPX file from your course measurement or a Strava route. You can also trace it right on the map.",
        STUCK,
      ].join("\n\n"),
      button: "Add the {{race}} course",
    },
  },
  {
    id: "resume_draft.no_markers",
    key: "resume_draft",
    name: "Course, no markers",
    when: "A draft left alone for a day: the course is in, but there are no markers.",
    placeholders: ["race"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: editorUrl,
    defaults: {
      subject: "{{race}}: the course is in. What's next",
      preheader: "Add the start, finish and aid stations so runners know where everything is.",
      body: [
        "The course for **{{race}}** is in. Next, drop in the start and finish, water stops and aid stations, so runners know where everything is.",
        STUCK,
      ].join("\n\n"),
      button: "Add aid stations and markers",
    },
  },
  {
    id: "resume_draft.ready",
    key: "resume_draft",
    name: "Ready to publish",
    when: "A draft left alone for a day with a course and markers, never published.",
    placeholders: ["race", "markers"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: editorUrl,
    defaults: {
      subject: "Your {{race}} map is almost there",
      preheader: "It's one click from a link and QR code runners can open.",
      body: [
        "**{{race}}** has a course and {{markers}}, so it's ready to publish.",
        "Publishing is free. It gives you a link and a QR code runners can open on their phones, no app needed, and you can keep editing afterwards.",
        STUCK,
      ].join("\n\n"),
      button: "Publish {{race}}",
    },
  },
  {
    id: "publish_nudge",
    key: "publish_nudge",
    name: "Race is close",
    when: "The race is 2 to 7 days away and the map is still a draft.",
    placeholders: ["race", "race_day", "race_weekday", "days_until"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: editorUrl,
    defaults: {
      subject: "{{race}} is {{race_weekday}}. Your map isn't live yet",
      preheader: "Publish today and there's still time to share it with registrants.",
      body: [
        "**{{race}}** is on {{race_day}}, {{days_until}}, and your course map is still a draft, so runners can't see it yet.",
        "Publish it today and you'll have time to send the link to registrants and print the QR code for packet pickup. It's free.",
        "Stuck on something? Just reply.",
      ].join("\n\n"),
      button: "Publish {{race}}",
    },
  },
  {
    id: "publish_nudge_2",
    key: "publish_nudge_2",
    name: "Second nudge",
    when: "2 to 3 days out, still a draft, and they edited the map after the first nudge.",
    placeholders: ["race", "race_day", "race_weekday", "days_until"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: editorUrl,
    defaults: {
      subject: "{{race}}: still time to publish your map",
      preheader: "The link and QR code work the moment you publish.",
      body: [
        "Looks like you've been working on **{{race}}**. Nice. It's {{days_until}}, and the map is still a draft, so runners can't open it yet.",
        "Once you publish, the link and QR code work right away, and anything you change after that updates the live map.",
      ].join("\n\n"),
      button: "Publish {{race}}",
    },
  },
  {
    id: "published",
    key: "published",
    name: "Just published",
    when: "Published for the first time in the last 3 days, with the race still ahead.",
    placeholders: ["race", "map_url", "map_address"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: (c, ctx) => link(ctx, c.email_key, `/editor?id=${c.event_id}&share=1`),
    defaults: {
      subject: "{{race}} is live. Here's how to get it to runners",
      preheader: "Three places a race map does the most work.",
      body: [
        "**{{race}}** is live: [{{map_address}}]({{map_url}})",
        "Three places it does the most work:",
        [
          "1. **Your registration confirmation email or race website.** Paste the link.",
          "2. **Packet pickup and the start line.** Print the QR code (Share → QR code in the editor).",
          "3. **Your volunteers.** Send them the same link so everyone sees the same aid-station plan.",
        ].join("\n"),
        "Anything you change in the editor updates the live map, so you can keep tweaking right up to race day.",
      ].join("\n\n"),
      button: "Get your QR code",
    },
  },
  {
    id: "race_week.free",
    key: "race_week",
    name: "Free plan",
    when: "Race is 3 to 5 days away, the map is live, and the event isn't Pro.",
    placeholders: [...RACE_WEEK_PLACEHOLDERS, "pro_url"],
    optional: ["views"],
    replyButton: false,
    hasLink: false,
    cta: checklistUrl,
    defaults: raceWeek(false),
  },
  {
    id: "race_week.pro",
    key: "race_week",
    name: "Pro",
    when: "Race is 3 to 5 days away, the map is live, and the event is Pro.",
    placeholders: [...RACE_WEEK_PLACEHOLDERS, "ops_url"],
    optional: ["views"],
    replyButton: false,
    hasLink: false,
    cta: checklistUrl,
    defaults: raceWeek(true),
  },
  {
    id: "post_race.views",
    key: "post_race",
    name: "Map was viewed",
    when: "2 to 7 days after the race, the map went out, and runners opened it.",
    placeholders: ["race", "race_day", "race_weekday", "views"],
    optional: [],
    replyButton: true,
    hasLink: true,
    cta: reply,
    defaults: {
      subject: "{{race}}: your map was opened {{views}}",
      preheader: "Two quick questions, one sentence each.",
      body: [
        "Hope **{{race}}** went well! Your course map was opened **{{views}}**.",
        POST_RACE_QUESTIONS,
      ].join("\n\n"),
      button: "Reply to Kevin",
      link: "Or answer in a 60-second form",
    },
  },
  {
    id: "post_race.no_views",
    key: "post_race",
    name: "No views recorded",
    when: "2 to 7 days after the race, the map went out, but no views were recorded.",
    placeholders: ["race", "race_day", "race_weekday"],
    optional: [],
    replyButton: true,
    hasLink: true,
    cta: reply,
    defaults: {
      subject: "How did {{race}} go?",
      preheader: "Two quick questions, one sentence each.",
      body: ["Hope **{{race}}** went well!", POST_RACE_QUESTIONS].join("\n\n"),
      button: "Reply to Kevin",
      link: "Or answer in a 60-second form",
    },
  },
  {
    id: "never_published",
    key: "never_published",
    name: "Never published",
    when: "The race was 2 to 7 days ago and the map was never published.",
    placeholders: ["race", "race_day", "race_weekday"],
    optional: [],
    replyButton: true,
    hasLink: false,
    cta: reply,
    defaults: {
      subject: "Quick question about {{race}}",
      preheader: "One line back would really help.",
      body: [
        "I noticed the map for **{{race}}** never got published. No problem at all, but I'd love to know why. Was it something about Hereday, or did plans just change?",
        "One line back would really help me fix the right thing.",
      ].join("\n\n"),
      button: "Reply to Kevin",
    },
  },
  {
    id: "next_year",
    key: "next_year",
    name: "Next year",
    when: "9 to 10 weeks before the race's one-year anniversary, if they haven't made next year's event.",
    placeholders: ["race", "next_name", "next_year"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: (c, ctx) => link(ctx, c.email_key, `/dashboard?duplicate=${c.event_id}`),
    defaults: {
      subject: "Planning {{next_name}}?",
      preheader: "Last year's course and markers are saved. Copy them in one click.",
      body: [
        "**{{race}}** was about this time last year, so you might be starting to plan {{next_year}}.",
        "Your course, aid stations and markers are all saved. Make a copy for {{next_year}}, change the date, and adjust whatever moved.",
      ].join("\n\n"),
      button: "Copy {{race}} for {{next_year}}",
    },
  },
  {
    id: "paywall.limit",
    key: "paywall",
    name: "Route or marker limit",
    when: `They hit the free plan's ${FREE_ROUTES}-route or ${FREE_MARKERS}-marker limit 1 to 4 days ago and still aren't Pro.`,
    placeholders: ["race", "limit", "pro_url"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: proUrl,
    defaults: {
      subject: "About the limit you hit on {{race}}",
      preheader: "$49 for this event, one time. Not a subscription.",
      body: [
        `You ran into the free plan's {{limit}} on **{{race}}**. Pro removes it, and adds your logo, live runner tracking and an Ops Center for race morning. ${PRO_PRICE}`,
        PRICE_ASK,
      ].join("\n\n"),
      button: "See what Pro includes",
    },
  },
  {
    id: "paywall.branding",
    key: "paywall",
    name: "Custom branding",
    when: "They hit the branding lock 1 to 4 days ago and still aren't Pro.",
    placeholders: ["race", "pro_url"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: proUrl,
    defaults: {
      subject: "About the limit you hit on {{race}}",
      preheader: "$49 for this event, one time. Not a subscription.",
      body: [
        `You ran into the custom branding lock on **{{race}}**. Pro puts your logo and all your sponsors on the map, and drops the Hereday footer. ${PRO_PRICE}`,
        PRICE_ASK,
      ].join("\n\n"),
      button: "See what Pro includes",
    },
  },
  {
    id: "paywall.feature",
    key: "paywall",
    name: "Other Pro feature",
    when: "They hit another Pro-only feature 1 to 4 days ago and still aren't Pro.",
    placeholders: ["race", "pro_url"],
    optional: [],
    replyButton: false,
    hasLink: false,
    cta: proUrl,
    defaults: {
      subject: "About the limit you hit on {{race}}",
      preheader: "$49 for this event, one time. Not a subscription.",
      body: [
        `You ran into a Pro feature on **{{race}}**. Pro unlocks it, along with your logo, live runner tracking and an Ops Center for race morning. ${PRO_PRICE}`,
        PRICE_ASK,
      ].join("\n\n"),
      button: "See what Pro includes",
    },
  },
];

const VARIANT_BY_ID = new Map(VARIANT_DEFS.map((v) => [v.id, v]));

/** Every variant, in send order, without the render functions. */
export const LIFECYCLE_VARIANTS: VariantInfo[] = VARIANT_DEFS.map(({ cta: _cta, ...info }) => info);
export const VARIANT_IDS: VariantId[] = VARIANT_DEFS.map((v) => v.id);

export function isVariantId(id: unknown): id is VariantId {
  return typeof id === "string" && VARIANT_BY_ID.has(id as VariantId);
}

/** Which version of its email a candidate gets. */
export function variantFor(c: LifecycleCandidate): VariantId {
  switch (c.email_key) {
    case "resume_draft":
      return c.route_count === 0 ? "resume_draft.no_course"
        : c.poi_count === 0 ? "resume_draft.no_markers"
          : "resume_draft.ready";
    case "race_week":
      return c.is_pro ? "race_week.pro" : "race_week.free";
    case "post_race":
      return c.view_count > 0 ? "post_race.views" : "post_race.no_views";
    case "paywall":
      return c.paywall_trigger === "routes" || c.paywall_trigger === "pois" ? "paywall.limit"
        : c.paywall_trigger === "branding" ? "paywall.branding"
          : "paywall.feature";
    default:
      return c.email_key;
  }
}

function placeholderValues(c: LifecycleCandidate, ctx: RenderContext): Record<PlaceholderName, string> {
  const race = c.event_name.trim() || "your race";
  const days = c.event_date ? daysBetween(ctx.today, c.event_date) : null;
  const next = nextYearName(race, c.event_date);
  const host = ctx.baseUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return {
    race,
    race_day: c.event_date ? longDate(c.event_date) : "race day",
    race_weekday: c.event_date ? weekday(c.event_date) : "race day",
    days_until: days === null ? "coming up" : inDays(Math.max(days, 0)),
    markers: plural(c.poi_count, "marker"),
    views: c.view_count > 0 ? plural(c.view_count, "time") : "",
    map_url: c.event_slug ? `${ctx.baseUrl}/event/${c.event_slug}` : link(ctx, c.email_key, "/dashboard"),
    map_address: c.event_slug ? `${host}/event/${c.event_slug}` : `${host}/dashboard`,
    pro_url: link(ctx, c.email_key, "/pro"),
    ops_url: link(ctx, c.email_key, `/dashboard/events/${c.event_id}`),
    next_name: next.name,
    next_year: String(next.year),
    limit: c.paywall_trigger === "pois" ? `${FREE_MARKERS}-marker limit` : `${FREE_ROUTES}-route limit`,
  };
}

// {{#name}}…{{/name}} keeps its inside when name has a value,
// {{^name}}…{{/name}} when it doesn't.
const SECTION_RE = /\{\{\s*([#^])\s*([a-z_]+)\s*\}\}([\s\S]*?)\{\{\s*\/\s*\2\s*\}\}/g;
const PLACEHOLDER_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

function fill(template: string, values: Record<string, string>, escape: (s: string) => string): string {
  let out = template.replace(/\r\n?/g, "\n");
  let prev: string;
  do {
    prev = out;
    out = out.replace(SECTION_RE, (_m, sigil: string, name: string, inner: string) =>
      (sigil === "#") === Boolean(values[name]) ? inner : "");
  } while (out !== prev);
  // Values go in once and are never scanned again, so a race named
  // "{{views}}" stays text.
  return out.replace(PLACEHOLDER_RE, (_m, name: string) => {
    const v = values[name] ?? "";
    return PLACEHOLDERS[name as PlaceholderName]?.url ? v : escape(v);
  });
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const asIs = (s: string) => s;

function paragraphs(body: string): string[] {
  return body
    .split(/\n[ \t]*\n/)
    .map((p) => p.split("\n").map((l) => l.trim()).filter(Boolean).join("\n"))
    .filter(Boolean);
}

export interface TemplateCheck {
  /** Problems that stop a save. */
  errors: string[];
  /** Worth a look, but saving is allowed. */
  warnings: string[];
}

const FIELD_RULES: Array<{ field: keyof TemplateFields; label: string; max: number; multiline?: boolean }> = [
  { field: "subject", label: "Subject", max: 150 },
  { field: "preheader", label: "Preview text", max: 200 },
  { field: "body", label: "Body", max: 6000, multiline: true },
  { field: "button", label: "Button", max: 60 },
  { field: "link", label: "Form link text", max: 80 },
];

/** Checks an edited template before it's saved, and again before it's sent. */
export function checkTemplate(id: VariantId, fields: Partial<TemplateFields>): TemplateCheck {
  const def = VARIANT_BY_ID.get(id);
  if (!def) return { errors: [`Unknown email: ${id}`], warnings: [] };
  const errors: string[] = [];
  const warnings: string[] = [];
  const allowed = new Set<string>(def.placeholders);
  const optional = new Set<string>(def.optional);

  for (const rule of FIELD_RULES) {
    if (rule.field === "link" && !def.hasLink) continue;
    const value = fields[rule.field] ?? "";
    if (typeof value !== "string") {
      errors.push(`${rule.label} must be text.`);
      continue;
    }
    const required = rule.field !== "preheader";
    if (required && !value.trim()) errors.push(`${rule.label} can't be empty.`);
    if (value.length > rule.max) errors.push(`${rule.label} is too long (${value.length} of ${rule.max} characters).`);
    if (!rule.multiline && /\n/.test(value)) errors.push(`${rule.label} has to be one line.`);

    const open: string[] = [];
    const rest = value.replace(/\{\{([^{}]*)\}\}/g, (_m, inner: string) => {
      const m = /^\s*([#^/]?)\s*([a-z_]+)\s*$/.exec(inner);
      if (!m) {
        errors.push(`${rule.label}: "{{${inner}}}" isn't a placeholder.`);
        return "";
      }
      const [, sigil, name] = m;
      if (!allowed.has(name)) {
        errors.push(`${rule.label}: {{${name}}} isn't available in this email.`);
        return "";
      }
      if (sigil === "#" || sigil === "^") {
        if (!optional.has(name)) {
          errors.push(`${rule.label}: {{${name}}} always has a value here, so it doesn't need {{${sigil}${name}}}.`);
        }
        open.push(name);
      } else if (sigil === "/") {
        if (open.pop() !== name) errors.push(`${rule.label}: {{/${name}}} doesn't close an open {{#${name}}}.`);
      } else if (optional.has(name) && !open.includes(name)) {
        errors.push(`${rule.label}: {{${name}}} can be empty. Put it inside {{#${name}}}…{{/${name}}}.`);
      }
      return "";
    });
    if (open.length) errors.push(`${rule.label}: {{#${open[open.length - 1]}}} is never closed with {{/${open[open.length - 1]}}}.`);
    if (/\{\{|\}\}/.test(rest)) errors.push(`${rule.label}: there's a stray {{ or }}.`);
  }

  for (const m of (fields.body ?? "").matchAll(/\[([^\]\n]*)\]\(([^)\n]*)\)/g)) {
    const url = m[2].trim();
    const placeholderUrl = /^\{\{\s*([a-z_]+)\s*\}\}$/.exec(url);
    const ok = placeholderUrl
      ? PLACEHOLDERS[placeholderUrl[1] as PlaceholderName]?.url === true
      : /^https:\/\/[^\s]+$/.test(url);
    if (!ok) errors.push(`Body: the link "${m[1]}" has to point to an https:// address or a link placeholder.`);
  }

  if (!/\{\{\s*race\s*\}\}/.test(`${fields.subject ?? ""}${fields.body ?? ""}`)) {
    warnings.push("Neither the subject nor the body mentions {{race}}.");
  }
  return { errors: [...new Set(errors)], warnings };
}

/**
 * The words a variant uses: the saved edit when there is one and it
 * still passes checkTemplate, otherwise the built-in default. A broken
 * saved template never goes out.
 */
export function resolveTemplate(id: VariantId, overrides?: TemplateOverrides | null): {
  fields: TemplateFields;
  custom: boolean;
} {
  const def = VARIANT_BY_ID.get(id)!;
  const saved = overrides?.[id];
  if (!saved) return { fields: def.defaults, custom: false };
  const fields: TemplateFields = { ...def.defaults };
  for (const rule of FIELD_RULES) {
    const v = saved[rule.field];
    if (typeof v === "string") fields[rule.field] = v;
  }
  if (checkTemplate(id, fields).errors.length) return { fields: def.defaults, custom: false };
  return { fields, custom: true };
}

/** The built-in words for a variant, for "Reset to default". */
export function defaultTemplate(id: VariantId): TemplateFields {
  return { ...VARIANT_BY_ID.get(id)!.defaults };
}

interface Draft {
  variant: VariantId;
  subject: string;
  preheader: string;
  body: string[]; // paragraphs, greeting and sign-off added later
  /** The button. A mailto: url means "reply", which the plain text leaves out. */
  cta: { label: string; url: string };
  /** A quieter text link under the button. */
  secondary?: { label: string; url: string };
  footerReason: string;
}

function replyUrl(ctx: RenderContext, subject: string): string {
  const to = ctx.replyTo?.trim() || "kevin@hereday.io";
  return `mailto:${to}?subject=${encodeURIComponent(`Re: ${subject}`)}`;
}

function footerReason(c: LifecycleCandidate): string {
  const race = c.event_name.trim() || "your race";
  switch (c.email_key) {
    case "post_race":
    case "next_year":
      return `You're getting this because you made a map for ${race} on Hereday.`;
    case "never_published":
      return `You're getting this because you started a map for ${race} on Hereday.`;
    default:
      return `You're getting this because you're building ${race} on Hereday.`;
  }
}

function draft(c: LifecycleCandidate, ctx: RenderContext): Draft {
  const variant = variantFor(c);
  const def = VARIANT_BY_ID.get(variant)!;
  const t = resolveTemplate(variant, ctx.templates).fields;
  const values = placeholderValues(c, ctx);
  const subject = oneLine(fill(t.subject, values, asIs));
  const feedback = def.hasLink && ctx.feedbackUrl ? ctx.feedbackUrl : null;
  return {
    variant,
    subject,
    preheader: oneLine(fill(t.preheader, values, asIs)),
    // The organizer typed the name; inside a markdown body it must stay text.
    body: paragraphs(fill(t.body, values, mdEscape)),
    cta: { label: oneLine(fill(t.button, values, asIs)), url: def.cta(c, ctx, subject) },
    secondary: feedback && t.link?.trim()
      ? { label: oneLine(fill(t.link, values, asIs)), url: feedback }
      : undefined,
    footerReason: footerReason(c),
  };
}

// ── Race panel ────────────────────────────────────────────────────────
// The small "your race" box under the logo: name, date, and where the
// map stands, so the email is about their race at a glance.

type Tone = "orange" | "green" | "blue" | "gray";

interface RacePanel {
  title: string;
  meta: string;
  pill: { text: string; tone: Tone };
}

function longDateWithYear(date: string): string {
  return utcNoon(date).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

function racePanel(c: LifecycleCandidate, ctx: RenderContext): RacePanel {
  const title = c.event_name.trim() || "Your race";
  const days = c.event_date ? daysBetween(ctx.today, c.event_date) : null;
  const soon = days !== null && days >= 0 && days <= 14 ? ` · ${inDays(days)}` : "";
  const ahead = c.event_date ? `Race day: ${longDate(c.event_date)}${soon}` : "No race date set yet";
  const views = c.view_count > 0 ? { text: plural(c.view_count, "map view"), tone: "blue" as Tone } : null;

  switch (c.email_key) {
    case "resume_draft":
      return { title, meta: ahead, pill: { text: "Draft", tone: "orange" } };
    case "publish_nudge":
    case "publish_nudge_2":
      return { title, meta: ahead, pill: { text: "Not live yet", tone: "orange" } };
    case "published":
      return { title, meta: ahead, pill: { text: "Live", tone: "green" } };
    case "race_week":
      return { title, meta: ahead, pill: views ?? { text: "Live", tone: "green" } };
    case "post_race":
      return {
        title,
        meta: c.event_date ? `Race day: ${longDate(c.event_date)}` : "Race complete",
        pill: views ?? { text: "Race complete", tone: "gray" },
      };
    case "never_published":
      return {
        title,
        meta: c.event_date ? `Race day was ${longDate(c.event_date)}` : "Race date has passed",
        pill: { text: "Never published", tone: "gray" },
      };
    case "next_year":
      return {
        title,
        meta: c.event_date ? `Last year: ${longDateWithYear(c.event_date)}` : "Last year's race",
        pill: { text: "Course saved", tone: "blue" },
      };
    case "paywall":
      return { title, meta: ahead, pill: c.is_pro ? { text: "Pro", tone: "blue" } : { text: "Free plan", tone: "gray" } };
  }
}

// ── Layout ────────────────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Brand (src/index.css): primary blue, the orange accent from the logo's
// sun, navy from the wordmark and the sign-in splash.
const BLUE = "#2563EB";
const ORANGE = "#FA832E";
const NAVY = "#0F2A5C";
const INK = "#1F2937";
const MUTED = "#64748B";
const LINE = "#E2E8F0";
const PAGE = "#F1F5F9";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const PILL: Record<Tone, { bg: string; fg: string }> = {
  orange: { bg: "#FFEDD5", fg: "#9A3412" },
  green: { bg: "#DCFCE7", fg: "#166534" },
  blue: { bg: "#DBEAFE", fg: "#1E40AF" },
  gray: { bg: "#F1F5F9", fg: "#475569" },
};

// Dark mode. Two kinds of client darken an email:
//  - Apple Mail, iOS Mail, Outlook and most others honour
//    prefers-color-scheme, so they get the DARK palette below.
//  - The Gmail apps ignore it and invert colors themselves. They never
//    touch images or background-image, so the masthead is navy locked
//    with a background-image and the logo is transparent with a white
//    wordmark: it looks the same in every client, light or dark.
const DARK = {
  page: "#0B1120",
  card: "#131C2E",
  line: "#26324A",
  panel: "#0F1729",
  text: "#E2E8F0",
  strong: "#FFFFFF",
  muted: "#94A3B8",
  link: "#7CB2FF",
  foot: "#7C8BA1",
};
const PILL_DARK: Record<Tone, { bg: string; fg: string }> = {
  orange: { bg: "#4A2511", fg: "#FDBA74" },
  green: { bg: "#0F3B24", fg: "#86EFAC" },
  blue: { bg: "#172F5C", fg: "#A5C8FF" },
  gray: { bg: "#233046", fg: "#CBD5E1" },
};

// Logo: public/email/hereday-logo-white.png, 450×133 (transparent,
// white wordmark, for the navy masthead), shown at a third.
const LOGO_PATH = "/email/hereday-logo-white.png";
const LOGO_W = 150;
const LOGO_H = 44;

/** The <style> rules for dark mode, as a media query and for Outlook.com. */
function darkCss(): string {
  const rules: Array<[string, string]> = [
    [".dm-page", `background-color:${DARK.page}`],
    [".dm-card", `background-color:${DARK.card};border-color:${DARK.line}`],
    [".dm-panel", `background-color:${DARK.panel};border-color:${DARK.line}`],
    [".dm-line", `border-color:${DARK.line}`],
    [".dm-text", `color:${DARK.text}`],
    [".dm-strong", `color:${DARK.strong}`],
    [".dm-muted", `color:${DARK.muted}`],
    [".dm-link", `color:${DARK.link}`],
    [".dm-foot", `color:${DARK.foot}`],
    [".dm-foot-link", `color:${DARK.muted}`],
    ...(Object.keys(PILL_DARK) as Tone[]).map((t): [string, string] =>
      [`.dm-pill-${t}`, `background-color:${PILL_DARK[t].bg};color:${PILL_DARK[t].fg}`]),
  ];
  const important = (decls: string) => decls.split(";").map((d) => `${d} !important`).join("; ");
  const media = rules.map(([sel, decls]) => `        ${sel} { ${important(decls)}; }`).join("\n");
  const outlook = rules
    .map(([sel, decls]) => `      [data-ogsc] ${sel}, [data-ogsb] ${sel} { ${important(decls)}; }`)
    .join("\n");
  return `      @media (prefers-color-scheme: dark) {\n${media}\n      }\n${outlook}`;
}

// Backslash-escaped markdown characters are parked in private-use code
// points while the markdown runs, then put back as plain characters.
const MD_SPECIAL = "\\*[]()";
const PARK_BASE = 0xe000;

function mdEscape(s: string): string {
  return s.replace(/[\\*[\]()]/g, (ch) => `\\${ch}`);
}

function park(s: string): string {
  return s.replace(/\\([\\*[\]()])/g, (_m, ch: string) =>
    String.fromCharCode(PARK_BASE + MD_SPECIAL.indexOf(ch)));
}

function unpark(s: string): string {
  return s.replace(/[\uE000-\uE005]/g, (ch) => MD_SPECIAL[ch.charCodeAt(0) - PARK_BASE]);
}

function inlineHtml(s: string): string {
  return unpark(escapeHtml(park(s))
    .replace(/\*\*([^*\n]+?)\*\*/g, `<strong class="dm-strong" style="color:${NAVY};">$1</strong>`)
    .replace(
      /\[([^\]]+?)\]\((https?:\/\/[^\s)]+?)\)/g,
      `<a href="$2" class="dm-link" style="color:${BLUE};font-weight:600;text-decoration:underline;">$1</a>`,
    ));
}

const TEXT = `font-family:${FONT};font-size:16px;line-height:1.65;color:${INK};`;

function blockHtml(p: string): string {
  const lines = p.split("\n");
  const li = (html: string) => `<li class="dm-text" style="${TEXT}margin:0 0 6px;padding-left:4px;">${html}</li>`;
  if (lines.every((l) => /^- /.test(l))) {
    return `<ul class="dm-text" style="margin:0 0 18px;padding-left:22px;color:${INK};">${lines.map((l) => li(inlineHtml(l.slice(2)))).join("")}</ul>`;
  }
  if (lines.every((l) => /^\d+\. /.test(l))) {
    return `<ol class="dm-text" style="margin:0 0 18px;padding-left:22px;color:${INK};">${lines.map((l) => li(inlineHtml(l.replace(/^\d+\. /, "")))).join("")}</ol>`;
  }
  return `<p class="dm-text" style="${TEXT}margin:0 0 18px;">${lines.map(inlineHtml).join("<br>")}</p>`;
}

function inlineText(s: string): string {
  return unpark(park(s)
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/\[([^\]]+?)\]\((https?:\/\/[^\s)]+?)\)/g, (_m, text: string, url: string) =>
      url.endsWith(text) || url === `https://${text}` ? url : `${text} (${url})`));
}

/** A table-based button: survives Outlook, Gmail and image blocking. */
function buttonHtml(cta: { label: string; url: string }): string {
  const href = escapeHtml(cta.url);
  const arrow = cta.url.startsWith("mailto:") ? "" : "&nbsp;&rarr;";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn-wrap" style="margin:6px 0 8px;">
                    <tr>
                      <td align="center" bgcolor="${BLUE}" style="border-radius:10px;background-color:${BLUE};">
                        <a href="${href}" class="btn" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:700;line-height:20px;color:#FFFFFF;text-decoration:none;border-radius:10px;">${escapeHtml(cta.label)}${arrow}</a>
                      </td>
                    </tr>
                  </table>`;
}

function racePanelHtml(p: RacePanel): string {
  const pill = PILL[p.pill.tone];
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="dm-panel" style="background-color:#F8FAFC;border:1px solid ${LINE};border-radius:10px;">
                    <tr>
                      <td style="padding:14px 18px;font-family:${FONT};">
                        <div class="dm-muted" style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">Your race</div>
                        <div class="dm-strong" style="font-size:18px;line-height:26px;font-weight:700;color:${NAVY};padding-top:2px;">${escapeHtml(p.title)}&nbsp; <span class="dm-pill-${p.pill.tone}" style="display:inline-block;vertical-align:2px;padding:2px 10px;border-radius:999px;background-color:${pill.bg};color:${pill.fg};font-size:12px;line-height:18px;font-weight:700;white-space:nowrap;">${escapeHtml(p.pill.text)}</span></div>
                        <div class="dm-muted" style="font-size:14px;line-height:20px;color:${MUTED};padding-top:2px;">${escapeHtml(p.meta)}</div>
                      </td>
                    </tr>
                  </table>`;
}

export function renderLifecycleEmail(c: LifecycleCandidate, ctx: RenderContext): RenderedEmail {
  const d = draft(c, ctx);
  const first = cleanFirstName(c.first_name);
  const greeting = first ? `Hi ${first},` : "Hi there,";
  const address = ctx.postalAddress?.trim() || null;
  const home = link(ctx, c.email_key, "/");
  const logo = new URL(LOGO_PATH, ctx.baseUrl).toString();

  const ctaHtml = buttonHtml(d.cta);
  const secondaryHtml = d.secondary
    ? `<p class="dm-text" style="${TEXT}font-size:15px;margin:4px 0 0;"><a href="${escapeHtml(d.secondary.url)}" class="dm-link" style="color:${BLUE};font-weight:600;text-decoration:underline;">${escapeHtml(d.secondary.label)}</a></p>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta name="supported-color-schemes" content="light dark">
    <title>${escapeHtml(d.subject)}</title>
    <style>
      :root { color-scheme: light dark; supported-color-schemes: light dark; }
      @media only screen and (max-width: 620px) {
        .outer { padding: 16px 10px !important; }
        .pad { padding-left: 22px !important; padding-right: 22px !important; }
        .btn-wrap { width: 100% !important; }
        .btn { display: block !important; text-align: center !important; }
      }
${darkCss()}
    </style>
  </head>
  <body class="dm-page" style="margin:0;padding:0;background-color:${PAGE};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(d.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${PAGE}" class="dm-page" style="background-color:${PAGE};">
      <tr>
        <td align="center" class="outer" style="padding:32px 16px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="dm-card" style="max-width:600px;background-color:#FFFFFF;border:1px solid ${LINE};border-radius:14px;border-collapse:separate;overflow:hidden;">
            <tr>
              <td class="pad" bgcolor="${NAVY}" style="padding:24px 36px 22px;background-color:${NAVY};background-image:linear-gradient(${NAVY},${NAVY});border-radius:14px 14px 0 0;">
                <a href="${escapeHtml(home)}" style="text-decoration:none;"><img src="${escapeHtml(logo)}" width="${LOGO_W}" height="${LOGO_H}" alt="Hereday" style="display:block;border:0;outline:none;width:${LOGO_W}px;height:${LOGO_H}px;font-family:${FONT};font-size:22px;font-weight:700;color:#FFFFFF;"></a>
              </td>
            </tr>
            <tr>
              <td height="5" bgcolor="${BLUE}" style="height:5px;font-size:0;line-height:0;background-color:${BLUE};background-image:linear-gradient(90deg,${BLUE} 0%,#38BDF8 55%,${ORANGE} 100%);">&nbsp;</td>
            </tr>
            <tr>
              <td class="pad" style="padding:26px 36px 24px;">
                  ${racePanelHtml(racePanel(c, ctx))}
              </td>
            </tr>
            <tr>
              <td class="pad" style="padding:0 36px 8px;">
                ${blockHtml(greeting)}
                ${d.body.map(blockHtml).join("\n                ")}
                ${ctaHtml}
                ${secondaryHtml}
              </td>
            </tr>
            <tr>
              <td class="pad" style="padding:22px 36px 30px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="dm-line" style="border-top:1px solid ${LINE};">
                  <tr>
                    <td style="padding-top:18px;font-family:${FONT};">
                      <div class="dm-strong" style="font-size:16px;line-height:22px;font-weight:700;color:${NAVY};">Kevin</div>
                      <div class="dm-muted" style="font-size:14px;line-height:20px;color:${MUTED};">Founder, Hereday &middot; just hit reply, it comes straight to me</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;">
            <tr>
              <td align="center" class="dm-foot" style="padding:20px 24px 8px;font-family:${FONT};font-size:12px;line-height:1.7;color:#94A3B8;">
                ${escapeHtml(d.footerReason)}<br>
                <a href="${escapeHtml(ctx.unsubscribeUrl)}" class="dm-foot-link" style="color:#64748B;text-decoration:underline;">Unsubscribe from these emails</a> &middot; <a href="${escapeHtml(home)}" class="dm-foot-link" style="color:#64748B;text-decoration:underline;">hereday.io</a>${address ? `<br>Hereday LLC &middot; ${escapeHtml(address)}` : ""}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  // Plain text stays a plain letter. A mailto button has no plain-text
  // form: "hit reply" already says it.
  const text = [
    greeting,
    "",
    ...d.body.flatMap((p) => [inlineText(p), ""]),
    ...(!d.cta.url.startsWith("mailto:") ? [`${d.cta.label}: ${d.cta.url}`, ""] : []),
    ...(d.secondary ? [`${d.secondary.label}: ${d.secondary.url}`, ""] : []),
    "Kevin",
    "Founder, Hereday",
    "",
    "--",
    d.footerReason,
    `Unsubscribe: ${ctx.unsubscribeUrl}`,
    ...(address ? [`Hereday LLC · ${address}`] : []),
  ].join("\n");

  return { variant: d.variant, subject: d.subject, preheader: d.preheader, html, text };
}

/** Sample data for one version of an email, for previews and test sends. */
export function sampleCandidate(id: VariantId, email: string, today: string): LifecycleCandidate {
  const plus = (n: number) => {
    const d = utcNoon(today);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const base: LifecycleCandidate = {
    user_id: "00000000-0000-0000-0000-000000000000",
    event_id: "00000000-0000-0000-0000-000000000000",
    email_key: VARIANT_BY_ID.get(id)!.key,
    email,
    first_name: "Kevin",
    event_name: "Riverside Turkey Trot",
    event_date: null,
    event_slug: "riverside-turkey-trot",
    is_pro: false,
    route_count: 2,
    poi_count: 9,
    view_count: 0,
    paywall_trigger: null,
  };
  const at: Record<VariantId, Partial<LifecycleCandidate>> = {
    "resume_draft.no_course": { event_date: plus(30), route_count: 0, poi_count: 0 },
    "resume_draft.no_markers": { event_date: plus(30), poi_count: 0 },
    "resume_draft.ready": { event_date: plus(30) },
    publish_nudge: { event_date: plus(6) },
    publish_nudge_2: { event_date: plus(3) },
    published: { event_date: plus(20) },
    "race_week.free": { event_date: plus(5), view_count: 214 },
    "race_week.pro": { event_date: plus(5), view_count: 214, is_pro: true },
    "post_race.views": { event_date: plus(-2), view_count: 412 },
    "post_race.no_views": { event_date: plus(-2) },
    never_published: { event_date: plus(-3) },
    next_year: { event_date: plus(66 - 365), event_name: "Riverside Turkey Trot 2026" },
    "paywall.limit": { event_date: plus(40), paywall_trigger: "routes" },
    "paywall.branding": { event_date: plus(40), paywall_trigger: "branding" },
    "paywall.feature": { event_date: plus(40), paywall_trigger: "tracking" },
  };
  return { ...base, ...at[id] };
}

/** Sample data for every version of every email, in send order. */
export function sampleCandidates(email: string, today: string): LifecycleCandidate[] {
  return VARIANT_IDS.map((id) => sampleCandidate(id, email, today));
}
