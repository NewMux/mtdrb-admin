-- Fix members.updated_at trigger crash
-- The live database has an update_members_updated_at trigger (BEFORE UPDATE ON
-- members, calling update_updated_at_column(), which sets NEW.updated_at) that no
-- migration here creates, while the members table has no updated_at column. So
-- every UPDATE on members failed with:
--   ERROR: record "new" has no field "updated_at"
-- That includes editing a member on the web and linking a member to the MTDRB Go
-- app (portal_claim_invite / join_request_accept). Same fix as
-- 20260815112046_fix_classes_missing_updated_at_column.sql: add the column, and
-- record the trigger here so every database built from these migrations matches.
-- Existing rows get the time of this migration (backfilling from created_at would
-- itself be an UPDATE, which the trigger would overwrite).

BEGIN;

ALTER TABLE public.members ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

DROP TRIGGER IF EXISTS update_members_updated_at ON public.members;
CREATE TRIGGER update_members_updated_at
  BEFORE UPDATE ON public.members
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

COMMIT;
