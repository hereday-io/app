-- "Send us your course": the form phones get in place of the route editor.
-- Requires 20261218120000_crm_email_opt_out.sql.
--
-- An organizer who opens the editor on a phone can't draw there, so the
-- app offers to build the map for them. request_course_build files that
-- request in the CRM, where inbound work already lives: it finds or
-- creates the deal for the event, puts the link and the organizer's note
-- on its timeline, and makes "build their map" due today, so it shows
-- first in /admin/crm and under Follow-ups due. That timeline entry also
-- keeps lifecycle emails away for 7 days ("a human is in the
-- conversation"), so nobody is told to finish a map we are building.
--
-- Any signed-in user can call it, for an event they own and nothing else.
-- It returns no CRM data. No new tables; the deal is the record.

CREATE OR REPLACE FUNCTION public.request_course_build(
  p_event_id UUID,
  p_link     TEXT DEFAULT NULL,
  p_notes    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp, auth
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_link    TEXT := NULLIF(btrim(coalesce(p_link, '')), '');
  v_notes   TEXT := NULLIF(btrim(coalesce(p_notes, '')), '');
  v_step    TEXT := 'Build their map from the course they sent (promised in 2 business days)';
  v_event   RECORD;
  v_email   TEXT;
  v_name    TEXT;
  v_race    TEXT;
  v_contact UUID;
  v_deal_id UUID;
  v_deal    public.crm_deals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501';
  END IF;
  IF v_link IS NULL AND v_notes IS NULL THEN
    RAISE EXCEPTION 'Send a link or describe the course.' USING ERRCODE = '22023';
  END IF;
  -- Staff click this link, so only http(s) gets in.
  IF v_link IS NOT NULL AND (v_link !~* '^https?://\S+$' OR length(v_link) > 2000) THEN
    RAISE EXCEPTION 'That link is not a web address.' USING ERRCODE = '22023';
  END IF;
  IF length(v_notes) > 2000 THEN
    RAISE EXCEPTION 'Keep the note under 2,000 characters.' USING ERRCODE = '22023';
  END IF;

  -- The row lock makes a double tap wait, so it can't create two deals.
  SELECT e.id, e.name, e.event_date, e.city INTO v_event
    FROM public.events e
   WHERE e.id = p_event_id AND e.user_id = v_uid
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;

  IF (SELECT count(*) FROM public.crm_activities x
       WHERE x.actor_id = v_uid
         AND x.meta->>'kind' = 'course_request'
         AND x.created_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'Too many requests today.' USING ERRCODE = '54000';
  END IF;

  v_race := left(coalesce(NULLIF(btrim(v_event.name), ''), 'Untitled event'), 200);

  -- The deal this event is already on, if any.
  SELECT l.deal_id INTO v_deal_id
    FROM public.crm_event_links l
   WHERE l.event_id = v_event.id AND l.disposition = 'linked';

  IF v_deal_id IS NULL THEN
    SELECT u.email::text INTO v_email FROM auth.users u WHERE u.id = v_uid;
    SELECT NULLIF(btrim(p.display_name), '') INTO v_name FROM public.profiles p WHERE p.user_id = v_uid;

    SELECT c.id INTO v_contact FROM public.crm_contacts c
     WHERE c.user_id = v_uid OR lower(c.email) = lower(v_email)
     ORDER BY (c.user_id = v_uid) DESC NULLS LAST
     LIMIT 1;
    IF v_contact IS NULL THEN
      INSERT INTO public.crm_contacts (full_name, email, email_source, user_id, created_by)
      VALUES (left(v_name, 200), v_email, CASE WHEN v_email IS NOT NULL THEN 'hereday_signup' END, v_uid, v_uid)
      RETURNING id INTO v_contact;
    ELSE
      UPDATE public.crm_contacts c SET user_id = v_uid WHERE c.id = v_contact AND c.user_id IS NULL;
    END IF;

    -- Someone we already emailed about this race: use that deal.
    SELECT d.id INTO v_deal_id FROM public.crm_deals d
     WHERE d.primary_contact_id = v_contact
       AND crm_internal.race_key(d.race_name) = crm_internal.race_key(v_race)
       AND (d.race_date IS NULL OR v_event.event_date IS NULL
            OR extract(year FROM d.race_date) = extract(year FROM v_event.event_date))
     ORDER BY (d.stage <> 'closed') DESC, d.created_at DESC
     LIMIT 1;

    IF v_deal_id IS NULL THEN
      INSERT INTO public.crm_deals (slug, race_name, race_date, town, priority, source, stage,
                                    primary_contact_id, created_by)
      VALUES (crm_internal.unique_slug(v_race || coalesce('-' || extract(year FROM v_event.event_date)::int, '')),
              v_race, v_event.event_date, left(NULLIF(btrim(v_event.city), ''), 120),
              (SELECT coalesce(max(priority), 0) + 1 FROM public.crm_deals),
              'inbound', 'replied', v_contact, v_uid)
      RETURNING id INTO v_deal_id;
    END IF;

    -- Override: an event triaged away as "not a customer" is one now.
    PERFORM crm_internal.link_event(v_deal_id, v_event.id, 'manual', true);
  END IF;

  -- Do not contact is permanent and hides a deal from every work queue, so
  -- the request would sit unseen. Refuse it; the app then offers email.
  IF crm_internal.deal_is_dnc(v_deal_id) THEN
    RAISE EXCEPTION 'We can''t take this request here.' USING ERRCODE = 'CR002';
  END IF;

  SELECT * INTO v_deal FROM public.crm_deals d WHERE d.id = v_deal_id FOR UPDATE;

  UPDATE public.crm_deals d SET
    stage          = 'replied',
    outcome        = NULL,
    closed_at      = NULL,
    course_map_url = coalesce(d.course_map_url, v_link),
    next_step      = v_step,
    next_step_at   = crm_internal.today()
  WHERE d.id = v_deal_id;

  IF v_deal.stage <> 'replied' THEN
    PERFORM crm_internal.log_activity(v_deal_id, 'stage_change', NULL, NULL,
      jsonb_build_object('from', v_deal.stage, 'to', 'replied', 'outcome', NULL));
  END IF;

  -- Their note is quoted verbatim. A replaced next step is kept in meta.
  PERFORM crm_internal.log_activity(v_deal_id, 'note',
    'Asked us to build their map, from the form on a phone.'
      || coalesce(E'\nCourse: ' || v_link, ''),
    v_notes,
    jsonb_strip_nulls(jsonb_build_object(
      'kind', 'course_request', 'event_id', v_event.id, 'link', v_link,
      'previous_next_step', NULLIF(v_deal.next_step, v_step))));

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Functions still get EXECUTE for PUBLIC by default, so revoke first.
REVOKE ALL ON FUNCTION public.request_course_build(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_course_build(UUID, TEXT, TEXT) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- Check (read-only, run after applying). Expect one row:
-- prosecdef = true, anon = false, authenticated = true:
--
--   SELECT p.prosecdef,
--          has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
--     FROM pg_proc p
--    WHERE p.oid = 'public.request_course_build(uuid,text,text)'::regprocedure;
--
-- Rollback (requests already filed stay in the CRM as ordinary deals; the
-- form then offers email instead):
--   DROP FUNCTION IF EXISTS public.request_course_build(UUID, TEXT, TEXT);
-- ─────────────────────────────────────────────────────────────────────
