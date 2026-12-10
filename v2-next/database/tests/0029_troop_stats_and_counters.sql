DO $$
DECLARE
  v_expected record;
  v_actual record;
  v_multiplier numeric;
BEGIN
  FOR v_expected IN
    SELECT * FROM (VALUES
      ('swordsman',55,45),('spearman',50,60),('archer',70,35),
      ('axeman',75,40),('guard',55,65),('cavalry',80,45),
      ('camel',85,45),('knight',90,60),('royal',85,65),
      ('ram',70,35),('ballista',90,30),('catapult',100,25)
    ) AS expected(code,attack,defense)
  LOOP
    SELECT attack,defense INTO v_actual FROM troop_catalog WHERE code=v_expected.code;
    IF NOT FOUND OR v_actual.attack<>v_expected.attack OR v_actual.defense<>v_expected.defense THEN
      RAISE EXCEPTION 'troop_stat_mismatch_for_%: got %,%, expected %,%',
        v_expected.code,v_actual.attack,v_actual.defense,v_expected.attack,v_expected.defense;
    END IF;
  END LOOP;

  IF (SELECT attack<>0 OR defense<>0 FROM troop_catalog WHERE code='spy') THEN
    RAISE EXCEPTION 'spy_stats_must_remain_zero';
  END IF;

  IF troop_counter_value('inf','spear')<>1.65
     OR troop_counter_value('spear','cav')<>1.76
     OR troop_counter_value('archer','cav')<>0.715
     OR troop_counter_value('cav','spear')<>0.66
     OR troop_counter_value('siege','inf')<>1.32 THEN
    RAISE EXCEPTION 'counter_table_does_not_match_10_percent_increase';
  END IF;

  v_multiplier:=battle_class_multiplier('{"spearman":1}'::jsonb,'{"cavalry":1}'::jsonb);
  IF abs(v_multiplier-1.266)>0.0001 THEN
    RAISE EXCEPTION 'battle_counter_multiplier_mismatch: %',v_multiplier;
  END IF;
END $$;
