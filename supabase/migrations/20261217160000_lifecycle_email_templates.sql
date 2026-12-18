-- Editable words for the organizer lifecycle emails (/admin/emails).
--
-- Append-only: every save, and every "reset to default", is a new row,
-- so the table is its own history and any earlier version can be put
-- back. A variant's current template is its newest row; fields IS NULL
-- means "back to the built-in words" in
-- supabase/functions/lifecycle-emails/copy.ts.
--
-- Variants are named like 'publish_nudge' or 'resume_draft.no_course'.
-- The edge function validates fields (checkTemplate in copy.ts) before
-- writing and again before every send, and falls back to the built-in
-- words for anything that no longer passes, so a bad row can't break a
-- send. Service role only, like the other lifecycle tables: the function
-- checks profiles.is_admin itself.

CREATE TABLE IF NOT EXISTS public.lifecycle_email_templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant TEXT NOT NULL CHECK (variant ~ '^[a-z_0-9]+(\.[a-z_0-9]+)?$'),
  fields JSONB CHECK (fields IS NULL OR jsonb_typeof(fields) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS lifecycle_email_templates_current
  ON public.lifecycle_email_templates (variant, id DESC);
ALTER TABLE public.lifecycle_email_templates ENABLE ROW LEVEL SECURITY;

-- History is kept: no UPDATE or DELETE, even for the function.
REVOKE ALL ON public.lifecycle_email_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.lifecycle_email_templates_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.lifecycle_email_templates TO service_role;
-- Prod still applies legacy default grants to new tables, so take the
-- rest back explicitly.
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.lifecycle_email_templates FROM service_role;
GRANT USAGE, SELECT ON SEQUENCE public.lifecycle_email_templates_id_seq TO service_role;
