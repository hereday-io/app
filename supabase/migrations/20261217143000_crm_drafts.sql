-- Outreach drafts stored on the deal, written ahead of the claim.
-- Requires 20261217130000_crm_stage_followups.sql.
--
-- Weekly discovery imports races as unclaimed deals, and /outreach-batch
-- could only draft for the person signed in, into their own Gmail, from
-- files on one machine. Now /lead-drafts writes each new lead's email
-- right after discovery and saves it here; whoever claims the deal reads
-- it in the deal panel with their own name and opening line filled in.
--
--   * crm_drafts: one draft per deal. play (built | rebuilt | offer),
--     subject, body and the rep's build notes. The text may hold three
--     tokens the panel fills per reader:
--       {{opening}}   the rep's opening line (crm_internal.rep_openings)
--       {{rep_name}}  the owner's first name
--       {{map_link}}  the deal's Hereday map, once someone links it
--     Plays built and rebuilt must carry {{map_link}}. No em or en dashes
--     in the subject or body: the campaign's rule, enforced here.
--   * crm_internal.rep_openings: how each rep opens a cold email. A rep
--     without a row gets "I work on Hereday, a mapping tool for race
--     directors". Set by an admin in SQL for now.
--   * deal_json adds has_draft and draft_play for everyone.
--   * crm_save_draft(deal, draft): owner or admin; an empty body deletes.
--     Refused for a do-not-contact deal.
--   * crm_get_draft(deal): owner or admin, like contact details. Returns
--     the draft plus the owner's opening line and first name.
--
-- Safe to run twice.

-- ─────────────────────────────────────────────────────────────────────
-- 1. Tables
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_drafts (
  deal_id    UUID        PRIMARY KEY REFERENCES public.crm_deals(id) ON DELETE CASCADE,
  play       TEXT        NOT NULL CHECK (play IN ('built', 'rebuilt', 'offer')),
  subject    TEXT        NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
  body       TEXT        NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 8000),
  notes      TEXT                 CHECK (notes IS NULL OR length(notes) <= 8000),
  written_by UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  written_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.crm_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_drafts FROM PUBLIC, anon, authenticated;
-- Since Supabase's 2026-10-30 Data API change new tables get no default
-- grants; service_role (backups, edge functions) still reaches every table.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_drafts TO service_role;

CREATE TABLE IF NOT EXISTS crm_internal.rep_openings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  opening TEXT NOT NULL CHECK (length(btrim(opening)) BETWEEN 1 AND 300
                               AND opening !~ '[—–]')
);
REVOKE ALL ON TABLE crm_internal.rep_openings FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 2. deal_json: 20261217120000 plus has_draft and draft_play.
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
           'has_contact_form',   d.contact_form_url IS NOT NULL,
           -- Everyone sees that a draft is waiting and which play; only the
           -- owner or an admin can read it (crm_get_draft).
           'has_draft',          dr.deal_id IS NOT NULL,
           'draft_play',         dr.play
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
    LEFT JOIN public.crm_drafts dr ON dr.deal_id = d.id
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
-- 3. Reading a draft
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION crm_internal.draft_json(p_deal_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
  SELECT jsonb_build_object(
           'deal_id',       dr.deal_id,
           'play',          dr.play,
           'subject',       dr.subject,
           'body',          dr.body,
           'notes',         dr.notes,
           'written_by',    crm_internal.user_label(dr.written_by),
           'written_at',    dr.written_at,
           'updated_by',    crm_internal.user_label(dr.updated_by),
           'updated_at',    dr.updated_at,
           -- How the deal's owner fills the tokens. NULL while unclaimed:
           -- whoever claims it is who sends it.
           'rep_name',      CASE WHEN d.owner_id IS NOT NULL
                                 THEN initcap(split_part(btrim(crm_internal.user_label(d.owner_id)), ' ', 1)) END,
           'opening',       CASE WHEN d.owner_id IS NOT NULL
                                 THEN coalesce(ro.opening, 'I work on Hereday, a mapping tool for race directors') END,
           'map_link',      d.hereday_link
         )
    FROM public.crm_drafts dr
    JOIN public.crm_deals d ON d.id = dr.deal_id
    LEFT JOIN crm_internal.rep_openings ro ON ro.user_id = d.owner_id
   WHERE dr.deal_id = p_deal_id;
$$;

CREATE OR REPLACE FUNCTION public.crm_get_draft(p_deal_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_owner UUID;
BEGIN
  PERFORM crm_internal.require_staff();
  SELECT d.owner_id INTO v_owner FROM public.crm_deals d WHERE d.id = p_deal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deal not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT crm_internal.can_view(v_owner) THEN
    RAISE EXCEPTION 'Claim this deal to read its draft.' USING ERRCODE = '42501';
  END IF;
  RETURN crm_internal.draft_json(p_deal_id);
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 4. Writing a draft
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_save_draft(p_deal_id UUID, p_draft JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_deal    public.crm_deals%ROWTYPE;
  v_play    TEXT := NULLIF(btrim(coalesce(p_draft->>'play', '')), '');
  v_subject TEXT := NULLIF(btrim(coalesce(p_draft->>'subject', '')), '');
  v_body    TEXT := NULLIF(btrim(coalesce(p_draft->>'body', '')), '');
  v_notes   TEXT := NULLIF(btrim(coalesce(p_draft->>'notes', '')), '');
BEGIN
  PERFORM crm_internal.require_staff();
  IF p_draft IS NULL OR jsonb_typeof(p_draft) <> 'object' THEN
    RAISE EXCEPTION 'The draft must be an object.' USING ERRCODE = '22023';
  END IF;

  v_deal := crm_internal.lock_deal_for_edit(p_deal_id);

  IF v_body IS NULL THEN
    DELETE FROM public.crm_drafts WHERE deal_id = v_deal.id;
    RETURN NULL;
  END IF;

  IF crm_internal.deal_is_dnc(v_deal.id) THEN
    RAISE EXCEPTION 'Do not contact: % asked not to be contacted.', v_deal.race_name USING ERRCODE = 'CR002';
  END IF;
  IF v_play IS NULL OR v_play NOT IN ('built', 'rebuilt', 'offer') THEN
    RAISE EXCEPTION 'Play must be built, rebuilt or offer.' USING ERRCODE = '22023';
  END IF;
  IF v_subject IS NULL THEN
    RAISE EXCEPTION 'The draft needs a subject.' USING ERRCODE = '22023';
  END IF;
  IF length(v_subject) > 200 OR length(v_body) > 8000 OR length(coalesce(v_notes, '')) > 8000 THEN
    RAISE EXCEPTION 'The draft is too long: subject 200 characters, body and notes 8000 each.' USING ERRCODE = '22023';
  END IF;
  IF v_subject ~ '[—–]' OR v_body ~ '[—–]' THEN
    RAISE EXCEPTION 'No em or en dashes in the email. Use a full stop, a comma or a colon.' USING ERRCODE = '22023';
  END IF;
  IF v_play IN ('built', 'rebuilt') AND strpos(v_body, '{{map_link}}') = 0 THEN
    RAISE EXCEPTION 'A % draft needs {{map_link}} where the map goes.', v_play USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.crm_drafts AS x (deal_id, play, subject, body, notes, written_by, updated_by)
  VALUES (v_deal.id, v_play, v_subject, v_body, v_notes, auth.uid(), auth.uid())
  ON CONFLICT (deal_id) DO UPDATE SET
    play       = EXCLUDED.play,
    subject    = EXCLUDED.subject,
    body       = EXCLUDED.body,
    notes      = EXCLUDED.notes,
    updated_by = auth.uid(),
    updated_at = now();

  RETURN crm_internal.draft_json(v_deal.id);
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 5. Grants
-- ─────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION crm_internal.deal_json(UUID)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_internal.draft_json(UUID)         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_get_draft(UUID)            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_save_draft(UUID, JSONB)    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_get_draft(UUID)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_draft(UUID, JSONB) TO authenticated;
