-- Freeze pirate-event clan eligibility at the beginning of day 42.
-- Existing player coordinates and progress are never modified by this migration.
BEGIN;

CREATE TABLE IF NOT EXISTS public.pirate_clan_roster_snapshots (
  season_id uuid PRIMARY KEY REFERENCES public.seasons(id) ON DELETE CASCADE,
  snapshot_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.pirate_clan_roster (
  season_id uuid NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES public.season_memberships(id) ON DELETE CASCADE,
  clan_id uuid NOT NULL,
  clan_name text NOT NULL,
  clan_tag text NOT NULL,
  clan_emblem text NOT NULL,
  clan_color text NOT NULL,
  snapshot_at timestamptz NOT NULL,
  PRIMARY KEY(season_id,membership_id)
);
CREATE INDEX IF NOT EXISTS pirate_clan_roster_clan_idx
  ON public.pirate_clan_roster(season_id,clan_id);

CREATE OR REPLACE FUNCTION public.snapshot_pirate_clan_roster(p_season_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  v_arrives_at timestamptz;
BEGIN
  SELECT arrives_at INTO v_arrives_at
  FROM public.pirate_invasions
  WHERE season_id=p_season_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'pirate_event_not_found'; END IF;
  IF clock_timestamp()<v_arrives_at THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.pirate_clan_roster_snapshots WHERE season_id=p_season_id) THEN
    RETURN false;
  END IF;

  -- The locked invasion row serializes this snapshot against all roster-change triggers.
  INSERT INTO public.pirate_clan_roster(
    season_id,membership_id,clan_id,clan_name,clan_tag,clan_emblem,clan_color,snapshot_at
  )
  SELECT p_season_id,cm.membership_id,c.id,c.name,c.tag,c.emblem,c.color,now()
  FROM public.clan_members cm
  JOIN public.clans c ON c.id=cm.clan_id AND c.season_id=p_season_id
  JOIN public.season_memberships sm ON sm.id=cm.membership_id
    AND sm.season_id=p_season_id AND sm.is_npc=false
  ON CONFLICT(season_id,membership_id) DO NOTHING;

  INSERT INTO public.pirate_clan_roster_snapshots(season_id,snapshot_at)
  VALUES(p_season_id,now())
  ON CONFLICT(season_id) DO NOTHING;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.freeze_pirate_clan_roster_before_membership_change()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_season_id uuid;
BEGIN
  IF TG_OP<>'INSERT' THEN
    SELECT season_id INTO v_season_id FROM public.clans WHERE id=OLD.clan_id;
    IF v_season_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.pirate_invasions WHERE season_id=v_season_id
    ) THEN
      PERFORM public.snapshot_pirate_clan_roster(v_season_id);
    END IF;
  END IF;
  IF TG_OP<>'DELETE' THEN
    SELECT season_id INTO v_season_id FROM public.clans WHERE id=NEW.clan_id;
    IF v_season_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.pirate_invasions WHERE season_id=v_season_id
    ) THEN
      PERFORM public.snapshot_pirate_clan_roster(v_season_id);
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS clan_members_pirate_roster_snapshot ON public.clan_members;
CREATE TRIGGER clan_members_pirate_roster_snapshot
BEFORE INSERT OR UPDATE OR DELETE ON public.clan_members
FOR EACH ROW EXECUTE FUNCTION public.freeze_pirate_clan_roster_before_membership_change();

CREATE OR REPLACE FUNCTION ensure_pirate_invasion(p_season_id uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_row pirate_invasions%ROWTYPE;
BEGIN
  INSERT INTO pirate_invasions(season_id,arrives_at,retreats_at)
  SELECT s.id,s.starts_at+interval '41 days',s.starts_at+interval '44 days'
  FROM seasons s WHERE s.id=p_season_id
  ON CONFLICT(season_id) DO NOTHING;

  UPDATE pirate_invasions pi SET
    status=CASE
      WHEN pi.status='settled' THEN 'settled'
      WHEN clock_timestamp()>=pi.retreats_at THEN 'retreated'
      WHEN clock_timestamp()>=pi.arrives_at THEN 'active'
      ELSE 'scheduled'
    END,
    retreated_at=CASE WHEN clock_timestamp()>=pi.retreats_at THEN COALESCE(pi.retreated_at,pi.retreats_at) ELSE pi.retreated_at END
  WHERE pi.season_id=p_season_id;

  PERFORM snapshot_pirate_clan_roster(p_season_id);

  SELECT * INTO v_row FROM pirate_invasions WHERE season_id=p_season_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'season_not_found'; END IF;
  RETURN jsonb_build_object(
    'id',v_row.id,'seasonId',v_row.season_id,'status',v_row.status,
    'landing',jsonb_build_object('x',v_row.landing_x,'y',v_row.landing_y,'coast','north'),
    'arrivesAt',v_row.arrives_at,'retreatsAt',v_row.retreats_at,
    'inexhaustible',true
  );
END $$;

CREATE OR REPLACE FUNCTION settle_due_pirate_attacks(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  m pirate_attack_marches%ROWTYPE;
  v_event pirate_invasions%ROWTYPE;
  v_kind text;
  v_count bigint;
  v_total bigint;
  v_power numeric;
  v_players integer;
  v_pressure numeric;
  v_loss_rate numeric;
  v_loss bigint;
  v_wound bigint;
  v_dead bigint;
  v_kills bigint;
  v_losses jsonb;
  v_wounded jsonb;
  v_survivors jsonb;
  v_clan uuid;
  v_clan_name text;
  v_clan_tag text;
  v_clan_emblem text;
  v_clan_color text;
  v_done integer:=0;
BEGIN
  FOR m IN
    SELECT * FROM pirate_attack_marches
    WHERE status='marching' AND arrives_at<=now()
    ORDER BY arrives_at,id
    LIMIT LEAST(GREATEST(p_limit,1),500)
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO v_event FROM pirate_invasions WHERE id=m.invasion_id FOR UPDATE;
    IF v_event.status<>'active' OR now()>=v_event.retreats_at THEN
      FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(m.troop_manifest) LOOP
        UPDATE seasonal_troops SET quantity=quantity+v_count,updated_at=now()
          WHERE membership_id=m.owner_membership_id AND troop_code=v_kind;
      END LOOP;
      UPDATE pirate_attack_marches SET status='cancelled',resolved_at=now() WHERE id=m.id;
      v_done:=v_done+1;
      CONTINUE;
    END IF;

    SELECT COALESCE(sum(e.value::numeric*tc.attack),0),
           COALESCE(sum(e.value::bigint),0)
      INTO v_power,v_total
    FROM jsonb_each_text(m.troop_manifest) e
    JOIN troop_catalog tc ON tc.code=e.key;
    SELECT count(*)::integer INTO v_players
      FROM season_memberships WHERE season_id=m.season_id AND is_npc=false;
    v_pressure:=1+LEAST(2,GREATEST(0,v_players-1)::numeric/250);
    v_loss_rate:=LEAST(0.50,0.18+0.08*v_pressure);
    v_kills:=GREATEST(1,floor(v_total*(0.30+0.05*v_pressure))::bigint);
    v_losses:='{}'::jsonb;v_wounded:='{}'::jsonb;v_survivors:='{}'::jsonb;

    FOR v_kind,v_count IN SELECT key,value::bigint FROM jsonb_each_text(m.troop_manifest) LOOP
      v_loss:=LEAST(v_count,GREATEST(0,round(v_count*v_loss_rate)::bigint));
      v_wound:=floor(v_loss*0.35)::bigint;
      v_dead:=v_loss-v_wound;
      IF v_loss>0 THEN v_losses:=v_losses||jsonb_build_object(v_kind,v_loss); END IF;
      IF v_wound>0 THEN v_wounded:=v_wounded||jsonb_build_object(v_kind,v_wound); END IF;
      IF v_count-v_loss>0 THEN v_survivors:=v_survivors||jsonb_build_object(v_kind,v_count-v_loss); END IF;
      IF v_count-v_loss>0 THEN
        UPDATE seasonal_troops SET quantity=quantity+(v_count-v_loss),updated_at=now()
          WHERE membership_id=m.owner_membership_id AND troop_code=v_kind;
      END IF;
      IF v_wound>0 THEN
        UPDATE seasonal_troops SET quantity=quantity+v_wound,wounded=wounded+v_wound,updated_at=now()
          WHERE membership_id=m.owner_membership_id AND troop_code=v_kind;
      END IF;
    END LOOP;

    SELECT r.clan_id,r.clan_name,r.clan_tag,r.clan_emblem,r.clan_color
      INTO v_clan,v_clan_name,v_clan_tag,v_clan_emblem,v_clan_color
      FROM pirate_clan_roster r
      WHERE r.season_id=m.season_id AND r.membership_id=m.owner_membership_id;
    INSERT INTO pirate_battle_reports(march_id,invasion_id,season_id,attacker_membership_id,clan_id,
      attacker_power,pressure_factor,pirates_killed,damage_score,troop_losses,wounded_manifest,survivor_manifest)
    VALUES(m.id,m.invasion_id,m.season_id,m.owner_membership_id,v_clan,
      v_power,v_pressure,v_kills,v_power*v_pressure,v_losses,v_wounded,v_survivors);

    INSERT INTO pirate_player_scores(season_id,membership_id,pirates_killed,damage_score,attacks,troops_lost)
    VALUES(m.season_id,m.owner_membership_id,v_kills,v_power*v_pressure,1,
      COALESCE((SELECT sum(value::bigint) FROM jsonb_each_text(v_losses)),0))
    ON CONFLICT(season_id,membership_id) DO UPDATE SET
      pirates_killed=pirate_player_scores.pirates_killed+EXCLUDED.pirates_killed,
      damage_score=pirate_player_scores.damage_score+EXCLUDED.damage_score,
      attacks=pirate_player_scores.attacks+1,
      troops_lost=pirate_player_scores.troops_lost+EXCLUDED.troops_lost,
      updated_at=now();

    IF v_clan IS NOT NULL THEN
      INSERT INTO pirate_clan_scores(season_id,clan_id,clan_name,clan_tag,clan_emblem,clan_color,
        pirates_killed,damage_score,attacks)
      VALUES(m.season_id,v_clan,v_clan_name,v_clan_tag,v_clan_emblem,v_clan_color,v_kills,v_power*v_pressure,1)
      ON CONFLICT(season_id,clan_id) DO UPDATE SET
        clan_name=EXCLUDED.clan_name,clan_tag=EXCLUDED.clan_tag,
        clan_emblem=EXCLUDED.clan_emblem,clan_color=EXCLUDED.clan_color,
        pirates_killed=pirate_clan_scores.pirates_killed+EXCLUDED.pirates_killed,
        damage_score=pirate_clan_scores.damage_score+EXCLUDED.damage_score,
        attacks=pirate_clan_scores.attacks+1,updated_at=now();
    END IF;

    UPDATE pirate_attack_marches SET status='resolved',resolved_at=now() WHERE id=m.id;
    v_done:=v_done+1;
  END LOOP;
  RETURN v_done;
END $$;

COMMIT;
