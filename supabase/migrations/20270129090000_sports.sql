-- Sports. The log was built for a gym: football, padel or kayaking had to be typed as an exercise
-- with reps and a weight. A sport is now a workout with one timed set under the sport's name, plus
-- which sport it was and the score. So the streak, points, challenges, exports and the apps
-- already in people's hands go on reading it as they read any workout.

-- The sports there are. `shape` is what the form asks for: a match has a score, a distance sport a
-- distance, and the rest a time. `fastest_m` is the distance a best time is given over. `watch` is
-- what Apple Health may call the same session (mtdrb-go/lib/health.ts); "other" always can be.
-- The same list is in mtdrb-go/lib/sports.ts and src/utils/sports.ts.
CREATE OR REPLACE FUNCTION public.fitness_sports()
RETURNS TABLE (key text, name text, shape text, fastest_m integer, watch text[])
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  VALUES
    ('football',     'Football',         'match',    NULL::integer, ARRAY['football']),
    ('padel',        'Padel',            'match',    NULL,  ARRAY['sport', 'tennis', 'squash', 'pickleball', 'table_tennis']),
    ('tennis',       'Tennis',           'match',    NULL,  ARRAY['tennis']),
    ('basketball',   'Basketball',       'match',    NULL,  ARRAY['basketball']),
    ('volleyball',   'Volleyball',       'match',    NULL,  ARRAY['volleyball']),
    ('handball',     'Handball',         'match',    NULL,  ARRAY['handball']),
    ('badminton',    'Badminton',        'match',    NULL,  ARRAY['badminton']),
    ('table_tennis', 'Table tennis',     'match',    NULL,  ARRAY['table_tennis']),
    ('squash',       'Squash',           'match',    NULL,  ARRAY['squash']),
    ('pickleball',   'Pickleball',       'match',    NULL,  ARRAY['pickleball', 'sport']),
    ('cricket',      'Cricket',          'match',    NULL,  ARRAY['cricket']),
    ('golf',         'Golf',             'match',    NULL,  ARRAY['golf', 'walk']),
    ('swim',         'Swimming',         'distance', 1000,  ARRAY['swim']),
    ('run',          'Running',          'distance', 5000,  ARRAY['run']),
    ('cycle',        'Cycling',          'distance', 20000, ARRAY['cycle']),
    ('row',          'Rowing',           'distance', 2000,  ARRAY['row', 'paddle']),
    ('kayak',        'Kayaking',         'distance', 5000,  ARRAY['paddle', 'row', 'sport']),
    ('paddleboard',  'Paddleboarding',   'distance', NULL,  ARRAY['paddle', 'sport']),
    ('hike',         'Hiking',           'distance', NULL,  ARRAY['hike', 'walk']),
    ('walk',         'Walking',          'distance', NULL,  ARRAY['walk']),
    ('boxing',       'Boxing',           'time',     NULL,  ARRAY['boxing', 'martial']),
    ('martial',      'Martial arts',     'time',     NULL,  ARRAY['martial', 'boxing']),
    ('climbing',     'Climbing',         'time',     NULL,  ARRAY['climbing']),
    ('riding',       'Horse riding',     'time',     NULL,  ARRAY['riding']),
    ('yoga',         'Yoga',             'time',     NULL,  ARRAY['yoga', 'mind', 'stretch']),
    ('pilates',      'Pilates',          'time',     NULL,  ARRAY['pilates', 'mind']),
    ('dance',        'Dancing',          'time',     NULL,  ARRAY['dance', 'cardio']),
    ('skating',      'Skating',          'time',     NULL,  ARRAY['sport']),
    ('surfing',      'Surfing',          'time',     NULL,  ARRAY['sport']),
    ('sailing',      'Sailing',          'time',     NULL,  ARRAY['sport']),
    ('diving',       'Diving',           'time',     NULL,  ARRAY['sport']),
    -- Anything else, under the name it was typed with.
    ('other',        '',                 'any',      NULL,  ARRAY['sport', 'cardio']);
$$;
REVOKE ALL ON FUNCTION public.fitness_sports() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.fitness_workouts
  ADD COLUMN IF NOT EXISTS sport text CHECK (sport ~ '^[a-z_]{2,30}$'),
  ADD COLUMN IF NOT EXISTS score text NOT NULL DEFAULT '' CHECK (char_length(score) <= 40);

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

  -- A sport is one timed set under the sport's name. Changed into something else (an app that
  -- doesn't know sports can do that), it is an ordinary workout again.
  UPDATE public.fitness_workouts AS w SET sport = NULL, score = ''
  WHERE w.id = p_workout_id AND w.sport IS NOT NULL
    AND NOT (v_pos = 1 AND EXISTS (
      SELECT 1 FROM public.fitness_sets AS s JOIN public.fitness_sports() AS k ON k.key = w.sport
      WHERE s.workout_id = w.id AND s.seconds IS NOT NULL AND (k.key = 'other' OR lower(s.exercise) = lower(k.name))));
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
    'sport', p_workout.sport,
    'score', p_workout.score,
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
        'calories_burned', w.calories_burned, 'sport', w.sport, 'score', NULLIF(w.score, ''), 'logged_by', w.business, 'created_at', w.created_at,
        'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg, 'seconds', s.seconds, 'distance_m', s.distance_m,
                                                     'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from) ORDER BY s.position)
                          FROM public.fitness_sets AS s WHERE s.workout_id = w.id), '[]'::jsonb)
      ) ORDER BY w.performed_on, w.created_at)
      FROM (
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.sport, x.score, x.created_at, NULL::text AS business
        FROM public.fitness_workouts AS x WHERE x.user_id = v_user
        UNION ALL
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.sport, x.score, x.created_at, t.name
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

-- The session a watch recorded and the one that was logged. A sport is the same as what Apple
-- Health calls that sport, and never as a strength session on the same day.
CREATE OR REPLACE FUNCTION public.fitness_health_same(p_kind text, p_workout uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT CASE WHEN w.sport IS NOT NULL THEN
      p_kind = 'other' OR EXISTS (SELECT 1 FROM public.fitness_sports() AS k WHERE k.key = w.sport AND p_kind = ANY (k.watch))
    ELSE
      p_kind IN ('strength', 'core', 'hiit', 'cross', 'other')
      OR EXISTS (
        SELECT 1 FROM public.fitness_sets AS s
        WHERE s.workout_id = p_workout
          AND lower(btrim(s.exercise)) = CASE p_kind
            WHEN 'run' THEN 'treadmill run' WHEN 'walk' THEN 'treadmill run'
            WHEN 'row' THEN 'rowing machine' WHEN 'cycle' THEN 'assault bike' END
      )
    END
    FROM public.fitness_workouts AS w WHERE w.id = p_workout), false);
$$;

-- What was sent, checked: the name to keep it under and its one set.
CREATE OR REPLACE FUNCTION public.fitness_sport_set(
  p_sport text, p_name text, p_minutes integer, p_distance_m integer, p_effort numeric, p_score text
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_shape text;
  v_name text;
BEGIN
  SELECT k.shape, CASE WHEN k.key = 'other' THEN btrim(COALESCE(p_name, '')) ELSE k.name END
  INTO v_shape, v_name
  FROM public.fitness_sports() AS k WHERE k.key = p_sport;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pick a sport from the list' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Name the sport (up to 60 characters)' USING ERRCODE = '22023';
  END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 600 THEN
    RAISE EXCEPTION 'A sport lasts 1 minute to 10 hours' USING ERRCODE = '22023';
  END IF;
  IF p_distance_m IS NOT NULL AND v_shape NOT IN ('distance', 'any') THEN
    RAISE EXCEPTION 'This sport has no distance' USING ERRCODE = '22023';
  END IF;
  IF btrim(COALESCE(p_score, '')) <> '' AND v_shape NOT IN ('match', 'any') THEN
    RAISE EXCEPTION 'This sport has no score' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(COALESCE(p_score, ''))) > 40 THEN
    RAISE EXCEPTION 'Keep the score under 40 characters' USING ERRCODE = '22023';
  END IF;
  -- The rest is fitness_write_sets' to refuse.
  RETURN jsonb_build_object('exercise', v_name, 'seconds', p_minutes * 60, 'distance_m', p_distance_m, 'rpe', p_effort);
END;
$$;
REVOKE ALL ON FUNCTION public.fitness_sport_set(text, text, integer, integer, numeric, text) FROM PUBLIC, anon, authenticated;

-- A person's own. It is a workout like any other, so the tracker, the limits and the owner check
-- are portal_workout_save's.
CREATE OR REPLACE FUNCTION public.portal_sport_save(
  p_id uuid, p_day date, p_sport text, p_minutes integer, p_name text DEFAULT NULL, p_distance_m integer DEFAULT NULL,
  p_effort numeric DEFAULT NULL, p_score text DEFAULT NULL, p_notes text DEFAULT NULL, p_calories_burned integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_set jsonb := public.fitness_sport_set(p_sport, p_name, p_minutes, p_distance_m, p_effort, p_score);
  v_id uuid;
BEGIN
  v_id := public.portal_workout_save(p_id, p_day, v_set ->> 'exercise', jsonb_build_array(v_set), p_notes, p_minutes, p_calories_burned);
  UPDATE public.fitness_workouts AS w SET sport = p_sport, score = btrim(COALESCE(p_score, '')) WHERE w.id = v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.portal_sport_save(uuid, date, text, integer, text, integer, numeric, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_sport_save(uuid, date, text, integer, text, integer, numeric, text, text, integer) TO authenticated;

-- One a coach logs for a client: who may is member_workout_save's to say.
CREATE OR REPLACE FUNCTION public.member_sport_save(
  p_member_id uuid, p_id uuid, p_day date, p_sport text, p_minutes integer, p_name text DEFAULT NULL, p_distance_m integer DEFAULT NULL,
  p_effort numeric DEFAULT NULL, p_score text DEFAULT NULL, p_notes text DEFAULT NULL, p_calories_burned integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_set jsonb := public.fitness_sport_set(p_sport, p_name, p_minutes, p_distance_m, p_effort, p_score);
  v_id uuid;
BEGIN
  v_id := public.member_workout_save(p_member_id, p_id, p_day, v_set ->> 'exercise', jsonb_build_array(v_set), p_notes, p_minutes, p_calories_burned);
  UPDATE public.fitness_workouts AS w SET sport = p_sport, score = btrim(COALESCE(p_score, '')) WHERE w.id = v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.member_sport_save(uuid, uuid, date, text, integer, text, integer, numeric, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_sport_save(uuid, uuid, date, text, integer, text, integer, numeric, text, text, integer) TO authenticated;

-- Each sport somebody plays: the month of the day given, everything so far, and their bests. Their
-- own sessions and the ones a coach logged for them. Shown, never rewarded: points come from the
-- day having a workout, as ever.
CREATE OR REPLACE FUNCTION public.portal_sports(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  PERFORM public.fitness_check_day(p_day);
  RETURN COALESCE((
    WITH played AS (
      SELECT w.sport, s.exercise, w.performed_on AS d, w.created_at, s.seconds, s.distance_m, k.fastest_m,
             date_trunc('month', w.performed_on) = date_trunc('month', p_day) AS this_month
      FROM public.fitness_workouts AS w
      JOIN public.fitness_sets AS s ON s.workout_id = w.id
      JOIN public.fitness_sports() AS k ON k.key = w.sport
      WHERE w.user_id = v_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = v_user)
    ),
    summed AS (
      SELECT p.sport, (array_agg(p.exercise ORDER BY p.d DESC, p.created_at DESC))[1] AS name, max(p.d) AS last_day,
             count(*) FILTER (WHERE p.this_month) AS month_sessions,
             COALESCE(sum(p.seconds) FILTER (WHERE p.this_month), 0) / 60 AS month_minutes,
             COALESCE(sum(p.distance_m) FILTER (WHERE p.this_month), 0) AS month_distance_m,
             count(*) AS sessions, COALESCE(sum(p.seconds), 0) / 60 AS minutes, COALESCE(sum(p.distance_m), 0) AS distance_m,
             max(p.seconds) / 60 AS longest_minutes, max(p.distance_m) AS longest_m, max(p.fastest_m) AS fastest_m,
             -- At the pace of the whole session, so only from one at least that long.
             min(round(p.seconds::numeric * p.fastest_m / p.distance_m)) FILTER (WHERE p.distance_m >= p.fastest_m) AS fastest_seconds
      FROM played AS p
      GROUP BY p.sport, CASE WHEN p.sport = 'other' THEN lower(p.exercise) END
    )
    SELECT jsonb_agg(jsonb_build_object(
      'sport', x.sport, 'name', x.name, 'last_day', x.last_day,
      'month_sessions', x.month_sessions, 'month_minutes', x.month_minutes, 'month_distance_m', x.month_distance_m,
      'sessions', x.sessions, 'minutes', x.minutes, 'distance_m', x.distance_m,
      'longest_minutes', x.longest_minutes, 'longest_m', x.longest_m,
      'fastest_m', CASE WHEN x.fastest_seconds IS NOT NULL THEN x.fastest_m END, 'fastest_seconds', x.fastest_seconds
    ) ORDER BY x.last_day DESC, x.sessions DESC, x.name)
    FROM summed AS x), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.portal_sports(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_sports(date) TO authenticated;
