// Copy and layout for the organizer lifecycle emails
// (agents/email_lifecycle_strategy.md). Pure functions, no Deno globals,
// so vitest covers them (copy.test.ts) and the edge function, the admin
// preview and the test send all render the same thing.
//
// Format: a branded card that still reads as a note from Kevin. Light
// page, one bordered white card with a blue-to-orange accent bar and the
// Hereday logo, a small "your race" panel with its status, the note
// itself, one blue button, Kevin's sign-off, and a footer with the
// unsubscribe link and postal address. The logo is the only image and
// every image-off client still gets the alt text and the button.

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
}

export interface RenderedEmail {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

// Mirrors PAYWALL_LIMITS in src/hooks/usePaywall.ts (Deno can't import src/).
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

// ── Copy ──────────────────────────────────────────────────────────────
// Bodies are a tiny markdown: blank-line paragraphs, **bold**,
// [text](url), "- " bullets and "1. " numbered lists.

interface Draft {
  subject: string;
  preheader: string;
  body: string[]; // paragraphs, greeting and sign-off added later
  /** The button. A mailto: url means "reply", which the plain text leaves out. */
  cta?: { label: string; url: string };
  /** A quieter text link under the button. */
  secondary?: { label: string; url: string };
  footerReason: string;
}

function replyUrl(ctx: RenderContext, subject: string): string {
  const to = ctx.replyTo?.trim() || "kevin@hereday.io";
  return `mailto:${to}?subject=${encodeURIComponent(`Re: ${subject}`)}`;
}

function draft(c: LifecycleCandidate, ctx: RenderContext): Draft {
  const race = c.event_name.trim() || "your race";
  // The organizer typed the name; inside a markdown body it must stay text.
  const raceMd = mdEscape(race);
  const editor = link(ctx, c.email_key, `/editor?id=${c.event_id}`);
  const days = c.event_date ? daysBetween(ctx.today, c.event_date) : null;
  const building = `You're getting this because you're building ${race} on Hereday.`;

  switch (c.email_key) {
    case "resume_draft": {
      if (c.route_count === 0) {
        return {
          subject: `Your ${race} map is waiting for a course`,
          preheader: "Import a GPX file or trace it right on the map.",
          body: [
            `You started a map for **${raceMd}** but haven't drawn the course yet. The quickest way is to import the GPX file from your course measurement or a Strava route. You can also trace it right on the map.`,
            "If something stopped you, hit reply and tell me. I read every one.",
          ],
          cta: { label: `Add the ${race} course`, url: editor },
          footerReason: building,
        };
      }
      if (c.poi_count === 0) {
        return {
          subject: `${race}: the course is in. What's next`,
          preheader: "Add the start, finish and aid stations so runners know where everything is.",
          body: [
            `The course for **${raceMd}** is in. Next, drop in the start and finish, water stops and aid stations, so runners know where everything is.`,
            "If something stopped you, hit reply and tell me. I read every one.",
          ],
          cta: { label: "Add aid stations and markers", url: editor },
          footerReason: building,
        };
      }
      return {
        subject: `Your ${race} map is almost there`,
        preheader: "It's one click from a link and QR code runners can open.",
        body: [
          `**${raceMd}** has a course and ${plural(c.poi_count, "marker")}, so it's ready to publish.`,
          "Publishing is free. It gives you a link and a QR code runners can open on their phones, no app needed, and you can keep editing afterwards.",
          "If something stopped you, hit reply and tell me. I read every one.",
        ],
        cta: { label: `Publish ${race}`, url: editor },
        footerReason: building,
      };
    }

    case "publish_nudge": {
      const when = c.event_date ? `${longDate(c.event_date)}, ${inDays(days ?? 0)}` : "coming up";
      return {
        subject: c.event_date
          ? `${race} is ${weekday(c.event_date)}. Your map isn't live yet`
          : `${race}: your map isn't live yet`,
        preheader: "Publish today and there's still time to share it with registrants.",
        body: [
          `**${raceMd}** is on ${when}, and your course map is still a draft, so runners can't see it yet.`,
          "Publish it today and you'll have time to send the link to registrants and print the QR code for packet pickup. It's free.",
          "Stuck on something? Just reply.",
        ],
        cta: { label: `Publish ${race}`, url: editor },
        footerReason: building,
      };
    }

    case "publish_nudge_2":
      return {
        subject: `${race}: still time to publish your map`,
        preheader: "The link and QR code work the moment you publish.",
        body: [
          `Looks like you've been working on **${raceMd}**. Nice.${c.event_date ? ` It's ${inDays(days ?? 0)}, and` : " It's"} the map is still a draft, so runners can't open it yet.`,
          "Once you publish, the link and QR code work right away, and anything you change after that updates the live map.",
        ],
        cta: { label: `Publish ${race}`, url: editor },
        footerReason: building,
      };

    case "published": {
      const publicUrl = c.event_slug ? `${ctx.baseUrl}/event/${c.event_slug}` : null;
      return {
        subject: `${race} is live. Here's how to get it to runners`,
        preheader: "Three places a race map does the most work.",
        body: [
          publicUrl ? `**${raceMd}** is live: [${publicUrl.replace(/^https:\/\//, "")}](${publicUrl})` : `**${raceMd}** is live.`,
          "Three places it does the most work:",
          [
            "1. **Your registration confirmation email or race website.** Paste the link.",
            "2. **Packet pickup and the start line.** Print the QR code (Share → QR code in the editor).",
            "3. **Your volunteers.** Send them the same link so everyone sees the same aid-station plan.",
          ].join("\n"),
          "Anything you change in the editor updates the live map, so you can keep tweaking right up to race day.",
        ],
        cta: { label: "Get your QR code", url: link(ctx, c.email_key, `/editor?id=${c.event_id}&share=1`) },
        footerReason: building,
      };
    }

    case "race_week": {
      const day = c.event_date ? weekday(c.event_date) : "race day";
      const pro = c.is_pro
        ? `Your Ops Center is ready for race morning: [open it](${link(ctx, c.email_key, `/dashboard/events/${c.event_id}`)}).`
        : `On race morning, Pro adds live runner tracking, a live Ops Center, volunteer check-ins on the public map, and a way to email everyone who subscribed. [See what Pro adds](${link(ctx, c.email_key, "/pro")}).`;
      return {
        subject: `Race week for ${race}: a quick checklist`,
        preheader: c.view_count > 0
          ? `Your map's been opened ${plural(c.view_count, "time")} so far.`
          : "Checklist PDF, QR codes, and the volunteer link.",
        body: [
          `**${raceMd}** is on ${day}.${c.view_count > 0 ? ` Your map has been opened ${plural(c.view_count, "time")} so far.` : ""}`,
          "Race-week checklist:",
          [
            "- Download the race-day checklist PDF for your crew",
            "- Print QR codes for the start, finish and aid stations",
            "- Send volunteers the map link",
          ].join("\n"),
          pro,
          `Good luck on ${day}.`,
        ],
        cta: { label: "Download the race-day checklist", url: link(ctx, c.email_key, `/dashboard?checklist=${c.event_id}`) },
        footerReason: building,
      };
    }

    case "post_race": {
      const subject = c.view_count > 0 ? `${race}: your map was opened ${plural(c.view_count, "time")}` : `How did ${race} go?`;
      return {
        subject,
        preheader: "Two quick questions, one sentence each.",
        body: [
          `Hope **${raceMd}** went well!${c.view_count > 0 ? ` Your course map was opened **${plural(c.view_count, "time")}**.` : ""}`,
          "Two quick questions, if you have a minute. Just hit reply with a sentence or two:",
          [
            "1. Did runners or volunteers actually use the map on race day?",
            "2. What's the one thing you wish it had done?",
          ].join("\n"),
          "And if it helped, a sentence I can quote on the site would mean a lot. Just add \"OK to quote\".",
        ],
        cta: { label: "Reply to Kevin", url: replyUrl(ctx, subject) },
        secondary: ctx.feedbackUrl
          ? { label: "Or answer in a 60-second form", url: ctx.feedbackUrl }
          : undefined,
        footerReason: `You're getting this because you made a map for ${race} on Hereday.`,
      };
    }

    case "never_published": {
      const subject = `Quick question about ${race}`;
      return {
        subject,
        preheader: "One line back would really help.",
        body: [
          `I noticed the map for **${raceMd}** never got published. No problem at all, but I'd love to know why. Was it something about Hereday, or did plans just change?`,
          "One line back would really help me fix the right thing.",
        ],
        cta: { label: "Reply to Kevin", url: replyUrl(ctx, subject) },
        footerReason: `You're getting this because you started a map for ${race} on Hereday.`,
      };
    }

    case "next_year": {
      const next = nextYearName(race, c.event_date);
      return {
        subject: `Planning ${next.name}?`,
        preheader: "Last year's course and markers are saved. Copy them in one click.",
        body: [
          `**${raceMd}** was about this time last year, so you might be starting to plan ${next.year}.`,
          `Your course, aid stations and markers are all saved. Make a copy for ${next.year}, change the date, and adjust whatever moved.`,
        ],
        cta: { label: `Copy ${race} for ${next.year}`, url: link(ctx, c.email_key, `/dashboard?duplicate=${c.event_id}`) },
        footerReason: `You're getting this because you made a map for ${race} on Hereday.`,
      };
    }

    case "paywall": {
      const t = c.paywall_trigger;
      const limit = t === "routes"
        ? `the free plan's ${FREE_ROUTES}-route limit`
        : t === "pois"
          ? `the free plan's ${FREE_MARKERS}-marker limit`
          : t === "branding"
            ? "the custom branding lock"
            : "a Pro feature";
      const adds = t === "branding"
        ? "puts your logo and all your sponsors on the map, and drops the Hereday footer"
        : t === "routes" || t === "pois"
          ? "removes it, and adds your logo, live runner tracking and an Ops Center for race morning"
          : "unlocks it, along with your logo, live runner tracking and an Ops Center for race morning";
      return {
        subject: `About the limit you hit on ${race}`,
        preheader: "$49 for this event, one time. Not a subscription.",
        body: [
          `You ran into ${limit} on **${raceMd}**. Pro ${adds}. It's $49 for this event, one time, not a subscription.`,
          "If the price is what's in the way, reply and tell me about your race.",
        ],
        cta: { label: "See what Pro includes", url: link(ctx, c.email_key, "/pro") },
        footerReason: building,
      };
    }
  }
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

// Logo: public/email/hereday-logo.png, 360×110, shown at half size.
const LOGO_PATH = "/email/hereday-logo.png";
const LOGO_W = 150;
const LOGO_H = 46;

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
    .replace(/\*\*([^*\n]+?)\*\*/g, `<strong style="color:${NAVY};">$1</strong>`)
    .replace(
      /\[([^\]]+?)\]\((https?:\/\/[^\s)]+?)\)/g,
      `<a href="$2" style="color:${BLUE};font-weight:600;text-decoration:underline;">$1</a>`,
    ));
}

const TEXT = `font-family:${FONT};font-size:16px;line-height:1.65;color:${INK};`;

function blockHtml(p: string): string {
  const lines = p.split("\n");
  const li = (html: string) => `<li style="${TEXT}margin:0 0 6px;padding-left:4px;">${html}</li>`;
  if (lines.every((l) => /^- /.test(l))) {
    return `<ul style="margin:0 0 18px;padding-left:22px;">${lines.map((l) => li(inlineHtml(l.slice(2)))).join("")}</ul>`;
  }
  if (lines.every((l) => /^\d+\. /.test(l))) {
    return `<ol style="margin:0 0 18px;padding-left:22px;">${lines.map((l) => li(inlineHtml(l.replace(/^\d+\. /, "")))).join("")}</ol>`;
  }
  return `<p style="${TEXT}margin:0 0 18px;">${lines.map(inlineHtml).join("<br>")}</p>`;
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
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#F8FAFC;border:1px solid ${LINE};border-radius:10px;">
                    <tr>
                      <td style="padding:14px 18px;font-family:${FONT};">
                        <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">Your race</div>
                        <div style="font-size:18px;line-height:26px;font-weight:700;color:${NAVY};padding-top:2px;">${escapeHtml(p.title)}&nbsp; <span style="display:inline-block;vertical-align:2px;padding:2px 10px;border-radius:999px;background-color:${pill.bg};color:${pill.fg};font-size:12px;line-height:18px;font-weight:700;white-space:nowrap;">${escapeHtml(p.pill.text)}</span></div>
                        <div style="font-size:14px;line-height:20px;color:${MUTED};padding-top:2px;">${escapeHtml(p.meta)}</div>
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

  const ctaHtml = d.cta ? buttonHtml(d.cta) : "";
  const secondaryHtml = d.secondary
    ? `<p style="${TEXT}font-size:15px;margin:4px 0 0;"><a href="${escapeHtml(d.secondary.url)}" style="color:${BLUE};font-weight:600;text-decoration:underline;">${escapeHtml(d.secondary.label)}</a></p>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>${escapeHtml(d.subject)}</title>
    <style>
      :root { color-scheme: light; supported-color-schemes: light; }
      @media only screen and (max-width: 620px) {
        .outer { padding: 16px 10px !important; }
        .pad { padding-left: 22px !important; padding-right: 22px !important; }
        .btn-wrap { width: 100% !important; }
        .btn { display: block !important; text-align: center !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:${PAGE};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(d.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${PAGE}" style="background-color:${PAGE};">
      <tr>
        <td align="center" class="outer" style="padding:32px 16px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background-color:#FFFFFF;border:1px solid ${LINE};border-radius:14px;border-collapse:separate;overflow:hidden;">
            <tr>
              <td height="6" bgcolor="${BLUE}" style="height:6px;font-size:0;line-height:0;background-color:${BLUE};background-image:linear-gradient(90deg,${BLUE} 0%,#38BDF8 55%,${ORANGE} 100%);border-radius:14px 14px 0 0;">&nbsp;</td>
            </tr>
            <tr>
              <td class="pad" style="padding:26px 36px 18px;">
                <a href="${escapeHtml(home)}" style="text-decoration:none;"><img src="${escapeHtml(logo)}" width="${LOGO_W}" height="${LOGO_H}" alt="Hereday" style="display:block;border:0;outline:none;width:${LOGO_W}px;height:${LOGO_H}px;font-family:${FONT};font-size:22px;font-weight:700;color:${NAVY};"></a>
              </td>
            </tr>
            <tr>
              <td class="pad" style="padding:0 36px 24px;">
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
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top:1px solid ${LINE};">
                  <tr>
                    <td style="padding-top:18px;font-family:${FONT};">
                      <div style="font-size:16px;line-height:22px;font-weight:700;color:${NAVY};">Kevin</div>
                      <div style="font-size:14px;line-height:20px;color:${MUTED};">Founder, Hereday &middot; just hit reply, it comes straight to me</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;">
            <tr>
              <td align="center" style="padding:20px 24px 8px;font-family:${FONT};font-size:12px;line-height:1.7;color:#94A3B8;">
                ${escapeHtml(d.footerReason)}<br>
                <a href="${escapeHtml(ctx.unsubscribeUrl)}" style="color:#64748B;text-decoration:underline;">Unsubscribe from these emails</a> &middot; <a href="${escapeHtml(home)}" style="color:#64748B;text-decoration:underline;">hereday.io</a>${address ? `<br>Hereday LLC &middot; ${escapeHtml(address)}` : ""}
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
    ...(d.cta && !d.cta.url.startsWith("mailto:") ? [`${d.cta.label}: ${d.cta.url}`, ""] : []),
    ...(d.secondary ? [`${d.secondary.label}: ${d.secondary.url}`, ""] : []),
    "Kevin",
    "Founder, Hereday",
    "",
    "--",
    d.footerReason,
    `Unsubscribe: ${ctx.unsubscribeUrl}`,
    ...(address ? [`Hereday LLC · ${address}`] : []),
  ].join("\n");

  return { subject: d.subject, preheader: d.preheader, html, text };
}

/** Sample data for every email, for the admin "send me a test" button. */
export function sampleCandidates(email: string, today: string): LifecycleCandidate[] {
  const plus = (n: number) => {
    const d = utcNoon(today);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const base = {
    user_id: "00000000-0000-0000-0000-000000000000",
    event_id: "00000000-0000-0000-0000-000000000000",
    email,
    first_name: "Kevin",
    event_name: "Riverside Turkey Trot",
    event_slug: "riverside-turkey-trot",
    is_pro: false,
    route_count: 2,
    poi_count: 9,
    view_count: 0,
    paywall_trigger: null,
  };
  const at: Record<LifecycleKey, Partial<LifecycleCandidate>> = {
    resume_draft: { event_date: plus(30) },
    publish_nudge: { event_date: plus(6) },
    publish_nudge_2: { event_date: plus(3) },
    published: { event_date: plus(20) },
    race_week: { event_date: plus(5), view_count: 214 },
    post_race: { event_date: plus(-2), view_count: 412 },
    never_published: { event_date: plus(-3) },
    next_year: { event_date: plus(66 - 365), event_name: "Riverside Turkey Trot 2026" },
    paywall: { event_date: plus(40), paywall_trigger: "routes" },
  };
  return LIFECYCLE_KEYS.map((k) => ({ ...base, event_date: null, ...at[k], email_key: k }) as LifecycleCandidate);
}
