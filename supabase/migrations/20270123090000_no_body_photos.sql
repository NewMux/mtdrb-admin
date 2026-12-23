-- No photos of anybody's body. A coach could keep progress photos in a client's file
-- (20261228090000_client_file.sql). They are gone from the app, and from here: how somebody
-- is doing is shown in numbers, their weight, measurements, goals and lifts.
--
-- The client-photos bucket stays, empty and closed: storage keeps its buckets from being
-- deleted here. It can be deleted in Supabase under Storage.
-- See DEPLOYMENT.md, "Coaching and business tools".

BEGIN;

-- Nobody can add one, open one or list them.
DROP POLICY IF EXISTS "Trainers can upload client photos" ON storage.objects;
DROP POLICY IF EXISTS "Trainers can read client photos" ON storage.objects;
DROP POLICY IF EXISTS "Trainers can delete client photos" ON storage.objects;

-- As before, without them.
CREATE OR REPLACE FUNCTION public.member_file(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'tags', COALESCE((SELECT to_jsonb(f.tags) FROM public.member_files AS f WHERE f.member_id = v_member.id), '[]'::jsonb),
    'intake', public.client_intake_json(v_member.id),
    'goals', public.client_goals_json(v_member.id),
    'measurements', COALESCE((
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.measured_on DESC, m.what) FROM public.client_measurements(v_member.id) AS m), '[]'::jsonb),
    'notes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', n.id, 'day', n.noted_on, 'body', n.body, 'pinned', n.pinned,
        'mine', n.author_id = (SELECT auth.uid())) ORDER BY n.pinned DESC, n.noted_on DESC, n.created_at DESC)
      FROM public.member_notes AS n WHERE n.member_id = v_member.id), '[]'::jsonb),
    'injuries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'area', i.area, 'detail', i.detail, 'severity', i.severity,
        'avoid', to_jsonb(i.avoid), 'since', i.since, 'resolved_on', i.resolved_on)
        ORDER BY (i.resolved_on IS NULL) DESC, i.created_at DESC)
      FROM public.member_injuries AS i WHERE i.member_id = v_member.id), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.member_file_delete(p_member_id uuid, p_kind text, p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_count integer;
BEGIN
  CASE p_kind
    WHEN 'note' THEN DELETE FROM public.member_notes AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'injury' THEN DELETE FROM public.member_injuries AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'measurement' THEN DELETE FROM public.member_measurements AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'goal' THEN DELETE FROM public.member_goals AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    ELSE RAISE EXCEPTION 'Unknown entry' USING ERRCODE = '22023';
  END CASE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'Not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Deleting a row puts its file on the list the platform-alerts job removes from storage.
DELETE FROM public.member_photos;
DROP FUNCTION public.member_photo_add(uuid, date, text, text);
DROP TABLE public.member_photos;
DROP FUNCTION public.member_photos_cleanup();

COMMIT;
