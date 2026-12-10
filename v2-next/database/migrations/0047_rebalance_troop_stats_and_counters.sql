-- RISE V2 troop rebalance.
-- Unit attack/defense values are synchronized with the shared game config and
-- domain rules. Every class-counter table entry is increased by exactly 10%;
-- the dampening strength stays unchanged and multiplier bounds move by 10%.
BEGIN;

DO $$
DECLARE
  v_definition text;
  v_updated text;
  v_rows integer;
BEGIN
  UPDATE troop_catalog AS tc
  SET attack=v.attack, defense=v.defense
  FROM (VALUES
    ('swordsman',55,45),
    ('spearman',50,60),
    ('archer',70,35),
    ('axeman',75,40),
    ('guard',55,65),
    ('cavalry',80,45),
    ('camel',85,45),
    ('knight',90,60),
    ('royal',85,65),
    ('ram',70,35),
    ('ballista',90,30),
    ('catapult',100,25)
  ) AS v(code,attack,defense)
  WHERE tc.code=v.code;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 12 THEN
    RAISE EXCEPTION 'expected_to_update_12_troop_stats_but_updated_%',v_rows;
  END IF;

  v_definition := pg_get_functiondef(
    'public.battle_class_multiplier(jsonb,jsonb)'::regprocedure
  );
  IF position('GREATEST(0.85,LEAST(1.20,1+(v_average-1)*0.35))' IN v_definition)=0 THEN
    RAISE EXCEPTION 'battle_class_multiplier_bounds_pattern_not_found';
  END IF;
  v_updated := replace(
    v_definition,
    'GREATEST(0.85,LEAST(1.20,1+(v_average-1)*0.35))',
    'GREATEST(0.935,LEAST(1.32,1+(v_average-1)*0.35))'
  );
  EXECUTE v_updated;
END $$;

CREATE OR REPLACE FUNCTION public.troop_counter_value(p_own_class text, p_enemy_class text)
RETURNS numeric
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT CASE p_own_class
    WHEN 'inf' THEN CASE p_enemy_class WHEN 'inf' THEN 1.10 WHEN 'spear' THEN 1.65 WHEN 'archer' THEN 0.825 WHEN 'cav' THEN 1.10 WHEN 'siege' THEN 1.43 ELSE 1 END
    WHEN 'spear' THEN CASE p_enemy_class WHEN 'inf' THEN 0.77 WHEN 'spear' THEN 1.10 WHEN 'archer' THEN 1.10 WHEN 'cav' THEN 1.76 WHEN 'siege' THEN 1.32 ELSE 1 END
    WHEN 'archer' THEN CASE p_enemy_class WHEN 'inf' THEN 1.65 WHEN 'spear' THEN 1.10 WHEN 'archer' THEN 1.10 WHEN 'cav' THEN 0.715 WHEN 'siege' THEN 1.10 ELSE 1 END
    WHEN 'cav' THEN CASE p_enemy_class WHEN 'inf' THEN 1.10 WHEN 'spear' THEN 0.66 WHEN 'archer' THEN 1.76 WHEN 'cav' THEN 1.10 WHEN 'siege' THEN 1.54 ELSE 1 END
    WHEN 'siege' THEN CASE p_enemy_class WHEN 'inf' THEN 1.32 WHEN 'spear' THEN 1.10 WHEN 'archer' THEN 1.10 WHEN 'cav' THEN 0.77 WHEN 'siege' THEN 1.10 ELSE 1 END
    ELSE 1 END
$function$;

COMMIT;
