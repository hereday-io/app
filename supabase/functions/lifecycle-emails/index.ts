// Organizer lifecycle emails (agents/email_lifecycle_strategy.md).
//
// Who gets what is decided in SQL (lifecycle_email_candidates, migration
// 20261217140000); this function renders (copy.ts), sends through Resend
// and logs to lifecycle_emails.
//
// POST body { action }:
//   run       the daily pass. Called by pg_cron with the x-cron-secret
//             header (checked against Vault), or by an admin ("Run now").
//             mode off: nothing. dry_run: logs what it would send, sends
//             nothing. live: sends.
//   overview  admin: settings, the next run's emails fully rendered, and
//             the recent log.
//   settings  admin: { mode?, postal_address?, feedback_url? }
//   test      admin: every email version (or { variants }) rendered with
//             sample data and sent to the admin's own address, subject
//             "[Test] …". With { draft: { variant, fields } } it sends that
//             one version with unsaved edits. Logs nothing, works in any mode.
//   template_save     admin: { variant, fields } saves edited words, or
//             { variant, fields: null } goes back to the built-in words.
//   template_history  admin: { variant } its saved versions, newest first.
//
// Deployed with verify_jwt = false: the cron call carries no JWT. Admin
// actions check the caller's JWT and profiles.is_admin themselves.
//
// Secrets: RESEND_API_KEY and UNSUBSCRIBE_HMAC_SECRET (both already set
// for send-event-update). Sender, postal address and mode live in the
// lifecycle_email_settings row, edited from /admin/emails. Edited words
// live in lifecycle_email_templates (newest row per variant).

import { requireAdmin } from "../_shared/adminAuth.ts";
import { getServiceClient } from "../_shared/db.ts";
import { corsHeaders, json } from "../_shared/http.ts";
import { reportError } from "../_shared/report.ts";
import { signUnsubscribeToken } from "../_shared/unsubscribeToken.ts";
import {
  LIFECYCLE_LABELS,
  type LifecycleCandidate,
  type RenderedEmail,
  type TemplateFields,
  type TemplateOverrides,
  VARIANT_IDS,
  type VariantId,
  checkTemplate,
  chicagoToday,
  defaultTemplate,
  isVariantId,
  renderLifecycleEmail,
  sampleCandidate,
} from "./copy.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const PUBLIC_BASE_URL = Deno.env.get("PUBLIC_BASE_URL") ?? "https://hereday.io";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";

type Mode = "off" | "dry_run" | "live";
interface Settings {
  mode: Mode;
  from_address: string;
  reply_to: string;
  postal_address: string | null;
  feedback_url: string | null;
  updated_at: string;
}

type Service = ReturnType<typeof getServiceClient>;

async function loadSettings(service: Service): Promise<Settings> {
  const { data, error } = await service
    .from("lifecycle_email_settings")
    .select("mode, from_address, reply_to, postal_address, feedback_url, updated_at")
    .maybeSingle();
  if (error || !data) throw new Error(`settings: ${error?.message ?? "row missing"}`);
  return data as Settings;
}

async function loadCandidates(service: Service, simulate: boolean): Promise<LifecycleCandidate[]> {
  const { data, error } = await service.rpc("lifecycle_email_candidates", { p_simulate: simulate });
  if (error) throw new Error(`candidates: ${error.message}`);
  return (data ?? []) as LifecycleCandidate[];
}

interface SavedTemplate {
  fields: Partial<TemplateFields>;
  saved_at: string;
}

/** The newest saved row per variant; a NULL row means "built-in words". */
async function loadTemplates(service: Service): Promise<Record<string, SavedTemplate>> {
  const { data, error } = await service
    .from("lifecycle_email_templates")
    .select("variant, fields, created_at")
    .order("id", { ascending: false })
    .limit(2000);
  if (error) throw new Error(`templates: ${error.message}`);
  const current: Record<string, SavedTemplate> = {};
  const seen = new Set<string>();
  for (const row of data ?? []) {
    if (seen.has(row.variant)) continue;
    seen.add(row.variant);
    if (row.fields) current[row.variant] = { fields: row.fields as Partial<TemplateFields>, saved_at: row.created_at };
  }
  return current;
}

const overridesOf = (saved: Record<string, SavedTemplate>): TemplateOverrides =>
  Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, v.fields])) as TemplateOverrides;

/** Only the known text fields, so nothing else can be stored or rendered. */
function cleanFields(raw: unknown): Partial<TemplateFields> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Partial<TemplateFields> = {};
  for (const k of ["subject", "preheader", "body", "button", "link"] as const) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "string") out[k] = v.replace(/\r\n?/g, "\n");
  }
  return out;
}

// Resend's default limit is a few requests a second; stay under it.
const SEND_GAP_MS = 600;
const pause = () => new Promise((r) => setTimeout(r, SEND_GAP_MS));

interface Prepared {
  email: RenderedEmail;
  oneClickUrl: string;
}

async function prepare(
  c: LifecycleCandidate,
  settings: Settings,
  templates: TemplateOverrides,
): Promise<Prepared> {
  const token = await signUnsubscribeToken({ a: "o", e: c.event_id, i: c.user_id });
  const email = renderLifecycleEmail(c, {
    baseUrl: PUBLIC_BASE_URL,
    today: chicagoToday(),
    unsubscribeUrl: `${PUBLIC_BASE_URL}/unsubscribe/${token}`,
    postalAddress: settings.postal_address,
    feedbackUrl: settings.feedback_url,
    replyTo: settings.reply_to,
    templates,
  });
  // RFC 8058 one-click goes straight to the unsubscribe function, which
  // accepts a POST with the token in the path.
  return { email, oneClickUrl: `${SUPABASE_URL}/functions/v1/unsubscribe/${token}` };
}

async function sendViaResend(
  settings: Settings,
  to: string,
  p: Prepared,
  opts: { subjectPrefix?: string; idempotencyKey?: string } = {},
): Promise<{ ok: true; id: string | null } | { ok: false; detail: string }> {
  if (!RESEND_API_KEY) return { ok: false, detail: "RESEND_API_KEY not configured" };
  const headers: Record<string, string> = {
    Authorization: `Bearer ${RESEND_API_KEY}`,
    "Content-Type": "application/json",
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({
      from: settings.from_address,
      to: [to],
      reply_to: settings.reply_to,
      subject: `${opts.subjectPrefix ?? ""}${p.email.subject}`,
      html: p.email.html,
      text: p.email.text,
      headers: {
        "List-Unsubscribe": `<${p.oneClickUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    }),
  });
  if (!resp.ok) return { ok: false, detail: `${resp.status} ${(await resp.text()).slice(0, 500)}` };
  const body = await resp.json().catch(() => ({}));
  return { ok: true, id: (body as { id?: string }).id ?? null };
}

const isUniqueViolation = (e: { code?: string } | null) => e?.code === "23505";

async function run(service: Service, trigger: "cron" | "admin") {
  const settings = await loadSettings(service);
  if (settings.mode === "off") return { mode: settings.mode, trigger, candidates: 0, logged: 0, sent: 0, failed: 0 };

  const simulate = settings.mode === "dry_run";
  const candidates = await loadCandidates(service, simulate);
  const templates = overridesOf(await loadTemplates(service));
  let logged = 0;
  let sent = 0;
  let failed = 0;

  for (const c of candidates) {
    let prepared: Prepared;
    try {
      prepared = await prepare(c, settings, templates);
    } catch (e) {
      failed++;
      console.error("[lifecycle-emails] render failed", c.email_key, c.event_id, e);
      continue;
    }
    const base = {
      user_id: c.user_id,
      event_id: c.event_id,
      email_key: c.email_key,
      to_email: c.email,
      subject: prepared.email.subject,
    };

    if (simulate) {
      const { error } = await service.from("lifecycle_emails").insert({ ...base, status: "dry_run" });
      if (error && !isUniqueViolation(error)) console.error("[lifecycle-emails] dry-run log failed", error);
      if (!error) logged++;
      continue;
    }

    // Claim first: the unique index refuses a second 'sending'/'sent' row
    // for this event and email, so an overlapping run can't double-send.
    const { data: claim, error: claimErr } = await service
      .from("lifecycle_emails")
      .insert({ ...base, status: "sending" })
      .select("id")
      .single();
    if (claimErr) {
      if (!isUniqueViolation(claimErr)) console.error("[lifecycle-emails] claim failed", claimErr);
      continue;
    }

    if (sent + failed > 0) await pause();
    const result = await sendViaResend(settings, c.email, prepared, {
      idempotencyKey: `lc-${c.event_id}-${c.email_key}`,
    });
    if (result.ok) {
      sent++;
      await service.from("lifecycle_emails")
        .update({ status: "sent", resend_id: result.id, sent_at: new Date().toISOString() })
        .eq("id", claim.id);
    } else {
      failed++;
      await service.from("lifecycle_emails")
        .update({ status: "failed", error: result.detail })
        .eq("id", claim.id);
      console.error("[lifecycle-emails] send failed", c.email_key, c.event_id, result.detail);
    }
  }

  if (failed > 0) {
    reportError("lifecycle-emails", new Error(`${failed} lifecycle email(s) failed`), {
      severity: "warning",
      stage: "send",
      failed,
      sent,
    });
  }
  return { mode: settings.mode, trigger, candidates: candidates.length, logged, sent, failed };
}

async function overview(service: Service) {
  const settings = await loadSettings(service);
  const saved = await loadTemplates(service);
  const templates = overridesOf(saved);
  // Preview what the next run would do in the current mode.
  const candidates = await loadCandidates(service, settings.mode !== "live");
  const upcoming = [];
  for (const c of candidates) {
    const p = await prepare(c, settings, templates);
    upcoming.push({
      email_key: c.email_key,
      variant: p.email.variant,
      label: LIFECYCLE_LABELS[c.email_key],
      to: c.email,
      event_id: c.event_id,
      event_name: c.event_name,
      event_date: c.event_date,
      subject: p.email.subject,
      preheader: p.email.preheader,
      html: p.email.html,
      text: p.email.text,
    });
  }
  const { data: recent, error } = await service
    .from("lifecycle_emails")
    .select("id, event_id, email_key, status, to_email, subject, error, created_at, sent_at, events(name, status)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`log: ${error.message}`);
  return {
    settings,
    resend_configured: Boolean(RESEND_API_KEY),
    labels: LIFECYCLE_LABELS,
    templates: saved,
    upcoming,
    recent: recent ?? [],
  };
}

async function updateSettings(service: Service, userId: string, body: Record<string, unknown>) {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: userId };
  if ("mode" in body) {
    if (!["off", "dry_run", "live"].includes(body.mode as string)) return { error: "mode must be off, dry_run or live", status: 400 };
    patch.mode = body.mode;
  }
  for (const k of ["postal_address", "feedback_url"] as const) {
    if (k in body) {
      const v = typeof body[k] === "string" ? (body[k] as string).trim() : "";
      if (v.length > 300) return { error: `${k} is too long`, status: 400 };
      patch[k] = v || null;
    }
  }
  if (patch.feedback_url && !/^https:\/\/\S+$/.test(patch.feedback_url as string)) {
    return { error: "The feedback form link must start with https://", status: 400 };
  }
  const { data, error } = await service
    .from("lifecycle_email_settings")
    .update(patch)
    .eq("id", true)
    .select("mode, from_address, reply_to, postal_address, feedback_url, updated_at")
    .single();
  if (error) {
    if (error.message.includes("lifecycle_live_needs_postal_address")) {
      return { error: "Add a postal address before turning on live sending (CAN-SPAM requires one).", status: 400 };
    }
    return { error: error.message, status: 500 };
  }
  return { settings: data };
}

async function sendTests(
  service: Service,
  admin: { userId: string; email: string | null },
  body: Record<string, unknown>,
) {
  if (!admin.email) return { error: "Your account has no email address", status: 400 };
  const settings = await loadSettings(service);
  const templates = overridesOf(await loadTemplates(service));

  let wanted: VariantId[] = VARIANT_IDS;
  const draft = body.draft as { variant?: unknown; fields?: unknown } | undefined;
  if (draft) {
    // One version, with edits that aren't saved yet.
    if (!isVariantId(draft.variant)) return { error: "Unknown email", status: 400 };
    const fields = { ...defaultTemplate(draft.variant), ...cleanFields(draft.fields) };
    const check = checkTemplate(draft.variant, fields);
    if (check.errors.length) return { error: check.errors[0], status: 400 };
    templates[draft.variant] = fields;
    wanted = [draft.variant];
  } else if (Array.isArray(body.variants) && body.variants.length) {
    wanted = VARIANT_IDS.filter((id) => (body.variants as unknown[]).includes(id));
  }

  const today = chicagoToday();
  const results: Array<{ variant: VariantId; ok: boolean; detail?: string }> = [];
  for (const id of wanted) {
    if (results.length) await pause();
    const p = await prepare({ ...sampleCandidate(id, admin.email, today), user_id: admin.userId }, settings, templates);
    const r = await sendViaResend(settings, admin.email, p, { subjectPrefix: "[Test] " });
    results.push(r.ok ? { variant: id, ok: true } : { variant: id, ok: false, detail: r.detail });
  }
  return { to: admin.email, results };
}

async function saveTemplate(service: Service, userId: string, body: Record<string, unknown>) {
  if (!isVariantId(body.variant)) return { error: "Unknown email", status: 400 };
  const variant = body.variant;
  let fields: TemplateFields | null = null;
  if (body.fields !== null) {
    const cleaned = cleanFields(body.fields);
    if (!cleaned) return { error: "fields must be an object, or null to reset", status: 400 };
    const defaults = defaultTemplate(variant);
    const edited: TemplateFields = { ...defaults, ...cleaned };
    const check = checkTemplate(variant, edited);
    if (check.errors.length) return { error: check.errors.join(" "), status: 400 };
    // Saving the built-in words is the same as a reset.
    const same = (Object.keys(defaults) as Array<keyof TemplateFields>)
      .every((k) => (edited[k] ?? "") === (defaults[k] ?? ""));
    fields = same ? null : edited;
  }
  const { data, error } = await service
    .from("lifecycle_email_templates")
    .insert({ variant, fields, created_by: userId })
    .select("variant, fields, created_at")
    .single();
  if (error) return { error: error.message, status: 500 };
  return { variant: data.variant, fields: data.fields, saved_at: data.created_at };
}

async function templateHistory(service: Service, body: Record<string, unknown>) {
  if (!isVariantId(body.variant)) return { error: "Unknown email", status: 400 };
  const { data, error } = await service
    .from("lifecycle_email_templates")
    .select("id, fields, created_at")
    .eq("variant", body.variant)
    .order("id", { ascending: false })
    .limit(30);
  if (error) return { error: error.message, status: 500 };
  return { variant: body.variant, versions: data ?? [] };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, req);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    // An empty body is fine for the cron call.
  }
  const action = typeof body.action === "string" ? body.action : "run";
  const service = getServiceClient();

  try {
    const cronSecret = req.headers.get("x-cron-secret");
    if (cronSecret) {
      const { data: valid, error } = await service.rpc("lifecycle_cron_secret_ok", { p_secret: cronSecret });
      if (error || valid !== true) return json({ error: "Not authorized" }, 401, req);
      if (action !== "run") return json({ error: "Cron may only run" }, 400, req);
      const result = await run(service, "cron");
      console.log("[lifecycle-emails] cron run", result);
      return json(result, 200, req);
    }

    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;

    switch (action) {
      case "run":
        return json(await run(service, "admin"), 200, req);
      case "overview":
        return json(await overview(service), 200, req);
      case "settings": {
        const r = await updateSettings(service, admin.userId, body);
        return "error" in r ? json({ error: r.error }, r.status, req) : json(r, 200, req);
      }
      case "test": {
        const r = await sendTests(service, admin, body);
        return "error" in r ? json({ error: r.error }, r.status, req) : json(r, 200, req);
      }
      case "template_save": {
        const r = await saveTemplate(service, admin.userId, body);
        return "error" in r ? json({ error: r.error }, r.status, req) : json(r, 200, req);
      }
      case "template_history": {
        const r = await templateHistory(service, body);
        return "error" in r ? json({ error: r.error }, r.status, req) : json(r, 200, req);
      }
      default:
        return json({ error: `Unknown action: ${action}` }, 400, req);
    }
  } catch (e) {
    console.error("[lifecycle-emails] failed", action, e);
    reportError("lifecycle-emails", e, { severity: "error", stage: action });
    return json({ error: e instanceof Error ? e.message : "Failed" }, 500, req);
  }
});
