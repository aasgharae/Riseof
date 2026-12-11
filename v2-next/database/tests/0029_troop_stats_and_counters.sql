DO $$
DECLARE
  v_expected record;
  v_actual record;
  v_multiplier numeric;
  v_counter record;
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

  IF (SELECT attack<>55 OR defense<>40 FROM troop_catalog WHERE code='spy') THEN
    RAISE EXCEPTION 'spy_stats_must_be_55_attack_40_defense';
  END IF;

  FOR v_counter IN
    SELECT * FROM (VALUES
      ('inf','inf',1.10),('inf','spear',1.65),('inf','archer',0.825),('inf','cav',1.10),('inf','siege',1.43),
      ('spear','inf',0.77),('spear','spear',1.10),('spear','archer',1.10),('spear','cav',1.76),('spear','siege',1.32),
      ('archer','inf',1.65),('archer','spear',1.10),('archer','archer',1.10),('archer','cav',0.715),('archer','siege',1.10),
      ('cav','inf',1.10),('cav','spear',0.66),('cav','archer',1.76),('cav','cav',1.10),('cav','siege',1.54),
      ('siege','inf',1.32),('siege','spear',1.10),('siege','archer',1.10),('siege','cav',0.77),('siege','siege',1.10)
    ) AS expected(own_class,enemy_class,value)
  LOOP
    IF troop_counter_value(v_counter.own_class,v_counter.enemy_class)<>v_counter.value THEN
      RAISE EXCEPTION 'counter_mismatch_%_vs_%: got %, expected %',
        v_counter.own_class,v_counter.enemy_class,
        troop_counter_value(v_counter.own_class,v_counter.enemy_class),v_counter.value;
    END IF;
  END LOOP;

  v_multiplier:=battle_class_multiplier('{"spearman":1}'::jsonb,'{"cavalry":1}'::jsonb);
  IF abs(v_multiplier-1.266)>0.0001 THEN
    RAISE EXCEPTION 'battle_counter_multiplier_mismatch: %',v_multiplier;
  END IF;
  v_multiplier:=battle_class_multiplier('{"cavalry":1}'::jsonb,'{"spearman":1}'::jsonb);
  IF abs(v_multiplier-0.935)>0.0001 THEN
    RAISE EXCEPTION 'battle_counter_lower_bound_mismatch: %',v_multiplier;
  END IF;
END $$;
