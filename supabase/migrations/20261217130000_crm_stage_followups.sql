-- Moving a deal to Sent by hand sets its follow-up, like logging the send.
-- Requires 20261217120000_crm_deal_links.sql.
--
-- crm_log_activity sets "follow up in 5 business days" when a send is
-- logged, and crm_import does the same for imported sends, but
-- crm_set_stage (the panel's Change stage) never did. Reps who marked a
-- deal Sent that way got no next step, so Follow-ups due stayed at 0
-- while their deals went two months without a follow-up.
--
--   * crm_set_stage, otherwise identical to 20261012123000:
--       - sent: an empty next step becomes "Follow up once (call if
--         there's a phone)", 5 business days after the send date.
--       - followed_up (first time): "No reply? Close as no response",
--         5 business days later, replacing the follow-up reminder.
--       - replied: clears either of those two automatic reminders (a
--         reply needs an answer, not a chaser); a step someone typed stays.
--   * Backfill: Sent / Followed up deals with no next step get theirs,
--     dated from when they were sent, so overdue ones show as overdue.
--
-- Safe to run twice.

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

REVOKE ALL ON FUNCTION public.crm_set_stage(UUID, TEXT, TEXT, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_set_stage(UUID, TEXT, TEXT, TEXT, DATE) TO authenticated;

-- Same rule as the 20261013121000 backfill, for deals marked Sent since.
UPDATE public.crm_deals d
   SET next_step    = coalesce(d.next_step,
                               CASE WHEN d.stage = 'followed_up' THEN 'No reply? Close as no response'
                                    ELSE 'Follow up once (call if there''s a phone)' END),
       next_step_at = crm_internal.add_business_days(
                        CASE WHEN d.stage = 'followed_up' THEN d.followed_up_at ELSE d.sent_at END, 5)
 WHERE d.next_step_at IS NULL
   AND ((d.stage = 'sent' AND d.sent_at IS NOT NULL AND d.followed_up_at IS NULL)
     OR (d.stage = 'followed_up' AND d.followed_up_at IS NOT NULL));
