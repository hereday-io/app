-- Organizer lifecycle emails (plan: agents/email_lifecycle_strategy.md).
--
-- Behaviour-triggered emails from Kevin to organizers about the event
-- they're building: finish it, publish it, share it, race week, how did
-- it go, and next year. The rules live here, in one SQL function, so
-- they can be tested against real Postgres (npm run test:db). The
-- lifecycle-emails edge function only renders, sends and logs.
--
--   profiles.lifecycle_unsubscribed_at   organizer opt-out (unsubscribe link)
--   lifecycle_email_settings             one row: mode off|dry_run|live, sender,
--                                        postal address, feedback form URL
--   lifecycle_email_suppressions         people a human is already talking to
--   lifecycle_emails                     send log; also the dedupe and cap source
--   lifecycle_email_candidates(bool)     who gets what today
--   lifecycle_cron_secret_ok(text)       checks the daily cron's shared secret
--
-- Starts in dry_run: the daily run logs what it would send and sends
-- nothing. 'live' is refused until a postal address is set (CAN-SPAM).
--
-- Re-runnable: every statement is IF NOT EXISTS / OR REPLACE / guarded.

-- ── Opt-out ───────────────────────────────────────────────────────────
-- Only the unsubscribe edge function (service_role) writes it.
-- authenticated has column-level UPDATE on profiles, so a new column is
-- not client-writable unless granted.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS lifecycle_unsubscribed_at TIMESTAMPTZ;

-- ── Settings ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.lifecycle_email_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  mode TEXT NOT NULL DEFAULT 'dry_run' CHECK (mode IN ('off', 'dry_run', 'live')),
  from_address TEXT NOT NULL DEFAULT 'Kevin at Hereday <kevin@hereday.io>',
  reply_to TEXT NOT NULL DEFAULT 'kevin@hereday.io',
  postal_address TEXT,
  feedback_url TEXT CHECK (feedback_url IS NULL OR feedback_url ~ '^https://'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT lifecycle_live_needs_postal_address
    CHECK (mode <> 'live' OR NULLIF(btrim(postal_address), '') IS NOT NULL)
);
INSERT INTO public.lifecycle_email_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.lifecycle_email_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.lifecycle_email_settings TO service_role;

-- ── Suppressions ──────────────────────────────────────────────────────
-- Early-adopter cohort, test accounts, anyone Kevin is emailing by hand.
CREATE TABLE IF NOT EXISTS public.lifecycle_email_suppressions (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.lifecycle_email_suppressions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.lifecycle_email_suppressions TO service_role;

-- ── Send log ──────────────────────────────────────────────────────────
-- status: sending (claimed, Resend call in flight), sent, failed (retried
-- on the next run), dry_run (what a dry run would have sent).
CREATE TABLE IF NOT EXISTS public.lifecycle_emails (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_id UUID REFERENCES public.events(id) ON DELETE SET NULL,
  email_key TEXT NOT NULL CHECK (email_key IN (
    'resume_draft', 'publish_nudge', 'publish_nudge_2', 'published',
    'race_week', 'post_race', 'never_published', 'next_year', 'paywall')),
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'dry_run')),
  to_email TEXT,
  subject TEXT,
  resend_id TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);
-- Each email goes out once per event. The index is also the claim: a
-- second concurrent run can't insert a 'sending' row for the same pair.
CREATE UNIQUE INDEX IF NOT EXISTS lifecycle_emails_once
  ON public.lifecycle_emails (event_id, email_key) WHERE status IN ('sending', 'sent');
CREATE UNIQUE INDEX IF NOT EXISTS lifecycle_emails_dry_run_once
  ON public.lifecycle_emails (event_id, email_key) WHERE status = 'dry_run';
CREATE INDEX IF NOT EXISTS lifecycle_emails_user_recent
  ON public.lifecycle_emails (user_id, created_at DESC);
ALTER TABLE public.lifecycle_emails ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.lifecycle_emails TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.lifecycle_emails_id_seq TO service_role;

-- Service role only. Prod still applies Supabase's old default grants to
-- new tables, so take them back explicitly (RLS with no policies already
-- hides every row; this removes the commands too).
REVOKE ALL ON public.lifecycle_email_settings, public.lifecycle_email_suppressions,
              public.lifecycle_emails FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.lifecycle_emails_id_seq FROM anon, authenticated;

-- ── Who gets what today ───────────────────────────────────────────────
-- One row per organizer at most: their most important email today.
-- p_simulate = true counts earlier dry_run rows as sent, so a dry run
-- logs exactly what live mode would have done day by day.
--
-- "Today" is the America/Chicago date: event_date has no timezone and
-- almost every organizer is in the US.
CREATE OR REPLACE FUNCTION public.lifecycle_email_candidates(p_simulate BOOLEAN DEFAULT false)
RETURNS TABLE (
  user_id UUID,
  event_id UUID,
  email_key TEXT,
  email TEXT,
  first_name TEXT,
  event_name TEXT,
  event_date DATE,
  event_slug TEXT,
  is_pro BOOLEAN,
  route_count INT,
  poi_count INT,
  view_count INT,
  paywall_trigger TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH params AS (
    SELECT (now() AT TIME ZONE 'America/Chicago')::date AS today
  ),
  counted AS (
    SELECT l.user_id, l.event_id, l.email_key, l.created_at
    FROM public.lifecycle_emails l
    WHERE l.status IN ('sending', 'sent') OR (p_simulate AND l.status = 'dry_run')
  ),
  organizers AS (
    SELECT u.id AS user_id,
           u.email::text AS email,
           COALESCE(
             NULLIF(u.raw_user_meta_data->>'given_name', ''),
             NULLIF(u.raw_user_meta_data->>'full_name', ''),
             NULLIF(u.raw_user_meta_data->>'name', ''),
             CASE WHEN p.display_name IS DISTINCT FROM split_part(u.email::text, '@', 1)
                  THEN p.display_name END
           ) AS name_source
    FROM auth.users u
    JOIN public.profiles p ON p.user_id = u.id
    WHERE u.email IS NOT NULL
      AND u.email_confirmed_at IS NOT NULL
      AND p.lifecycle_unsubscribed_at IS NULL
      AND NOT COALESCE(p.is_admin, false)
      AND NOT COALESCE(p.is_sales, false)
      AND u.email::text NOT ILIKE '%@hereday.io'
      AND NOT EXISTS (SELECT 1 FROM public.lifecycle_email_suppressions s WHERE s.user_id = u.id)
      -- Marked do-not-contact in the CRM, as a person or an organization.
      AND NOT EXISTS (
        SELECT 1 FROM public.crm_contacts c
        LEFT JOIN public.crm_accounts a ON a.id = c.account_id
        WHERE c.user_id = u.id AND (c.do_not_contact OR COALESCE(a.do_not_contact, false)))
      -- A rep or Kevin touched their deal in the last 7 days: a human is
      -- already in the conversation.
      AND NOT EXISTS (
        SELECT 1
        FROM public.crm_deals d
        JOIN public.crm_activities act ON act.deal_id = d.id AND act.voided_at IS NULL
        WHERE act.occurred_at > now() - interval '7 days'
          AND (
            EXISTS (SELECT 1 FROM public.crm_contacts c
                    WHERE c.id = d.primary_contact_id AND c.user_id = u.id)
            OR EXISTS (SELECT 1 FROM public.crm_event_links el
                       JOIN public.events e2 ON e2.id = el.event_id
                       WHERE el.deal_id = d.id AND el.disposition = 'linked' AND e2.user_id = u.id)))
  ),
  ev AS (
    SELECT e.id AS event_id, e.user_id, e.name, e.event_date, e.slug, e.status,
           e.route_count, e.poi_count, e.updated_at,
           e.paid_at IS NOT NULL AS is_pro,
           (SELECT min(pe.created_at) FROM public.product_events pe
             WHERE pe.event_id = e.id AND pe.event_type = 'event_published') AS first_published_at,
           (SELECT count(*) FROM public.product_events pe
             WHERE pe.event_id = e.id AND pe.event_type = 'public_view'
               AND pe.user_id IS DISTINCT FROM e.user_id)::int AS view_count,
           pw.created_at AS last_paywall_at,
           pw.properties->>'trigger' AS paywall_trigger
    FROM public.events e
    JOIN organizers o ON o.user_id = e.user_id
    LEFT JOIN LATERAL (
      SELECT pe.created_at, pe.properties FROM public.product_events pe
      WHERE pe.event_id = e.id AND pe.event_type = 'paywall_hit'
      ORDER BY pe.created_at DESC LIMIT 1
    ) pw ON true
  ),
  rules AS (
    -- E2: race within a week, map still a draft.
    SELECT ev.*, 'publish_nudge'::text AS email_key, 1 AS rank
    FROM ev, params
    WHERE ev.status = 'draft' AND ev.route_count > 0
      AND ev.event_date BETWEEN params.today + 2 AND params.today + 7
    UNION ALL
    -- E2b: second publish nudge, only if they edited after the first.
    SELECT ev.*, 'publish_nudge_2', 1
    FROM ev, params
    WHERE ev.status = 'draft' AND ev.route_count > 0
      AND ev.event_date BETWEEN params.today + 2 AND params.today + 3
      AND EXISTS (SELECT 1 FROM counted c
                  WHERE c.event_id = ev.event_id AND c.email_key = 'publish_nudge'
                    AND c.created_at < ev.updated_at
                    AND c.created_at < now() - interval '20 hours')
    UNION ALL
    -- E4: published, race in about 5 days.
    SELECT ev.*, 'race_week', 2
    FROM ev, params
    WHERE ev.status = 'published'
      AND ev.event_date BETWEEN params.today + 3 AND params.today + 5
    UNION ALL
    -- E3: published for the first time in the last 3 days, race still ahead.
    SELECT ev.*, 'published', 3
    FROM ev, params
    WHERE ev.status = 'published'
      AND ev.first_published_at > now() - interval '3 days'
      AND (ev.event_date IS NULL OR ev.event_date >= params.today + 1)
    UNION ALL
    -- P1: hit a free-plan limit 1–4 days ago and still not Pro.
    SELECT ev.*, 'paywall', 4
    FROM ev, params
    WHERE NOT ev.is_pro
      AND ev.last_paywall_at BETWEEN now() - interval '4 days' AND now() - interval '20 hours'
      AND (ev.event_date IS NULL OR ev.event_date >= params.today)
    UNION ALL
    -- E1: draft left alone for a day (but not abandoned for over a week),
    -- and the publish nudge doesn't apply.
    SELECT ev.*, 'resume_draft', 5
    FROM ev, params
    WHERE ev.status = 'draft'
      AND ev.updated_at BETWEEN now() - interval '7 days' AND now() - interval '20 hours'
      AND (ev.event_date IS NULL OR ev.event_date >= params.today + 2)
      AND NOT (ev.route_count > 0 AND COALESCE(ev.event_date <= params.today + 7, false))
      AND NOT EXISTS (SELECT 1 FROM counted c
                      WHERE c.event_id = ev.event_id AND c.email_key = 'publish_nudge')
    UNION ALL
    -- E5a: race was 2–7 days ago and the map went out.
    SELECT ev.*, 'post_race', 6
    FROM ev, params
    WHERE (ev.status = 'published' OR ev.first_published_at IS NOT NULL)
      AND ev.event_date BETWEEN params.today - 7 AND params.today - 2
    UNION ALL
    -- E5b: race was 2–7 days ago and the map never went out.
    SELECT ev.*, 'never_published', 6
    FROM ev, params
    WHERE ev.status = 'draft' AND ev.first_published_at IS NULL AND ev.route_count > 0
      AND ev.event_date BETWEEN params.today - 7 AND params.today - 2
    UNION ALL
    -- E6: about 10 weeks before the anniversary, unless next year's
    -- event already exists.
    SELECT ev.*, 'next_year', 7
    FROM ev, params
    WHERE ev.route_count > 0
      AND ev.event_date < params.today
      AND params.today BETWEEN (ev.event_date + interval '1 year')::date - 70
                           AND (ev.event_date + interval '1 year')::date - 63
      AND NOT EXISTS (SELECT 1 FROM public.events later
                      WHERE later.user_id = ev.user_id
                        AND later.event_date > ev.event_date + 180)
  ),
  allowed AS (
    SELECT r.*
    FROM rules r, params
    -- Once per event.
    WHERE NOT EXISTS (SELECT 1 FROM counted c
                      WHERE c.event_id = r.event_id AND c.email_key = r.email_key)
      -- At most 5 per event, not counting next year's reminder.
      AND (r.email_key = 'next_year'
           OR (SELECT count(*) FROM counted c
               WHERE c.event_id = r.event_id AND c.email_key <> 'next_year') < 5)
      -- One email per organizer every 3 days, every 2 in race week. A few
      -- hours short so a daily run doesn't slip a day on clock jitter.
      AND NOT EXISTS (
        SELECT 1 FROM counted c
        WHERE c.user_id = r.user_id
          AND c.created_at > now() - CASE
                WHEN r.event_date BETWEEN params.today - 1 AND params.today + 7
                  THEN interval '44 hours'
                ELSE interval '68 hours' END)
  ),
  ranked AS (
    SELECT a.*, row_number() OVER (
             PARTITION BY a.user_id
             ORDER BY a.rank, a.event_date NULLS LAST, a.event_id) AS n
    FROM allowed a
  )
  SELECT r.user_id, r.event_id, r.email_key, o.email,
         btrim(split_part(btrim(o.name_source), ' ', 1)) AS first_name,
         r.name, r.event_date, r.slug, r.is_pro, r.route_count, r.poi_count,
         r.view_count, r.paywall_trigger
  FROM ranked r
  JOIN organizers o ON o.user_id = r.user_id
  WHERE r.n = 1
  ORDER BY r.rank, r.event_date NULLS LAST;
$$;
REVOKE ALL ON FUNCTION public.lifecycle_email_candidates(BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lifecycle_email_candidates(BOOLEAN) TO service_role;

-- ── Daily cron ────────────────────────────────────────────────────────
-- The cron job authenticates to the edge function with a random secret
-- kept in Vault. The function asks this to compare, so the secret never
-- needs copying into the function's environment.
CREATE OR REPLACE FUNCTION public.lifecycle_cron_secret_ok(p_secret TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret TEXT;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;
  EXECUTE $q$SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name = 'lifecycle_cron_secret' LIMIT 1$q$ INTO v_secret;
  RETURN v_secret IS NOT NULL AND length(v_secret) >= 32 AND p_secret = v_secret;
END;
$$;
REVOKE ALL ON FUNCTION public.lifecycle_cron_secret_ok(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lifecycle_cron_secret_ok(TEXT) TO service_role;

-- On Supabase: enable pg_cron + pg_net, create the secret once (random,
-- generated here, never in the repo), and schedule 15:00 UTC daily
-- (9am Chicago in winter, 10am in summer). Skipped where the extensions
-- don't exist (the PGlite test harness).
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net')
     OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE NOTICE 'pg_cron, pg_net or vault unavailable: lifecycle-emails cron not scheduled';
    RETURN;
  END IF;

  EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog';
  EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions';

  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'lifecycle_cron_secret') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
                                'lifecycle_cron_secret',
                                'Shared secret: pg_cron → lifecycle-emails edge function');
  END IF;

  PERFORM cron.schedule(
    'lifecycle-emails-daily',
    '0 15 * * *',
    $cmd$
      SELECT net.http_post(
        url := 'https://vbhpvboccvufdkujgnmd.supabase.co/functions/v1/lifecycle-emails',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets
                            WHERE name = 'lifecycle_cron_secret' LIMIT 1)),
        body := '{"action":"run"}'::jsonb,
        timeout_milliseconds := 120000)
    $cmd$);
END;
$do$;
