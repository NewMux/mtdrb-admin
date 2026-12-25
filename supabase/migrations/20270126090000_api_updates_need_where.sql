-- An UPDATE or DELETE made through the API needs a WHERE.
--
-- Supabase's API connects with the safeupdate extension loaded (session_preload_libraries of the
-- authenticator role). It refuses every UPDATE and DELETE that has no WHERE, inside a function too and
-- whoever the function runs as: "UPDATE requires a WHERE clause". These four change a table that holds
-- one row, so they had none, and every call to them through the API failed:
--
--   member_automations_claim()     the member-automations sender, on every run
--   push_claim(), push_problem()   the push-send sender, as soon as a notification was waiting
--   platform_friend_offer_save()   "Save" on the friend offer in the owner console
--
-- pg_cron does not go through the API, so the scheduled functions themselves were never affected.
--
-- Only the WHERE is new. CREATE OR REPLACE keeps who may call each of them.
-- supabase/tests/database_health.test.sql refuses any function with such a statement from now on.

-- 1. The next reminder emails
CREATE OR REPLACE FUNCTION public.member_automations_claim(p_email_ready boolean, p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_ids uuid[];
BEGIN
  UPDATE public.automation_status AS s SET email_ready = COALESCE(p_email_ready, false), seen_at = now() WHERE s.only_row;
  IF NOT COALESCE(p_email_ready, false) THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Paid, renewed or opted out since the list was made: those go before anything is sent.
  FOR v_tenant IN
    SELECT DISTINCT x.tenant_id FROM (
      SELECT d.tenant_id FROM public.automation_deliveries AS d WHERE d.status = 'queued' ORDER BY d.created_at LIMIT 200) AS x
  LOOP
    BEGIN
      PERFORM public.automation_build(v_tenant);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'member_automations_claim: business % not refreshed: %', v_tenant, SQLERRM;
    END;
  END LOOP;

  SELECT array_agg(y.id) INTO v_ids FROM (
    SELECT d.id FROM public.automation_deliveries AS d JOIN public.members AS m ON m.id = d.member_id
    WHERE (d.status = 'queued' OR (d.status = 'sending' AND d.claimed_at < now() - interval '14 minutes' AND d.attempts < 3))
      AND d.created_at > now() - interval '20 hours' AND m.reminders_ok
      AND public.automation_allowed(d.tenant_id) AND public.automation_awake(d.tenant_id)
      AND EXISTS (SELECT 1 FROM public.automation_rules AS r WHERE r.tenant_id = d.tenant_id AND r.kind = d.kind AND r.enabled)
    ORDER BY d.created_at, d.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
    FOR UPDATE OF d SKIP LOCKED
  ) AS y;

  UPDATE public.automation_deliveries AS d SET status = 'sending', claimed_at = now(), attempts = d.attempts + 1 WHERE d.id = ANY (v_ids);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'to', m.email, 'language', d.language, 'title', d.title, 'body', d.body, 'business', public.automation_business(d.tenant_id),
      'reply_to', (SELECT b.email FROM public.branches AS b
                   WHERE b.tenant_id = d.tenant_id AND NULLIF(btrim(b.email), '') IS NOT NULL
                   ORDER BY b.id = m.assigned_branch_id DESC NULLS LAST, b.created_at, b.id LIMIT 1)) ORDER BY d.created_at, d.id)
    FROM public.automation_deliveries AS d
    JOIN public.members AS m ON m.id = d.member_id
    WHERE d.id = ANY (v_ids)), '[]'::jsonb);
END;
$$;

-- 2. The next phone notifications
CREATE OR REPLACE FUNCTION public.push_claim(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  UPDATE public.push_status AS s SET seen_at = now() WHERE s.only_row;
  UPDATE public.app_notices AS n SET push = 'failed', error = 'It is not known whether this was sent.'
  WHERE n.push = 'sending' AND n.claimed_at < now() - interval '10 minutes';
  UPDATE public.app_notices AS n SET push = 'late' WHERE n.push = 'queued' AND n.created_at < now() - interval '24 hours';
  -- Paused: what is waiting goes when it is on again, unless it is old news by then.
  IF NOT public.feature_is_on('notifications') THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT n.id FROM public.app_notices AS n
    WHERE n.push = 'queued' AND n.send_after <= now()
    ORDER BY n.send_after, n.created_at, n.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500)
    FOR UPDATE SKIP LOCKED
  ) AS x;
  -- Read already, no longer theirs to see, or no phone left to send it to.
  UPDATE public.app_notices AS n SET push = 'none'
  WHERE n.id = ANY (v_ids)
    AND (n.read_at IS NOT NULL OR NOT public.notice_allowed(n.user_id, n.kind, n.tenant_id)
         OR NOT EXISTS (SELECT 1 FROM public.push_devices AS d WHERE d.user_id = n.user_id));
  UPDATE public.app_notices AS n SET push = 'sending', claimed_at = now(), attempts = n.attempts + 1
  WHERE n.id = ANY (v_ids) AND n.push = 'queued';

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'notice', n.id, 'token', d.token, 'kind', n.kind, 'about', n.about, 'member', n.member_id,
      'title', CASE WHEN d.language = 'ar' THEN n.title_ar ELSE n.title_en END,
      'body', CASE WHEN d.language = 'ar' THEN n.body_ar ELSE n.body_en END,
      'badge', u.unread) ORDER BY n.send_after, n.created_at, n.id, d.token)
    FROM public.app_notices AS n
    JOIN public.push_devices AS d ON d.user_id = n.user_id
    JOIN (SELECT w.user_id, (SELECT count(*) FROM public.notices_of(w.user_id) AS o WHERE o.read_at IS NULL) AS unread
          FROM (SELECT DISTINCT q.user_id FROM public.app_notices AS q WHERE q.id = ANY (v_ids) AND q.push = 'sending') AS w) AS u ON u.user_id = n.user_id
    WHERE n.id = ANY (v_ids) AND n.push = 'sending'), '[]'::jsonb);
END;
$$;

-- 3. What keeps everyone's notifications from going out, for the owner console; NULL: Apple took one
CREATE OR REPLACE FUNCTION public.push_problem(p_problem text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.push_status AS s
  SET problem = left(NULLIF(btrim(p_problem), ''), 300), problem_at = CASE WHEN NULLIF(btrim(p_problem), '') IS NOT NULL THEN now() END,
      working_at = CASE WHEN NULLIF(btrim(p_problem), '') IS NULL THEN now() ELSE s.working_at END
  WHERE s.only_row;
$$;

-- 4. The friend offer's numbers, from the owner console
CREATE OR REPLACE FUNCTION public.platform_friend_offer_save(p_friend_days integer, p_reward_days integer, p_needed_days integer, p_yearly_rewards integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_old public.friend_offer;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  IF p_friend_days IS NULL OR p_friend_days NOT BETWEEN 1 AND 60 OR p_reward_days IS NULL OR p_reward_days NOT BETWEEN 0 AND 60
     OR p_needed_days IS NULL OR p_needed_days NOT BETWEEN 1 AND 14 OR p_yearly_rewards IS NULL OR p_yearly_rewards NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'A number is out of range' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.friend_offer FOR UPDATE;
  UPDATE public.friend_offer AS o
  SET friend_days = p_friend_days, reward_days = p_reward_days, needed_days = p_needed_days, yearly_rewards = p_yearly_rewards, updated_at = now()
  WHERE o.only_row;
  PERFORM public.platform_write_audit('set_friend_offer', NULL, NULL, jsonb_build_object(
    'friend_days', p_friend_days, 'reward_days', p_reward_days, 'needed_days', p_needed_days, 'yearly_rewards', p_yearly_rewards,
    'before', jsonb_build_object('friend_days', v_old.friend_days, 'reward_days', v_old.reward_days,
                                 'needed_days', v_old.needed_days, 'yearly_rewards', v_old.yearly_rewards),
    'reason', v_reason));
  RETURN public.platform_friend_offer();
END;
$$;
