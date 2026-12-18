-- Unsubscribing from Hereday emails now reaches the CRM.
-- Requires 20261217143000_crm_drafts.sql and 20261217140000_lifecycle_emails.sql.
--
-- The unsubscribe link sets profiles.lifecycle_unsubscribed_at, which
-- stopped the lifecycle emails and nothing else: a rep could still be
-- handed a cold-email draft for the same person. And the other way round,
-- lifecycle_email_candidates only honoured a do-not-contact mark when the
-- CRM contact carried the user's id, which imported contacts never do.
--
--   * crm_internal.deal_email_opted_out_at(deal): when the person behind a
--     deal unsubscribed, or NULL. Worked out on read, never copied, so it
--     also covers contacts and deals added after they unsubscribed.
--     Matches the contact's account, the contact's email, or a customer
--     who owns the deal's linked map.
--   * It is not do not contact: that is permanent and covers everything.
--     This covers email and contact forms. Calls can still be made and
--     logged, and the deal stays open.
--   * Refused with CR005: saving or reading an outreach draft, recording a
--     Gmail draft, the stage Drafted, and Sent / Followed up or logging an
--     email, follow-up or form dated after they unsubscribed. (Reading a
--     draft is now refused on a do-not-contact deal too.)
--   * deal_json adds email_opted_out_at for everyone, like is_dnc;
--     crm_list_signups adds it per account.
--   * lifecycle_email_candidates skips do-not-contact people matched by
--     email or by owning the deal's map, and leaves alone anyone matched by
--     email whose deal a rep touched in the last 7 days.
--
-- Every function below is otherwise identical to its last version.
-- Safe to run twice.

-- ─────────────────────────────────────────────────────────────────────
-- 1. Who unsubscribed
-- ─────────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS profiles_lifecycle_unsubscribed_idx
  ON public.profiles (user_id) WHERE lifecycle_unsubscribed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION crm_internal.deal_email_opted_out_at(p_deal_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
  SELECT min(p.lifecycle_unsubscribed_at)
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.user_id
   WHERE p.lifecycle_unsubscribed_at IS NOT NULL
     AND (
       EXISTS (SELECT 1
                 FROM public.crm_deals d
                 JOIN public.crm_contacts c ON c.id = d.primary_contact_id
                WHERE d.id = p_deal_id
                  AND (c.user_id = p.user_id OR lower(c.email) = lower(u.email::text)))
       -- Our own maps sit in staff accounts; a rep's opt-out isn't the customer's.
       OR (NOT (COALESCE(p.is_admin, false) OR COALESCE(p.is_sales, false))
           AND EXISTS (SELECT 1
                         FROM public.crm_event_links l
                         JOIN public.events e ON e.id = l.event_id
                        WHERE l.deal_id = p_deal_id AND l.disposition = 'linked'
                          AND e.user_id = p.user_id))
     );
$$;

-- Raises CR005 when an email sent at p_at would reach someone who had
-- already unsubscribed.
CREATE OR REPLACE FUNCTION crm_internal.require_emailable(p_deal_id UUID, p_at TIMESTAMPTZ DEFAULT now())
RETURNS VOID
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_out TIMESTAMPTZ := crm_internal.deal_email_opted_out_at(p_deal_id);
BEGIN
  IF v_out IS NOT NULL AND p_at >= v_out THEN
    RAISE EXCEPTION 'No email: the contact for % unsubscribed on %. Calls are still OK.',
      (SELECT d.race_name FROM public.crm_deals d WHERE d.id = p_deal_id),
      to_char(v_out AT TIME ZONE 'America/Chicago', 'FMMon FMDD, YYYY')
      USING ERRCODE = 'CR005';
  END IF;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 2. deal_json: 20261217143000 plus email_opted_out_at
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
           'draft_play',         dr.play,
           -- When the contact unsubscribed from Hereday emails. Not do not
           -- contact: calls are still fine.
           'email_opted_out_at', crm_internal.deal_email_opted_out_at(d.id)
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
-- 3. Outreach drafts: 20261217143000, refused once unsubscribed
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_get_draft(p_deal_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_owner UUID;
  v_race  TEXT;
BEGIN
  PERFORM crm_internal.require_staff();
  SELECT d.owner_id, d.race_name INTO v_owner, v_race FROM public.crm_deals d WHERE d.id = p_deal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deal not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT crm_internal.can_view(v_owner) THEN
    RAISE EXCEPTION 'Claim this deal to read its draft.' USING ERRCODE = '42501';
  END IF;
  -- An email nobody may send isn't handed out, however it was asked for.
  IF crm_internal.deal_is_dnc(p_deal_id) THEN
    RAISE EXCEPTION 'Do not contact: % asked not to be contacted.', v_race USING ERRCODE = 'CR002';
  END IF;
  PERFORM crm_internal.require_emailable(p_deal_id);
  RETURN crm_internal.draft_json(p_deal_id);
END;
$$;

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
  PERFORM crm_internal.require_emailable(v_deal.id);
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
-- 4. crm_update_deal: 20261217120000, no Gmail draft once unsubscribed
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
  IF NULLIF(btrim(coalesce(p_patch->>'gmail_draft_id', '')), '') IS NOT NULL THEN
    PERFORM crm_internal.require_emailable(v_deal.id);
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
-- 5. crm_set_stage: 20261217130000, no emailing stage once unsubscribed
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_set_stage(
  p_deal_id     UUID,
  p_stage       TEXT,
  p_outcome     TEXT DEFAULT NULL,
  p_note        TEXT DEFAULT NULL,
  p_occurred_on DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_deal   public.crm_deals%ROWTYPE;
  v_on     DATE := coalesce(p_occurred_on, crm_internal.today());
  v_chase  TEXT := 'Follow up once (call if there''s a phone)';
  v_last   TEXT := 'No reply? Close as no response';
BEGIN
  PERFORM crm_internal.require_staff();
  IF crm_internal.stage_rank(p_stage) IS NULL THEN
    RAISE EXCEPTION 'Unknown stage: %', p_stage USING ERRCODE = '22023';
  END IF;
  IF p_stage = 'closed' AND NULLIF(p_outcome, '') IS NULL THEN
    RAISE EXCEPTION 'Closing a deal needs an outcome.' USING ERRCODE = '22023';
  END IF;

  v_deal := crm_internal.lock_deal_for_edit(p_deal_id);
  IF p_stage IN ('drafted', 'sent', 'followed_up') AND crm_internal.deal_is_dnc(v_deal.id) THEN
    RAISE EXCEPTION 'Do not contact: % asked not to be contacted.', v_deal.race_name USING ERRCODE = 'CR002';
  END IF;
  IF p_stage = 'drafted' THEN
    PERFORM crm_internal.require_emailable(v_deal.id);
  ELSIF p_stage IN ('sent', 'followed_up') AND p_stage <> v_deal.stage THEN
    -- A send from before they unsubscribed can still be recorded. After it,
    -- only a call can move the deal here, and logging the call does that.
    PERFORM crm_internal.require_emailable(v_deal.id, (v_on + time '23:59:59') AT TIME ZONE 'America/Chicago');
  END IF;
  IF p_stage = v_deal.stage AND p_outcome IS NOT DISTINCT FROM v_deal.outcome THEN
    RETURN crm_internal.deal_json(v_deal.id);
  END IF;

  UPDATE public.crm_deals d SET
    stage          = p_stage,
    outcome        = CASE WHEN p_stage = 'closed' THEN p_outcome ELSE NULL END,
    closed_at      = CASE WHEN p_stage = 'closed' THEN coalesce(d.closed_at, now()) ELSE NULL END,
    sent_at        = CASE WHEN p_stage IN ('sent', 'followed_up', 'replied') THEN coalesce(d.sent_at, v_on)
                          ELSE d.sent_at END,
    followed_up_at = CASE WHEN p_stage = 'followed_up' THEN coalesce(d.followed_up_at, v_on)
                          ELSE d.followed_up_at END,
    next_step      = CASE WHEN p_stage = 'closed' THEN NULL
                          WHEN p_stage = 'no_contact' AND d.next_step_at IS NULL
                            THEN 'Revisit when spring race pages go up'
                          WHEN p_stage = 'sent' AND d.next_step_at IS NULL
                            THEN coalesce(d.next_step, v_chase)
                          WHEN p_stage = 'followed_up' AND d.followed_up_at IS NULL
                            THEN v_last
                          WHEN p_stage = 'replied' AND d.next_step IN (v_chase, v_last)
                            THEN NULL
                          ELSE d.next_step END,
    next_step_at   = CASE WHEN p_stage = 'closed' THEN NULL
                          WHEN p_stage = 'no_contact' AND d.next_step_at IS NULL
                            THEN make_date(extract(year FROM v_on)::int
                                           + CASE WHEN extract(month FROM v_on) = 12 THEN 1 ELSE 0 END, 12, 1)
                          WHEN p_stage = 'sent' AND d.next_step_at IS NULL
                            THEN crm_internal.add_business_days(coalesce(d.sent_at, v_on), 5)
                          WHEN p_stage = 'followed_up' AND d.followed_up_at IS NULL
                            THEN crm_internal.add_business_days(v_on, 5)
                          WHEN p_stage = 'replied' AND d.next_step IN (v_chase, v_last)
                            THEN NULL
                          ELSE d.next_step_at END
  WHERE d.id = v_deal.id;

  PERFORM crm_internal.log_activity(v_deal.id, 'stage_change', p_note, NULL,
    jsonb_build_object('from', v_deal.stage, 'to', p_stage, 'outcome', p_outcome),
    CASE WHEN p_occurred_on IS NULL THEN now()
         ELSE (p_occurred_on + time '12:00') AT TIME ZONE 'America/Chicago' END);
  RETURN crm_internal.deal_json(v_deal.id);
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 6. crm_log_activity: 20261012123000, no email logged once unsubscribed
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_log_activity(
  p_deal_id     UUID,
  p_type        TEXT,
  p_body        TEXT        DEFAULT NULL,
  p_quote       TEXT        DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT NULL,
  p_meta        JSONB       DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_deal     public.crm_deals%ROWTYPE;
  v_at       TIMESTAMPTZ := coalesce(p_occurred_at, now());
  v_on       DATE := (coalesce(p_occurred_at, now()) AT TIME ZONE 'America/Chicago')::date;
  v_outbound BOOLEAN := p_type IN ('email_sent', 'followup_sent', 'call', 'voicemail', 'form_submitted');
  v_rank     INT;
  v_id       UUID;
BEGIN
  PERFORM crm_internal.require_staff();
  IF p_type NOT IN ('note', 'email_sent', 'followup_sent', 'call', 'voicemail', 'form_submitted',
                    'reply', 'objection', 'research', 'handoff_requested',
                    'backlink_asked', 'backlink_live') THEN
    RAISE EXCEPTION 'Unknown activity type: %', p_type USING ERRCODE = '22023';
  END IF;
  IF p_type = 'objection' AND NULLIF(btrim(coalesce(p_quote, '')), '') IS NULL THEN
    RAISE EXCEPTION 'An objection needs their exact words.' USING ERRCODE = '22023';
  END IF;
  IF p_meta IS NOT NULL AND jsonb_typeof(p_meta) <> 'object' THEN
    RAISE EXCEPTION 'Meta must be an object.' USING ERRCODE = '22023';
  END IF;
  IF v_at > now() + interval '1 day' THEN
    RAISE EXCEPTION 'That date is in the future.' USING ERRCODE = '22023';
  END IF;

  v_deal := crm_internal.lock_deal_for_edit(p_deal_id);
  IF v_outbound AND crm_internal.deal_is_dnc(v_deal.id) THEN
    RAISE EXCEPTION 'Do not contact: % asked not to be contacted.', v_deal.race_name USING ERRCODE = 'CR002';
  END IF;
  IF p_type IN ('email_sent', 'followup_sent', 'form_submitted') THEN
    PERFORM crm_internal.require_emailable(v_deal.id, v_at);
  END IF;

  BEGIN
    v_id := crm_internal.log_activity(v_deal.id, p_type, p_body, p_quote, coalesce(p_meta, '{}'::jsonb), v_at);
  EXCEPTION WHEN unique_violation THEN
    -- Same meta.dedupe_key logged twice (CLI re-run): a no-op.
    RETURN jsonb_build_object('activity_id', NULL, 'duplicate', true,
                              'deal', crm_internal.deal_json(v_deal.id));
  END;

  v_rank := crm_internal.stage_rank(v_deal.stage);

  IF p_type IN ('email_sent', 'form_submitted')
     OR (p_type IN ('call', 'voicemail', 'followup_sent') AND v_deal.sent_at IS NULL) THEN
    -- First contact.
    UPDATE public.crm_deals d SET
      stage        = CASE WHEN v_rank < 3 OR d.stage = 'no_contact' THEN 'sent' ELSE d.stage END,
      sent_at      = coalesce(d.sent_at, v_on),
      channel      = coalesce(d.channel, CASE p_type WHEN 'form_submitted' THEN 'form'
                                                     WHEN 'email_sent' THEN 'email'
                                                     ELSE 'phone' END),
      next_step    = CASE WHEN d.sent_at IS NULL THEN 'Follow up once (call if there''s a phone)' ELSE d.next_step END,
      next_step_at = CASE WHEN d.sent_at IS NULL THEN crm_internal.add_business_days(v_on, 5) ELSE d.next_step_at END
    WHERE d.id = v_deal.id;
  ELSIF p_type IN ('followup_sent', 'call', 'voicemail') THEN
    UPDATE public.crm_deals d SET
      stage          = CASE WHEN v_rank < 4 THEN 'followed_up' ELSE d.stage END,
      followed_up_at = coalesce(d.followed_up_at, v_on),
      next_step      = CASE WHEN d.followed_up_at IS NULL AND v_rank < 5
                            THEN 'No reply? Close as no response' ELSE d.next_step END,
      next_step_at   = CASE WHEN d.followed_up_at IS NULL AND v_rank < 5
                            THEN crm_internal.add_business_days(v_on, 5) ELSE d.next_step_at END
    WHERE d.id = v_deal.id;
  ELSIF p_type IN ('reply', 'objection') THEN
    -- A reply reopens a deal closed for silence; it never reopens one
    -- closed because they asked us to stop.
    UPDATE public.crm_deals d SET
      stage        = CASE WHEN v_rank < 5
                            OR (d.stage = 'closed' AND d.outcome IN ('no_response', 'timing', 'other'))
                          THEN 'replied' ELSE d.stage END,
      outcome      = CASE WHEN d.stage = 'closed' AND d.outcome IN ('no_response', 'timing', 'other')
                          THEN NULL ELSE d.outcome END,
      closed_at    = CASE WHEN d.stage = 'closed' AND d.outcome IN ('no_response', 'timing', 'other')
                          THEN NULL ELSE d.closed_at END,
      sent_at      = coalesce(d.sent_at, v_on),
      next_step    = NULL,
      next_step_at = NULL,
      objection    = CASE WHEN p_type = 'objection' THEN btrim(p_quote) ELSE d.objection END
    WHERE d.id = v_deal.id;
  END IF;

  RETURN jsonb_build_object('activity_id', v_id, 'duplicate', false,
                            'deal', crm_internal.deal_json(v_deal.id));
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 7. crm_list_signups: 20261012124000 plus email_opted_out_at
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crm_list_signups(p_scope TEXT DEFAULT 'untriaged')
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
BEGIN
  PERFORM crm_internal.require_admin();
  IF p_scope NOT IN ('untriaged', 'all', 'staff_maps') THEN
    RAISE EXCEPTION 'Scope must be untriaged, all or staff_maps.' USING ERRCODE = '22023';
  END IF;

  RETURN coalesce((
    WITH ev AS (
      SELECT f.*, l.disposition, l.deal_id, l.reason AS dismiss_reason
        FROM crm_internal.event_facts f
        LEFT JOIN public.crm_event_links l ON l.event_id = f.event_id
       WHERE CASE p_scope
               WHEN 'staff_maps' THEN f.owner_is_staff AND l.event_id IS NULL
               ELSE NOT f.owner_is_staff
             END
    ), owners AS (
      SELECT ev.owner_id, max(ev.created_at) AS last_event_at
        FROM ev
       GROUP BY ev.owner_id
      HAVING p_scope <> 'untriaged' OR bool_or(ev.disposition IS NULL)
    )
    SELECT jsonb_agg(jsonb_build_object(
             'user_id',           o.owner_id,
             'email',             u.email,
             'display_name',      p.display_name,
             'organization_name', p.organization_name,
             'signed_up_at',      u.created_at,
             'utm_source',        p.utm_source,
             'first_referrer',    p.first_referrer,
             'email_opted_out_at', p.lifecycle_unsubscribed_at,
             'events', (
               SELECT jsonb_agg(jsonb_build_object(
                        'event_id', e2.event_id, 'name', e2.name, 'slug', e2.slug,
                        'status', e2.status, 'event_date', e2.event_date, 'city', e2.city,
                        'created_at', e2.created_at, 'is_paid', e2.is_paid,
                        'is_comped', e2.is_comped, 'disposition', e2.disposition,
                        'dismiss_reason', e2.dismiss_reason,
                        'deal_slug', d2.slug, 'deal_race_name', d2.race_name
                      ) ORDER BY e2.created_at DESC)
                 FROM ev e2
                 LEFT JOIN public.crm_deals d2 ON d2.id = e2.deal_id
                WHERE e2.owner_id = o.owner_id
             ),
             'suggestions', coalesce((
               SELECT jsonb_agg(s.j) FROM (
                 SELECT DISTINCT ON (d.id)
                        jsonb_build_object('deal_id', d.id, 'slug', d.slug,
                                           'race_name', d.race_name, 'reason', m.reason) AS j
                   FROM (
                     -- The contact on the deal uses this account or its email.
                     SELECT dd.id AS deal_id, 'contact' AS reason, 1 AS rank
                       FROM public.crm_deals dd
                       JOIN public.crm_contacts c ON c.id = dd.primary_contact_id
                      WHERE c.user_id = o.owner_id OR lower(c.email) = lower(u.email)
                     UNION ALL
                     -- A map from this deal was transferred to them.
                     SELECT l.deal_id, 'transfer', 2
                       FROM public.event_transfers t
                       JOIN public.crm_event_links l
                         ON l.event_id = t.event_id AND l.disposition = 'linked'
                      WHERE t.to_user_id = o.owner_id
                     UNION ALL
                     -- Their event's name starts like the race's name.
                     SELECT dd.id, 'name', 3
                       FROM public.crm_deals dd
                       JOIN ev e3 ON e3.owner_id = o.owner_id AND e3.disposition IS NULL
                      WHERE length(crm_internal.race_key(dd.race_name)) >= 6
                        AND (crm_internal.race_key(e3.name) LIKE crm_internal.race_key(dd.race_name) || '%'
                             OR crm_internal.race_key(dd.race_name) LIKE crm_internal.race_key(e3.name) || '%')
                   ) m
                   JOIN public.crm_deals d ON d.id = m.deal_id
                  ORDER BY d.id, m.rank
                  LIMIT 5
               ) s
             ), '[]'::jsonb)
           ) ORDER BY o.last_event_at DESC)
      FROM owners o
      JOIN auth.users u ON u.id = o.owner_id
      LEFT JOIN public.profiles p ON p.user_id = o.owner_id
  ), '[]'::jsonb);
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 8. lifecycle_email_candidates: 20261217140000, CRM matched by email too
-- ─────────────────────────────────────────────────────────────────────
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
        WHERE (c.user_id = u.id OR lower(c.email) = lower(u.email::text))
          AND (c.do_not_contact OR COALESCE(a.do_not_contact, false)))
      -- …or they own the map linked to a do-not-contact deal.
      AND NOT EXISTS (
        SELECT 1 FROM public.crm_event_links el
        JOIN public.events e3 ON e3.id = el.event_id
        WHERE el.disposition = 'linked' AND e3.user_id = u.id
          AND crm_internal.deal_is_dnc(el.deal_id))
      -- A rep or Kevin touched their deal in the last 7 days: a human is
      -- already in the conversation.
      AND NOT EXISTS (
        SELECT 1
        FROM public.crm_deals d
        JOIN public.crm_activities act ON act.deal_id = d.id AND act.voided_at IS NULL
        WHERE act.occurred_at > now() - interval '7 days'
          AND (
            EXISTS (SELECT 1 FROM public.crm_contacts c
                    WHERE c.id = d.primary_contact_id
                      AND (c.user_id = u.id OR lower(c.email) = lower(u.email::text)))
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

-- ─────────────────────────────────────────────────────────────────────
-- 9. Grants
-- ─────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION crm_internal.deal_email_opted_out_at(UUID)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_internal.require_emailable(UUID, TIMESTAMPTZ)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_internal.deal_json(UUID)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_get_draft(UUID)                         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_save_draft(UUID, JSONB)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_update_deal(UUID, JSONB, TIMESTAMPTZ)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_set_stage(UUID, TEXT, TEXT, TEXT, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_log_activity(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_list_signups(TEXT)                      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lifecycle_email_candidates(BOOLEAN)         FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_get_draft(UUID)                         TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_draft(UUID, JSONB)                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_update_deal(UUID, JSONB, TIMESTAMPTZ)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_set_stage(UUID, TEXT, TEXT, TEXT, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_log_activity(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_list_signups(TEXT)                      TO authenticated;
GRANT EXECUTE ON FUNCTION public.lifecycle_email_candidates(BOOLEAN)         TO service_role;
