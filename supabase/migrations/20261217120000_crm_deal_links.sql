-- The links a rep opens for every deal, as fields instead of note text.
-- Requires 20261014120000_crm_source_discovered.sql.
--
-- Weekly discovery researched a race page, a contact form, last year's
-- results and the page that confirms the date for every lead, but the
-- CRM kept them as plain text in notes (or only in the import entry's
-- metadata, which the UI never shows), so reps copied URLs into the
-- browser by hand. This makes them columns the deal panel links.
--
--   * crm_deals gets race_url, contact_form_url, results_url and
--     date_source_url: http(s) URLs or null.
--   * crm_internal.deal_json returns them. contact_form_url is a way to
--     reach someone, so like email and phone it is owner/admin only;
--     everyone sees has_contact_form.
--   * crm_update_deal accepts them (refusing anything that isn't a web
--     address). It is otherwise the 20261013121000 version, which also
--     takes gmail_draft_id / gmail_draft_mailbox / gmail_thread_id: prod
--     was still on the 20261012123000 version, so this also lands those.
--   * crm_import fills them from each row through import_links, which
--     only fills blanks. import_row itself is unchanged.
--   * Backfill from the import entries' raw metadata, then the note
--     lines that just repeated a now-linked URL are removed.
--
-- Safe to run twice.

-- ─────────────────────────────────────────────────────────────────────
-- 1. Columns
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.crm_deals
  ADD COLUMN IF NOT EXISTS race_url         TEXT,
  ADD COLUMN IF NOT EXISTS contact_form_url TEXT,
  ADD COLUMN IF NOT EXISTS results_url      TEXT,
  ADD COLUMN IF NOT EXISTS date_source_url  TEXT;

ALTER TABLE public.crm_deals DROP CONSTRAINT IF EXISTS crm_deals_link_urls_check;
ALTER TABLE public.crm_deals ADD CONSTRAINT crm_deals_link_urls_check CHECK (
      (race_url         IS NULL OR (race_url         ~* '^https?://\S+$' AND length(race_url)         <= 2000))
  AND (contact_form_url IS NULL OR (contact_form_url ~* '^https?://\S+$' AND length(contact_form_url) <= 2000))
  AND (results_url      IS NULL OR (results_url      ~* '^https?://\S+$' AND length(results_url)      <= 2000))
  AND (date_source_url  IS NULL OR (date_source_url  ~* '^https?://\S+$' AND length(date_source_url)  <= 2000))
);

-- ─────────────────────────────────────────────────────────────────────
-- 2. deal_json — 20261012122000 plus the four links.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION crm_internal.deal_json(p_deal_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
  SELECT jsonb_build_object(
           'id',                 d.id,
           'slug',               d.slug,
           'race_name',          d.race_name,
           'race_date',          d.race_date,
           'date_verified',      d.date_verified,
           'town',               d.town,
           'tier',               d.tier,
           'priority',           d.priority,
           'source',             d.source,
           'stage',              d.stage,
           'effective_stage',    f.effective_stage,
           'stage_changed_at',   d.stage_changed_at,
           'outcome',            d.outcome,
           'closed_at',          d.closed_at,
           'owner_id',           d.owner_id,
           'owner_name',         crm_internal.user_label(d.owner_id),
           'claimed_at',         d.claimed_at,
           'claim_open',         f.claim_open,
           'claim_expires_at',   f.claim_expires_at,
           'is_mine',            d.owner_id IS NOT NULL AND d.owner_id = auth.uid(),
           'can_view_details',   v.can_view,
           'channel',            d.channel,
           'sent_at',            d.sent_at,
           'followed_up_at',     d.followed_up_at,
           'next_step_at',       d.next_step_at,
           'is_due',             f.is_due,
           'is_dnc',             f.is_dnc,
           'fit_flags',          to_jsonb(d.fit_flags),
           'map_type',           d.map_type,
           'course_map_url',     d.course_map_url,
           'hereday_link',       d.hereday_link,
           'account_id',         d.account_id,
           'account_name',       a.name,
           'org_type',           a.org_type,
           'has_email',          c.email IS NOT NULL,
           'has_phone',          c.phone IS NOT NULL,
           'previous_deal_id',   d.previous_deal_id,
           'created_at',         d.created_at,
           'updated_at',         d.updated_at
         )
         || jsonb_build_object(
           'race_url',           d.race_url,
           'results_url',        d.results_url,
           'date_source_url',    d.date_source_url,
           'has_contact_form',   d.contact_form_url IS NOT NULL
         )
         || jsonb_build_object(
           'map_built',           f.map_built,
           'map_published',       f.map_published,
           'customer_owns_event', f.customer_owns_event,
           'customer_published',  f.customer_published,
           'signed_up_at',        f.signed_up_at,
           'paid_at',             f.paid_at,
           'comped',              f.comped,
           'refunded',            f.refunded,
           'handed_off_at',       f.handed_off_at,
           'last_activity_at',    act.last_activity_at,
           'handoff_requested_at', act.handoff_requested_at,
           'handoff_pending',     act.handoff_requested_at IS NOT NULL
                                  AND act.handoff_requested_at > coalesce(f.handed_off_at, '-infinity'::timestamptz)
         )
         -- Owner/admin only.
         || CASE WHEN v.can_view THEN jsonb_build_object(
           'contact_id',          c.id,
           'contact_name',        c.full_name,
           'contact_email',       c.email,
           'contact_phone',       c.phone,
           'contact_form_url',    d.contact_form_url,
           'next_step',           d.next_step,
           'objection',           d.objection,
           'notes',               d.notes,
           'gmail_draft_id',      d.gmail_draft_id,
           'gmail_draft_mailbox', d.gmail_draft_mailbox,
           'gmail_thread_id',     d.gmail_thread_id
         ) ELSE '{}'::jsonb END
    FROM public.crm_deals d
    JOIN crm_internal.deal_facts f ON f.deal_id = d.id
    LEFT JOIN public.crm_accounts a ON a.id = d.account_id
    LEFT JOIN public.crm_contacts c ON c.id = d.primary_contact_id
    CROSS JOIN LATERAL (SELECT crm_internal.can_view(d.owner_id) AS can_view) v
    LEFT JOIN LATERAL (
      SELECT max(x.occurred_at)                                              AS last_activity_at,
             max(x.occurred_at) FILTER (WHERE x.type = 'handoff_requested') AS handoff_requested_at
        FROM public.crm_activities x
       WHERE x.deal_id = d.id AND x.voided_at IS NULL
    ) act ON true
   WHERE d.id = p_deal_id;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 3. crm_update_deal — 20261013121000 plus the four links.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_update_deal(
  p_deal_id             UUID,
  p_patch               JSONB,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_deal    public.crm_deals%ROWTYPE;
  v_links   TEXT[] := ARRAY['race_url', 'contact_form_url', 'results_url', 'date_source_url'];
  v_allowed TEXT[] := ARRAY['race_name', 'race_date', 'date_verified', 'town', 'tier', 'channel',
                            'next_step', 'next_step_at', 'fit_flags', 'course_map_url', 'map_type',
                            'hereday_link', 'notes', 'account_name', 'org_type',
                            'gmail_draft_id', 'gmail_draft_mailbox', 'gmail_thread_id',
                            'race_url', 'contact_form_url', 'results_url', 'date_source_url'];
  v_bad     TEXT;
  v_event   UUID;
  v_link    TEXT;
  v_account UUID;
BEGIN
  PERFORM crm_internal.require_staff();
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'Patch must be an object.' USING ERRCODE = '22023';
  END IF;
  SELECT k INTO v_bad FROM jsonb_object_keys(p_patch) k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Unknown field: %', v_bad USING ERRCODE = '22023';
  END IF;
  SELECT k INTO v_bad FROM unnest(v_links) k
   WHERE NULLIF(btrim(coalesce(p_patch->>k, '')), '') IS NOT NULL
     AND (btrim(p_patch->>k) !~* '^https?://\S+$' OR length(btrim(p_patch->>k)) > 2000)
   LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '% must be a web address starting with http:// or https://.',
      CASE v_bad WHEN 'race_url' THEN 'The race page'
                 WHEN 'contact_form_url' THEN 'The contact form'
                 WHEN 'results_url' THEN 'Last year''s results'
                 ELSE 'The date source' END
      USING ERRCODE = '22023';
  END IF;

  v_deal := crm_internal.lock_deal_for_edit(p_deal_id);
  IF p_expected_updated_at IS NOT NULL AND v_deal.updated_at <> p_expected_updated_at THEN
    RAISE EXCEPTION 'This deal changed since you opened it. Reload and try again.' USING ERRCODE = 'CR003';
  END IF;
  IF NULLIF(btrim(coalesce(p_patch->>'gmail_draft_id', '')), '') IS NOT NULL
     AND crm_internal.deal_is_dnc(v_deal.id) THEN
    RAISE EXCEPTION 'Do not contact: % asked not to be contacted.', v_deal.race_name USING ERRCODE = 'CR002';
  END IF;

  IF p_patch ? 'account_name' THEN
    IF v_deal.account_id IS NOT NULL AND NULLIF(btrim(p_patch->>'account_name'), '') IS NOT NULL THEN
      -- Rename in place only when no other deal shares the account.
      IF NOT EXISTS (SELECT 1 FROM public.crm_deals d
                      WHERE d.account_id = v_deal.account_id AND d.id <> v_deal.id) THEN
        UPDATE public.crm_accounts a SET name = btrim(p_patch->>'account_name') WHERE a.id = v_deal.account_id;
        v_account := v_deal.account_id;
      ELSE
        v_account := crm_internal.upsert_account(p_patch->>'account_name', p_patch->>'org_type');
      END IF;
    ELSE
      v_account := crm_internal.upsert_account(p_patch->>'account_name', p_patch->>'org_type');
    END IF;
  ELSE
    v_account := v_deal.account_id;
  END IF;
  IF p_patch ? 'org_type' AND v_account IS NOT NULL THEN
    UPDATE public.crm_accounts a SET org_type = NULLIF(p_patch->>'org_type', '') WHERE a.id = v_account;
  END IF;

  UPDATE public.crm_deals d SET
    race_name      = CASE WHEN p_patch ? 'race_name'      THEN btrim(p_patch->>'race_name') ELSE d.race_name END,
    race_date      = CASE WHEN p_patch ? 'race_date'      THEN NULLIF(p_patch->>'race_date', '')::date ELSE d.race_date END,
    date_verified  = CASE WHEN p_patch ? 'date_verified'  THEN coalesce((p_patch->>'date_verified')::boolean, false) ELSE d.date_verified END,
    town           = CASE WHEN p_patch ? 'town'           THEN NULLIF(btrim(p_patch->>'town'), '') ELSE d.town END,
    tier           = CASE WHEN p_patch ? 'tier'           THEN NULLIF(p_patch->>'tier', '')::smallint ELSE d.tier END,
    channel        = CASE WHEN p_patch ? 'channel'        THEN NULLIF(p_patch->>'channel', '') ELSE d.channel END,
    next_step      = CASE WHEN p_patch ? 'next_step'      THEN NULLIF(btrim(p_patch->>'next_step'), '') ELSE d.next_step END,
    next_step_at   = CASE WHEN p_patch ? 'next_step_at'   THEN NULLIF(p_patch->>'next_step_at', '')::date ELSE d.next_step_at END,
    fit_flags      = CASE WHEN p_patch ? 'fit_flags'
                          THEN coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_patch->'fit_flags', '[]'::jsonb))), '{}')
                          ELSE d.fit_flags END,
    course_map_url = CASE WHEN p_patch ? 'course_map_url' THEN NULLIF(btrim(p_patch->>'course_map_url'), '') ELSE d.course_map_url END,
    map_type       = CASE WHEN p_patch ? 'map_type'       THEN NULLIF(p_patch->>'map_type', '') ELSE d.map_type END,
    hereday_link   = CASE WHEN p_patch ? 'hereday_link'   THEN NULLIF(btrim(p_patch->>'hereday_link'), '') ELSE d.hereday_link END,
    notes          = CASE WHEN p_patch ? 'notes'          THEN NULLIF(btrim(p_patch->>'notes'), '') ELSE d.notes END,
    gmail_draft_id      = CASE WHEN p_patch ? 'gmail_draft_id'      THEN NULLIF(btrim(p_patch->>'gmail_draft_id'), '') ELSE d.gmail_draft_id END,
    gmail_draft_mailbox = CASE WHEN p_patch ? 'gmail_draft_mailbox' THEN NULLIF(btrim(p_patch->>'gmail_draft_mailbox'), '') ELSE d.gmail_draft_mailbox END,
    gmail_thread_id     = CASE WHEN p_patch ? 'gmail_thread_id'     THEN NULLIF(btrim(p_patch->>'gmail_thread_id'), '') ELSE d.gmail_thread_id END,
    race_url         = CASE WHEN p_patch ? 'race_url'         THEN NULLIF(btrim(p_patch->>'race_url'), '') ELSE d.race_url END,
    contact_form_url = CASE WHEN p_patch ? 'contact_form_url' THEN NULLIF(btrim(p_patch->>'contact_form_url'), '') ELSE d.contact_form_url END,
    results_url      = CASE WHEN p_patch ? 'results_url'      THEN NULLIF(btrim(p_patch->>'results_url'), '') ELSE d.results_url END,
    date_source_url  = CASE WHEN p_patch ? 'date_source_url'  THEN NULLIF(btrim(p_patch->>'date_source_url'), '') ELSE d.date_source_url END,
    account_id     = v_account
  WHERE d.id = v_deal.id;

  -- A pasted Hereday link links its event when that is unambiguous.
  IF p_patch ? 'hereday_link' AND NULLIF(btrim(p_patch->>'hereday_link'), '') IS NOT NULL THEN
    v_event := crm_internal.resolve_event(p_patch->>'hereday_link');
    v_link := CASE WHEN v_event IS NULL THEN 'not_found'
                   ELSE crm_internal.link_event(v_deal.id, v_event, 'hereday_link') END;
  END IF;

  RETURN jsonb_build_object('deal', crm_internal.deal_json(v_deal.id), 'event_link', v_link);
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 4. import_links — fills a deal's blank links from an import row.
--    Returns warnings for values that aren't web addresses.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION crm_internal.import_links(p_deal_id UUID, r JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_key   TEXT;
  v_val   TEXT;
  v_links JSONB := '{}'::jsonb;
  v_warn  JSONB := '[]'::jsonb;
BEGIN
  FOREACH v_key IN ARRAY ARRAY['race_url', 'contact_form_url', 'results_url', 'date_source_url'] LOOP
    v_val := NULLIF(btrim(coalesce(r->>v_key, '')), '');
    CONTINUE WHEN v_val IS NULL;
    IF v_val ~* '^https?://\S+$' AND length(v_val) <= 2000 THEN
      v_links := v_links || jsonb_build_object(v_key, v_val);
    ELSE
      v_warn := v_warn || to_jsonb((v_key || ' dropped: not a web address.')::text);
    END IF;
  END LOOP;

  IF v_links <> '{}'::jsonb THEN
    UPDATE public.crm_deals d SET
      race_url         = coalesce(d.race_url,         v_links->>'race_url'),
      contact_form_url = coalesce(d.contact_form_url, v_links->>'contact_form_url'),
      results_url      = coalesce(d.results_url,      v_links->>'results_url'),
      date_source_url  = coalesce(d.date_source_url,  v_links->>'date_source_url')
    WHERE d.id = p_deal_id
      AND (   (d.race_url         IS NULL AND v_links ? 'race_url')
           OR (d.contact_form_url IS NULL AND v_links ? 'contact_form_url')
           OR (d.results_url      IS NULL AND v_links ? 'results_url')
           OR (d.date_source_url  IS NULL AND v_links ? 'date_source_url'));
  END IF;
  RETURN v_warn;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 5. crm_import — 20261014120000 plus import_links on created/filled.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_import(
  p_rows    JSONB,
  p_source  TEXT,
  p_mode    TEXT    DEFAULT 'insert_only',
  p_dry_run BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_report JSONB := '[]'::jsonb;
  v_row    JSONB;
  v_result JSONB;
  v_errors INT := 0;
BEGIN
  PERFORM crm_internal.require_admin();
  IF p_source NOT IN ('leads_csv', 'sales_sheet', 'discovered') THEN
    RAISE EXCEPTION 'Source must be leads_csv, sales_sheet or discovered.' USING ERRCODE = '22023';
  END IF;
  IF p_mode NOT IN ('insert_only', 'fill_blanks') THEN
    RAISE EXCEPTION 'Mode must be insert_only or fill_blanks.' USING ERRCODE = '22023';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'Rows must be an array of at most 2000.' USING ERRCODE = '22023';
  END IF;

  BEGIN
    FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
      BEGIN
        v_result := crm_internal.import_row(v_row, p_source, p_mode);
        IF v_result->>'action' IN ('created', 'filled') THEN
          v_result := jsonb_set(v_result, '{warnings}',
                        coalesce(v_result->'warnings', '[]'::jsonb)
                        || crm_internal.import_links((v_result->>'deal_id')::uuid, v_row));
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_errors := v_errors + 1;
        v_result := jsonb_build_object('slug', v_row->>'slug', 'action', 'error',
                                       'error', SQLERRM, 'warnings', '[]'::jsonb);
      END;
      v_report := v_report || jsonb_build_array(v_result);
    END LOOP;

    -- Undo everything above while keeping the report (PL/pgSQL keeps
    -- variable values when a block's changes are rolled back).
    IF p_dry_run THEN
      RAISE EXCEPTION 'dry run' USING ERRCODE = 'CRDRY';
    END IF;
    IF v_errors > 0 THEN
      RAISE EXCEPTION 'errors' USING ERRCODE = 'CRERR';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'CRDRY' THEN
      NULL;
    WHEN SQLSTATE 'CRERR' THEN
      RAISE EXCEPTION '% row(s) failed, so nothing was imported. Run a dry run to see why.', v_errors
        USING ERRCODE = '22023';
  END;

  RETURN jsonb_build_object(
    'dry_run', p_dry_run,
    'source',  p_source,
    'mode',    p_mode,
    'counts',  (SELECT coalesce(jsonb_object_agg(a.action, a.n), '{}'::jsonb)
                  FROM (SELECT x->>'action' AS action, count(*) AS n
                          FROM jsonb_array_elements(v_report) x GROUP BY 1) a),
    'rows',    v_report
  );
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 6. Backfill from the first import entry's raw metadata. found_via is
--    space-separated; its first URL is the race page discovery used.
--    Only blank columns are filled, only web addresses are taken.
-- ─────────────────────────────────────────────────────────────────────
WITH src AS (
  SELECT DISTINCT ON (x.deal_id) x.deal_id, x.meta->'raw' AS raw
    FROM public.crm_activities x
   WHERE x.type = 'import' AND x.voided_at IS NULL AND jsonb_typeof(x.meta->'raw') = 'object'
   ORDER BY x.deal_id, x.occurred_at
), picked AS (
  SELECT s.deal_id,
         (regexp_split_to_array(btrim(coalesce(s.raw->>'found_via', '')), '\s+'))[1] AS race_url,
         btrim(coalesce(s.raw->>'contact_form', ''))        AS contact_form_url,
         btrim(coalesce(s.raw->>'participants_source', '')) AS results_url,
         btrim(coalesce(s.raw->>'date_source', ''))         AS date_source_url
    FROM src s
), links AS (
  SELECT p.deal_id,
         CASE WHEN p.race_url         ~* '^https?://\S+$' AND length(p.race_url)         <= 2000 THEN p.race_url END         AS race_url,
         CASE WHEN p.contact_form_url ~* '^https?://\S+$' AND length(p.contact_form_url) <= 2000 THEN p.contact_form_url END AS contact_form_url,
         CASE WHEN p.results_url      ~* '^https?://\S+$' AND length(p.results_url)      <= 2000 THEN p.results_url END      AS results_url,
         CASE WHEN p.date_source_url  ~* '^https?://\S+$' AND length(p.date_source_url)  <= 2000 THEN p.date_source_url END  AS date_source_url
    FROM picked p
)
UPDATE public.crm_deals d SET
  race_url         = coalesce(d.race_url,         l.race_url),
  contact_form_url = coalesce(d.contact_form_url, l.contact_form_url),
  results_url      = coalesce(d.results_url,      l.results_url),
  date_source_url  = coalesce(d.date_source_url,  l.date_source_url)
  FROM links l
 WHERE l.deal_id = d.id
   AND (   (d.race_url         IS NULL AND l.race_url         IS NOT NULL)
        OR (d.contact_form_url IS NULL AND l.contact_form_url IS NOT NULL)
        OR (d.results_url      IS NULL AND l.results_url      IS NOT NULL)
        OR (d.date_source_url  IS NULL AND l.date_source_url  IS NOT NULL));

-- Discovery wrote "Contact form: <url>" and "N finishers last year
-- (<url>)." into notes. Now that both are fields, drop exactly those
-- repeats; nothing else in the notes changes.
UPDATE public.crm_deals d
   SET notes = NULLIF(btrim(
                 CASE WHEN d.results_url IS NULL
                      THEN CASE WHEN d.contact_form_url IS NULL THEN d.notes
                                ELSE replace(d.notes, E'\nContact form: ' || d.contact_form_url, '') END
                      ELSE replace(
                             CASE WHEN d.contact_form_url IS NULL THEN d.notes
                                  ELSE replace(d.notes, E'\nContact form: ' || d.contact_form_url, '') END,
                             ' (' || d.results_url || ').', '.') END), '')
 WHERE d.source = 'discovered'
   AND d.notes IS NOT NULL
   AND (   (d.contact_form_url IS NOT NULL AND strpos(d.notes, E'\nContact form: ' || d.contact_form_url) > 0)
        OR (d.results_url      IS NOT NULL AND strpos(d.notes, ' (' || d.results_url || ').') > 0));

-- ─────────────────────────────────────────────────────────────────────
-- 7. Grants
-- ─────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION crm_internal.import_links(UUID, JSONB)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_internal.deal_json(UUID)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_update_deal(UUID, JSONB, TIMESTAMPTZ)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_import(JSONB, TEXT, TEXT, BOOLEAN)      FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_update_deal(UUID, JSONB, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_import(JSONB, TEXT, TEXT, BOOLEAN)    TO authenticated;
