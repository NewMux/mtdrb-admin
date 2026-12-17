-- Applied to the live database on 17 October 2026 (version 20261017131245) but
-- never committed; recovered from supabase_migrations.schema_migrations so the
-- repository builds the same database as live.

DO $$
DECLARE
  v_targets text[][] := ARRAY[
    ARRAY['invoices', 'amount'],
    ARRAY['invoices', 'total'],
    ARRAY['invoices', 'paid_amount'],
    ARRAY['invoices', 'vat_total'],
    ARRAY['expenses', 'amount'],
    ARRAY['expenses', 'vat_amount'],
    ARRAY['vat_returns', 'vat_collected'],
    ARRAY['vat_returns', 'vat_paid'],
    ARRAY['vat_returns', 'net_vat_payable'],
    ARRAY['plans', 'price'],
    ARRAY['classes', 'price'],
    ARRAY['trainers', 'hourly_rate'],
    ARRAY['subscriptions', 'amount']
  ];
  v_i integer;
  v_table text;
  v_column text;
  v_col record;
  v_new_precision integer;
  v_dependents text;
BEGIN
  SELECT string_agg(DISTINCT format('%s on %I.%I', d.kind, t.table_name, t.column_name), ', ')
  INTO v_dependents
  FROM (
    SELECT v_targets[i][1] AS table_name, v_targets[i][2] AS column_name
    FROM generate_subscripts(v_targets, 1) AS i
  ) AS t
  JOIN pg_catalog.pg_attribute AS a
    ON a.attrelid = to_regclass(format('public.%I', t.table_name))
   AND a.attname = t.column_name
   AND NOT a.attisdropped
  JOIN LATERAL (
    SELECT format('view/rule %s', r.ev_class::regclass) AS kind
    FROM pg_catalog.pg_depend AS dep
    JOIN pg_catalog.pg_rewrite AS r ON r.oid = dep.objid
    WHERE dep.classid = 'pg_catalog.pg_rewrite'::regclass
      AND dep.refobjid = a.attrelid AND dep.refobjsubid = a.attnum
      AND r.ev_class <> a.attrelid
    UNION ALL
    SELECT format('policy %I', p.polname)
    FROM pg_catalog.pg_depend AS dep
    JOIN pg_catalog.pg_policy AS p ON p.oid = dep.objid
    WHERE dep.classid = 'pg_catalog.pg_policy'::regclass
      AND dep.refobjid = a.attrelid AND dep.refobjsubid = a.attnum
  ) AS d ON true;

  IF v_dependents IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot widen money columns: dependent objects exist (%). Drop them, apply this migration, then recreate them.', v_dependents;
  END IF;

  FOR v_i IN 1 .. array_length(v_targets, 1) LOOP
    v_table := v_targets[v_i][1];
    v_column := v_targets[v_i][2];

    SELECT c.data_type, c.numeric_precision, c.numeric_scale
    INTO v_col
    FROM information_schema.columns AS c
    WHERE c.table_schema = 'public' AND c.table_name = v_table AND c.column_name = v_column;

    IF NOT FOUND THEN
      RAISE NOTICE 'Skipping public.%.%: column does not exist', v_table, v_column;
      CONTINUE;
    END IF;
    IF v_col.data_type <> 'numeric' THEN
      RAISE NOTICE 'Skipping public.%.%: type is %, not numeric', v_table, v_column, v_col.data_type;
      CONTINUE;
    END IF;
    IF v_col.numeric_scale IS NULL OR v_col.numeric_scale >= 3 THEN
      RAISE NOTICE 'Skipping public.%.%: already stores 3+ decimals', v_table, v_column;
      CONTINUE;
    END IF;

    v_new_precision := greatest(13, (v_col.numeric_precision - v_col.numeric_scale) + 3);
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE numeric(%s,3)',
      v_table, v_column, v_new_precision
    );
  END LOOP;
END;
$$;
