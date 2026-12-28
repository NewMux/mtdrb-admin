-- MTDRB Go's exercise list has the walk on a treadmill, the elliptical, the stairs and three more
-- bikes now. What a watch recorded of one of them is the session that was logged, and not a second
-- workout: until now only the treadmill run, the rower and the assault bike were known by name.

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
          AND lower(btrim(s.exercise)) = ANY (CASE p_kind
            WHEN 'run' THEN ARRAY['treadmill run']
            WHEN 'walk' THEN ARRAY['indoor walking', 'incline walking', 'treadmill run']
            WHEN 'row' THEN ARRAY['rowing machine']
            WHEN 'cycle' THEN ARRAY['assault bike', 'stationary bike', 'recumbent bike', 'spin bike']
            WHEN 'elliptical' THEN ARRAY['elliptical']
            WHEN 'stairs' THEN ARRAY['stair climber']
            WHEN 'cardio' THEN ARRAY['jump rope', 'ski erg'] END)
      )
    END
    FROM public.fitness_workouts AS w WHERE w.id = p_workout), false);
$$;

REVOKE ALL ON FUNCTION public.fitness_health_same(text, uuid) FROM PUBLIC, anon, authenticated;
