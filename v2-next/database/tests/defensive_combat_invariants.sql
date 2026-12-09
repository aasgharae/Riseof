DO $$
BEGIN
  IF troop_combat_class('spearman') <> 'spear' THEN
    RAISE EXCEPTION 'spearman_class_mapping_failed';
  END IF;
  IF battle_class_multiplier('{"spearman":100}'::jsonb,'{"cavalry":100}'::jsonb) <=
     battle_class_multiplier('{"cavalry":100}'::jsonb,'{"spearman":100}'::jsonb) THEN
    RAISE EXCEPTION 'directional_counter_matrix_failed';
  END IF;
  IF battle_class_multiplier('{}'::jsonb,'{"swordsman":10}'::jsonb) <> 1 THEN
    RAISE EXCEPTION 'empty_army_counter_must_be_neutral';
  END IF;
END $$;
