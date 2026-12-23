-- What people use, for the owner console's Growth page: how many gyms and trainers use
-- each part of the product, how many customers use each part of MTDRB Go, and which
-- businesses with a plan have gone quiet.
--
-- Counts only. The quiet list names businesses, never a member or a customer, and nothing
-- here says what anybody wrote, ate, weighed or paid.
-- See DEPLOYMENT.md, "Platform owner console".

BEGIN;

CREATE FUNCTION public.platform_feature_use(p_days integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_from timestamptz;
  v_quiet_from timestamptz := now() - interval '14 days';
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF p_days IS NULL OR p_days NOT IN (7, 30, 90, 365) THEN
    RAISE EXCEPTION 'Choose 7, 30, 90 or 365 days' USING ERRCODE = '22023';
  END IF;
  v_from := now() - make_interval(days => p_days);

  WITH biz AS (
    -- Businesses that can use the product now; not test purchases.
    SELECT f.id, f.name, f.kind, f.created_at, f.admin_last_sign_in
    FROM public.platform_tenant_facts() AS f
    WHERE f.access_state IN ('paid', 'complimentary', 'trialing', 'past_due') AND NOT f.is_test
  ),
  used AS (
    -- What happened in the range.
    SELECT 'plan_sales'::text AS key, i.tenant_id, count(*) AS n FROM public.invoices AS i
      WHERE i.created_at >= v_from AND i.metadata ->> 'source' = 'membership_plan' AND i.status <> 'cancelled' GROUP BY 2
    UNION ALL
    SELECT 'bookings', b.tenant_id, count(*) FROM public.class_bookings AS b WHERE b.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'check_ins', a.tenant_id, count(*) FROM public.attendance_events AS a
      WHERE a.occurred_at >= v_from AND a.status = 'accepted' AND a.direction <> 'check_out' GROUP BY 2
    UNION ALL
    SELECT 'shop', s.tenant_id, count(*) FROM public.pos_sales AS s WHERE s.created_at >= v_from AND s.status <> 'voided' GROUP BY 2
    UNION ALL
    SELECT 'coached_sessions', w.tenant_id, count(*) FROM public.fitness_workouts AS w
      WHERE w.tenant_id IS NOT NULL AND w.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'programmes', p.tenant_id, count(*) FROM public.programme_assignments AS p WHERE p.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'client_files', x.tenant_id, count(*) FROM (
        SELECT n.tenant_id FROM public.member_notes AS n WHERE n.created_at >= v_from
        UNION ALL SELECT m.tenant_id FROM public.member_measurements AS m WHERE m.created_at >= v_from
        UNION ALL SELECT g.tenant_id FROM public.member_main_goals AS g WHERE g.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'expenses', e.tenant_id, count(*) FROM public.expenses AS e WHERE e.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'tasks', t.tenant_id, count(*) FROM public.tasks AS t WHERE t.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'messages', d.tenant_id, count(*) FROM public.automation_deliveries AS d
      WHERE d.sent_at >= v_from AND d.status IN ('sent', 'done') GROUP BY 2
    UNION ALL
    SELECT 'leads', l.tenant_id, count(*) FROM public.leads AS l WHERE l.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'promo_codes', u.tenant_id, count(*) FROM public.promo_code_uses AS u WHERE u.used_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'app_requests', x.tenant_id, count(*) FROM (
        SELECT j.tenant_id FROM public.join_requests AS j WHERE j.created_at >= v_from
        UNION ALL SELECT r.tenant_id FROM public.membership_requests AS r WHERE r.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'share_links', s.tenant_id, count(*) FROM public.share_links AS s WHERE s.created_at >= v_from GROUP BY 2
    UNION ALL
    -- What is set up now, whatever the range.
    SELECT 'app_members', m.tenant_id, count(*) FROM public.members AS m WHERE m.user_id IS NOT NULL GROUP BY 2
    UNION ALL
    SELECT 'listing', p.tenant_id, count(*) FROM public.marketplace_profiles AS p WHERE p.published GROUP BY 2
    UNION ALL
    SELECT 'repeat_invoices', r.tenant_id, count(*) FROM public.recurring_invoices AS r WHERE NOT r.paused GROUP BY 2
    UNION ALL
    SELECT 'custom_roles', r.tenant_id, count(*) FROM public.tenant_roles AS r GROUP BY 2
    UNION ALL
    SELECT 'door_readers', c.tenant_id, count(*) FROM public.attendance_connectors AS c WHERE c.status = 'active' GROUP BY 2
    UNION ALL
    SELECT 'calendar', c.tenant_id, count(*) FROM public.calendar_feeds AS c GROUP BY 2
    UNION ALL
    SELECT 'ai_apps', m.tenant_id, count(*) FROM public.trainer_ai_apps AS a
      JOIN public.memberships AS m ON m.user_id = a.user_id GROUP BY 2
  ),
  features (key, is_now) AS (
    VALUES ('plan_sales', false), ('bookings', false), ('check_ins', false), ('shop', false), ('coached_sessions', false),
           ('programmes', false), ('client_files', false), ('expenses', false), ('tasks', false), ('messages', false),
           ('leads', false), ('promo_codes', false), ('app_requests', false), ('share_links', false),
           ('app_members', true), ('listing', true), ('repeat_invoices', true), ('custom_roles', true),
           ('door_readers', true), ('calendar', true), ('ai_apps', true)
  ),
  cust AS (
    SELECT c.user_id FROM public.platform_customer_facts() AS c
  ),
  did AS (
    SELECT 'workouts'::text AS key, w.user_id, count(*) AS n FROM public.fitness_workouts AS w
      WHERE w.user_id IS NOT NULL AND w.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'meals', f.user_id, count(*) FROM public.fitness_food AS f WHERE f.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'water', w.user_id, count(*) FROM public.fitness_water AS w WHERE w.updated_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'body', x.user_id, count(*) FROM (
        SELECT w.user_id FROM public.fitness_weights AS w WHERE w.created_at >= v_from
        UNION ALL SELECT m.user_id FROM public.fitness_measurements AS m WHERE m.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'daily_check_ins', c.user_id, count(*) FROM public.fitness_checkins AS c WHERE c.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'weekly_check_ins', c.user_id, count(*) FROM public.fitness_checkin_weeks AS c WHERE c.decided_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'challenges', c.user_id, count(*) FROM public.community_challenge_entries AS c WHERE c.joined_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'events', r.user_id, count(*) FROM public.community_rsvps AS r
      WHERE r.created_at >= v_from AND r.status = 'going' GROUP BY 2
    UNION ALL
    SELECT 'requests', x.user_id, count(*) FROM (
        SELECT j.user_id FROM public.join_requests AS j WHERE j.created_at >= v_from
        UNION ALL SELECT r.user_id FROM public.membership_requests AS r WHERE r.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    -- Now.
    SELECT 'goals', g.user_id, count(*) FROM public.fitness_goals AS g WHERE g.calorie_target IS NOT NULL OR g.goal_type IS NOT NULL GROUP BY 2
    UNION ALL
    SELECT 'communities', m.user_id, count(*) FROM public.community_members AS m GROUP BY 2
    UNION ALL
    SELECT 'sharing', s.user_id, count(*) FROM public.fitness_shares AS s GROUP BY 2
  ),
  customer_features (key, is_now) AS (
    VALUES ('workouts', false), ('meals', false), ('water', false), ('body', false), ('daily_check_ins', false),
           ('weekly_check_ins', false), ('challenges', false), ('events', false), ('requests', false),
           ('goals', true), ('communities', true), ('sharing', true)
  ),
  quiet AS (
    -- The last time somebody recorded something. Invoices and messages that MTDRB makes on
    -- its own do not count: they go on after everyone has left.
    SELECT b.*, GREATEST(
      (SELECT max(m.created_at) FROM public.members AS m WHERE m.tenant_id = b.id),
      (SELECT max(i.created_at) FROM public.invoices AS i WHERE i.tenant_id = b.id AND i.metadata ->> 'source' IS DISTINCT FROM 'recurring'),
      (SELECT max(k.created_at) FROM public.class_bookings AS k WHERE k.tenant_id = b.id),
      (SELECT max(a.occurred_at) FROM public.attendance_events AS a WHERE a.tenant_id = b.id),
      (SELECT max(s.created_at) FROM public.pos_sales AS s WHERE s.tenant_id = b.id),
      (SELECT max(w.created_at) FROM public.fitness_workouts AS w WHERE w.tenant_id = b.id),
      (SELECT max(p.created_at) FROM public.programme_assignments AS p WHERE p.tenant_id = b.id),
      (SELECT max(n.created_at) FROM public.member_notes AS n WHERE n.tenant_id = b.id),
      (SELECT max(e.created_at) FROM public.expenses AS e WHERE e.tenant_id = b.id),
      (SELECT max(t.updated_at) FROM public.tasks AS t WHERE t.tenant_id = b.id),
      (SELECT max(l.updated_at) FROM public.leads AS l WHERE l.tenant_id = b.id)
    ) AS last_used
    FROM biz AS b
    WHERE b.created_at < v_quiet_from
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'businesses', jsonb_build_object(
      'gyms', (SELECT count(*) FROM biz WHERE biz.kind = 'gym'),
      'trainers', (SELECT count(*) FROM biz WHERE biz.kind = 'trainer')),
    'features', (
      SELECT jsonb_agg(jsonb_build_object('key', x.key, 'now', x.is_now, 'gyms', x.gyms, 'trainers', x.trainers, 'uses', x.uses)
                       ORDER BY x.gyms + x.trainers DESC, x.uses DESC, x.key)
      FROM (
        SELECT f.key, f.is_now,
          count(b.id) FILTER (WHERE b.kind = 'gym') AS gyms,
          count(b.id) FILTER (WHERE b.kind = 'trainer') AS trainers,
          COALESCE(sum(u.n) FILTER (WHERE b.id IS NOT NULL), 0) AS uses
        FROM features AS f
        LEFT JOIN used AS u ON u.key = f.key
        LEFT JOIN biz AS b ON b.id = u.tenant_id
        GROUP BY f.key, f.is_now
      ) AS x),
    -- Customers who did anything in the range: what the shares are of.
    'customers', (SELECT count(DISTINCT d.user_id) FROM did AS d JOIN cust AS c ON c.user_id = d.user_id
                  JOIN customer_features AS f ON f.key = d.key WHERE NOT f.is_now),
    'customer_features', (
      SELECT jsonb_agg(jsonb_build_object('key', x.key, 'now', x.is_now, 'people', x.people, 'uses', x.uses)
                       ORDER BY x.people DESC, x.uses DESC, x.key)
      FROM (
        SELECT f.key, f.is_now, count(c.user_id) AS people, COALESCE(sum(d.n) FILTER (WHERE c.user_id IS NOT NULL), 0) AS uses
        FROM customer_features AS f
        LEFT JOIN did AS d ON d.key = f.key
        LEFT JOIN cust AS c ON c.user_id = d.user_id
        GROUP BY f.key, f.is_now
      ) AS x),
    'quiet_total', (SELECT count(*) FROM quiet AS q WHERE q.last_used IS NULL OR q.last_used < v_quiet_from),
    'quiet', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind,
                                          'last_used', x.last_used, 'last_sign_in', x.admin_last_sign_in)
                       ORDER BY x.last_used NULLS FIRST, x.name)
      FROM (
        SELECT q.* FROM quiet AS q WHERE q.last_used IS NULL OR q.last_used < v_quiet_from
        ORDER BY q.last_used NULLS FIRST, q.name LIMIT 20
      ) AS x), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.platform_feature_use(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_feature_use(integer) TO authenticated;

COMMIT;
