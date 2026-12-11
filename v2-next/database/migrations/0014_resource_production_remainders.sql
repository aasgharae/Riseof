-- Preserve fractional hourly production between frequent resource settlements.
BEGIN;

ALTER TABLE seasonal_resources
  ADD COLUMN IF NOT EXISTS food_remainder numeric NOT NULL DEFAULT 0
    CHECK (food_remainder >= 0 AND food_remainder < 1),
  ADD COLUMN IF NOT EXISTS wood_remainder numeric NOT NULL DEFAULT 0
    CHECK (wood_remainder >= 0 AND wood_remainder < 1),
  ADD COLUMN IF NOT EXISTS stone_remainder numeric NOT NULL DEFAULT 0
    CHECK (stone_remainder >= 0 AND stone_remainder < 1),
  ADD COLUMN IF NOT EXISTS iron_remainder numeric NOT NULL DEFAULT 0
    CHECK (iron_remainder >= 0 AND iron_remainder < 1);

CREATE OR REPLACE FUNCTION settle_member_resources(p_membership_id uuid)
RETURNS TABLE(food bigint,wood bigint,stone bigint,iron bigint,updated_at timestamptz)
LANGUAGE plpgsql AS $$
DECLARE
  v_resources seasonal_resources%ROWTYPE;
  v_elapsed numeric;
  v_food_rate numeric;
  v_wood_rate numeric;
  v_stone_rate numeric;
  v_iron_rate numeric;
  v_food_raw numeric;
  v_wood_raw numeric;
  v_stone_raw numeric;
  v_iron_raw numeric;
BEGIN
  SELECT * INTO v_resources FROM seasonal_resources
    WHERE membership_id=p_membership_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seasonal_resources_missing'; END IF;

  v_elapsed:=GREATEST(0,EXTRACT(EPOCH FROM(clock_timestamp()-v_resources.updated_at)));
  SELECT
    40+COALESCE(max(level) FILTER(WHERE building_code='farm'),0)*60,
    35+COALESCE(max(level) FILTER(WHERE building_code='lumber'),0)*55,
    30+COALESCE(max(level) FILTER(WHERE building_code='quarry'),0)*50,
    20+COALESCE(max(level) FILTER(WHERE building_code='ironmine'),0)*40
  INTO v_food_rate,v_wood_rate,v_stone_rate,v_iron_rate
  FROM seasonal_buildings WHERE membership_id=p_membership_id;

  v_food_raw:=v_resources.food_remainder+(v_food_rate*v_elapsed/3600);
  v_wood_raw:=v_resources.wood_remainder+(v_wood_rate*v_elapsed/3600);
  v_stone_raw:=v_resources.stone_remainder+(v_stone_rate*v_elapsed/3600);
  v_iron_raw:=v_resources.iron_remainder+(v_iron_rate*v_elapsed/3600);

  UPDATE seasonal_resources r SET
    food=r.food+floor(v_food_raw)::bigint,
    wood=r.wood+floor(v_wood_raw)::bigint,
    stone=r.stone+floor(v_stone_raw)::bigint,
    iron=r.iron+floor(v_iron_raw)::bigint,
    food_remainder=v_food_raw-floor(v_food_raw),
    wood_remainder=v_wood_raw-floor(v_wood_raw),
    stone_remainder=v_stone_raw-floor(v_stone_raw),
    iron_remainder=v_iron_raw-floor(v_iron_raw),
    updated_at=clock_timestamp()
  WHERE r.membership_id=p_membership_id
  RETURNING r.food,r.wood,r.stone,r.iron,r.updated_at
    INTO food,wood,stone,iron,updated_at;
  RETURN NEXT;
END $$;

COMMIT;
