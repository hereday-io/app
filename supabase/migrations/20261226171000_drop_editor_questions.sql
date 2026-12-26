-- "Ask us" in the phone editor emails hello@hereday.io through the
-- editor-question edge function instead of filing questions in the CRM, so
-- ask_editor_question (20261226170000_editor_questions.sql) has no caller.
-- No question was ever filed through it.
--
-- Rollback: run 20261226170000_editor_questions.sql again.

DROP FUNCTION IF EXISTS public.ask_editor_question(UUID, TEXT, TEXT);
