import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
const worker=fs.readFileSync(new URL('../online/worker/index.js',import.meta.url),'utf8');
const renderer=fs.readFileSync(new URL('../js/renderer.js',import.meta.url),'utf8');

test('resource display never truncates resources to warehouse capacity',()=>{
  const start=app.indexOf('function updTop()');
  const end=app.indexOf('\n\nfunction setViewUI',start);
  assert.notEqual(start,-1);
  const updater=app.slice(start,end);
  assert.doesNotMatch(updater,/storageCap|Math\.min\s*\(/);
  assert.doesNotMatch(app,/save,storageCap,addLog/);
});

test('building production display uses the same per-minute rate as the game tick',()=>{
  assert.match(app,/fmt\(v\*20\)\+'\/د'/);
  assert.doesNotMatch(app,/fmt\(v\*60\)\+'\/د'/);
});

test('online building upgrades use the authoritative command and reconcile server state',()=>{
  const start=app.indexOf('window.upg=async(id)=>');
  const end=app.indexOf('window.speedUp=',start);
  assert.notEqual(start,-1);
  assert.notEqual(end,-1);
  const upgrade=app.slice(start,end);
  assert.match(upgrade,/ONLINE\.api\.upgrade\(id,'main'\)/);
  assert.match(upgrade,/result\?\.snapshot\?\.state/);
  assert.match(upgrade,/hydrateOnlinePlayerState\(S,remote\)/);
  assert.match(upgrade,/ONLINE\.api\.snapshot\('main'\)/);
  assert.match(upgrade,/__RISE_UPGRADE_PENDING__/);
  assert.doesNotMatch(upgrade.slice(0,upgrade.indexOf('  const c=upgradeCost')),/pay\(c\);S\.upgrades\.push/);
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(api,/upgrade:\(buildingId,world="main"\)=>post\("\/api\/game\/command"/);
  const engine=fs.readFileSync(new URL('../online/migrations/0002_game_engine.sql',import.meta.url),'utf8');
  assert.match(engine,/IF p_action='upgrade' THEN/);
});

test('online inbox exposes a real private-message composer',()=>{
  assert.match(app,/privatePeerSelect/);
  assert.match(app,/privateComposeInput/);
  assert.match(app,/window\.sendPrivateCompose=async/);
  assert.match(app,/ONLINE\.api\.sendChat\(\{peerId,message\}\)/);
});

test('chat composer remains reachable on mobile layouts',()=>{
  assert.match(css,/#sheetCard:has\(\.chatwrap\)/);
  assert.match(css,/\.chatbar\s*\{[^}]*position:sticky/s);
  assert.match(css,/\.chatwrap\s*\{[^}]*min-height:180px/s);
});

test('clan creation uses one atomic database statement',()=>{
  assert.match(worker,/WITH new_clan AS/);
  assert.match(worker,/new_member AS/);
  assert.match(worker,/linked AS/);
});

test('health endpoint reports missing social and archive schema',()=>{
  assert.match(worker,/schema: missing\.length \? "incomplete" : "ready"/);
  assert.match(worker,/social_clans/);
  assert.match(worker,/chat_archive_columns/);
});

test('empty map cells are selectable without camp mode and snap to cell centers',()=>{
  const hitTest=renderer.slice(renderer.indexOf('  hitTest(cx,cy){'),renderer.indexOf('  _clampCam()',renderer.indexOf('  hitTest(cx,cy){')));
  assert.match(hitTest,/const px2=cx\*2,py2=cy\*2/);
  assert.match(hitTest,/const cell=worldToCell\(wx,wy\)/);
  assert.match(hitTest,/cellToWorld\(cell\.col,cell\.row\)/);
  assert.doesNotMatch(hitTest,/if\(this\.campMode\)/);
  assert.match(app,/انتقال قلعه به این نقطه/);
  assert.match(app,/کمپ کردن در این نقطه/);
  assert.match(app,/استقرار موضع میدانی/);
  assert.match(app,/ONLINE\.api\.setCastlePosition\(x,y\)/);
  assert.match(app,/S\.homePos=\{x,y\}/);
  assert.match(app,/campDraftMode='move'/);
  assert.match(app,/ONLINE\.api\.createCamp/);
});

test('gold spending is server-authoritative, idempotent, and ledger-backed',()=>{
  const wallet=fs.readFileSync(new URL('../online/worker/migrations/006_gold_spending.sql',import.meta.url),'utf8');
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(worker,/api\/game\/gold\/spend/);
  assert.match(worker,/rise_spend_gold\(\$1::uuid/);
  assert.match(wallet,/FOR UPDATE/);
  assert.match(wallet,/gold_spend_receipts/);
  assert.match(wallet,/INSERT INTO gold_ledger/);
  assert.match(app,/spendOnlineGold\(amount,reason/);
  assert.match(app,/__RISE_GOLD_SPENDING/);
  assert.doesNotMatch(app,/S\.resources\.gold\s*-=\s*/);
  assert.match(api,/spendGold:\(amount,reason/);
});

test('online leaderboard sync validates and stores real-player troop power and monotonic kills',()=>{
  assert.match(worker,/api\/game\/leaderboard\/sync/);
  assert.match(worker,/allowedPower = \{ swordsman:12/);
  assert.match(worker,/GREATEST\(COALESCE\(\(p\.state->'leaderboard'->>'kills'\)::bigint,0\),\$4::bigint\)/);
  assert.match(app,/syncLeaderboard\(\{\.\.\.onlineLeaderboardPayload\(\),hospital:/);
  assert.match(app,/power:Number\(lb\.power\)/);
  assert.match(app,/kills:Number\(lb\.kills\)/);
});

test('leaderboard power includes troops at home, on marches, and in camps',()=>{
  const leaderboard=fs.readFileSync(new URL('../frontend-ts/src/leaderboard.ts',import.meta.url),'utf8');
  assert.match(leaderboard,/function ownedArmy/);
  assert.match(leaderboard,/for\(const march of state\.marches\|\|\[\]\)if\(!march\.incoming\)add\(march\.army\)/);
  assert.match(leaderboard,/for\(const camp of state\.camps\|\|\[\]\)add\(camp\.army\)/);
});

test('social clan lifecycle has atomic owner transfer and disband actions',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/005_social_integrity.sql',import.meta.url),'utf8');
  assert.match(worker,/\(request\|approve\|reject\|leave\|kick\|transfer\|disband\|customize\|invite\)/);
  assert.match(worker,/action === "transfer"/);
  assert.match(worker,/action === "disband"/);
  assert.match(worker,/WITH locked AS/);
  assert.match(migration,/INSERT INTO social_clan_members/);
  assert.match(app,/onlineClanTransfer/);
  assert.match(app,/onlineClanDisband/);
});

test('NPC tribes render as six distinct non-castle settlements and public NPC wars stay hidden',()=>{
  const npc=fs.readFileSync(new URL('../npc.js',import.meta.url),'utf8');
  assert.match(npc,/TRIBE_ARCHETYPES/);
  assert.match(npc,/tribeTypeForId/);
  assert.match(renderer,/drawTribeMark\(c,px,py/);
  assert.doesNotMatch(renderer,/for\(const m of S0\.npcMarches\|\|\[\]\)dash/);
  assert.doesNotMatch(renderer,/for\(const m of this\.S\.npcMarches\|\|\[\]\)squad/);
  assert.match(renderer,/for\(const r of S0\.incoming\|\|\[\]\)dash/);
});
test('player castle skins persist server-side and map rendering uses the selected skin',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/010_player_castle_skin.sql',import.meta.url),'utf8');
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(migration,/ADD COLUMN IF NOT EXISTS castle_skin_id/);
  assert.match(worker,/api\/game\/profile\/castle-skin/);
  assert.match(worker,/p\.castle_skin_id/);
  assert.match(api,/setCastleSkin/);
  assert.match(app,/ONLINE\.api\.setCastleSkin/);
  assert.match(renderer,/castleSkinById\(player\.castleSkinId\)/);
});
test('successful player attacks attempt a private Telegram notification to the defender',()=>{
  assert.match(worker,/pvp_telegram_notification_failed/);
  assert.match(worker,/enemy\.telegram_id/);
  assert.match(worker,/هشدار حمله به قلعه شما/);
});

test('map attack action renders the troop-selection detail page without an out-of-scope player variable',()=>{
  const start=app.indexOf("if(cur==='detail'||cur==='campSetup')");
  const end=app.indexOf("if(cur==='cmd')",start);
  const detail=app.slice(start,end);
  assert.match(detail,/t\.isRealPlayer\?'🏰 '/);
  assert.doesNotMatch(detail,/\bisPlayer\b/);
});

test('castle relocation is persisted by the online API and worker with bounds and occupancy checks',()=>{
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(api,/setCastlePosition:\(x,y\)=>post\("\/api\/game\/profile\/castle-position"/);
  assert.match(worker,/api\/game\/profile\/castle-position/);
  assert.match(worker,/invalid_castle_position/);
  assert.match(worker,/castle_location_occupied/);
  assert.match(worker,/jsonb_build_object\('x',\$2::double precision,'y',\$3::double precision\)/);
  assert.match(app,/const ownSpot=assignedPositions\.get\(ONLINE\.player\.id\)\|\|ownOnline\?\.state\?\.homePos\|\|home/);
  assert.match(app,/S\.homePos=\{x:Number\(ownSpot\.x\),y:Number\(ownSpot\.y\)\}/);
});

test('player attacks create persistent server marches instead of resolving instantly in the browser',()=>{
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(api,/createMarch:/);
  assert.match(api,/recallMarch:/);
  assert.match(worker,/api\/game\/marches/);
  assert.match(worker,/INSERT INTO marches/);
  assert.match(worker,/settleDueMarches\(env\)/);
  assert.match(worker,/resolveClash\(\{/);
  const core=fs.readFileSync(new URL("../online/worker/lib/engine/core.js",import.meta.url),"utf8");
  assert.match(core,/resolvePlayerBattle\(a\.fighters,\s*d\.fighters/);
  assert.match(app,/ONLINE\.api\.createMarch\(/);
  assert.match(app,/if\(m\.serverManaged\)/);
});
test('march settlement keeps troop deltas for offline defenders and returning attackers',()=>{
  assert.match(worker,/pvpPendingDelta/);
  assert.match(worker,/writeArmyState\(\{\.\.\.defenderWounds\.state,pvpPendingDelta:\{\}\},result\.defenderSurvivors,true\)/);
  assert.match(worker,/writeArmyState\(\{\.\.\.old,pvpPendingDelta:\{\}\},army,true\)/);
  assert.match(worker,/game_battle_reports/);
});


test('battle reports are private to the authenticated player and exposed through the client adapter',()=>{
  assert.ok(worker.includes('url.pathname === "/api/game/battle-reports"'));
  assert.ok(worker.includes('FROM game_battle_reports r'));
  assert.ok(worker.includes('ORDER BY r.created_at DESC LIMIT $2'));
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.ok(api.includes('battleReports:(limit=20)=>'));
});
test('online battle reports are visible in the in-game reports tab',()=>{
  assert.ok(app.includes('serverWarReportsLoaded'));
  assert.ok(app.includes('ONLINE?.api?.battleReports'));
  assert.ok(app.includes('refreshServerWarReports'));
  assert.ok(app.includes('گزارش‌های نبرد آنلاین'));
});


test('server marches reconcile pending battle deltas before dispatch and settlement',()=>{
  assert.match(worker,/function effectiveArmy\(state\)/);
  assert.match(worker,/const available=effectiveArmy\(ownState\)/);
  assert.match(worker,/const defState=defender\.state\|\|\{\},attState=attacker\.state\|\|\{\},defArmy=effectiveArmy\(defState\)/);
  assert.match(worker,/const next=dispatchArmyState\(ownState,sent\)/);
  assert.match(worker,/writeArmyState\(\{\.\.\.old,pvpPendingDelta:\{\}\},army,true\)/);
});

test('health endpoint checks the full persistent march schema before reporting ready',()=>{
  assert.match(worker,/AS npc_marches/);
  assert.match(worker,/AS marches_request_id/);
  assert.match(worker,/AS marches_route_columns/);
  assert.match(worker,/AS marches_sent_army/);
  assert.match(worker,/"npc_marches","npc_player_marches","npc_ai_world_state","game_territories","marches_request_id","marches_route_columns","marches_sent_army"/);
});

test('war migration prevents duplicate reports per march and indexes due marches',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/012_war_integrity.sql',import.meta.url),'utf8');
  assert.match(migration,/UNIQUE INDEX IF NOT EXISTS idx_game_battle_reports_march_once/);
  assert.match(migration,/ON game_battle_reports\(march_id\)/);
  assert.match(migration,/idx_marches_due_status/);
  assert.match(migration,/idx_npc_marches_world_due/);
});


test('NPC settlements bootstrap once and persist server-generated garrisons and loot',()=>{
  assert.match(worker,/api\/game\/npc\/settlements\/bootstrap/);
  assert.match(worker,/input\.length!==600/);
  assert.match(worker,/genGarrison\(level,rng\)/);
  assert.match(worker,/ON CONFLICT\(world_id,id\) DO NOTHING/);
  assert.match(worker,/bootstrapRequired:rows\.length===0/);
  assert.match(worker,/api\/game\/npc\/settlements/);
});

test('player campaigns against NPC tribes use persistent server marches and resolve server-side',()=>{
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(api,/attackNpc:/);
  assert.match(worker,/api\/game\/npc\/attack/);
  assert.match(worker,/INSERT INTO marches\(world_id,attacker_player_id,target_npc_id/);
  assert.match(worker,/settleDueNpcMarches\(env\)/);
  assert.match(worker,/npc_changed AS \(UPDATE npc_settlements SET owner_player_id/);
  assert.match(app,/ONLINE\.api\.attackNpc\(tr\.serverId\|\|tr\.id,army,cmd\)/);
});

test('NPC victories persist settlement ownership and update faction territory control',()=>{
  assert.match(worker,/UPDATE game_territories t SET owner_player_id=c.owner_player_id/);
  assert.match(worker,/owner_player_id IS NOT NULL/);
  assert.match(app,/قلمروهای پنج‌گانه/);
  assert.match(app,/serverTerritories/);
});

test('NPC AI launches persistent raids and resolves player defense on the server',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/013_npc_ai_raids.sql',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE IF NOT EXISTS npc_player_marches/);
  assert.match(worker,/async function launchNpcRaids/);
  assert.match(worker,/async function settleDueNpcRaids/);
  assert.match(worker,/writeArmyState\(defenderWounds\.state,result\.defenderSurvivors,true\)/);
  assert.match(worker,/runNpcWarEngine\(env\)/);
  assert.match(worker,/npc_player_marches/);
});

test('NPC marches and reports are visible to the authenticated player',()=>{
  assert.match(worker,/const npcRows=await sql\.query/);
  assert.match(worker,/LEFT JOIN npc_settlements n ON n\.world_id=r\.world_id/);
  assert.match(worker,/r\.details->>'attackerName'/);
  assert.match(app,/m\.target_player_id\|\|m\.target_npc_id/);
});


test('NPC raid scheduler is throttled per world and sends private warnings',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/013_npc_ai_raids.sql',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE IF NOT EXISTS npc_ai_world_state/);
  assert.match(worker,/next_launch_at=now\(\)\+interval '10 minutes'/);
  assert.match(worker,/npc_raid_notice_failed/);
  assert.match(worker,/npc_ai_world_state/);
});

test('online clients do not run the legacy local NPC war engine',()=>{
  assert.match(app,/if\(!ONLINE\?\.api\)\{\s*if\(tickN%5===0\)npcTick/s);
  assert.match(app,/if\(!ONLINE\?\.api\)\{\s*for\(const m of\[\.\.\.S\.npcMarches\]\)/s);
});


test('NPC factions wage persistent server wars and defeated settlements respawn stronger',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/013_npc_ai_raids.sql',import.meta.url),'utf8');
  assert.match(migration,/next_tribe_war_at/);
  assert.match(worker,/async function launchNpcTribeWars/);
  assert.match(worker,/async function settleDueNpcTribeWars/);
  assert.match(worker,/INSERT INTO npc_marches\(world_id,from_npc_id,to_npc_id,army/);
  assert.match(worker,/async function respawnDueNpcSettlements/);
  assert.match(worker,/runNpcWarEngine\(env\)/);
});

test('territory ownership is computed from the actual majority and rewards are server-side',()=>{
  assert.match(worker,/WITH majority AS \(SELECT n\.faction_id,n\.owner_player_id/);
  assert.match(worker,/t\.owner_player_id IS DISTINCT FROM c\.owner_player_id/);
  assert.match(worker,/resources,food/);
  assert.match(worker,/resources,iron/);
});


test('server persists validated commander progression and applies commander battle modifiers',()=>{
  assert.match(worker,/function cleanCommanderState/);
  assert.match(worker,/commander_token_limit/);
  assert.match(worker,/state=jsonb_set\(jsonb_set\(jsonb_set/);
  assert.match(worker,/cmdFx\(attState,march\.command_id\)/);
  assert.match(worker,/battleMods\(attackerFx\)/);
  assert.match(worker,/homeBattleFxSet\(sql,defender\.id,defState\)/);
  assert.match(worker,/command_id,sent_army/);
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(api,/commandId=null/);
  assert.match(app,/commanders:S\.cmd\|\|\{\}/);
});

test('one commander cannot be assigned to two active marches concurrently',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/013_npc_ai_raids.sql',import.meta.url),'utf8');
  assert.match(migration,/idx_marches_one_active_commander/);
  assert.match(migration,/WHERE command_id IS NOT NULL AND status IN \('traveling','returning'\)/);
  assert.match(worker,/commander_busy_or_duplicate_march/);
  const commanders=fs.readFileSync(new URL('../commanders.js',import.meta.url),'utf8');
  assert.match(commanders,/m\.cmd&&!m\.incoming/);
});


test('server battles split casualties into hospital wounds and permanent deaths',()=>{
  assert.match(worker,/function addBattleWounds/);
  assert.match(worker,/hospitalCap\(level\)/);
  assert.match(worker,/WOUNDED_RATIO/);
  assert.match(worker,/attackerWounded/);
  assert.match(worker,/defenderWounded/);
  assert.match(worker,/locked_players AS MATERIALIZED/);
  assert.match(app,/ONLINE\.api\.snapshot\('main'\)/);
});

test('NPC faction marches cannot target a settlement already under attack',()=>{
  const migration=fs.readFileSync(new URL('../online/worker/migrations/013_npc_ai_raids.sql',import.meta.url),'utf8');
  assert.match(migration,/idx_npc_marches_one_active_target/);
  assert.match(migration,/idx_npc_marches_one_active_source/);
  assert.match(worker,/m\.to_npc_id=npc_settlements\.id AND m\.status='traveling'/);
});


test('online war endpoints enforce server army capacity and apply class counters and commander movement bonuses',()=>{
  assert.match(worker,/playerArmyLimit\(me\.state,commandId\)/);
  assert.match(worker,/army_capacity_exceeded/);
  assert.match(worker,/commanderSpeed/);
  const core=fs.readFileSync(new URL("../online/worker/lib/engine/core.js",import.meta.url),"utf8");
  assert.match(core,/function splitSpies/);
  assert.match(core,/result\.defenderSurvivors\.spy\s*=\s*d\.spies/);
  assert.match(core,/counter\(a\.fighters,\s*d\.fighters\)/);
  assert.match(core,/dcounter\(d\.fighters,\s*a\.fighters\)/);
  const engine=fs.readFileSync(new URL('../online/worker/lib/war-engine.js',import.meta.url),'utf8');
  assert.match(engine,/attackerCounter=1,defenderCounter=1/);
  assert.match(engine,/modifiedArmyPower\(atkArmy,attackerMods,defArmy\)\*Math\.max/);
});


test('hospital wounds and active treatment queues synchronize without losing server battle casualties',()=>{
  assert.match(worker,/function cleanHospitalState/);
  assert.match(worker,/hospital_capacity_exceeded/);
  assert.match(worker,/body\.hospital&&typeof body\.hospital==="object"/);
  assert.match(worker,/\'{wounded}\'/);
  assert.match(worker,/\'{healing}\'/);
  assert.match(app,/async function syncHospitalOnline/);
  assert.match(app,/hospital:\{wounded:S\.wounded\|\|\{\},healing:S\.healing\|\|\[\]\}/);
  assert.match(app,/syncHospitalOnline\(\)/);
});


test('NPC raid settlement updates the NPC garrison only after the player and march are atomically committed',()=>{
  const start=worker.indexOf('async function settleDueNpcRaids');
  const end=worker.indexOf('async function launchNpcRaids',start);
  const raid=worker.slice(start,end);
  assert.match(raid,/march_done AS \(UPDATE npc_player_marches[\s\S]*?RETURNING npc_player_marches\.id\)/);
  assert.match(raid,/npc_done AS \(UPDATE npc_settlements[\s\S]*?FROM march_done[\s\S]*?RETURNING npc_settlements\.id\)/);
  assert.match(raid,/report AS \(INSERT INTO game_battle_reports[\s\S]*?FROM march_done,npc_done/);
});

test('war fixes: dispatch keeps pending delta, NPC attacks share the PvP limits, loot uses margin and carry',()=>{
  assert.match(worker,/function dispatchArmyState\(state,sent\)/);
  assert.match(worker,/const next=dispatchArmyState\(me\.state\|\|\{\},sent\)/);
  assert.doesNotMatch(worker,/>=8\)return json\(\{error:"march_limit_reached"\}/);
  assert.match(worker,/playerMarchLimit\(me\.state\)\)return json\(\{error:"march_limit_reached"\}/);
  assert.match(worker,/marginFactor\(result\.attackerPower\/Math\.max\(1,result\.defenderPower\)\)/);
  assert.match(worker,/lootFor\(true,target\.loot,share,attackerFx\.loot\)/);
  assert.match(worker,/carryLimit\(lootFor\(true,target\.loot,share,attackerFx\.loot\),armyCount\(result\.attackerSurvivors\)/);
  assert.match(worker,/NOT \(status='traveling' AND target_npc_id IS NOT NULL\)/);
  assert.match(worker,/endpoint_retired_use_marches/);
});
test('client claims server loot once and only counts own marches against the queue limit',()=>{
  assert.match(app,/async function claimServerLoot\(\)/);
  assert.match(app,/S\.claimedReports/);
  assert.match(app,/const ownMarchCount=\(\)=>\(S\.marches\|\|\[\]\)\.filter\(m=>!m\.incoming&&\(!m\.serverManaged\|\|m\.status==='marching'\|\|m\.status==='returning'\)\)\.length/);
  assert.doesNotMatch(app,/S\.marches\.length>=maxMarches\(S\)/);
});

test('player progress is imported once, restored from server snapshots, and synced with optimistic version checks',()=>{
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(worker,/api\/game\/state\/import/);
  assert.match(worker,/api\/game\/state\/sync/);
  assert.match(worker,/function cleanLegacyPlayerState/);
  assert.match(worker,/stateVersion/);
  assert.match(worker,/state_version_conflict/);
  assert.match(app,/importLegacyState\(onlineLegacyStatePayload\(S\)\)/);
  assert.match(app,/hydrateOnlinePlayerState\(S,serverState\)/);
  assert.match(app,/syncOnlineProgress/);
  assert.match(api,/syncPlayerState/);
});
test('march settlement retries expired marches after concurrent player-state updates',()=>{
  assert.match(worker,/async function casLost/);
  assert.match(worker,/attempts=GREATEST\(0,attempts-1\)/);
  assert.match(worker,/if\(!returned\.length\) await casLost\(sql,"marches",march\.id\)/);
});

test('legacy save migration preserves progress and resource sync cannot mint resources',()=>{
  const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');
  assert.match(app,/hasPlayerProgress\(S\)/);
  assert.match(app,/window\.__RISE_PENDING_SAVE_WARNING__/);
  assert.match(app,/onlineSyncedResources/);
  assert.doesNotMatch(worker,/const resourceDelta=body\.resourceDelta/);
  assert.match(worker,/next\.resources=current\.resources/);
  assert.match(worker,/next\.buildings=current\.buildings/);
  assert.match(worker,/resources:next\.resources/);
  assert.match(api,/resourceDelta/);
});


test('authoritative engine supports atomic troop training and gold speed-up/cancel commands',()=>{
 const engine=fs.readFileSync(new URL('../online/worker/migrations/021_authoritative_training_speedups.sql',import.meta.url),'utf8');
 const batchLimit=fs.readFileSync(new URL('../online/worker/migrations/022_raise_troop_batch_limit.sql',import.meta.url),'utf8');
 const worker=fs.readFileSync(new URL('../online/worker/index.js',import.meta.url),'utf8');const api=fs.readFileSync(new URL('../frontend-ts/src/online/api.ts',import.meta.url),'utf8');const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
 for(const action of ['speed_upgrade','speed_all','speed_training','cancel_training'])assert.match(engine,new RegExp("p_action='"+action+"'"));
 assert.match(worker,/"speed_upgrade", "speed_all", "speed_training", "cancel_training"/);assert.match(api,/speedUpgrade:/);assert.match(api,/speedTraining:/);assert.match(api,/cancelTraining:/);
 assert.ok(app.includes("ONLINE.api.train(tid,count,barId,'main',false)"));assert.ok(app.includes("ONLINE.api.train(tid,count,barId,'main',true)"));
 assert.ok(app.includes('ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.speedUpgrade('));assert.ok(app.includes('ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.speedAll('));assert.match(engine,/v_queue := v_queue - 0/);assert.match(batchLimit,/v_count>100000/);assert.doesNotMatch(batchLimit,/v_count>500\\b/);
});

test('recall rejects marches that have already arrived and malformed JSON maps to 400',()=>{
  assert.match(worker,/m\.arrives_at>now\(\)/);
  assert.match(worker,/error instanceof SyntaxError\) return json\(\{ error: "invalid_json" \}, 400/);
});

test('boot progress messages do not set the error state or dim the loading art',()=>{
  const bootstrap=fs.readFileSync(new URL('../frontend-ts/src/online/bootstrap.ts',import.meta.url),'utf8');
  assert.match(bootstrap,/classList\.toggle\("has-error",\s*!!isError\)/);
  assert.match(bootstrap,/bootStatus\("اطلاعات دریافت شد؛ در حال ساخت نقشه بازی…"\)/);
});

test('PvP march settlement credits both players with enemy casualties exactly once',()=>{
  assert.match(worker,/function writeBattleKills\(state, count\)/);
  assert.match(worker,/const defNext=writeBattleKills\(writeArmyState\([\s\S]*?armyCount\(result\.attackerLosses\)\)/);
  assert.match(worker,/const attNext=writeBattleKills\(attackerWounds\.state,armyCount\(result\.defenderLosses\)\)/);
  assert.match(worker,/attackerDead:attackerWounds\.dead/);
  assert.match(worker,/defenderDead:defenderWounds\.dead/);
});
