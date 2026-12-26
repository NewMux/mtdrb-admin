-- A bike has no reps. Until now every set was reps and a weight, so an Assault Bike asked how
-- heavy it was and a plank was "30 reps". A set can now carry a time (seconds) and a distance
-- (metres). Such a set is one effort: its reps are 1, so records, totals and the apps already in
-- people's hands go on reading it. Nothing already saved is changed.

ALTER TABLE public.fitness_sets
  ADD COLUMN IF NOT EXISTS seconds integer CHECK (seconds BETWEEN 1 AND 36000),
  ADD COLUMN IF NOT EXISTS distance_m integer CHECK (distance_m BETWEEN 1 AND 500000);

-- What is saved: a set needs reps, or a time or a distance.
CREATE OR REPLACE FUNCTION public.fitness_write_sets(p_workout_id uuid, p_sets jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_set jsonb;
  v_pos integer := 0;
  v_exercise text;
  v_reps numeric;
  v_weight numeric;
  v_rpe numeric;
  v_note text;
  v_swapped text;
  v_seconds numeric;
  v_metres numeric;
BEGIN
  IF p_sets IS NULL OR jsonb_typeof(p_sets) <> 'array' OR jsonb_array_length(p_sets) = 0 THEN
    RAISE EXCEPTION 'Add at least one set' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_sets) > 100 THEN
    RAISE EXCEPTION 'A workout holds up to 100 sets' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.fitness_sets WHERE workout_id = p_workout_id;

  FOR v_set IN SELECT value FROM jsonb_array_elements(p_sets) LOOP
    v_pos := v_pos + 1;
    IF jsonb_typeof(v_set) <> 'object' THEN
      RAISE EXCEPTION 'Each set needs an exercise and reps' USING ERRCODE = '22023';
    END IF;
    v_exercise := btrim(COALESCE(v_set ->> 'exercise', ''));
    IF char_length(v_exercise) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'Each set needs an exercise name (up to 60 characters)' USING ERRCODE = '22023';
    END IF;
    v_seconds := NULL;
    IF COALESCE(jsonb_typeof(v_set -> 'seconds'), 'null') <> 'null' THEN
      IF jsonb_typeof(v_set -> 'seconds') <> 'number' OR round((v_set ->> 'seconds')::numeric) NOT BETWEEN 1 AND 36000 THEN
        RAISE EXCEPTION 'Time is 1 second to 10 hours' USING ERRCODE = '22023';
      END IF;
      v_seconds := round((v_set ->> 'seconds')::numeric);
    END IF;
    v_metres := NULL;
    IF COALESCE(jsonb_typeof(v_set -> 'distance_m'), 'null') <> 'null' THEN
      IF jsonb_typeof(v_set -> 'distance_m') <> 'number' OR round((v_set ->> 'distance_m')::numeric) NOT BETWEEN 1 AND 500000 THEN
        RAISE EXCEPTION 'Distance is 1 metre to 500 km' USING ERRCODE = '22023';
      END IF;
      v_metres := round((v_set ->> 'distance_m')::numeric);
    END IF;
    -- A set that is timed or measured is one effort, whatever reps were sent with it.
    IF v_seconds IS NOT NULL OR v_metres IS NOT NULL THEN
      v_reps := 1;
    ELSIF jsonb_typeof(v_set -> 'reps') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Reps are a whole number from 1 to 1000' USING ERRCODE = '22023';
    ELSE
      v_reps := (v_set ->> 'reps')::numeric;
    END IF;
    IF v_reps <> trunc(v_reps) OR v_reps < 1 OR v_reps > 1000 THEN
      RAISE EXCEPTION 'Reps are a whole number from 1 to 1000' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(jsonb_typeof(v_set -> 'weight_kg'), 'null') = 'null' THEN
      v_weight := NULL;
    ELSIF jsonb_typeof(v_set -> 'weight_kg') = 'number' THEN
      v_weight := round((v_set ->> 'weight_kg')::numeric, 2);
      IF v_weight < 0 OR v_weight > 1000 THEN
        RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(jsonb_typeof(v_set -> 'rpe'), 'null') = 'null' THEN
      v_rpe := NULL;
    ELSIF jsonb_typeof(v_set -> 'rpe') = 'number' AND (v_set ->> 'rpe')::numeric BETWEEN 1 AND 10 THEN
      v_rpe := round((v_set ->> 'rpe')::numeric * 2) / 2;
    ELSE
      RAISE EXCEPTION 'Effort is 1 to 10' USING ERRCODE = '22023';
    END IF;
    v_note := btrim(COALESCE(v_set ->> 'note', ''));
    IF char_length(v_note) > 200 THEN
      RAISE EXCEPTION 'Keep a set''s note under 200 characters' USING ERRCODE = '22023';
    END IF;
    v_swapped := NULLIF(left(btrim(COALESCE(v_set ->> 'swapped_from', '')), 60), '');
    INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg, rpe, warmup, note, swapped_from, seconds, distance_m)
    VALUES (p_workout_id, v_pos, v_exercise, v_reps::smallint, v_weight, v_rpe,
            COALESCE(v_set -> 'warmup' = 'true'::jsonb, false), v_note, v_swapped, v_seconds::integer, v_metres::integer);
  END LOOP;
END;
$function$;

-- What the apps read back.
CREATE OR REPLACE FUNCTION public.fitness_workout_json(p_workout fitness_workouts, p_source text, p_editable boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'id', p_workout.id,
    'day', p_workout.performed_on,
    'title', p_workout.title,
    'notes', p_workout.notes,
    'duration_min', p_workout.duration_min,
    'calories_burned', p_workout.calories_burned,
    'source', COALESCE(p_source, ''),
    'editable', p_editable,
    'sets', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg, 'seconds', s.seconds, 'distance_m', s.distance_m,
        'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from
      ) ORDER BY s.position)
      FROM public.fitness_sets AS s WHERE s.workout_id = p_workout.id
    ), '[]'::jsonb)
  );
$function$;

-- A customer's own copy has them too.
CREATE OR REPLACE FUNCTION public.portal_export()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_account jsonb;
  v_fitness jsonb;
  v_businesses jsonb;
  v_communities jsonb;
BEGIN
  IF v_user IS NULL OR public.from_ai_app() THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'email', u.email,
    'name', COALESCE(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name'),
    'created_at', u.created_at,
    'personal_tracking', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('status', e.status, 'product', e.product_id, 'store', e.store,
                                          'purchased_at', e.purchased_at, 'expires_at', e.expires_at,
                                          'billing_period', e.billing_period, 'free_trial', e.is_trial,
                                          'cancel_at', e.cancel_at))
      FROM public.app_entitlements AS e WHERE e.user_id = v_user), '[]'::jsonb),
    'free_tracking', (SELECT jsonb_build_object('since', g.created_at, 'until', g.until)
                      FROM public.platform_tracking_grants AS g WHERE g.user_id = v_user)
  ) INTO v_account
  FROM auth.users AS u WHERE u.id = v_user;

  v_fitness := jsonb_build_object(
    'profile', (SELECT to_jsonb(p) - 'user_id' FROM public.fitness_profiles AS p WHERE p.user_id = v_user),
    'goal', (SELECT to_jsonb(g) - 'user_id' FROM public.fitness_goals AS g WHERE g.user_id = v_user),
    'goal_history', COALESCE((SELECT jsonb_agg(to_jsonb(h) - 'user_id' - 'id' ORDER BY h.created_at)
      FROM public.fitness_goal_history AS h WHERE h.user_id = v_user), '[]'::jsonb),
    'weekly_goals', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_goal_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'weekly_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_checkin_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'daily_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'user_id' ORDER BY c.day)
      FROM public.fitness_checkins AS c WHERE c.user_id = v_user), '[]'::jsonb),
    'weights', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_weights AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'measurements', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' ORDER BY m.day)
      FROM public.fitness_measurements AS m WHERE m.user_id = v_user), '[]'::jsonb),
    'water', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_water AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'food', COALESCE((SELECT jsonb_agg(to_jsonb(f) - 'user_id' - 'id' ORDER BY f.eaten_on, f.created_at)
      FROM public.fitness_food AS f WHERE f.user_id = v_user), '[]'::jsonb),
    'saved_meals', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' - 'id' ORDER BY m.created_at)
      FROM public.fitness_meals AS m WHERE m.user_id = v_user), '[]'::jsonb),
    -- Their own workouts, and the sessions a gym or coach logged for them.
    'workouts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', w.performed_on, 'title', w.title, 'notes', w.notes, 'duration_min', w.duration_min,
        'calories_burned', w.calories_burned, 'logged_by', w.business, 'created_at', w.created_at,
        'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg, 'seconds', s.seconds, 'distance_m', s.distance_m,
                                                     'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from) ORDER BY s.position)
                          FROM public.fitness_sets AS s WHERE s.workout_id = w.id), '[]'::jsonb)
      ) ORDER BY w.performed_on, w.created_at)
      FROM (
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, NULL::text AS business
        FROM public.fitness_workouts AS x WHERE x.user_id = v_user
        UNION ALL
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, t.name
        FROM public.fitness_workouts AS x
        JOIN public.members AS m ON m.id = x.member_id AND m.user_id = v_user
        JOIN public.tenants AS t ON t.id = m.tenant_id
      ) AS w), '[]'::jsonb),
    'badges', COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'user_id' ORDER BY b.earned_at, b.badge)
      FROM public.fitness_badges AS b WHERE b.user_id = v_user), '[]'::jsonb)
  );

  v_businesses := jsonb_build_object(
    'memberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'kind', t.kind,
        'first_name', m.first_name, 'last_name', m.last_name, 'email', m.email, 'phone', m.phone,
        'plan', public.member_plan_name(m), 'membership_status', m.membership_status,
        'join_date', m.join_date, 'expiry_date', m.expiry_date,
        'cancelled_from', m.cancel_at, 'frozen_from', m.freeze_from, 'frozen_until', m.freeze_until,
        -- What happened to the membership; staff notes stay with the business, as elsewhere.
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('event', h.event, 'on', h.effective_on, 'until', h.until_on, 'days', h.days,
                                              'reason', h.reason, 'recorded_at', h.created_at) ORDER BY h.created_at)
          FROM public.member_status_history AS h WHERE h.member_id = m.id), '[]'::jsonb),
        'reminders_on', m.reminders_ok,
        'messages', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('title', d.title, 'message', d.body, 'sent_at', d.sent_at,
                                              'sent_by', CASE d.channel WHEN 'staff' THEN 'whatsapp' ELSE d.channel END) ORDER BY d.sent_at)
          FROM public.automation_deliveries AS d WHERE d.member_id = m.id AND d.status IN ('sent', 'done')), '[]'::jsonb),
        'coach', (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = m.trainer_id),
        'log_shared_since', (SELECT s.created_at FROM public.fitness_shares AS s WHERE s.member_id = m.id AND s.user_id = v_user),
        'bookings', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', b.status,
                                              'checked_in_at', b.check_in_time, 'checked_out_at', b.check_out_time,
                                              'cancelled_late', COALESCE(b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true', false))
                           ORDER BY COALESCE(c.start_time, b.check_in_time, b.created_at))
          FROM public.class_bookings AS b LEFT JOIN public.classes AS c ON c.id = b.class_id
          WHERE b.member_id = m.id), '[]'::jsonb),
        'waitlists', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', w.status, 'joined_at', w.created_at)
                           ORDER BY w.created_at)
          FROM public.class_waitlist AS w LEFT JOIN public.classes AS c ON c.id = w.class_id
          WHERE w.member_id = m.id), '[]'::jsonb),
        'visits', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('at', a.occurred_at, 'direction', a.direction, 'method', a.method, 'status', a.status)
                           ORDER BY a.occurred_at)
          FROM public.attendance_events AS a WHERE a.member_id = m.id), '[]'::jsonb),
        'invoices', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', i.metadata ->> 'invoice_number', 'type', i.type, 'status', i.status,
            'issued', COALESCE(i.issue_date, i.created_at::date), 'due_date', i.due_date, 'paid_date', i.paid_date,
            'total', COALESCE(i.total, i.amount), 'paid_amount', COALESCE(i.paid_amount, 0), 'currency', i.currency)
            ORDER BY COALESCE(i.issue_date, i.created_at::date), i.created_at)
          FROM public.invoices AS i WHERE i.member_id = m.id AND i.status <> 'draft'), '[]'::jsonb),
        'purchases', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', s.sale_number, 'bought_at', s.created_at, 'status', s.status, 'total', s.total, 'currency', s.currency,
            'payment_method', s.payment_method,
            'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('product', i.product_name, 'quantity', i.quantity,
                                                                   'returned', i.returned_quantity, 'total', i.line_total) ORDER BY i.product_name, i.id)
                               FROM public.pos_sale_items AS i WHERE i.sale_id = s.id), '[]'::jsonb)
          ) ORDER BY s.created_at)
          FROM public.pos_sales AS s WHERE s.member_id = m.id), '[]'::jsonb),
        'goals', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'goal_type', g.goal_type, 'start_weight_kg', g.start_weight_kg, 'target_weight_kg', g.target_weight_kg,
            'target_date', g.target_date, 'weekly_sessions_target', g.weekly_sessions_target, 'notes', g.notes,
            'status', g.status, 'started_on', g.started_on, 'ended_on', g.ended_on) ORDER BY g.started_on, g.created_at)
          FROM public.member_main_goals AS g WHERE g.member_id = m.id), '[]'::jsonb),
        'measurements', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('day', x.measured_on, 'what', x.what, 'value', x.value, 'unit', x.unit,
                                              'source', r.source, 'note', r.note) ORDER BY x.measured_on, x.what)
          FROM public.client_measurements(m.id) AS x LEFT JOIN public.member_measurements AS r ON r.id = x.id), '[]'::jsonb),
        -- The client file (20261228090000): what the customer can see or filled in. The
        -- coach's notes, injury log and photos are the business's own records.
        'targets', (SELECT COALESCE(jsonb_agg(g - 'id'), '[]'::jsonb) FROM jsonb_array_elements(public.client_goals_json(m.id)) AS g),
        'questionnaire', (SELECT jsonb_build_object('answers', f.parq, 'detail', f.parq_detail, 'answered_at', f.parq_at, 'cleared_on', f.parq_cleared_on)
                          FROM public.member_files AS f WHERE f.member_id = m.id AND f.parq IS NOT NULL),
        'waiver', (SELECT jsonb_build_object('text', f.waiver_text, 'signed_as', f.waiver_name, 'signed_at', f.waiver_at)
                   FROM public.member_files AS f WHERE f.member_id = m.id AND f.waiver_at IS NOT NULL),
        'programmes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'name', p.name, 'description', p.description, 'plan', p.blocks, 'starts_on', pa.starts_on, 'ended_at', pa.ended_at,
            'sessions_done', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.done_on, 'session', d.day_name) ORDER BY d.position)
                                       FROM public.programme_completions AS d WHERE d.assignment_id = pa.id), '[]'::jsonb)
          ) ORDER BY pa.starts_on, pa.created_at)
          FROM public.programme_assignments AS pa JOIN public.programmes AS p ON p.id = pa.programme_id
          WHERE pa.member_id = m.id), '[]'::jsonb),
        'enquiry', (SELECT jsonb_build_object('first_name', l.first_name, 'last_name', l.last_name, 'phone', l.phone, 'email', l.email,
                                              'heard_from', l.source, 'asked_at', l.created_at)
                    FROM public.leads AS l WHERE l.member_id = m.id ORDER BY l.created_at LIMIT 1),
        'promo_codes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('code', c.code, 'amount_off', u.amount_off, 'used_at', u.used_at) ORDER BY u.used_at)
          FROM public.promo_code_uses AS u JOIN public.promo_codes AS c ON c.id = u.promo_code_id WHERE u.member_id = m.id), '[]'::jsonb),
        'requests', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'note', r.note, 'promo_code', r.promo_code, 'status', r.status,
                                              'freeze_from', r.freeze_from, 'freeze_until', r.freeze_until,
                                              'response', r.response_note, 'created_at', r.created_at, 'resolved_at', r.resolved_at)
                           ORDER BY r.created_at)
          FROM public.membership_requests AS r WHERE r.member_id = m.id AND r.user_id = v_user), '[]'::jsonb)
      ) ORDER BY t.name, m.id)
      FROM public.members AS m JOIN public.tenants AS t ON t.id = m.tenant_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'join_requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'first_name', j.first_name, 'last_name', j.last_name, 'email', j.email, 'phone', j.phone,
        'message', j.message, 'promo_code', j.promo_code, 'status', j.status, 'response', j.response_note,
        'created_at', j.created_at, 'resolved_at', j.resolved_at) ORDER BY j.created_at)
      FROM public.join_requests AS j JOIN public.tenants AS t ON t.id = j.tenant_id
      WHERE j.user_id = v_user), '[]'::jsonb),
    'ratings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'stars', r.rating, 'updated_at', r.updated_at) ORDER BY r.created_at)
      FROM public.marketplace_ratings AS r JOIN public.tenants AS t ON t.id = r.tenant_id
      WHERE r.user_id = v_user), '[]'::jsonb)
  );

  v_communities := jsonb_build_object(
    'communities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'role', m.role, 'joined_at', m.joined_at) ORDER BY m.joined_at)
      FROM public.community_members AS m JOIN public.communities AS c ON c.id = m.community_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'posts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'community', c.name, 'kind', p.kind, 'title', p.title, 'body', p.body, 'starts_at', p.starts_at,
        'ends_at', p.ends_at, 'location', p.location, 'created_at', p.created_at) ORDER BY p.created_at)
      FROM public.community_posts AS p JOIN public.communities AS c ON c.id = p.community_id
      WHERE p.author_id = v_user), '[]'::jsonb),
    'reactions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'post', p.title, 'reaction', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reactions AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'events', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'event', p.title, 'starts_at', p.starts_at,
                                          'answer', r.status, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_rsvps AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'challenges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'challenge', ch.title, 'starts_on', ch.starts_on,
                                          'ends_on', ch.ends_on, 'name_shown', e.show_name, 'joined_at', e.joined_at) ORDER BY e.joined_at)
      FROM public.community_challenge_entries AS e
      JOIN public.community_challenges AS ch ON ch.id = e.challenge_id JOIN public.communities AS c ON c.id = ch.community_id
      WHERE e.user_id = v_user), '[]'::jsonb),
    'reports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reason', r.reason, 'note', r.note, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reports AS r WHERE r.reporter_id = v_user), '[]'::jsonb)
  );

  RETURN jsonb_build_object(
    'exported_at', now(),
    'account', v_account,
    'fitness', v_fitness,
    'businesses', v_businesses,
    'community', v_communities
  ) || public.portal_export_more(v_user);
END;
$function$;

-- A workout a coach sends to a client.
CREATE OR REPLACE FUNCTION public.share_workout(p_workout_id uuid, p_lang text DEFAULT 'en'::text, p_notes boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_w public.fitness_workouts;
  v_member public.members;
BEGIN
  SELECT * INTO v_w FROM public.fitness_workouts AS w WHERE w.id = p_workout_id AND w.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
  v_member := public.client_file_member(v_w.member_id);
  -- Sent again: the earlier page closes.
  DELETE FROM public.share_links AS s WHERE s.workout_id = v_w.id;
  RETURN public.share_create(v_member, 'workout', p_lang, v_w.title, jsonb_build_object(
    'day', v_w.performed_on, 'title', v_w.title, 'duration_min', v_w.duration_min,
    'notes', CASE WHEN p_notes THEN v_w.notes ELSE '' END,
    'sets', (SELECT COALESCE(jsonb_agg(jsonb_build_object('exercise', x.exercise, 'reps', x.reps, 'weight_kg', x.weight_kg, 'seconds', x.seconds, 'distance_m', x.distance_m,
        'record', NOT x.warmup AND x.weight_kg IS NOT NULL AND x.weight_kg > (
          SELECT max(o.weight_kg) FROM public.fitness_sets AS o JOIN public.fitness_workouts AS ow ON ow.id = o.workout_id
          WHERE ow.member_id = v_w.member_id AND lower(o.exercise) = lower(x.exercise) AND NOT o.warmup
            AND (ow.performed_on, ow.created_at) < (v_w.performed_on, v_w.created_at)) IS TRUE
      ) ORDER BY x.position), '[]'::jsonb)
      FROM public.fitness_sets AS x WHERE x.workout_id = v_w.id AND NOT x.warmup)
  ), v_w.id, NULL, 90);
END;
$function$;

-- What a trainer's own AI app may read of the sessions they logged.
CREATE OR REPLACE FUNCTION public.coach_ai_client(p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_member public.members := public.coach_ai_member(p_client_id);
  v_tz text := public.tenant_timezone(v_member.tenant_id);
  v_state jsonb := public.programme_state(v_member.id);
  v_injuries boolean := COALESCE((SELECT g.ai_share_injuries FROM public.gym_settings AS g WHERE g.tenant_id = v_member.tenant_id LIMIT 1), false);
BEGIN
  RETURN public.coach_ai_client_line(v_member, v_tz) || jsonb_build_object(
    'goal', (SELECT jsonb_build_object('type', g.goal_type, 'sessions_a_week', g.weekly_sessions_target, 'target_date', g.target_date)
             FROM public.member_main_goals AS g WHERE g.member_id = v_member.id AND g.status = 'active'),
    'programme', CASE WHEN v_state IS NOT NULL THEN jsonb_build_object(
      'programme_id', v_state -> 'programme_id', 'name', v_state -> 'name', 'starts_on', v_state -> 'starts_on',
      'weeks', v_state -> 'weeks', 'sessions_done', v_state -> 'done', 'sessions_planned', v_state -> 'planned',
      'finished', v_state -> 'finished', 'next', v_state -> 'next') END,
    'recent_sessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'session_id', w.id, 'date', w.performed_on, 'title', w.title, 'duration_min', w.duration_min,
        'sets', (SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg, 'seconds', s.seconds, 'distance_m', s.distance_m, 'rpe', s.rpe, 'warmup', s.warmup) ORDER BY s.position)
                 FROM public.fitness_sets AS s WHERE s.workout_id = w.id)
      ) ORDER BY w.performed_on DESC, w.created_at DESC)
      FROM (SELECT * FROM public.fitness_workouts AS x WHERE x.member_id = v_member.id AND x.tenant_id = v_member.tenant_id
            ORDER BY x.performed_on DESC, x.created_at DESC LIMIT 6) AS w), '[]'::jsonb),
    -- null: the trainer has not turned this on
    'injuries', CASE WHEN v_injuries THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('area', i.area, 'severity', i.severity, 'avoid', to_jsonb(i.avoid), 'since', i.since) ORDER BY i.created_at DESC)
      FROM public.member_injuries AS i WHERE i.member_id = v_member.id AND i.resolved_on IS NULL), '[]'::jsonb) END
  );
END;
$function$;

-- The history of one exercise.
CREATE OR REPLACE FUNCTION public.fitness_exercise_history(p_exercise text, p_user uuid, p_member_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_name text := lower(btrim(COALESCE(p_exercise, '')));
BEGIN
  IF v_name = '' THEN
    RAISE EXCEPTION 'Name an exercise' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH mine AS (
      SELECT w.id, w.performed_on, w.created_at, s.position, s.reps, s.weight_kg, s.seconds, s.distance_m, s.rpe, s.warmup, s.note
      FROM public.fitness_sets AS s
      JOIN public.fitness_workouts AS w ON w.id = s.workout_id
      WHERE lower(s.exercise) = v_name
        AND (w.user_id = p_user OR w.member_id = ANY (p_member_ids))
    ),
    sessions AS (
      SELECT id, performed_on, created_at,
             jsonb_agg(jsonb_build_object('reps', reps, 'weight_kg', weight_kg, 'seconds', seconds, 'distance_m', distance_m, 'rpe', rpe, 'warmup', warmup) ORDER BY position) AS sets,
             max(weight_kg) FILTER (WHERE NOT warmup) AS top_kg
      FROM mine GROUP BY id, performed_on, created_at
      ORDER BY performed_on DESC, created_at DESC
      LIMIT 20
    )
    SELECT jsonb_build_object(
      'exercise', btrim(p_exercise),
      'best', (SELECT jsonb_build_object('reps', b.reps, 'weight_kg', b.weight_kg, 'seconds', b.seconds, 'distance_m', b.distance_m, 'day', b.performed_on)
               FROM mine AS b WHERE b.weight_kg IS NOT NULL AND NOT b.warmup
               ORDER BY b.weight_kg DESC, b.reps DESC, b.seconds DESC NULLS LAST, b.performed_on LIMIT 1),
      'last_note', (SELECT n.note FROM mine AS n WHERE n.note <> ''
                    ORDER BY n.performed_on DESC, n.created_at DESC, n.position DESC LIMIT 1),
      'sessions', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', performed_on, 'sets', sets, 'top_kg', top_kg)
                                             ORDER BY performed_on DESC, created_at DESC) FROM sessions), '[]'::jsonb)
    )
  );
END;
$function$;

-- A coach's plan can ask for a time or a distance.
CREATE OR REPLACE FUNCTION public.programme_clean(p_blocks jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_block jsonb;
  v_day jsonb;
  v_ex jsonb;
  v_blocks jsonb := '[]'::jsonb;
  v_days jsonb;
  v_exercises jsonb;
  v_name text;
  v_min integer;
  v_max integer;
  v_weight numeric;
  v_rpe numeric;
  v_unit text;
  v_most integer;
  v_total integer := 0;
  v_day_total integer := 0;
BEGIN
  IF p_blocks IS NULL OR jsonb_typeof(p_blocks) <> 'array' OR jsonb_array_length(p_blocks) NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'A programme has 1 to 12 blocks' USING ERRCODE = '22023';
  END IF;
  FOR v_block IN SELECT value FROM jsonb_array_elements(p_blocks) LOOP
    IF jsonb_typeof(v_block) <> 'object' OR COALESCE(jsonb_typeof(v_block -> 'days'), '') <> 'array'
       OR jsonb_array_length(v_block -> 'days') > 7 THEN
      RAISE EXCEPTION 'A block has up to 7 training days' USING ERRCODE = '22023';
    END IF;
    v_days := '[]'::jsonb;
    FOR v_day IN SELECT value FROM jsonb_array_elements(v_block -> 'days') LOOP
      v_day_total := v_day_total + 1;
      IF jsonb_typeof(v_day) <> 'object' OR COALESCE(jsonb_typeof(v_day -> 'exercises'), '') <> 'array'
         OR jsonb_array_length(v_day -> 'exercises') > 30 THEN
        RAISE EXCEPTION 'A training day has up to 30 exercises' USING ERRCODE = '22023';
      END IF;
      v_exercises := '[]'::jsonb;
      FOR v_ex IN SELECT value FROM jsonb_array_elements(v_day -> 'exercises') LOOP
        v_total := v_total + 1;
        v_name := btrim(COALESCE(v_ex ->> 'name', ''));
        IF jsonb_typeof(v_ex) <> 'object' OR char_length(v_name) NOT BETWEEN 1 AND 60 THEN
          RAISE EXCEPTION 'Each exercise needs a name (up to 60 characters)' USING ERRCODE = '22023';
        END IF;
        -- What reps_min and reps_max count: reps when there is no unit, else seconds or metres.
        v_unit := NULLIF(btrim(COALESCE(v_ex ->> 'unit', '')), '');
        IF v_unit NOT IN ('reps', 'seconds', 'metres') THEN
          RAISE EXCEPTION 'An exercise is counted in reps, seconds or metres' USING ERRCODE = '22023';
        END IF;
        v_unit := NULLIF(v_unit, 'reps');
        v_most := CASE v_unit WHEN 'seconds' THEN 36000 WHEN 'metres' THEN 500000 ELSE 1000 END;
        v_min := public.programme_int(v_ex, 'reps_min', 1, v_most, CASE v_unit WHEN 'seconds' THEN 'Time in seconds' WHEN 'metres' THEN 'Distance in metres' ELSE 'Reps' END);
        v_max := public.programme_int(v_ex, 'reps_max', 1, v_most, CASE v_unit WHEN 'seconds' THEN 'Time in seconds' WHEN 'metres' THEN 'Distance in metres' ELSE 'Reps' END);
        IF v_min > v_max THEN
          RAISE EXCEPTION 'The lower number of reps comes first' USING ERRCODE = '22023';
        END IF;
        v_weight := NULL;
        IF COALESCE(jsonb_typeof(v_ex -> 'weight_kg'), 'null') <> 'null' THEN
          IF jsonb_typeof(v_ex -> 'weight_kg') <> 'number' OR (v_ex ->> 'weight_kg')::numeric NOT BETWEEN 0 AND 1000 THEN
            RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
          END IF;
          v_weight := round((v_ex ->> 'weight_kg')::numeric, 2);
        END IF;
        v_rpe := NULL;
        IF COALESCE(jsonb_typeof(v_ex -> 'rpe'), 'null') <> 'null' THEN
          IF jsonb_typeof(v_ex -> 'rpe') <> 'number' OR (v_ex ->> 'rpe')::numeric NOT BETWEEN 1 AND 10 THEN
            RAISE EXCEPTION 'Effort is 1 to 10' USING ERRCODE = '22023';
          END IF;
          v_rpe := round((v_ex ->> 'rpe')::numeric * 2) / 2;
        END IF;
        v_exercises := v_exercises || (jsonb_build_object(
          'name', v_name,
          'sets', COALESCE(public.programme_int(v_ex, 'sets', 1, 20, 'Sets'), 3),
          'reps_min', v_min, 'reps_max', v_max, 'weight_kg', v_weight, 'rpe', v_rpe,
          'rest_seconds', public.programme_int(v_ex, 'rest_seconds', 0, 900, 'Rest in seconds'),
          'tempo', left(btrim(COALESCE(v_ex ->> 'tempo', '')), 12),
          'superset', left(btrim(COALESCE(v_ex ->> 'superset', '')), 4),
          'notes', left(btrim(COALESCE(v_ex ->> 'notes', '')), 300)
        ) || CASE WHEN v_unit IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('unit', v_unit) END);
      END LOOP;
      v_days := v_days || jsonb_build_object(
        'name', left(btrim(COALESCE(v_day ->> 'name', '')), 60),
        'notes', left(btrim(COALESCE(v_day ->> 'notes', '')), 300),
        'exercises', v_exercises);
    END LOOP;
    v_blocks := v_blocks || jsonb_build_object(
      'name', left(btrim(COALESCE(v_block ->> 'name', '')), 60),
      'weeks', COALESCE(public.programme_int(v_block, 'weeks', 1, 52, 'Weeks'), 1),
      'days', v_days);
  END LOOP;
  IF v_total > 300 OR v_day_total > 60 THEN
    RAISE EXCEPTION 'This programme is too long: split it into two' USING ERRCODE = '54000';
  END IF;
  RETURN v_blocks;
END;
$function$;
