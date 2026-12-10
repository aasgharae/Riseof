import { neon as neonReal } from "@neondatabase/serverless";
import { resolveClash, captureOutcome, lootFor, isProtected, MAX_ATTEMPTS, RES } from "./lib/engine/core.js";
import { claimDue, releaseLease, notify, flushOutbox } from "./lib/engine/queue.js";
import { runSeasons, seasonStandings, closeSeason } from "./lib/engine/season.js";
import { pickRaidTarget, pickWarTarget, regrow, seasonDay, dist } from "./lib/engine/npc-ai.js";
let sqlFactory = neonReal;
export function __setSqlFactory(factory) { sqlFactory = factory || neonReal; }
const neon = (url) => sqlFactory(url);
import { validateTelegramInitData } from "./lib/telegram-auth.js";
import { createSession, verifySession } from "./lib/session.js";
import { cleanArmy, armyPower, armyCount, resolvePlayerBattle, marchDurationSeconds } from "./lib/war-engine.js";
import { genGarrison, counterMult, marginFactor, carryLimit } from "../../combat.js";
import { makeRng } from "../../js/noise.js";
import { CMD, cmdFx, battleMods, homeFx, armyCap } from "../../commanders.js";
import { WOUNDED_RATIO, hospitalCap, expeditionCap, maxMarches, TROOPS } from "../../config.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const START_STATE = {
  version: 1,
  resources: { food: 100000, wood: 100000, stone: 100000, iron: 100000 },
  buildings: [
    { id: "keep-1", type: "keep", level: 1 },
    { id: "farm-1", type: "farm", level: 1 },
    { id: "lumber-1", type: "lumber", level: 1 },
    { id: "quarry-1", type: "quarry", level: 1 },
    { id: "iron-1", type: "ironmine", level: 1 },
    { id: "bar-1", type: "barracks", level: 1 },
    { id: "hideout-1", type: "hideout", level: 1 }
  ],
  troops: {},
  cmd: { tokens: 1, unlocked: [], levels: {}, emblems: 0, granted: [] },
  createdAt: null,
  lastTickAt: null
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  let allowed = "";
  try { allowed = new URL(env.APP_ORIGIN || "").origin; } catch {}
  if (!origin || !allowed) return {};
  let originOrigin = "";
  try { originOrigin = new URL(origin).origin; } catch { return {}; }
  if (originOrigin !== allowed) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}
function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function requireUser(request, env) {
  const claims = await verifySession(bearer(request), env.SESSION_SECRET);
  if (!claims) return null;
  const sql = neon(env.DATABASE_URL);
  const rows = await sql.query(
    "SELECT id::text, telegram_id::text, username, first_name, is_banned FROM users WHERE id = $1::uuid AND telegram_id = $2::bigint LIMIT 1",
    [claims.sub, claims.tg]
  );
  if (!rows.length || rows[0].is_banned) return null;
  await sql.query("UPDATE players SET last_active_at=now() WHERE user_id=$1::uuid",[claims.sub]);
  return rows[0];
}

function writeArmyState(state, army, trackDelta=false) {
  const next={...(state||{})},oldArmy=next.leaderboard?.troops||next.troops||{};
  next.troops={...army};
  next.leaderboard={...(next.leaderboard||{}),troops:{...army},power:armyPower(army)};
  if(trackDelta){
    const delta={...(next.pvpPendingDelta||{})};
    for(const kind of new Set([...Object.keys(oldArmy),...Object.keys(army)])){
      const change=(Number(army[kind])||0)-(Number(oldArmy[kind])||0),sum=(Number(delta[kind])||0)+change;
      if(sum)delta[kind]=sum;else delete delta[kind];
    }
    next.pvpPendingDelta=delta;
  }
  return next;
}
// Deduct a dispatched army from the stored raw troop count while keeping any pending
// battle delta intact, so the client's next sync (its own count + delta) stays correct.
function writeBattleKills(state, count) {
  const next={...(state||{})};
  const kills=Math.max(0,Number(next.kills??next.leaderboard?.kills)||0)+Math.max(0,Number(count)||0);
  next.kills=kills;
  next.leaderboard={...(next.leaderboard||{}),kills};
  return next;
}
function dispatchArmyState(state,sent) {
  const next={...(state||{})};
  const raw={...(next.leaderboard?.troops||next.troops||{})};
  const delta={...(next.pvpPendingDelta||{})};
  for(const [kind,countRaw] of Object.entries(sent||{})) {
    const left=(Number(raw[kind])||0)-(Number(countRaw)||0);
    if(left>=0)raw[kind]=left;
    else{raw[kind]=0;const d=(Number(delta[kind])||0)+left;if(d)delta[kind]=d;else delete delta[kind];}
  }
  const cleaned={};for(const [k,v] of Object.entries(raw))if(v>0)cleaned[k]=v;
  next.troops={...cleaned};
  next.leaderboard={...(next.leaderboard||{}),troops:{...cleaned},power:armyPower(cleaned)};
  next.pvpPendingDelta=delta;
  return next;
}
async function homeBattleFx(sql,playerId,state,key) {
  const busy=await sql.query("SELECT command_id FROM marches WHERE attacker_player_id=$1::uuid AND command_id IS NOT NULL AND status IN ('traveling','returning')",[playerId]);
  const view={...(state||{}),marches:busy.map(row=>({cmd:row.command_id}))};
  return homeFx(view,key);
}
async function homeBattleFxSet(sql,playerId,state) {
  const busy=await sql.query("SELECT command_id FROM marches WHERE attacker_player_id=$1::uuid AND command_id IS NOT NULL AND status IN ('traveling','returning')",[playerId]);
  const view={...(state||{}),marches:busy.map(row=>({cmd:row.command_id}))};
  return {home:homeFx(view,"home"),loss:homeFx(view,"loss"),heal:homeFx(view,"heal")};
}
function cleanHospitalState(input,state={}) {
  const cap=hospitalCap(Number((state.buildings||[]).find(b=>b.type==="hospital")?.level)||0);
  const allowed=new Set(Object.keys(TROOPS));
  const wounded={};
  for(const [kind,raw] of Object.entries(input?.wounded||{})) {
    const n=Number(raw);
    if(!allowed.has(kind)||!Number.isSafeInteger(n)||n<0||n>1000000)throw new Error("invalid_wounded_troops");
    if(n)wounded[kind]=n;
  }
  const healing=[];
  if(!Array.isArray(input?.healing)||input.healing.length>30)throw new Error("invalid_healing_queue");
  for(const item of input.healing) {
    const tid=String(item?.tid||""),count=Number(item?.count),leftRaw=Number(item?.left),totalRaw=Number(item?.total);
    if(!allowed.has(tid)||!Number.isSafeInteger(count)||count<1||count>1000000||
       !Number.isFinite(leftRaw)||leftRaw<0||!Number.isFinite(totalRaw)||totalRaw<1||leftRaw>totalRaw)
      throw new Error("invalid_healing_item");
    const left=Math.ceil(leftRaw),total=Math.ceil(totalRaw);
    healing.push({tid,count,left,total});
  }
  const used=Object.values(wounded).reduce((a,b)=>a+b,0)+healing.reduce((a,b)=>a+b.count,0);
  if(used>cap)throw new Error("hospital_capacity_exceeded");
  return {wounded,healing};
}
function safePlayerBuildings(state) {
  return {...(state||{}),buildings:Array.isArray(state?.buildings)?state.buildings:[]};
}
function playerMarchLimit(state) {
  return maxMarches(safePlayerBuildings(state));
}
function playerArmyLimit(state,commandId) {
  const safe=safePlayerBuildings(state);
  return armyCap(safe,expeditionCap(safe),commandId||null);
}
function addBattleWounds(state,losses,ratioBonus=0) {
  const next={...(state||{}),wounded:{...((state||{}).wounded||{})}};
  const level=Number((next.buildings||[]).find(b=>b.type==="hospital")?.level)||0;
  const healing=(Array.isArray(next.healing)?next.healing:[]).reduce((sum,item)=>sum+Math.max(0,Number(item.count)||0),0);
  let room=Math.max(0,hospitalCap(level)-Object.values(next.wounded).reduce((sum,n)=>sum+Math.max(0,Number(n)||0),0)-healing);
  const ratio=Math.min(.95,WOUNDED_RATIO+Math.max(0,Number(ratioBonus)||0));
  const wounded={},dead={};
  for(const [kind,countRaw] of Object.entries(losses||{})) {
    const count=Math.max(0,Number(countRaw)||0),saved=Math.min(Math.floor(count*ratio),room);
    room-=saved;
    if(saved){next.wounded[kind]=(Number(next.wounded[kind])||0)+saved;wounded[kind]=saved;}
    if(count-saved>0)dead[kind]=count-saved;
  }
  return {state:next,wounded,dead};
}
function effectiveArmy(state) {
  const raw=state?.leaderboard?.troops||state?.troops||{};
  const army={...raw};
  for(const [kind,delta] of Object.entries(state?.pvpPendingDelta||{})) {
    if(kind in army || kind in {swordsman:1,spearman:1,archer:1,axeman:1,guard:1,cavalry:1,camel:1,knight:1,royal:1,ram:1,ballista:1,catapult:1,spy:1})
      army[kind]=Math.max(0,(Number(army[kind])||0)+Number(delta||0));
  }
  // Stored player armies may total up to 10 million; dispatch capacity is checked separately.
  return cleanArmy(army,{maxPerType:10000000,maxTotal:10000000});
}
function cleanCommanderState(input,keepLevel,fallback={},mergeExisting=true) {
  const raw=input&&typeof input==="object"?input:(fallback&&typeof fallback==="object"?fallback:{});
  // Preserve unlocks and milestone grants already recorded by the server.
  // Older online player snapshots may have a stale keep level even though
  // commander unlocks were previously validated and persisted.
  const trustedUnlocked=[...new Set((Array.isArray(fallback?.unlocked)?fallback.unlocked:[]).filter(id=>typeof id==="string"&&CMD[id]))];
  const trustedGranted=[...new Set((Array.isArray(fallback?.granted)?fallback.granted:[]).map(Number).filter(level=>[10,20,30].includes(level)))];
  const unlocked=[...new Set([...trustedUnlocked,...(Array.isArray(raw.unlocked)?raw.unlocked:[]).filter(id=>typeof id==="string"&&CMD[id])])].slice(0,4);
  const granted=[10,20,30].filter(level=>keepLevel>=level||trustedGranted.includes(level));
  const earned=Math.max(1+granted.length,trustedUnlocked.length,unlocked.length);
  if(unlocked.length>earned)throw new Error("commander_token_limit");
  const levels={};
  for(const id of unlocked) {
    const incoming=Number(raw.levels?.[id]??fallback?.levels?.[id]??1),prior=Number(fallback?.levels?.[id]??1);
    const value=mergeExisting?Math.max(incoming,prior):incoming;
    if(!Number.isSafeInteger(value)||value<1||value>10)throw new Error("invalid_commander_level");
    levels[id]=value;
  }
  const incomingEmblems=Number(raw.emblems??fallback?.emblems??0),priorEmblems=Number(fallback?.emblems)||0;
  const emblems=mergeExisting?Math.max(incomingEmblems,priorEmblems):incomingEmblems;
  if(!Number.isSafeInteger(emblems)||emblems<0||emblems>1000000)throw new Error("invalid_commander_emblems");
  return {tokens:Math.max(0,earned-unlocked.length),unlocked,levels,emblems,granted};
}
function validWorldPosition(value) {
  const x=Number(value?.x),y=Number(value?.y);
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<3||x>797||y<3||y>557) return null;
  return {x,y};
}

function hasPersistentPlayerProgress(state,server=false) {
  if(!state||typeof state!=="object")return false;
  const keep=Math.max(1,...(Array.isArray(state.buildings)?state.buildings:[]).filter(b=>b?.type==="keep").map(b=>Number(b.level)||1));
  const troops={...(state.leaderboard?.troops||{}),...(state.troops||{})};
  const troopCount=Object.values(troops).reduce((sum,n)=>sum+(Number(n)||0),0);
  const resources=state.resources||{},cmd=state.cmd||{},profile=state.profile||{};
  const training=Object.values(state.training||{}).some(q=>Array.isArray(q)&&q.length);
  const resourceProgress=server
    ?!!state.lastTickAt||["food","wood","stone","iron"].some(k=>Number(resources[k]??100000)!==100000)
    :["food","wood","stone","iron"].some(k=>Number(resources[k]??100000)<100000);
  return keep>1||troopCount>0||resourceProgress||(state.upgrades||[]).length>0||training||
    (cmd.unlocked||[]).length>0||Number(cmd.tokens||0)>1||Number(cmd.emblems||0)>0||
    Number(state.kills||state.leaderboard?.kills||0)>0||
    (profile.avatarId&&profile.avatarId!=="base-warrior-f")||
    (profile.unlockedHeroSkins||[]).length>0||(profile.unlockedCastleSkins||[]).length>0||
    Object.values(state.stats||{}).some(n=>Number(n)>0)||Number(state.conquered||0)>0||
    Object.values(state.factionKills||{}).some(n=>Number(n)>0)||
    Object.values(state.quests?.ach||{}).some(n=>Number(n)>0)||
    [...(state.quests?.daily||[]),...(state.quests?.weekly||[])].some(q=>q?.claimed)||
    Object.values(state.wounded||{}).some(n=>Number(n)>0)||(state.healing||[]).length>0||(state.camps||[]).length>0;
}
function cleanLegacyPlayerState(input,current={},mergeExisting=true) {
  if(!input||typeof input!=="object"||Array.isArray(input)) throw new Error("invalid_player_state");
  const buildingTypes=new Set(["keep","farm","lumber","quarry","ironmine","barracks","muster","wall","hospital","hideout"]);
  let rawBuildings=Array.isArray(input.buildings)?input.buildings:current.buildings;
  if(mergeExisting&&Array.isArray(rawBuildings)&&Array.isArray(current.buildings)){
    const byId=new Map(current.buildings.map(b=>[String(b.id),b]));
    for(const b of rawBuildings){const old=byId.get(String(b?.id));if(old)byId.set(String(b.id),{...old,...b,level:Math.max(Number(old.level)||1,Number(b.level)||1)});else byId.set(String(b?.id),b);}
    rawBuildings=[...byId.values()];
  }
  if(!Array.isArray(rawBuildings)||rawBuildings.length<1||rawBuildings.length>50) throw new Error("invalid_buildings");
  const seen=new Set();
  const buildings=rawBuildings.map(b=>{
    const id=String(b?.id||""),type=String(b?.type||""),level=Number(b?.level);
    if(!id||id.length>80||!buildingTypes.has(type)||!Number.isSafeInteger(level)||level<1||level>30||seen.has(id))
      throw new Error("invalid_building");
    seen.add(id);
    const item={id,type,level};
    if(Number.isFinite(Number(b.x))&&Number.isFinite(Number(b.y))){item.x=Math.max(0,Math.min(800,Number(b.x)));item.y=Math.max(0,Math.min(560,Number(b.y)));}
    return item;
  });
  const keep=buildings.find(b=>b.type==="keep");
  if(!keep) throw new Error("keep_not_found");
  const now=Date.now(),nowIso=new Date(now).toISOString();
  const rawResources=input.resources&&typeof input.resources==="object"?input.resources:(current.resources||{});
  const resources={};
  const serverResourcesEstablished=!!current.lastTickAt||["food","wood","stone","iron"].some(key=>Number(current.resources?.[key]??100000)!==100000);
  for(const key of ["food","wood","stone","iron"]){
    const n=Number(rawResources[key]??0);
    if(!Number.isFinite(n)||n<0||n>1e12) throw new Error("invalid_resource_amount");
    const old=Number(current.resources?.[key])||0;
    resources[key]=Math.floor(mergeExisting&&serverResourcesEstablished?Math.max(n,old):n);
  }
  const rawTroops=input.troops&&typeof input.troops==="object"?input.troops:(current.troops||current.leaderboard?.troops||{});
  const mergedTroops={...rawTroops};
  const existingTroops={...(current.leaderboard?.troops||{}),...(current.troops||{})};
  if(mergeExisting)for(const [kind,count] of Object.entries(existingTroops))mergedTroops[kind]=Math.max(Number(mergedTroops[kind])||0,Number(count)||0);
  const troops=cleanArmy(mergedTroops,{maxPerType:10000000,maxTotal:10000000});
  const barracks=new Set(buildings.filter(b=>b.type==="barracks").map(b=>b.id));
  let rawUpgrades=Array.isArray(input.upgrades)?input.upgrades:(Array.isArray(current.upgrades)?current.upgrades:[]);
  if(mergeExisting&&Array.isArray(current.upgrades)){
    const byId=new Map(current.upgrades.map(u=>[String(u.id),u]));
    for(const u of rawUpgrades){
      const id=String(u?.id||""),old=byId.get(id);
      if(!old)byId.set(id,u);
      else{
        const oldLeft=Number(old.left??Math.max(0,(Date.parse(old.finishAt)-now)/1000));
        const newLeft=Number(u.left??Math.max(0,(Date.parse(u.finishAt)-now)/1000));
        byId.set(id,newLeft<=oldLeft?u:old);
      }
    }
    rawUpgrades=[...byId.values()];
  }
  if(rawUpgrades.length>50) throw new Error("invalid_upgrade_queue");
  const upgrades=rawUpgrades.map(u=>{
    const id=String(u?.id||""),building=buildings.find(b=>b.id===id);
    const finish=Date.parse(u?.finishAt);
    const storedLeft=Number(u?.left??Math.max(0,(finish-now)/1000));
    const left=Number.isFinite(finish)?Math.min(storedLeft,Math.max(0,(finish-now)/1000)):storedLeft;
    const total=Number(u?.total??Math.max(1,left));
    if(!building||!Number.isFinite(left)||left<0||!Number.isFinite(total)||total<1||left>total)
      throw new Error("invalid_upgrade_item");
    const finishAt=new Date(now+left*1000).toISOString();
    return {id,type:building.type,left:Math.ceil(left),total:Math.ceil(total),
      startedAt:new Date(now-(total-left)*1000).toISOString(),finishAt};
  });
  const incomingTraining=input.training&&typeof input.training==="object"?input.training:{};
  const existingTraining=current.training&&typeof current.training==="object"?current.training:{};
  const rawTraining={};
  for(const bar of new Set([...Object.keys(existingTraining),...Object.keys(incomingTraining)])){
    const incoming=Array.isArray(incomingTraining[bar])?incomingTraining[bar]:null;
    const existing=Array.isArray(existingTraining[bar])?existingTraining[bar]:null;
    rawTraining[bar]=mergeExisting&&existing&&(!incoming||!incoming.length||existing.length>incoming.length)
      ?existing:(incoming||existing||[]);
  }
  const training={};
  for(const [bar,queueRaw] of Object.entries(rawTraining)){
    if(!Array.isArray(queueRaw)||queueRaw.length>20) throw new Error("invalid_training_queue");
    if(!barracks.has(bar)){if(!queueRaw.length)continue;throw new Error("invalid_training_queue");}
    let cursor=now;
    training[bar]=queueRaw.map((item,index)=>{
      const tid=String(item?.tid||""),count=Number(item?.count);
      const finish=Date.parse(item?.finishAt),start=Date.parse(item?.startedAt);
      const total=Number(item?.total??((finish-start)/1000));
      const storedLeft=Number(item?.left??(index===0?Math.max(0,(finish-now)/1000):total));
      const left=Number.isFinite(finish)?Math.min(storedLeft,index===0?Math.max(0,(finish-now)/1000):total):storedLeft;
      if(!Object.prototype.hasOwnProperty.call(TROOPS,tid)||!Number.isSafeInteger(count)||count<1||count>500000||
         !Number.isFinite(total)||total<1||!Number.isFinite(left)||left<0||left>total)
        throw new Error("invalid_training_item");
      const duration=index===0?left:total;
      const startedAt=cursor;
      cursor+=duration*1000;
      return {tid,count,left:Math.ceil(duration),total:Math.ceil(total),
        startedAt:new Date(startedAt).toISOString(),finishAt:new Date(cursor).toISOString()};
    });
  }
  const cmd=cleanCommanderState(input.cmd,Number(keep.level)||1,current.cmd||{},mergeExisting);
  const hospital=cleanHospitalState({
    wounded:input.wounded&&typeof input.wounded==="object"?input.wounded:(current.wounded||{}),
    healing:Array.isArray(input.healing)?input.healing:(current.healing||[])
  },{buildings});
  const homePos=validWorldPosition(input.homePos)||validWorldPosition(current.homePos);
  const profileRaw=input.profile&&typeof input.profile==="object"?input.profile:(current.profile||{}),priorProfile=current.profile||{};
  const incomingAvatar=String(profileRaw.avatarId||"base-warrior-f");
  const uniqueStrings=(...lists)=>[...new Set(lists.flat().filter(x=>typeof x==="string"))].slice(0,100);
  const profile={
    name:String(mergeExisting&&(!profileRaw.name||profileRaw.name==="فرمانروا")?(priorProfile.name||profileRaw.name||"فرمانروا"):(profileRaw.name||"فرمانروا")).slice(0,48),
    avatarId:String(mergeExisting&&incomingAvatar==="base-warrior-f"?(priorProfile.avatarId||incomingAvatar):incomingAvatar).slice(0,80),
    flag:String(mergeExisting&&(!profileRaw.flag||profileRaw.flag==="🏰")?(priorProfile.flag||profileRaw.flag||"🏰"):(profileRaw.flag||"🏰")).slice(0,12),
    title:String(mergeExisting&&(!profileRaw.title||profileRaw.title==="فرمانروای قلمرو")?(priorProfile.title||profileRaw.title||"فرمانروای قلمرو"):(profileRaw.title||"فرمانروای قلمرو")).slice(0,80),
    bio:String(profileRaw.bio||priorProfile.bio||"").slice(0,240),
    unlockedHeroSkins:uniqueStrings(mergeExisting?priorProfile.unlockedHeroSkins||[]:[],profileRaw.unlockedHeroSkins||[]),
    unlockedCastleSkins:uniqueStrings(mergeExisting?priorProfile.unlockedCastleSkins||[]:[],profileRaw.unlockedCastleSkins||[])
  };
  const incomingKills=Number(input.kills??current.kills??current.leaderboard?.kills??0);
  const kills=mergeExisting?Math.max(incomingKills,Number(current.kills)||Number(current.leaderboard?.kills)||0):incomingKills;
  if(!Number.isSafeInteger(kills)||kills<0||kills>1000000000) throw new Error("invalid_kills");
  const statsRaw=input.stats&&typeof input.stats==="object"?input.stats:(current.stats||{}),stats={};
  const statsKeys=new Set([...Object.keys(current.stats||{}),...Object.keys(statsRaw)]);
  for(const key of [...statsKeys].slice(0,100)){
    const incoming=Number(statsRaw[key]??0),old=Number(current.stats?.[key]??0),n=mergeExisting?Math.max(incoming,old):incoming;
    if(typeof key==="string"&&key.length<=64&&Number.isSafeInteger(n)&&n>=0&&n<=1000000000)stats[key]=n;
  }
  const questsInput=input.quests&&typeof input.quests==="object"?input.quests:(current.quests||{});
  const questsOld=current.quests&&typeof current.quests==="object"?current.quests:{};
  const questsRaw=mergeExisting?{
    day:questsInput.day||questsOld.day,week:questsInput.week||questsOld.week,
    daily:(Array.isArray(questsInput.daily)&&questsInput.daily.length?questsInput.daily:questsOld.daily)||[],
    weekly:(Array.isArray(questsInput.weekly)&&questsInput.weekly.length?questsInput.weekly:questsOld.weekly)||[],
    ach:{...(questsOld.ach||{}),...(questsInput.ach||{})}
  }:questsInput;
  if(mergeExisting)for(const key of Object.keys(questsOld.ach||{}))questsRaw.ach[key]=Math.max(Number(questsRaw.ach[key])||0,Number(questsOld.ach[key])||0);
  const previousDaily=mergeExisting&&questsInput.day===questsOld.day?(questsOld.daily||[]):[];
  const previousWeekly=mergeExisting&&questsInput.week===questsOld.week?(questsOld.weekly||[]):[];
  const cleanQuestList=(list,previousList=[]) =>(Array.isArray(list)?list.slice(0,12):[]).map((q,index)=>{
    const reward={};for(const key of ["gold","food","wood","stone","iron"]){const n=Number(q?.reward?.[key]||0);if(!Number.isFinite(n)||n<0||n>1e9)throw new Error("invalid_quest_reward");if(n)reward[key]=Math.floor(n);}
    const goal=Number(q?.goal),base=Number(q?.base);
    if(!Number.isFinite(goal)||goal<1||goal>1e9||!Number.isFinite(base)||base<0||base>1e9)throw new Error("invalid_quest_state");
    const previous=previousList[index]||null;
    return {key:String(q?.key||previous?.key||"").slice(0,64),goal:Math.floor(goal),ic:String(q?.ic||"").slice(0,16),
      label:String(q?.label||"").slice(0,160),base:Math.floor(base),claimed:!!q?.claimed||!!previous?.claimed,reward};
  });
  const achRaw=questsRaw.ach&&typeof questsRaw.ach==="object"?questsRaw.ach:{},ach={};
  for(const [key,value] of Object.entries(achRaw).slice(0,100)){const n=Number(value);if(Number.isSafeInteger(n)&&n>=0&&n<=20)ach[String(key).slice(0,64)]=n;}
  const quests={day:String(questsRaw.day||"").slice(0,24),week:String(questsRaw.week||"").slice(0,24),
    daily:cleanQuestList(questsRaw.daily,previousDaily),weekly:cleanQuestList(questsRaw.weekly,previousWeekly),ach};
  const incomingConquered=Math.max(0,Math.min(1000000000,Math.floor(Number(input.conquered??current.conquered)||0)));
  const conquered=mergeExisting?Math.max(incomingConquered,Number(current.conquered)||0):incomingConquered;
  const factionRaw=input.factionKills&&typeof input.factionKills==="object"?input.factionKills:(current.factionKills||{}),factionKills={};
  for(const key of [...new Set([...Object.keys(current.factionKills||{}),...Object.keys(factionRaw)])].slice(0,32)){
    const incoming=Number(factionRaw[key]??0),old=Number(current.factionKills?.[key]??0),n=mergeExisting?Math.max(incoming,old):incoming;
    if(Number.isSafeInteger(n)&&n>=0&&n<=1e9)factionKills[String(key).slice(0,64)]=n;
  }
  let rawCamps=Array.isArray(input.camps)?input.camps:(Array.isArray(current.camps)?current.camps:[]);
  if(mergeExisting&&Array.isArray(current.camps)){
    const byId=new Map(current.camps.map(c=>[String(c.id),c]));
    for(const camp of rawCamps)byId.set(String(camp?.id),camp);
    rawCamps=[...byId.values()];
  }
  if(rawCamps.length>20)throw new Error("invalid_camps");
  const campIds=new Set(),camps=rawCamps.map(camp=>{
    const id=String(camp?.id||""),x=Number(camp?.x),y=Number(camp?.y),since=Number(camp?.since)||now;
    if(!id||id.length>80||campIds.has(id)||!Number.isFinite(x)||!Number.isFinite(y)||x<3||x>797||y<3||y>557)
      throw new Error("invalid_camp");
    campIds.add(id);
    const cmd=camp.cmd&&Object.prototype.hasOwnProperty.call(CMD,String(camp.cmd))?String(camp.cmd):null;
    const army=cleanArmy(camp.army||{},{maxPerType:500000,maxTotal:500000});
    return {id,x,y,army,cmd,cmdIcon:String(camp.cmdIcon||"").slice(0,12),since,field:!!camp.field};
  });
  const oldLast=Number(input.lastTickAt??current.lastTickAt);
  const lastTickAt=Number.isFinite(oldLast)&&oldLast>0?new Date(oldLast).toISOString():nowIso;
  return {
    ...current,resources,buildings,upgrades,training,troops,cmd,
    wounded:hospital.wounded,healing:hospital.healing,
    ...(homePos?{homePos}:{}),profile,kills,stats,quests,conquered,factionKills,camps,lastTickAt,
    leaderboard:{...(current.leaderboard||{}),troops,power:armyPower(troops),kills,level:keep.level},
    stateVersion:1
  };
}
// ---- Central settlement pipeline -------------------------------------------------------
// Every timer (PvP march, player->NPC march, NPC->player raid, NPC->NPC war) is: claim with a lease,
// resolve through resolveClash(), apply with one atomic compare-and-swap statement, enqueue notices.
// Times are anchored to the real arrival moment (arrives_at), never to when the cron happened to run.
const RETURN_SPEED=.12;
function backSeconds(from,to){return marchDurationSeconds({x:Number(from.x)||0,y:Number(from.y)||0},{x:Number(to.x)||0,y:Number(to.y)||0},{speed:RETURN_SPEED,minSeconds:45});}
async function casLost(sql,table,id){await sql.query(`UPDATE ${table} SET locked_until=NULL,attempts=GREATEST(0,attempts-1) WHERE id=$1::uuid`,[id]);}
async function ownerTelegram(sql,playerId){const r=await sql.query("SELECT u.telegram_id::text AS tg FROM players p JOIN users u ON u.id=p.user_id WHERE p.id=$1::uuid",[playerId]);return r[0]?.tg||null;}
async function safeNotify(sql,tg,text,key){try{await notify(sql,tg,text,key);}catch(error){console.error("notify_enqueue_failed",key,error?.message||error);}}

async function settleDueMarches(env) {
  const sql=neon(env.DATABASE_URL);
  const due=await claimDue(sql,"marches",{where:"status IN ('traveling','returning') AND arrives_at<=now() AND NOT (status='traveling' AND target_npc_id IS NOT NULL)",limit:8});
  for(const march of due) {
    try {
      if(march.status==="returning") {
        const owners=await sql.query("SELECT id::text,state FROM players WHERE id=$1::uuid LIMIT 1",[march.attacker_player_id]);
        if(!owners.length) { await sql.query("UPDATE marches SET status='cancelled',updated_at=now() WHERE id=$1::uuid AND status='returning'",[march.id]); continue; }
        const old=owners[0].state||{},army=effectiveArmy(old);
        for(const [kind,count] of Object.entries(march.army||{})) army[kind]=(Number(army[kind])||0)+(Number(count)||0);
        const next=writeArmyState({...old,pvpPendingDelta:{}},army,true);
        const returned=await sql.query(
          "WITH changed AS (UPDATE players SET state=$2::jsonb,last_active_at=now() WHERE id=$1::uuid AND state=$3::jsonb RETURNING id), "+
          "done AS (UPDATE marches SET status='resolved',resolved_at=now(),updated_at=now(),locked_until=NULL FROM changed "+
          "WHERE marches.id=$4::uuid AND marches.status='returning' RETURNING marches.id) SELECT id FROM done",
          [march.attacker_player_id,JSON.stringify(next),JSON.stringify(old),march.id]);
        if(!returned.length) await casLost(sql,"marches",march.id);
        continue;
      }
      if(!march.target_player_id) { await releaseLease(sql,"marches",march.id,"no_target"); continue; }
      const sides=await sql.query("SELECT id::text,state,display_name FROM players WHERE id IN ($1::uuid,$2::uuid)",[march.attacker_player_id,march.target_player_id]);
      const attacker=sides.find(p=>p.id===march.attacker_player_id),defender=sides.find(p=>p.id===march.target_player_id);
      if(!attacker||!defender) { await sql.query("UPDATE marches SET status='cancelled',updated_at=now(),locked_until=NULL WHERE id=$1::uuid AND status='traveling'",[march.id]); continue; }
      const defState=defender.state||{},attState=attacker.state||{},defArmy=effectiveArmy(defState);
      const wall=(Array.isArray(defState.buildings)?defState.buildings:[]).find(b=>b.type==="wall");
      const attackerFx=cmdFx(attState,march.command_id);
      const defenderFx=await homeBattleFxSet(sql,defender.id,defState);
      const result=resolveClash({
        attacker:{army:march.army||{},mods:battleMods(attackerFx),counter:counterMult},
        defender:{army:defArmy,wall:Number(wall?.level)||0,mods:{home:defenderFx.home,lossMul:Math.max(.1,1-defenderFx.loss)},counter:counterMult}});
      const attackerWounds=addBattleWounds(attState,result.attackerLosses,attackerFx.heal||0);
      const defenderWounds=addBattleWounds(defState,result.defenderLosses,defenderFx.heal);
      const defNext=writeBattleKills(writeArmyState({...defenderWounds.state,pvpPendingDelta:{}},result.defenderSurvivors,true),armyCount(result.attackerLosses));
      const attNext=writeBattleKills(attackerWounds.state,armyCount(result.defenderLosses));
      const returnSeconds=backSeconds({x:march.target_x,y:march.target_y},{x:march.return_to_x??march.origin_x,y:march.return_to_y??march.origin_y});
      const details={attackerPower:result.attackerPower,defenderPower:result.defenderPower,
        attackerSurvivors:result.attackerSurvivors,defenderSurvivors:result.defenderSurvivors,
        attackerWounded:attackerWounds.wounded,attackerDead:attackerWounds.dead,
        defenderWounded:defenderWounds.wounded,defenderDead:defenderWounds.dead,
        attackerName:attacker.display_name||"فرمانروا",defenderName:defender.display_name||"فرمانروا"};
      const settled=await sql.query(
        "WITH locked_players AS MATERIALIZED (SELECT id FROM players WHERE "+
        "(id=$1::uuid AND state=$3::jsonb) OR (id=$9::uuid AND state=$15::jsonb) FOR UPDATE), "+
        "changed_players AS (UPDATE players p SET state=CASE WHEN p.id=$9::uuid THEN $14::jsonb ELSE $2::jsonb END,last_active_at=now() "+
        "FROM locked_players l WHERE p.id=l.id AND (SELECT count(*) FROM locked_players)=2 RETURNING p.id), "+
        "march_update AS (UPDATE marches SET status='returning',army=$4::jsonb,arrives_at=marches.arrives_at+($5::int*interval '1 second'),"+
        "result=$6::jsonb,updated_at=now(),locked_until=NULL FROM changed_players WHERE marches.id=$7::uuid AND marches.status='traveling' "+
        "AND (SELECT count(*) FROM changed_players)=2 RETURNING marches.id), "+
        "report AS (INSERT INTO game_battle_reports(world_id,march_id,attacker_player_id,defender_player_id,outcome,attacker_sent,attacker_losses,defender_losses,details) "+
        "SELECT $8::uuid,$7::uuid,$9::uuid,$1::uuid,$10,$11::jsonb,$12::jsonb,$13::jsonb,$6::jsonb FROM march_update RETURNING id) "+
        "SELECT id FROM march_update",
        [defender.id,JSON.stringify(defNext),JSON.stringify(defState),JSON.stringify(result.attackerSurvivors),returnSeconds,
         JSON.stringify(details),march.id,march.world_id,march.attacker_player_id,result.win?"attacker_win":"defender_win",
         JSON.stringify(march.army||{}),JSON.stringify(result.attackerLosses),JSON.stringify(result.defenderLosses),
         JSON.stringify(attNext),JSON.stringify(attState)]);
      if(!settled.length) { await casLost(sql,"marches",march.id); continue; }
      // Battle is committed. Notices only go to the outbox; a Telegram outage can never touch the fight.
      const tgDef=await ownerTelegram(sql,defender.id),tgAtt=await ownerTelegram(sql,attacker.id);
      await safeNotify(sql,tgDef,"⚔️ گزارش نبرد RISE\n\n👤 مهاجم: "+(attacker.display_name||"فرمانروا")+"\n🛡 نتیجه: "+(result.win?"دفاع شکست خورد":"دفاع موفق بود")+"\n☠️ تلفات مدافع: "+armyCount(result.defenderLosses)+"\n🩹 تلفات مهاجم: "+armyCount(result.attackerLosses),"pvp:"+march.id+":def");
      await safeNotify(sql,tgAtt,"⚔️ لشکرت به قلعه "+(defender.display_name||"فرمانروا")+" رسید.\n"+(result.win?"🏆 پیروز شدی":"💀 شکست خوردی")+"\nنیروهای زنده در راه بازگشت‌اند.","pvp:"+march.id+":att");
    } catch(error) { console.error("march_settlement_failed",march.id,error?.message||error); await releaseLease(sql,"marches",march.id,error?.message||error); }
  }
}

async function sendHome(sql,march,from,army,result){
  const secs=backSeconds(from,{x:march.origin_x,y:march.origin_y});
  await sql.query("UPDATE marches SET status='returning',army=$2::jsonb,arrives_at=arrives_at+($3::int*interval '1 second'),result=$4::jsonb,updated_at=now(),locked_until=NULL WHERE id=$1::uuid AND status='traveling'",
    [march.id,JSON.stringify(army),secs,JSON.stringify(result)]);
}

async function settleDueNpcMarches(env) {
  const sql=neon(env.DATABASE_URL);
  const due=await claimDue(sql,"marches",{where:"status='traveling' AND target_npc_id IS NOT NULL AND arrives_at<=now()",limit:4});
  for(const march of due) {
    try {
      const pl=await sql.query("SELECT state,display_name FROM players WHERE id=$1::uuid",[march.attacker_player_id]);
      if(!pl.length){await sql.query("UPDATE marches SET status='cancelled',locked_until=NULL WHERE id=$1::uuid",[march.id]);continue;}
      const attackerState=pl[0].state||{},attackerName=pl[0].display_name||"فرمانروا";
      const targets=await sql.query("SELECT id,name,x,y,level,wall,garrison,loot,owner_player_id::text,protected_until FROM npc_settlements WHERE world_id=$1::uuid AND id=$2 LIMIT 1",[march.world_id,march.target_npc_id]);
      const target=targets[0];
      const pos=target?{x:target.x,y:target.y}:{x:march.target_x,y:march.target_y};
      if(!target){await sendHome(sql,march,pos,march.army||{},{cancelled:"npc_unavailable"});continue;}
      if(target.owner_player_id===march.attacker_player_id){await sendHome(sql,march,pos,march.army||{},{cancelled:"already_owned"});continue;}
      if(isProtected(target.protected_until)){await sendHome(sql,march,pos,march.army||{},{cancelled:"npc_protected"});continue;}
      const sent=cleanArmy(march.army||{},{allowSpy:false});
      const attackerFx=cmdFx(attackerState,march.command_id);
      const npcDef=cleanArmy(target.garrison||{},{allowSpy:false});
      const result=resolveClash({attacker:{army:sent,mods:battleMods(attackerFx),counter:counterMult},defender:{army:npcDef,wall:Number(target.wall)||0,counter:counterMult}});
      const cap=captureOutcome({win:result.win,target,attackerPlayerId:march.attacker_player_id});
      let loot={};
      if(result.win){
        const share=0.35+0.65*marginFactor(result.attackerPower/Math.max(1,result.defenderPower));
        loot=carryLimit(lootFor(true,target.loot,share,attackerFx.loot),armyCount(result.attackerSurvivors),Number(attackerFx.loot)||0).loot;
      }
      const wounds=addBattleWounds(attackerState,result.attackerLosses,attackerFx.heal||0);
      const resources={...(wounds.state.resources||{})};
      for(const [key,value] of Object.entries(loot)) resources[key]=(Number(resources[key])||0)+value;
      const nextState={...wounds.state,resources};
      const returnSeconds=backSeconds(pos,{x:march.origin_x,y:march.origin_y});
      const details={attackerPower:result.attackerPower,defenderPower:result.defenderPower,attackerSurvivors:result.attackerSurvivors,defenderSurvivors:result.defenderSurvivors,
        attackerWounded:wounds.wounded,attackerDead:wounds.dead,attackerName,defenderName:target.name,targetName:target.name,captured:cap.captured};
      let rebuildTarget={};
      if(cap.captured){const suffix=Number(String(target.id).replace(/^t/,""))||0;const rng=makeRng((0x73a91+suffix*3571+cap.level*31)>>>0);
        rebuildTarget=Object.fromEntries(Object.entries(genGarrison(cap.level,rng)).map(([k,c])=>[k,Math.floor((Number(c)||0)*.7)]).filter(([,c])=>c>0));}
      const leftLoot=result.win?Object.fromEntries(RES.map(k=>[k,Math.max(0,(Number(target.loot?.[k])||0)-(loot[k]||0))])):target.loot||{};
      const changed=await sql.query(
        "WITH npc_lock AS MATERIALIZED (SELECT id FROM npc_settlements WHERE world_id=$12::uuid AND id=$13 AND garrison=$20::jsonb FOR UPDATE), "+
        "player_changed AS (UPDATE players SET state=$2::jsonb,last_active_at=now() WHERE id=$1::uuid AND state=$3::jsonb AND EXISTS(SELECT 1 FROM npc_lock) RETURNING id), "+
        "resolved AS (UPDATE marches SET status='returning',army=$4::jsonb,arrives_at=marches.arrives_at+($5::int*interval '1 second'),result=$6::jsonb,updated_at=now(),locked_until=NULL "+
        "FROM player_changed,npc_lock WHERE marches.id=$7::uuid AND marches.status='traveling' RETURNING marches.id), "+
        "npc_changed AS (UPDATE npc_settlements SET owner_player_id=CASE WHEN $8::boolean THEN $9::uuid ELSE npc_settlements.owner_player_id END,"+
        "level=CASE WHEN $8::boolean THEN $18::int ELSE npc_settlements.level END,wall=CASE WHEN $8::boolean THEN floor($18::int/4.0)::int ELSE npc_settlements.wall END,"+
        "garrison=$10::jsonb,loot=$11::jsonb,protected_until=CASE WHEN $8::boolean THEN now()+interval '6 hours' ELSE npc_settlements.protected_until END,"+
        "rebuild_started_at=CASE WHEN $8::boolean THEN now() ELSE npc_settlements.rebuild_started_at END,rebuild_initial=CASE WHEN $8::boolean THEN $10::jsonb ELSE npc_settlements.rebuild_initial END,"+
        "rebuild_target=CASE WHEN $8::boolean THEN $19::jsonb ELSE npc_settlements.rebuild_target END,respawn_at=CASE WHEN $8::boolean THEN NULL ELSE npc_settlements.respawn_at END,"+
        "ai_state=jsonb_set(COALESCE(npc_settlements.ai_state,'{}'::jsonb),'{grudge}',jsonb_build_object('playerId',$9::uuid::text,'at',now()::text),true),updated_at=now() "+
        "FROM resolved WHERE npc_settlements.world_id=$12::uuid AND npc_settlements.id=$13 RETURNING npc_settlements.id), "+
        "report AS (INSERT INTO game_battle_reports(world_id,march_id,attacker_player_id,target_npc_id,outcome,attacker_sent,attacker_losses,defender_losses,loot,details) "+
        "SELECT $12::uuid,$7::uuid,$9::uuid,$13,CASE WHEN $8::boolean THEN 'attacker_win' ELSE 'defender_win' END,$14::jsonb,$15::jsonb,$16::jsonb,$17::jsonb,$6::jsonb FROM resolved,npc_changed RETURNING id) SELECT id FROM resolved",
        [march.attacker_player_id,JSON.stringify(nextState),JSON.stringify(attackerState),JSON.stringify(result.attackerSurvivors),returnSeconds,JSON.stringify(details),march.id,
         cap.captured,march.attacker_player_id,JSON.stringify(result.defenderSurvivors),JSON.stringify(leftLoot),march.world_id,march.target_npc_id,
         JSON.stringify(sent),JSON.stringify(result.attackerLosses),JSON.stringify(result.defenderLosses),JSON.stringify(loot),cap.level,JSON.stringify(rebuildTarget),JSON.stringify(target.garrison||{})]);
      if(!changed.length){await casLost(sql,"marches",march.id);continue;}
      if(cap.captured){
        const tc=await sql.query(
          "WITH majority AS (SELECT n.faction_id,n.owner_player_id FROM npc_settlements n WHERE n.world_id=$1::uuid AND n.owner_player_id IS NOT NULL GROUP BY n.faction_id,n.owner_player_id "+
          "HAVING count(*)>(SELECT count(*)/2.0 FROM npc_settlements alln WHERE alln.world_id=$1::uuid AND alln.faction_id=n.faction_id)), "+
          "winner AS (SELECT DISTINCT ON (faction_id) faction_id,owner_player_id FROM majority ORDER BY faction_id), "+
          "candidate AS (SELECT t.id,w.owner_player_id FROM game_territories t LEFT JOIN winner w ON w.faction_id=t.territory_key WHERE t.world_id=$1::uuid), "+
          "changed AS (UPDATE game_territories t SET owner_player_id=c.owner_player_id,captured_at=now() FROM candidate c WHERE t.id=c.id AND t.owner_player_id IS DISTINCT FROM c.owner_player_id RETURNING t.owner_player_id::text) SELECT * FROM changed",[march.world_id]);
        if(tc.some(t=>t.owner_player_id===march.attacker_player_id)){
          // single credit path: bonus goes straight into the server state; the report's loot column is informational only
          await sql.query("UPDATE players SET state=jsonb_set(jsonb_set(jsonb_set(jsonb_set(COALESCE(state,'{}'::jsonb),'{resources,food}',to_jsonb(COALESCE((state#>>'{resources,food}')::numeric,0)+10000),true),'{resources,wood}',to_jsonb(COALESCE((state#>>'{resources,wood}')::numeric,0)+10000),true),'{resources,stone}',to_jsonb(COALESCE((state#>>'{resources,stone}')::numeric,0)+7000),true),'{resources,iron}',to_jsonb(COALESCE((state#>>'{resources,iron}')::numeric,0)+5000),true) WHERE id=$1::uuid",[march.attacker_player_id]);
          await sql.query("UPDATE game_battle_reports SET details=COALESCE(details,'{}'::jsonb)||'{\"territoryBonus\":true}'::jsonb WHERE march_id=$1::uuid",[march.id]);
        }
      }
      await safeNotify(sql,await ownerTelegram(sql,march.attacker_player_id),"🏰 نبرد "+target.name+": "+(result.win?(cap.captured?"قلعه را تصرف کردی!":"پیروز شدی"):"شکست خوردی"),"npc:"+march.id+":att");
    } catch(error) { console.error("npc_march_settlement_failed",march.id,error?.message||error); await releaseLease(sql,"marches",march.id,error?.message||error); }
  }
}

async function settleDueNpcRaids(env) {
  const sql=neon(env.DATABASE_URL);
  const due=await claimDue(sql,"npc_player_marches",{where:"status='traveling' AND arrives_at<=now()",limit:3});
  for(const m of due) {
    try {
      const rows=await sql.query("SELECT n.name AS npc_name,n.garrison,p.state,p.display_name FROM npc_settlements n JOIN players p ON p.id=$3::uuid WHERE n.world_id=$1::uuid AND n.id=$2",[m.world_id,m.npc_id,m.target_player_id]);
      if(!rows.length){await sql.query("UPDATE npc_player_marches SET status='cancelled',locked_until=NULL WHERE id=$1::uuid",[m.id]);continue;}
      const march={...m,...rows[0]},defenderState=march.state||{},defArmy=effectiveArmy(defenderState);
      const wall=(Array.isArray(defenderState.buildings)?defenderState.buildings:[]).find(b=>b.type==="wall");
      const defenderFx=await homeBattleFxSet(sql,march.target_player_id,defenderState);
      const npcArmy=cleanArmy(march.army||{},{allowSpy:false});
      const result=resolveClash({attacker:{army:npcArmy,counter:counterMult},defender:{army:defArmy,wall:Number(wall?.level)||0,mods:{home:defenderFx.home,lossMul:Math.max(.1,1-defenderFx.loss)},counter:counterMult}});
      const defenderWounds=addBattleWounds(defenderState,result.defenderLosses,defenderFx.heal);
      const nextState=writeArmyState(defenderWounds.state,result.defenderSurvivors,true);
      const returned={...(march.garrison||{})};
      for(const [kind,count] of Object.entries(result.attackerSurvivors))returned[kind]=(Number(returned[kind])||0)+count;
      const details={raidId:march.id,attackerName:march.npc_name||"قبیله مهاجم",defenderName:march.display_name||"فرمانروا",attackerPower:result.attackerPower,defenderPower:result.defenderPower,
        attackerSurvivors:result.attackerSurvivors,defenderSurvivors:result.defenderSurvivors,defenderWounded:defenderWounds.wounded,defenderDead:defenderWounds.dead};
      const changed=await sql.query(
        "WITH npc_ok AS MATERIALIZED (SELECT id FROM npc_settlements WHERE world_id=$7::uuid AND id=$8 AND garrison=$14::jsonb FOR UPDATE), "+
        "player_changed AS (UPDATE players SET state=$2::jsonb,last_active_at=now() WHERE id=$1::uuid AND state=$3::jsonb AND EXISTS(SELECT 1 FROM npc_ok) RETURNING id), "+
        "march_done AS (UPDATE npc_player_marches SET status='resolved',result=$4::jsonb,locked_until=NULL FROM player_changed WHERE npc_player_marches.id=$5::uuid AND npc_player_marches.status='traveling' RETURNING npc_player_marches.id), "+
        "npc_done AS (UPDATE npc_settlements SET garrison=$6::jsonb,updated_at=now() FROM march_done WHERE npc_settlements.world_id=$7::uuid AND npc_settlements.id=$8 RETURNING npc_settlements.id), "+
        "report AS (INSERT INTO game_battle_reports(world_id,target_npc_id,defender_player_id,outcome,attacker_sent,attacker_losses,defender_losses,details) "+
        "SELECT $7::uuid,$8,$1::uuid,CASE WHEN $9::boolean THEN 'attacker_win' ELSE 'defender_win' END,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb FROM march_done,npc_done RETURNING id) SELECT id FROM march_done",
        [march.target_player_id,JSON.stringify(nextState),JSON.stringify(defenderState),JSON.stringify({attackerSurvivors:result.attackerSurvivors,defenderSurvivors:result.defenderSurvivors}),
         march.id,JSON.stringify(returned),march.world_id,march.npc_id,result.win,JSON.stringify(march.army||{}),JSON.stringify(result.attackerLosses),JSON.stringify(result.defenderLosses),JSON.stringify(details),JSON.stringify(march.garrison||{})]);
      if(!changed.length){await casLost(sql,"npc_player_marches",march.id);continue;}
      await safeNotify(sql,await ownerTelegram(sql,march.target_player_id),"⚔️ قبیله "+(march.npc_name||"مهاجم")+" به قلعه‌ات حمله کرد.\n"+(result.win?"🛡 دفاع شکست خورد.":"🏰 دفاع موفق بود.")+"\n☠️ تلفات نیروهای تو: "+armyCount(result.defenderLosses),"raid:"+march.id);
    } catch(error) { console.error("npc_raid_settlement_failed",m.id,error?.message||error); await releaseLease(sql,"npc_player_marches",m.id,error?.message||error); }
  }
}

// Poison-pill rescue: a timer that failed MAX_ATTEMPTS times is returned to its owner, never retried forever.
async function rescueDeadTimers(env){
  const sql=neon(env.DATABASE_URL);
  await sql.query("UPDATE marches SET status='returning',arrives_at=now()+interval '60 seconds',attempts=0,locked_until=NULL,result=jsonb_build_object('cancelled','engine_error') WHERE status='traveling' AND attempts>=$1",[MAX_ATTEMPTS]);
  await sql.query("UPDATE marches SET attempts=0,locked_until=NULL,arrives_at=now()+interval '60 seconds' WHERE status='returning' AND attempts>=$1",[MAX_ATTEMPTS]);
  await sql.query(
    "WITH dead AS (UPDATE npc_player_marches SET status='cancelled',locked_until=NULL WHERE status='traveling' AND attempts>=$1 RETURNING world_id,npc_id,army), " +
    "totals AS (SELECT d.world_id,d.npc_id,k.key,SUM(COALESCE((d.army->>k.key)::numeric,0)) AS amount FROM dead d CROSS JOIN LATERAL jsonb_object_keys(d.army) AS k(key) GROUP BY d.world_id,d.npc_id,k.key), " +
    "sums AS (SELECT world_id,npc_id,jsonb_object_agg(key,amount) AS army FROM totals GROUP BY world_id,npc_id) " +
    "UPDATE npc_settlements n SET garrison=(SELECT COALESCE(jsonb_object_agg(k,to_jsonb(COALESCE((n.garrison->>k)::numeric,0)+COALESCE((s.army->>k)::numeric,0))),'{}'::jsonb) " +
    "FROM jsonb_object_keys(COALESCE(n.garrison,'{}'::jsonb)||s.army) k),updated_at=now() FROM sums s WHERE n.world_id=s.world_id AND n.id=s.npc_id",
    [MAX_ATTEMPTS]);
  await sql.query(
    "WITH dead AS (UPDATE npc_marches SET status='cancelled',locked_until=NULL WHERE status='traveling' AND attempts>=$1 RETURNING world_id,from_npc_id,army), " +
    "totals AS (SELECT d.world_id,d.from_npc_id,k.key,SUM(COALESCE((d.army->>k.key)::numeric,0)) AS amount FROM dead d CROSS JOIN LATERAL jsonb_object_keys(d.army) AS k(key) GROUP BY d.world_id,d.from_npc_id,k.key), " +
    "sums AS (SELECT world_id,from_npc_id,jsonb_object_agg(key,amount) AS army FROM totals GROUP BY world_id,from_npc_id) " +
    "UPDATE npc_settlements n SET garrison=(SELECT COALESCE(jsonb_object_agg(k,to_jsonb(COALESCE((n.garrison->>k)::numeric,0)+COALESCE((s.army->>k)::numeric,0))),'{}'::jsonb) " +
    "FROM jsonb_object_keys(COALESCE(n.garrison,'{}'::jsonb)||s.army) k),updated_at=now() FROM sums s WHERE n.world_id=s.world_id AND n.id=s.from_npc_id",
    [MAX_ATTEMPTS]);
}

async function forEachActiveWorld(env,fn){
  const sql=neon(env.DATABASE_URL),worlds=await sql.query("SELECT id::text FROM worlds WHERE status='active' ORDER BY created_at");
  let n=0;for(const w of worlds){try{n+=Number(await fn(env,w.id))||0;}catch(error){console.error("world_step_failed",w.id,error?.message||error);}}
  return n;
}
const launchNpcRaids=env=>forEachActiveWorld(env,launchNpcRaidsInWorld);
const launchNpcTribeWars=env=>forEachActiveWorld(env,launchNpcTribeWarsInWorld);
async function launchNpcRaidsInWorld(env,worldId) {
  const sql=neon(env.DATABASE_URL);
  const gate=await sql.query(
    "INSERT INTO npc_ai_world_state(world_id,next_launch_at) VALUES($1::uuid,now()+interval '10 minutes') "+
    "ON CONFLICT(world_id) DO UPDATE SET next_launch_at=now()+interval '10 minutes' "+
    "WHERE npc_ai_world_state.next_launch_at<=now() RETURNING world_id",
    [worldId]
  );
  if(!gate.length)return 0;
  const candidates=await sql.query(
    "SELECT n.world_id::text,n.id,n.name,n.x,n.y,n.garrison,n.ai_state,p.id::text AS player_id,p.state AS player_state,p.display_name,u.telegram_id::text AS telegram_id "+
    "FROM npc_settlements n JOIN players p ON p.world_id=n.world_id JOIN users u ON u.id=p.user_id "+
    "WHERE n.world_id=$1::uuid AND n.owner_player_id IS NULL AND p.state ? 'homePos' "+
    "AND COALESCE(NULLIF(n.ai_state->>'nextRaidAt','')::timestamptz,now())<=now() "+
    "AND NOT EXISTS(SELECT 1 FROM npc_player_marches m WHERE m.world_id=n.world_id AND m.npc_id=n.id AND m.status='traveling') "+
    "ORDER BY n.updated_at,n.id LIMIT 60",
    [worldId]
  );
  const byNpc=new Map();
  for(const row of candidates) {
    if(!byNpc.has(row.id))byNpc.set(row.id,[]);
    byNpc.get(row.id).push(row);
  }
  let launched=0,examined=0;
  for(const [npcId,rows] of byNpc) {
    if(launched>=1 || examined>=3)break;
    examined++;
    const base=rows[0],garrison=cleanArmy(base.garrison||{},{allowSpy:false}),raidArmy={};
    for(const [kind,count] of Object.entries(garrison)){const n=Math.floor(count*.18);if(n>0)raidArmy[kind]=n;}
    if(!armyCount(raidArmy))continue;
    const raidPower=armyPower(raidArmy);
    const targets=rows.map(row=>{
      const home=validWorldPosition(row.player_state?.homePos);
      if(!home)return null;
      const distance=Math.hypot(home.x-Number(base.x),home.y-Number(base.y));
      const power=armyPower(effectiveArmy(row.player_state||{}));
      return{row,home,distance,power};
    }).filter(Boolean).map(x=>({...x,playerId:x.row.player_id}));
    const pick=pickRaidTarget({npc:base,raidPower,players:targets});
    if(!pick) {
      await sql.query("UPDATE npc_settlements SET ai_state=jsonb_set(COALESCE(ai_state,'{}'::jsonb),'{nextRaidAt}',to_jsonb((now()+interval '20 minutes')::text),true) WHERE world_id=$1::uuid AND id=$2",[base.world_id,npcId]);
      continue;
    }
    const target=pick.target,seconds=marchDurationSeconds({x:Number(base.x),y:Number(base.y)},target.home,{speed:.08,minSeconds:60});
    const remaining={...garrison};
    for(const [kind,count] of Object.entries(raidArmy))remaining[kind]=Math.max(0,(remaining[kind]||0)-count);
    const created=await sql.query(
      "WITH npc AS (UPDATE npc_settlements SET garrison=$3::jsonb,"+
      "ai_state=jsonb_set(COALESCE(ai_state,'{}'::jsonb),'{nextRaidAt}',to_jsonb((now()+interval '20 minutes')::text),true),updated_at=now() "+
      "WHERE world_id=$1::uuid AND id=$2 AND owner_player_id IS NULL "+
      "AND NOT EXISTS(SELECT 1 FROM npc_player_marches WHERE world_id=$1::uuid AND npc_id=$2 AND status='traveling') RETURNING id), "+
      "march AS (INSERT INTO npc_player_marches(world_id,npc_id,target_player_id,army,launched_at,arrives_at) "+
      "SELECT $1::uuid,$2,$4::uuid,$5::jsonb,now(),now()+($6::int*interval '1 second') FROM npc RETURNING id::text) SELECT id FROM march",
      [base.world_id,npcId,JSON.stringify(remaining),target.row.player_id,JSON.stringify(raidArmy),seconds]
    );
    if(created.length) {
      launched++;
      if(env.BOT_TOKEN&&target.row.telegram_id) {
        try{await telegramApi("sendMessage",env,{chat_id:target.row.telegram_id,
          text:"⚔️ هشدار: "+(base.name||"یک قبیله")+" در حال لشکرکشی به قلعه شماست. نیروهای دفاعی‌ات را بررسی کن."});}
        catch(error){console.error("npc_raid_notice_failed",error?.message||error);}
      }
    }
  }
  return launched;
}

async function settleDueNpcTribeWars(env) {
  const sql=neon(env.DATABASE_URL);
  const due=await claimDue(sql,"npc_marches",{where:"status='traveling' AND arrives_at<=now()",limit:5});
  for(const m of due){
    try{
      const rows=await sql.query("SELECT a.garrison AS fg,a.name AS fname,a.faction_id AS ffaction,b.garrison AS tg,b.name AS tname,b.wall,b.protected_until,b.owner_player_id::text AS owner FROM npc_settlements a JOIN npc_settlements b ON b.world_id=a.world_id WHERE a.world_id=$1::uuid AND a.id=$2 AND b.id=$3",[m.world_id,m.from_npc_id,m.to_npc_id]);
      if(!rows.length){await sql.query("UPDATE npc_marches SET status='cancelled',locked_until=NULL WHERE id=$1::uuid",[m.id]);continue;}
      const r=rows[0],sent=cleanArmy(m.army||{},{allowSpy:false}),def=cleanArmy(r.tg||{},{allowSpy:false});
      let result,from={...(r.fg||{})},toGarrison=r.tg||{},win=false,respawn=false,summary;
      if(isProtected(r.protected_until)){ // target became protected while marching: army walks home, nothing is fought
        for(const [k,c] of Object.entries(sent))from[k]=(Number(from[k])||0)+c;
        summary={cancelled:"target_protected"};
      } else {
        result=resolveClash({attacker:{army:sent,counter:counterMult},defender:{army:def,wall:Number(r.wall)||0,counter:counterMult}});
        for(const [k,c] of Object.entries(result.attackerSurvivors))from[k]=(Number(from[k])||0)+c;
        toGarrison=result.defenderSurvivors;win=result.win;respawn=armyCount(toGarrison)===0;
        summary={win,attackerLosses:result.attackerLosses,defenderLosses:result.defenderLosses};
      }
      const done=await sql.query(
        "WITH locked AS MATERIALIZED (SELECT id FROM npc_settlements WHERE world_id=$1::uuid AND ((id=$2 AND garrison=$3::jsonb) OR (id=$4 AND garrison=$5::jsonb)) FOR UPDATE), "+
        "done AS (UPDATE npc_marches SET status='resolved',result=$6::jsonb,locked_until=NULL WHERE id=$7::uuid AND status='traveling' AND (SELECT count(*) FROM locked)=2 RETURNING world_id,from_npc_id,to_npc_id), "+
        "src AS (UPDATE npc_settlements n SET garrison=$8::jsonb,respawn_at=CASE WHEN $9::boolean THEN now()+interval '30 minutes' ELSE NULL END,updated_at=now() FROM done d WHERE n.world_id=d.world_id AND n.id=d.from_npc_id RETURNING n.id), "+
        "dst AS (UPDATE npc_settlements n SET garrison=$10::jsonb,owner_player_id=CASE WHEN $11::boolean THEN NULL ELSE n.owner_player_id END,respawn_at=CASE WHEN $12::boolean THEN now()+interval '30 minutes' ELSE NULL END,"+
        "ai_state=CASE WHEN $11::boolean THEN jsonb_set(COALESCE(n.ai_state,'{}'::jsonb),'{occupiedBy}',to_jsonb($13::text),true) ELSE n.ai_state END,updated_at=now() FROM done d WHERE n.world_id=d.world_id AND n.id=d.to_npc_id RETURNING n.id) SELECT id FROM locked LIMIT 1",
        [m.world_id,m.from_npc_id,JSON.stringify(r.fg||{}),m.to_npc_id,JSON.stringify(r.tg||{}),JSON.stringify(summary),m.id,JSON.stringify(from),armyCount(from)===0,JSON.stringify(toGarrison),win,respawn,r.ffaction]);
      if(!done.length){await casLost(sql,"npc_marches",m.id);continue;}
      const still=await sql.query("SELECT status FROM npc_marches WHERE id=$1::uuid",[m.id]);
      if(still[0]?.status!=="resolved"){await casLost(sql,"npc_marches",m.id);continue;}
      if(win&&r.owner){
        await sql.query("WITH majority AS (SELECT n.faction_id,n.owner_player_id FROM npc_settlements n WHERE n.world_id=$1::uuid AND n.owner_player_id IS NOT NULL GROUP BY n.faction_id,n.owner_player_id HAVING count(*)>(SELECT count(*)/2.0 FROM npc_settlements alln WHERE alln.world_id=$1::uuid AND alln.faction_id=n.faction_id)), winner AS (SELECT DISTINCT ON (faction_id) faction_id,owner_player_id FROM majority ORDER BY faction_id), candidate AS (SELECT t.id,w.owner_player_id FROM game_territories t LEFT JOIN winner w ON w.faction_id=t.territory_key WHERE t.world_id=$1::uuid) UPDATE game_territories t SET owner_player_id=c.owner_player_id,captured_at=now() FROM candidate c WHERE t.id=c.id AND t.owner_player_id IS DISTINCT FROM c.owner_player_id",[m.world_id]);
        await safeNotify(sql,await ownerTelegram(sql,r.owner),"🚩 قبیله "+(r.fname||"رقیب")+" قلعه "+(r.tname||"تو")+" را از دستت گرفت.","npcwar:"+m.id+":owner");
      }
    }catch(error){console.error("npc_tribe_war_settlement_failed",m.id,error?.message||error);await releaseLease(sql,"npc_marches",m.id,error?.message||error);}
  }
}

async function launchNpcTribeWarsInWorld(env,worldId) {
  const sql=neon(env.DATABASE_URL);
  await sql.query("INSERT INTO npc_ai_world_state(world_id,next_launch_at,next_tribe_war_at) VALUES($1::uuid,now(),now()) ON CONFLICT(world_id) DO NOTHING",[worldId]);
  const gate=await sql.query("UPDATE npc_ai_world_state SET next_tribe_war_at=now()+interval '5 minutes' WHERE world_id=$1::uuid AND next_tribe_war_at<=now() RETURNING world_id",[worldId]);
  if(!gate.length)return 0;
  const sources=await sql.query("SELECT id,name,faction_id,x,y,level,wall,garrison,ai_state FROM npc_settlements WHERE world_id=$1::uuid AND owner_player_id IS NULL "+
    "AND COALESCE(NULLIF(ai_state->>'nextWarAt','')::timestamptz,now())<=now() "+
    "AND NOT EXISTS(SELECT 1 FROM npc_marches m WHERE m.world_id=$1::uuid AND m.from_npc_id=npc_settlements.id AND m.status='traveling') "+
    "AND NOT EXISTS(SELECT 1 FROM npc_marches m WHERE m.world_id=$1::uuid AND m.to_npc_id=npc_settlements.id AND m.status='traveling') ORDER BY updated_at,id LIMIT 600",[worldId]);
  const targets=await sql.query("SELECT id,name,faction_id,x,y,level,wall,garrison,owner_player_id::text,protected_until FROM npc_settlements "+
    "WHERE world_id=$1::uuid AND (protected_until IS NULL OR protected_until<=now()) "+
    "AND NOT EXISTS(SELECT 1 FROM npc_marches m WHERE m.world_id=$1::uuid AND m.from_npc_id=npc_settlements.id AND m.status='traveling') "+
    "AND NOT EXISTS(SELECT 1 FROM npc_marches m WHERE m.world_id=$1::uuid AND m.to_npc_id=npc_settlements.id AND m.status='traveling') ORDER BY updated_at,id LIMIT 600",[worldId]);
  if(!sources.length||targets.length<2)return 0;
  const source=sources[Math.floor(Math.random()*sources.length)],sourceGarrison=cleanArmy(source.garrison||{},{allowSpy:false}),army={};
  for(const [kind,count] of Object.entries(sourceGarrison)){const n=Math.floor(count*.7);if(n>0)army[kind]=n;}
  if(!armyCount(army))return 0;const sourcePower=armyPower(army);
  const world=(await sql.query("SELECT season_number,season_started_at FROM worlds WHERE id=$1::uuid",[worldId]))[0]||{};
  const cands=targets.filter(t=>t.id!==source.id).map(t=>({...t,distance:dist(t,source),power:armyPower(t.garrison||{})+Math.max(0,Number(t.wall)||0)*15}));
  const picked=pickWarTarget({source,candidates:cands,sourcePower,seasonNumber:world.season_number||1,day:seasonDay(world.season_started_at||Date.now())});
  if(!picked){await sql.query("UPDATE npc_settlements SET ai_state=jsonb_set(COALESCE(ai_state,'{}'::jsonb),'{nextWarAt}',to_jsonb((now()+interval '20 minutes')::text),true) WHERE world_id=$1::uuid AND id=$2",[worldId,source.id]);return 0;}
  const target=picked,remaining={...sourceGarrison};for(const [kind,count] of Object.entries(army))remaining[kind]=Math.max(0,(remaining[kind]||0)-count);
  const seconds=marchDurationSeconds({x:Number(source.x),y:Number(source.y)},{x:Number(target.x),y:Number(target.y)},{speed:.05,minSeconds:8});
  const created=await sql.query("WITH npc AS (UPDATE npc_settlements SET garrison=$3::jsonb,ai_state=jsonb_set(COALESCE(ai_state,'{}'::jsonb),'{nextWarAt}',to_jsonb((now()+interval '20 minutes')::text),true),updated_at=now() WHERE world_id=$1::uuid AND id=$2 AND owner_player_id IS NULL RETURNING id), "+
    "march AS (INSERT INTO npc_marches(world_id,from_npc_id,to_npc_id,army,origin_x,origin_y,target_x,target_y,launched_at,arrives_at,status) SELECT $1::uuid,$2,$4,$5::jsonb,$6::float8,$7::float8,$8::float8,$9::float8,now(),now()+($10::int*interval '1 second'),'traveling' FROM npc RETURNING id::text) SELECT id FROM march",
    [worldId,source.id,JSON.stringify(remaining),target.id,JSON.stringify(army),source.x,source.y,target.x,target.y,seconds]);
  return created.length?1:0;
}

async function rebuildCapturedNpcSettlements(env) {
  const sql=neon(env.DATABASE_URL);
  const rows=await sql.query("SELECT world_id::text,id,rebuild_initial,rebuild_target,rebuild_started_at FROM npc_settlements WHERE owner_player_id IS NOT NULL AND rebuild_started_at IS NOT NULL ORDER BY rebuild_started_at LIMIT 100");
  const updates=[];
  for(const row of rows){
    const started=new Date(row.rebuild_started_at).getTime(),ratio=Math.min(1,Math.max(0,(Date.now()-started)/(6*60*60*1000)));
    const initial=cleanArmy(row.rebuild_initial||{},{allowSpy:false}),target=cleanArmy(row.rebuild_target||{},{allowSpy:false}),rebuilt={};
    for(const kind of new Set([...Object.keys(initial),...Object.keys(target)])){
      const count=Math.max(Number(initial[kind])||0,Math.floor((Number(target[kind])||0)*ratio));if(count>0)rebuilt[kind]=count;
    }
    updates.push({world_id:row.world_id,id:String(row.id),started_at:row.rebuild_started_at,garrison:rebuilt,complete:ratio>=1});
  }
  if(!updates.length)return;
  await sql.query(
    "WITH batch AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(world_id uuid,id text,started_at timestamptz,garrison jsonb,complete boolean)) "+
    "UPDATE npc_settlements n SET garrison=b.garrison,rebuild_started_at=CASE WHEN b.complete THEN NULL ELSE n.rebuild_started_at END,"+
    "rebuild_initial=CASE WHEN b.complete THEN '{}'::jsonb ELSE n.rebuild_initial END,rebuild_target=CASE WHEN b.complete THEN '{}'::jsonb ELSE n.rebuild_target END,updated_at=now() "+
    "FROM batch b WHERE n.world_id=b.world_id AND n.id=b.id AND n.owner_player_id IS NOT NULL AND n.rebuild_started_at=b.started_at",
    [JSON.stringify(updates)]
  );
}

async function respawnDueNpcSettlements(env) {
  const sql=neon(env.DATABASE_URL);
  const due=await sql.query("SELECT world_id::text,id,level FROM npc_settlements WHERE owner_player_id IS NULL AND respawn_at<=now() ORDER BY respawn_at LIMIT 3");
  const updates=[];
  for(const row of due) {
    const level=Math.min(30,Math.max(1,Number(row.level)||1)+1);
    const suffix=Number(String(row.id).slice(1))||0,rng=makeRng((0x73a91+suffix*3571+level*31)>>>0);
    const garrison=genGarrison(level,rng),lv=Math.pow(level,1.45);
    const loot={food:Math.floor(220*lv*(.8+rng()*.5)),wood:Math.floor(180*lv*(.8+rng()*.5)),
      stone:Math.floor(140*lv*(.8+rng()*.5)),iron:Math.floor(90*lv*(.8+rng()*.5))};
    updates.push({world_id:row.world_id,id:String(row.id),level,garrison,loot});
  }
  if(!updates.length)return;
  await sql.query(
    "WITH batch AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(world_id uuid,id text,level integer,garrison jsonb,loot jsonb)) "+
    "UPDATE npc_settlements n SET level=b.level,wall=floor(b.level/4.0)::int,garrison=b.garrison,loot=b.loot,respawn_at=NULL,updated_at=now() "+
    "FROM batch b WHERE n.world_id=b.world_id AND n.id=b.id AND n.owner_player_id IS NULL AND n.respawn_at<=now()",
    [JSON.stringify(updates)]
  );
}

async function regrowFreeNpcs(env){
  const sql=neon(env.DATABASE_URL);
  const rows=await sql.query("SELECT n.world_id::text,n.id,n.level,n.garrison,COALESCE(NULLIF(n.ai_state->>'regrowAt','')::timestamptz,n.updated_at) AS last,w.season_started_at FROM npc_settlements n JOIN worlds w ON w.id=n.world_id "+
    "WHERE n.owner_player_id IS NULL AND n.respawn_at IS NULL AND w.status='active' AND COALESCE(NULLIF(n.ai_state->>'regrowAt','')::timestamptz,n.updated_at)<now()-interval '15 minutes' "+
    "AND NOT EXISTS(SELECT 1 FROM npc_player_marches m WHERE m.world_id=n.world_id AND m.npc_id=n.id AND m.status='traveling') ORDER BY 5 LIMIT 80",[]);
  const updates=[];
  for(const r of rows){
    const idx=Number(String(r.id).replace(/^t/,""))||0,level=Number(r.level)||1,base=genGarrison(level,makeRng((0x51f15e+idx*7919+level*17)>>>0));
    const hours=Math.min(12,(Date.now()-new Date(r.last).getTime())/3600e3),next=regrow(r.garrison||{},base,hours,seasonDay(r.season_started_at));
    updates.push({world_id:r.world_id,id:String(r.id),garrison:r.garrison||{},next_garrison:next});
  }
  if(!updates.length)return;
  await sql.query(
    "WITH batch AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(world_id uuid,id text,garrison jsonb,next_garrison jsonb)) "+
    "UPDATE npc_settlements n SET garrison=b.next_garrison,ai_state=jsonb_set(COALESCE(n.ai_state,'{}'::jsonb),'{regrowAt}',to_jsonb(now()::text),true) "+
    "FROM batch b WHERE n.world_id=b.world_id AND n.id=b.id AND n.garrison=b.garrison",
    [JSON.stringify(updates)]
  );
}
function regarrison(id,level){
  const idx=Number(String(id).replace(/^t/,""))||0,rng=makeRng((0x51f15e+idx*7919+level*17)>>>0),lv=Math.pow(level,1.45);
  return{garrison:genGarrison(level,rng),loot:{food:Math.floor(220*lv*(.8+rng()*.5)),wood:Math.floor(180*lv*(.8+rng()*.5)),stone:Math.floor(140*lv*(.8+rng()*.5)),iron:Math.floor(90*lv*(.8+rng()*.5))}};
}
let lastTickAt=0;
export async function runEngineTick(env){
  // One ordered pipeline. Overlapping ticks are safe: every timer is leased and every apply is a CAS.
  lastTickAt=Date.now();
  const sql=neon(env.DATABASE_URL);
  async function seasonStep(e){await runSeasons(neon(e.DATABASE_URL),{regarrison});}
  async function outboxStep(e){if(e.BOT_TOKEN)await flushOutbox(neon(e.DATABASE_URL),(tg,text)=>telegramApi("sendMessage",e,{chat_id:tg,text}));}
  const steps=[settleDueMarches,runNpcWarEngine,rescueDeadTimers,seasonStep,outboxStep];
  for(const step of steps){
    try{await step(env);}
    catch(error){
      console.error("engine_step_failed",step.name,JSON.stringify({
        message:error?.message||String(error),code:error?.code||null,detail:error?.detail||null,
        hint:error?.hint||null,position:error?.position||null,where:error?.where||null,
        stack:error?.stack||null
      }));
    }
  }
}
async function runNpcWarEngine(env) {
  // Each step is isolated and bounded so one backlog cannot exhaust the whole tick.
  const steps=[settleDueNpcMarches,settleDueNpcTribeWars,settleDueNpcRaids,rebuildCapturedNpcSettlements,respawnDueNpcSettlements,regrowFreeNpcs,launchNpcTribeWars,launchNpcRaids];
  for(const step of steps) {
    try { await step(env); }
    catch(error) { console.error("npc_engine_step_failed",step.name,error?.message||error); }
  }
}

const GAME_CHANNEL = "@rise_of_clans";
const OWNER_TELEGRAM_ID = "237446410";

async function telegramApi(method, env, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || "telegram_api_failed");
  return result.result;
}

async function isChannelMember(userId, env) {
  const member = await telegramApi("getChatMember", env, { chat_id: GAME_CHANNEL, user_id: userId });
  return ["creator", "administrator", "member"].includes(member.status) ||
    (member.status === "restricted" && member.is_member === true);
}

async function sendOwnerNewMemberNotice(user, env) {
  try {
    const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || "بدون نام";
    const username = user.username ? "@" + user.username : "ندارد";
    await telegramApi("sendMessage", env, {
      chat_id: env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID,
      text: "🎉 بازیکن جدید به RISE پیوست!\n\n👤 نام: " + name +
        "\n🔗 نام کاربری: " + username +
        "\n🆔 شناسه تلگرام: " + user.telegram_id
    });
  } catch (error) {
    console.error("new_member_notice_failed", error?.message || error);
  }
}

async function telegramLogin(body, env) {
  const telegramUser = await validateTelegramInitData(body.initData, env.BOT_TOKEN);
  if (!(await isChannelMember(telegramUser.id, env))) throw new Error("channel_membership_required");
  const sql = neon(env.DATABASE_URL);
  const inserted = await sql.query(
    "INSERT INTO users (telegram_id, username, first_name, last_name, photo_url, last_seen_at) VALUES ($1::bigint,$2,$3,$4,$5,now()) " +
    "ON CONFLICT (telegram_id) DO NOTHING " +
    "RETURNING id::text, telegram_id::text, username, first_name, last_name, is_banned",
    [telegramUser.id, telegramUser.username, telegramUser.first_name, telegramUser.last_name, telegramUser.photo_url]
  );
  const isNewUser = inserted.length > 0;
  const users = isNewUser ? inserted : await sql.query(
    "UPDATE users SET username=$2, first_name=$3, last_name=$4, photo_url=$5, last_seen_at=now() " +
    "WHERE telegram_id=$1::bigint RETURNING id::text, telegram_id::text, username, first_name, last_name, is_banned",
    [telegramUser.id, telegramUser.username, telegramUser.first_name, telegramUser.last_name, telegramUser.photo_url]
  );
  const user = users[0];
  if (!user || user.is_banned) throw new Error("account_unavailable");

  const createdAt = new Date().toISOString();
  const state = JSON.stringify({ ...START_STATE, createdAt, lastTickAt: createdAt });
  await sql.query(
    "INSERT INTO players (user_id,world_id,display_name,state) " +
    "SELECT $1::uuid,w.id,$2,$3::jsonb FROM worlds w WHERE w.slug='main' AND w.status='active' " +
    "ON CONFLICT (user_id,world_id) DO NOTHING",
    [user.id, user.first_name || "فرمانروا", state]
  );
  const players = await sql.query(
    "SELECT p.id::text,p.world_id::text,p.display_name,p.state,w.slug AS world_slug,w.name AS world_name,w.season_number,w.season_ends_at " +
    "FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' LIMIT 1",
    [user.id]
  );
  if (!players.length) throw new Error("world_not_available");
  const walletCreated = await sql.query(
    "INSERT INTO wallets (player_id,gold) VALUES ($1::uuid,3000) ON CONFLICT (player_id) DO NOTHING RETURNING player_id::text",
    [players[0].id]
  );
  if (walletCreated.length) {
    await sql.query(
      "INSERT INTO gold_ledger (player_id,delta,balance_after,reason,reference_id) VALUES ($1::uuid,3000,3000,'welcome_grant','initial_wallet')",
      [players[0].id]
    );
  }
  if (isNewUser) await sendOwnerNewMemberNotice({
    telegram_id: user.telegram_id,
    first_name: telegramUser.first_name,
    last_name: telegramUser.last_name,
    username: telegramUser.username
  }, env);
  const token = await createSession({ sub: user.id, tg: user.telegram_id }, env.SESSION_SECRET);
  return {
    token,
    user: { id: user.id, telegramId: user.telegram_id, username: user.username, name: user.first_name },
    player: players[0]
  };
}

const ADMIN_RESOURCES = new Set(["food","wood","stone","iron"]);
const ADMIN_MAX_DELTA = 1000000000;

async function auditAdmin(sql, actorId, action, targetId, details = {}) {
  await sql.query(
    "INSERT INTO admin_audit_log(actor_telegram_id,action,target_player_id,details) VALUES($1::bigint,$2,$3::uuid,$4::jsonb)",
    [String(actorId), action, targetId || null, JSON.stringify(details)]
  );
}

async function findAdminPlayer(sql, identifier) {
  if (!/^[0-9a-f-]{36}$/i.test(identifier) && !/^\d{5,20}$/.test(identifier)) return [];
  return sql.query(
    "SELECT p.id::text AS player_id,p.display_name,u.telegram_id::text AS telegram_id,u.id::text AS user_id,u.is_banned,wa.gold,p.state,w.season_number " +
    "FROM players p JOIN users u ON u.id=p.user_id JOIN worlds w ON w.id=p.world_id " +
    "LEFT JOIN wallets wa ON wa.player_id=p.id WHERE w.slug='main' AND (p.id::text=$1 OR u.telegram_id::text=$1) LIMIT 1",
    [identifier]
  );
}

async function handleAdminTelegramCommand(message, commandText, env) {
  const parts = commandText.trim().split(/\s+/);
  const command = (parts[0] || "").split("@")[0].toLowerCase();
  const actor = String(message.from?.id || "");
  const chatId = message.chat.id;
  const reply = async (text) => telegramApi("sendMessage", env, { chat_id: chatId, text });
  const adminCommands = new Set(["/helpadmin","/gold","/resource","/player","/ban","/unban","/admins","/admin","/season","/audit"]);
  if (!adminCommands.has(command)) return false;
  const owner = actor === (env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID);
  const adminSql = neon(env.DATABASE_URL);
  const isAdmin = owner || (await adminSql.query(
    "SELECT 1 FROM game_admins WHERE telegram_id=$1::bigint LIMIT 1", [actor]
  )).length > 0;
  if (message.chat.type !== "private") {
    await reply("🔒 دستورات مدیریتی فقط در گفتگوی خصوصی ربات اجرا می‌شوند.");
    return true;
  }
  if (!isAdmin) {
    await reply("⛔ دسترسی مدیریتی نداری.");
    return true;
  }

  if (command === "/helpadmin") {
    await reply(
      "🛡 دستورات مدیریت RISE\n\n" +
      "/gold 1000 PLAYER_ID — افزودن سکه\n/gold -500 PLAYER_ID — کسر سکه\n" +
      "/resource wood 5000 PLAYER_ID — افزودن منبع\n" +
      "منابع: food, wood, stone, iron\n" +
      "/player PLAYER_ID — اطلاعات بازیکن\n/ban PLAYER_ID — مسدودکردن\n/unban PLAYER_ID — رفع مسدودی\n" +
      "/admins — فهرست مدیرها\n/audit 10 — گزارش آخرین عملیات مدیریتی\n" +
      "/admin add TELEGRAM_ID — افزودن مدیر (فقط مالک)\n/admin remove TELEGRAM_ID — حذف مدیر (فقط مالک)\n" +
      "/season 45 — پایان امن فصل فعلی، ثبت برندگان، پاک‌سازی پیشرفت فصلی و آغاز فصل بعد (فقط مالک)"
    );
    return true;
  }

  if (command === "/admins") {
    const rows = await adminSql.query("SELECT telegram_id::text,created_at FROM game_admins ORDER BY created_at");
    await reply("👑 مالک: " + (env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID) + "\n\n" +
      (rows.length ? rows.map(x => "🛡 " + x.telegram_id).join("\n") : "مدیر اضافه‌ای ثبت نشده است."));
    return true;
  }

  if (command === "/admin") {
    if (!owner) { await reply("⛔ فقط مالک می‌تواند مدیر اضافه یا حذف کند."); return true; }
    const action = (parts[1] || "").toLowerCase();
    const target = parts[2] || "";
    if (!["add","remove"].includes(action) || !/^\d{5,20}$/.test(target) || target === actor) {
      await reply("فرمت: /admin add TELEGRAM_ID یا /admin remove TELEGRAM_ID\nشناسه خود مالک قابل حذف نیست.");
      return true;
    }
    if (action === "add") {
      await adminSql.query(
        "INSERT INTO game_admins(telegram_id,added_by) VALUES($1::bigint,$2::bigint) ON CONFLICT(telegram_id) DO NOTHING",
        [target, actor]
      );
    } else {
      await adminSql.query("DELETE FROM game_admins WHERE telegram_id=$1::bigint",[target]);
    }
    await adminSql.query(
      "INSERT INTO admin_audit_log(actor_telegram_id,action,details) VALUES($1::bigint,$2,$3::jsonb)",
      [actor,"admin_"+action,JSON.stringify({telegram_id:target})]
    );
    await reply(action === "add" ? "✅ مدیر اضافه شد: " + target : "✅ دسترسی مدیر حذف شد: " + target);
    return true;
  }

  if (command === "/audit") {
    const limit = Number(parts[1] || 10);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
      await reply("تعداد گزارش باید بین ۱ تا ۲۰ باشد. نمونه: /audit 10");
      return true;
    }
    const rows = await adminSql.query(
      "SELECT a.action,a.actor_telegram_id::text,a.details,a.created_at,p.display_name " +
      "FROM admin_audit_log a LEFT JOIN players p ON p.id=a.target_player_id " +
      "ORDER BY a.created_at DESC LIMIT $1",
      [limit]
    );
    const lines = rows.map(x => {
      const when = new Date(x.created_at).toLocaleString("fa-IR",{timeZone:"Asia/Tehran"});
      return "• " + x.action + " | " + (x.display_name || x.details?.telegram_id || "—") +
        " | مدیر: " + x.actor_telegram_id + " | " + when;
    });
    await reply("📋 گزارش عملیات مدیریتی\n\n" + (lines.length ? lines.join("\n") : "گزارشی ثبت نشده است."));
    return true;
  }

  if (command === "/season") {
    if (!owner) { await reply("⛔ پایان و آغاز فصل فقط در اختیار مالک است."); return true; }
    const days = Number(parts[1] || 45);
    if (!Number.isSafeInteger(days) || days < 1 || days > 90) {
      await reply("مدت فصل بعد باید بین ۱ تا ۹۰ روز باشد. نمونه: /season 45");
      return true;
    }
    const worlds = await adminSql.query("SELECT id::text FROM worlds WHERE slug='main' AND status='active' LIMIT 1");
    if (!worlds.length) { await reply("❌ جهان اصلی پیدا نشد."); return true; }
    const result = await closeSeason(adminSql, worlds[0].id, { force:true, nextDays:days, regarrison });
    if (result.settling) {
      await reply("⏳ تسویه فصل در حال انجام است. هنوز " + result.unpaid + " پاداش پرداخت‌نشده باقی مانده؛ پاک‌سازی تا تکمیل پرداخت‌ها انجام نمی‌شود.");
      return true;
    }
    if (result.already) {
      await reply("⏳ عملیات بستن فصل از قبل در حال اجراست یا همین الان تکمیل شده. برای جلوگیری از بستن ناخواسته فصل بعد، چند دقیقه دیگر وضعیت را بررسی کن.");
      return true;
    }
    if (result.skipped) {
      await reply("⚠️ فصل بسته نشد: " + result.skipped);
      return true;
    }
    const nextSeason = Number(result.nextSeason || result.next || (result.season + 1));
    await adminSql.query(
      "INSERT INTO admin_audit_log(actor_telegram_id,action,details) VALUES($1::bigint,'season_rollover',$2::jsonb)",
      [actor,JSON.stringify({closed_season:result.season,next_season:nextSeason,days,winners:result.winnersStored,players_reset:result.playersReset})]
    );
    await reply("✅ فصل " + result.season + " با موفقیت بسته شد.\n🏆 برندگان و افتخارات دائمی ثبت شدند.\n🧹 چت‌ها، گزارش جنگ‌ها و تمام پیشرفت‌های فصلی پاک شدند.\n💰 سکه‌ها، اسکین‌ها و آواتارها حفظ شدند.\n\n🌍 فصل " + nextSeason + " با مدت " + days + " روز آغاز شد.");
    return true;
  }

  if (command === "/gold" || command === "/resource") {
    const resourceCommand = command === "/resource";
    const resource = resourceCommand ? (parts[1] || "").toLowerCase() : "gold";
    const amountText = parts[resourceCommand ? 2 : 1] || "";
    const targetId = parts[resourceCommand ? 3 : 2] || "";
    const delta = Number(amountText);
    if ((resourceCommand && !ADMIN_RESOURCES.has(resource)) ||
        !/^-?\d+$/.test(amountText) || !Number.isSafeInteger(delta) ||
        delta === 0 || Math.abs(delta) > ADMIN_MAX_DELTA ||
        !/^(?:[0-9a-f-]{36}|\d{5,20})$/i.test(targetId)) {
      await reply(resourceCommand
        ? "فرمت: /resource wood 5000 PLAYER_ID\nمنابع مجاز: food, wood, stone, iron"
        : "فرمت: /gold 1000 PLAYER_ID یا /gold -500 PLAYER_ID");
      return true;
    }
    const targetRows = await findAdminPlayer(adminSql,targetId);
    if (!targetRows.length) { await reply("❌ بازیکن در جهان اصلی پیدا نشد."); return true; }
    const target = targetRows[0];
    if (target.is_banned) { await reply("⚠️ این بازیکن مسدود است؛ ابتدا وضعیتش را بررسی کن."); return true; }
    let changed;
    if (!resourceCommand) {
      changed = await adminSql.query(
        "WITH updated AS (UPDATE wallets SET gold=gold+$2::bigint,updated_at=now() WHERE player_id=$1::uuid AND gold+$2::bigint>=0 RETURNING gold) " +
        "INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id) " +
        "SELECT $1::uuid,$2::bigint,gold,'admin_adjustment',$3 FROM updated RETURNING balance_after",
        [target.player_id,delta,"telegram_admin:"+actor+":"+Date.now()]
      );
    } else {
      changed = await adminSql.query(
        "UPDATE players SET state=jsonb_set(COALESCE(state,'{}'::jsonb),'{resources}'," +
        "jsonb_set(COALESCE(state->'resources','{}'::jsonb),ARRAY[$2::text]," +
        "to_jsonb(GREATEST(0,COALESCE((state->'resources'->>$2)::bigint,0)+$3::bigint)),true),true) " +
        "WHERE id=$1::uuid AND COALESCE((state->'resources'->>$2)::bigint,0)+$3::bigint>=0 RETURNING state->'resources' AS resources",
        [target.player_id,resource,delta]
      );
    }
    if (!changed.length) {
      await reply("❌ عملیات انجام نشد؛ احتمالاً موجودی برای کسر کافی نیست.");
      return true;
    }
    await auditAdmin(adminSql,actor,resourceCommand ? "resource_adjustment" : "gold_adjustment",target.player_id,
      {resource,delta,player:target.display_name});
    const balance = resourceCommand ? changed[0].resources?.[resource] : changed[0].balance_after;
    await reply("✅ عملیات ثبت شد.\n👤 " + target.display_name + "\n" +
      (resourceCommand ? "📦 " + resource : "🪙 سکه") + ": " + (delta > 0 ? "+" : "") + delta +
      "\nموجودی جدید: " + balance);
    return true;
  }

  if (command === "/player") {
    const targetId = parts[1] || "";
    const rows = await findAdminPlayer(adminSql,targetId);
    if (!rows.length) { await reply("❌ بازیکن پیدا نشد. شناسه بازیکن یا شناسه تلگرام را وارد کن."); return true; }
    const p = rows[0], resources = p.state?.resources || {}, lb = p.state?.leaderboard || {};
    await reply("👤 " + p.display_name + "\n🆔 Player ID: " + p.player_id +
      "\n🆔 Telegram ID: " + p.telegram_id + "\n🪙 سکه: " + (p.gold ?? 0) +
      "\n🍖 غذا: " + (resources.food ?? 0) + "\n🪵 چوب: " + (resources.wood ?? 0) +
      "\n🪨 سنگ: " + (resources.stone ?? 0) + "\n⛓ آهن: " + (resources.iron ?? 0) +
      "\n⚔️ قدرت ثبت‌شده: " + (lb.power ?? 0) + "\n☠️ کشتار: " + (lb.kills ?? 0) +
      "\nوضعیت: " + (p.is_banned ? "مسدود" : "فعال"));
    return true;
  }

  if (command === "/ban" || command === "/unban") {
    const targetId = parts[1] || "";
    const rows = await findAdminPlayer(adminSql,targetId);
    if (!rows.length) { await reply("❌ بازیکن پیدا نشد."); return true; }
    if (rows[0].telegram_id === (env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID)) {
      await reply("⛔ حساب مالک قابل مسدودسازی نیست."); return true;
    }
    await adminSql.query("UPDATE users SET is_banned=$2 WHERE id=$1::uuid",[rows[0].user_id,command === "/ban"]);
    await auditAdmin(adminSql,actor,command.slice(1),rows[0].player_id,{telegram_id:rows[0].telegram_id});
    await reply(command === "/ban" ? "⛔ بازیکن مسدود شد: " + rows[0].display_name : "✅ مسدودیت بازیکن برداشته شد: " + rows[0].display_name);
    return true;
  }
  return false;
}

async function telegramWebhook(request, env) {
  if (!env.TELEGRAM_WEBHOOK_SECRET ||
      request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  const update = await request.json();
  const message = update.message || update.edited_message;
  if (!message?.chat?.id || typeof message.text !== "string") return json({ ok: true });
  const text = message.text.trim();
  if (await handleAdminTelegramCommand(message, text, env)) return json({ ok: true, adminCommand: true });
  if (/^\/setarchive(?:@\w+)?(?:\s|$)/i.test(text)) {
    if (String(message.from?.id || "") !== OWNER_TELEGRAM_ID) {
      await telegramApi("sendMessage", env, { chat_id: message.chat.id, text: "⛔ فقط مالک بازی می‌تواند مقصد آرشیو را تنظیم کند." });
      return json({ ok: true });
    }
    if (!["group", "supergroup"].includes(message.chat.type)) {
      await telegramApi("sendMessage", env, { chat_id: message.chat.id, text: "این دستور را داخل گروه خصوصی آرشیو اجرا کن." });
      return json({ ok: true });
    }
    const sql = neon(env.DATABASE_URL);
    await sql.query(
      "INSERT INTO system_settings(key,value,updated_at) VALUES('chat_archive_chat_id',$1,now()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()",
      [String(message.chat.id)]
    );
    await telegramApi("sendMessage", env, { chat_id: message.chat.id, text: "✅ این گروه به‌عنوان آرشیو رسمی چت‌های RISE ثبت شد. پیام‌های خصوصی و قبیله‌ای به اینجا ارسال می‌شوند." });
    return json({ ok: true, archiveConfigured: true });
  }
  let reply = "به RISE خوش آمدی. برای شروع، بازی را از دکمه زیر باز کن.";
  if (text === "/help") reply = "برای ورود به بازی باید عضو کانال رسمی RISE باشی: " + "https://t.me/rise_of_clans";
  const payload = { chat_id: message.chat.id, text: reply };
  if (text.startsWith("/start")) {
    let joined = false;
    try { joined = await isChannelMember(message.from.id, env); } catch (error) {
      console.error("channel_check_failed", error?.message || error);
    }
    if (!joined) {
      payload.text = "برای ورود به RISE ابتدا عضو کانال رسمی بازی شو و بعد دوباره /start را بزن.";
      payload.reply_markup = {
        inline_keyboard: [[{ text: "📢 عضویت در کانال RISE", url: "https://t.me/rise_of_clans" }]]
      };
    } else {
      let accountReport = "";
      try {
        const reportResponse = await env.V2_REPORT.fetch("https://rise-online-api-v2-prod.aasgharae.workers.dev/internal/telegram/start-report", {
          method: "POST",
          headers: { "content-type": "application/json", "x-rise-start-report-secret": env.TELEGRAM_WEBHOOK_SECRET || "" },
          body: JSON.stringify({ telegramId: String(message.from.id) })
        });
        if (reportResponse.ok) {
          const reportData = await reportResponse.json();
          if (typeof reportData.report === "string") accountReport = reportData.report;
        } else {
          let failure = { error: "http_error", stage: "preflight", body: "" };
          const responseText = (await reportResponse.text()).slice(0, 900);
          try {
            const failureBody = JSON.parse(responseText);
            failure = {
              error: String(failureBody?.error || "http_error").slice(0, 80),
              stage: String(failureBody?.stage || "preflight").slice(0, 80),
              body: JSON.stringify(failureBody).slice(0, 500)
            };
          } catch {
            failure.body = responseText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 300);
          }
          const responseMeta = {
            status: reportResponse.status,
            contentType: reportResponse.headers.get("content-type") || "",
            server: reportResponse.headers.get("server") || "",
            cfRay: reportResponse.headers.get("cf-ray") || "",
            ...failure
          };
          console.error("v2_start_report_failed", responseMeta);
          if (String(message.from?.id || "") === OWNER_TELEGRAM_ID) {
            accountReport = "⚠️ گزارش امپراتوری اجرا نشد.\nHTTP: " + reportResponse.status +
              "\nمرحله: " + failure.stage + "\nخطا: " + failure.error +
              "\nپاسخ سرویس: " + (failure.body || "(خالی)") +
              "\nContent-Type: " + (responseMeta.contentType || "(ندارد)") +
              "\nCF-Ray: " + (responseMeta.cfRay || "(ندارد)") +
              "\nاین پیام تشخیصی فقط برای مالک است.";
          }
        }
      } catch (error) {
        const errorName = String(error?.name || "unknown").slice(0, 60);
        console.error("v2_start_report_network_error", errorName);
        if (String(message.from?.id || "") === OWNER_TELEGRAM_ID) {
          accountReport = "⚠️ ارتباط با سرویس گزارش برقرار نشد.\nخطا: " + errorName;
        }
      }
      payload.text = accountReport || "🏰 به RISE OF CLANS خوش آمدی.\nبرای مشاهده امپراتوری و ورود به بازی، دکمه زیر را بزن.";
      payload.reply_markup = {
        inline_keyboard: [[{
          text: "⚔️ ورود به امپراتوری",
          web_app: { url: env.TELEGRAM_WEBAPP_URL || env.APP_ORIGIN }
        }]]
      };
    }
  }
  const sent = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!sent.ok) return json({ error: "telegram_send_failed" }, 502);
  return json({ ok: true });
}

async function archivePendingChatMessages(env) {
  if (!env.DATABASE_URL || !env.BOT_TOKEN) return;
  const sql = neon(env.DATABASE_URL);
  const target = await sql.query("SELECT value FROM system_settings WHERE key='chat_archive_chat_id' LIMIT 1");
  if (!target.length || !target[0].value) return;

  const claimed = await sql.query(
    "WITH picked AS (SELECT id FROM chat_messages WHERE archived_at IS NULL AND (archive_claimed_at IS NULL OR archive_claimed_at < now()-interval '10 minutes') ORDER BY id ASC LIMIT 5 FOR UPDATE SKIP LOCKED) " +
    "UPDATE chat_messages m SET archive_claimed_at=now() FROM picked WHERE m.id=picked.id " +
    "RETURNING m.id,m.sender_player_id::text AS sender_id,m.recipient_player_id::text AS recipient_id,m.clan_id::text AS clan_id,m.body,m.created_at"
  );

  for (const message of claimed) {
    try {
      const details = await sql.query(
        "SELECT sender.display_name AS sender_name,recipient.display_name AS recipient_name,c.name AS clan_name " +
        "FROM chat_messages m JOIN players sender ON sender.id=m.sender_player_id " +
        "LEFT JOIN players recipient ON recipient.id=m.recipient_player_id " +
        "LEFT JOIN social_clans c ON c.id=m.clan_id WHERE m.id=$1",
        [message.id]
      );
      const d = details[0] || {};
      const kind = message.clan_id ? "گفتگوی قبیله‌ای" : "پیام خصوصی";
      const destination = message.clan_id ? ("قبیله: " + (d.clan_name || "نامشخص")) : ("گیرنده: " + (d.recipient_name || "نامشخص"));
      const stamp = new Date(message.created_at).toLocaleString("fa-IR", { timeZone: "UTC" });
      const text = "📚 آرشیو RISE OF CLANS\n" +
        "نوع: " + kind + "\n" +
        "فرستنده: " + (d.sender_name || "بازیکن") + "\n" +
        destination + "\n" +
        "زمان: " + stamp + "\n\n" +
        "متن پیام:\n" + message.body;
      await telegramApi("sendMessage", env, { chat_id: target[0].value, text });
      await sql.query("UPDATE chat_messages SET archived_at=now(),archive_claimed_at=NULL,archive_error=NULL WHERE id=$1",[message.id]);
    } catch (error) {
      await sql.query(
        "UPDATE chat_messages SET archive_claimed_at=NULL,archive_attempts=archive_attempts+1,archive_error=$2 WHERE id=$1",
        [message.id, String(error?.message || error).slice(0,500)]
      );
      console.error("chat_archive_send_failed", message.id, error?.message || error);
    }
  }

  await sql.query("DELETE FROM chat_messages WHERE archived_at IS NOT NULL AND created_at < now()-interval '5 days'");
}

export default {
  async scheduled(controller, env, ctx) {
    // Keep chat archival in its own invocation so its DB/Telegram subrequests
    // cannot consume the game engine's per-invocation subrequest budget.
    if (controller.cron === "*/5 * * * *") {
      ctx.waitUntil(archivePendingChatMessages(env).catch(error => console.error("chat_archive_cron_failed", error?.message || error)));
      return;
    }
    ctx.waitUntil(runEngineTick(env).catch(error => console.error("engine_cron_failed", error?.message || error)));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/setup-webhook" && request.method === "GET") {
      const page = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>راه‌اندازی ربات RISE</title><body style="font-family:sans-serif;max-width:520px;margin:40px auto;padding:20px;line-height:2"><h2>اتصال ربات RISE</h2><p>مقدار Secret با نام TELEGRAM_WEBHOOK_SECRET را از Cloudflare وارد کن. توکن ربات لازم نیست؛ روی سرور می‌ماند.</p><input id="secret" type="password" autocomplete="off" placeholder="TELEGRAM_WEBHOOK_SECRET" style="box-sizing:border-box;width:100%;padding:12px"><button id="go" style="margin-top:12px;padding:12px 20px">ثبت اتصال</button><pre id="out" style="white-space:pre-wrap"></pre><script>document.getElementById('go').onclick=async()=>{const b=document.getElementById('go'),o=document.getElementById('out');b.disabled=true;o.textContent='در حال اتصال...';try{const r=await fetch('/setup-webhook',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secret:document.getElementById('secret').value})});const j=await r.json();o.textContent=j.ok?'اتصال با موفقیت ثبت شد. حالا در تلگرام /start را برای ربات بفرست.':('خطا: '+(j.error||'نامشخص'));}catch(e){o.textContent='خطا در ارتباط؛ دوباره تلاش کن.';}b.disabled=false;};</script></body></html>`;
      return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    if (url.pathname === "/setup-webhook" && request.method === "POST") {
      try {
        const body = await request.json();
        if (!env.TELEGRAM_WEBHOOK_SECRET || body.secret !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "unauthorized" }, 401);
        if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
        const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/setWebhook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url: new URL("/telegram/webhook", request.url).toString(),
            secret_token: env.TELEGRAM_WEBHOOK_SECRET,
            allowed_updates: ["message"]
          })
        });
        const result = await response.json();
        if (!response.ok || !result.ok) return json({ error: "telegram_setup_failed", description: result.description || "Telegram rejected the request" }, 502);
        return json({ ok: true, description: result.description || "Webhook was set" });
      } catch {
        return json({ error: "setup_failed" }, 500);
      }
    }
    if (url.pathname === "/telegram/webhook" && request.method === "POST") {
      try { return await telegramWebhook(request, env); }
      catch { return json({ error: "webhook_failed" }, 500); }
    }
    const cors = corsHeaders(request, env);
    let diagnosticStage = "route_dispatch";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        if (!env.DATABASE_URL) return json({ ok: true, database: "not_configured" }, 200, cors);
        const sql = neon(env.DATABASE_URL);
        await sql.query("SELECT 1");
        const schema = await sql.query(
          "SELECT " +
          "to_regclass('public.users') IS NOT NULL AS users, " +
          "to_regclass('public.worlds') IS NOT NULL AS worlds, " +
          "to_regclass('public.players') IS NOT NULL AS players, " +
          "to_regclass('public.social_clans') IS NOT NULL AS social_clans, " +
          "to_regclass('public.social_clan_members') IS NOT NULL AS social_clan_members, " +
          "to_regclass('public.social_clan_requests') IS NOT NULL AS social_clan_requests, " +
          "to_regclass('public.chat_messages') IS NOT NULL AS chat_messages, " +
          "to_regclass('public.system_settings') IS NOT NULL AS system_settings, " +
          "to_regclass('public.game_admins') IS NOT NULL AS game_admins, " +
          "to_regclass('public.admin_audit_log') IS NOT NULL AS admin_audit_log, " +
          "to_regclass('public.gold_spend_receipts') IS NOT NULL AS gold_spend_receipts, " +
          "to_regclass('public.marches') IS NOT NULL AS marches, " +
          "to_regclass('public.game_battle_reports') IS NOT NULL AS game_battle_reports, " +
          "to_regclass('public.npc_settlements') IS NOT NULL AS npc_settlements, " +
          "to_regclass('public.npc_marches') IS NOT NULL AS npc_marches, " +
          "to_regclass('public.npc_player_marches') IS NOT NULL AS npc_player_marches, " +
          "to_regclass('public.npc_ai_world_state') IS NOT NULL AS npc_ai_world_state, " +
          "to_regclass('public.game_territories') IS NOT NULL AS game_territories, " +
          "EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='marches' AND column_name='request_id') AS marches_request_id, " +
          "EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='marches' AND column_name='origin_x') AS marches_route_columns, " +
          "EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='marches' AND column_name='sent_army') AS marches_sent_army, " +
          "to_regprocedure('rise_spend_gold(uuid,text,uuid,bigint,text)') IS NOT NULL AS gold_spend_function, " +
          "to_regclass('public.season_winners') IS NOT NULL AS season_winners, " +
          "to_regclass('public.account_achievements') IS NOT NULL AS account_achievements, " +
          "to_regprocedure('rise_finalize_season(uuid,uuid,integer,jsonb)') IS NOT NULL AS season_finalize_function, " +
          "EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='players' AND column_name='social_clan_id') AS players_social_clan_id, " +
          "EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='players' AND column_name='castle_skin_id') AS players_castle_skin_id, " +
          "EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='chat_messages' AND column_name='archived_at') AS chat_archive_columns"
        );
        const required = ["users","worlds","players","social_clans","social_clan_members","social_clan_requests","chat_messages","system_settings","game_admins","admin_audit_log","gold_spend_receipts","gold_spend_function","marches","game_battle_reports","npc_settlements","npc_marches","npc_player_marches","npc_ai_world_state","game_territories","marches_request_id","marches_route_columns","marches_sent_army","players_social_clan_id","players_castle_skin_id","chat_archive_columns","season_winners","account_achievements","season_finalize_function"];
        const missing = required.filter(key => schema[0]?.[key] !== true);
        return json({
          ok: missing.length === 0,
          database: "connected",
          schema: missing.length ? "incomplete" : "ready",
          missing,
          service: "rise-online-api"
        }, missing.length ? 503 : 200, cors);
      }
      if (url.pathname === "/api/auth/telegram" && request.method === "POST") {
        if (!env.DATABASE_URL || !env.BOT_TOKEN || !env.SESSION_SECRET) return json({ error: "server_not_configured" }, 503, cors);
        const body = await request.json();
        const result = await telegramLogin(body, env);
        return json(result, 200, cors);
      }
      if (url.pathname === "/api/worlds" && request.method === "GET") {
        if (!env.DATABASE_URL) return json({ error: "database_not_configured" }, 503, cors);
        const sql = neon(env.DATABASE_URL);
        const worlds = await sql.query("SELECT slug,name,status,season_number,season_ends_at FROM worlds WHERE status='active' ORDER BY created_at");
        return json({ worlds }, 200, cors);
      }
      if (url.pathname === "/api/me" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const sql = neon(env.DATABASE_URL);
        const players = await sql.query(
          "SELECT p.id::text,p.display_name,p.world_id::text,w.slug AS world_slug,w.name AS world_name,w.season_number,w.season_ends_at,wa.gold " +
          "FROM players p JOIN worlds w ON w.id=p.world_id LEFT JOIN wallets wa ON wa.player_id=p.id WHERE p.user_id=$1::uuid ORDER BY w.created_at",
          [user.id]
        );
        return json({ user, players }, 200, cors);
      }
      if (url.pathname === "/api/admin/overview" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const sql = neon(env.DATABASE_URL);
        const owner = String(user.telegram_id) === String(env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID);
        const admin = owner || (await sql.query("SELECT 1 FROM game_admins WHERE telegram_id=$1::bigint LIMIT 1",[user.telegram_id])).length > 0;
        if (!admin) return json({error:"admin_required"},403,cors);
        const players = await sql.query(
          "SELECT p.id::text AS player_id,p.display_name,u.telegram_id::text AS telegram_id,u.username,u.is_banned," +
          "COALESCE(wa.gold,0)::bigint AS gold,COALESCE(p.state->'resources','{}'::jsonb) AS resources," +
          "COALESCE(p.state->'leaderboard','{}'::jsonb) AS leaderboard,w.season_number,p.last_active_at " +
          "FROM players p JOIN users u ON u.id=p.user_id JOIN worlds w ON w.id=p.world_id " +
          "LEFT JOIN wallets wa ON wa.player_id=p.id WHERE w.slug='main' ORDER BY p.last_active_at DESC NULLS LAST LIMIT 100"
        );
        const audit = await sql.query(
          "SELECT a.action,a.actor_telegram_id::text AS actor,a.details,a.created_at,p.display_name " +
          "FROM admin_audit_log a LEFT JOIN players p ON p.id=a.target_player_id ORDER BY a.created_at DESC LIMIT 30"
        );
        return json({ok:true,owner,players,audit},200,cors);
      }
      if (url.pathname === "/api/admin/action" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const sql = neon(env.DATABASE_URL);
        const owner = String(user.telegram_id) === String(env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID);
        const admin = owner || (await sql.query("SELECT 1 FROM game_admins WHERE telegram_id=$1::bigint LIMIT 1",[user.telegram_id])).length > 0;
        if (!admin) return json({error:"admin_required"},403,cors);
        const body = await request.json().catch(()=>({}));
        const action = String(body.action || "");
        const actor = String(user.telegram_id);
        if (action === "grant_gold" || action === "grant_resource") {
          const targetId = String(body.playerId || "");
          const amount = Number(body.amount);
          const resource = String(body.resource || "");
          if (!/^(?:[0-9a-f-]{36}|\d{5,20})$/i.test(targetId) ||
              !Number.isSafeInteger(amount) || amount < 1 || amount > ADMIN_MAX_DELTA ||
              (action === "grant_resource" && !ADMIN_RESOURCES.has(resource))) {
            return json({error:"invalid_admin_grant"},400,cors);
          }
          const targets = await findAdminPlayer(sql,targetId);
          if (!targets.length) return json({error:"player_not_found"},404,cors);
          const target = targets[0];
          if (target.is_banned) return json({error:"player_is_banned"},409,cors);
          let changed;
          if (action === "grant_gold") {
            changed = await sql.query(
              "WITH updated AS (UPDATE wallets SET gold=gold+$2::bigint,updated_at=now() WHERE player_id=$1::uuid RETURNING gold) " +
              "INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id) " +
              "SELECT $1::uuid,$2::bigint,gold,'admin_adjustment',$3 FROM updated RETURNING balance_after",
              [target.player_id,amount,"web_admin:"+actor+":"+Date.now()]
            );
          } else {
            changed = await sql.query(
              "UPDATE players SET state=jsonb_set(COALESCE(state,'{}'::jsonb),'{resources}'," +
              "jsonb_set(COALESCE(state->'resources','{}'::jsonb),ARRAY[$2::text]," +
              "to_jsonb(COALESCE((state->'resources'->>$2)::bigint,0)+$3::bigint),true),true) " +
              "WHERE id=$1::uuid RETURNING state->'resources' AS resources",
              [target.player_id,resource,amount]
            );
          }
          if (!changed.length) return json({error:"admin_action_failed"},409,cors);
          await auditAdmin(sql,actor,action,target.player_id,{amount,resource:action==="grant_resource"?resource:"gold",player:target.display_name,source:"web_admin"});
          return json({ok:true,playerId:target.player_id,balance:action==="grant_gold"?changed[0].balance_after:changed[0].resources?.[resource]},200,cors);
        }
        if (action === "ban_player" || action === "unban_player") {
          const targetId = String(body.playerId || "");
          if (!/^(?:[0-9a-f-]{36}|\d{5,20})$/i.test(targetId)) return json({error:"invalid_player_id"},400,cors);
          const targets = await findAdminPlayer(sql,targetId);
          if (!targets.length) return json({error:"player_not_found"},404,cors);
          const target = targets[0];
          if (String(target.telegram_id) === String(env.OWNER_TELEGRAM_ID || OWNER_TELEGRAM_ID)) return json({error:"owner_protected"},403,cors);
          await sql.query("UPDATE users SET is_banned=$2 WHERE id=$1::uuid",[target.user_id,action==="ban_player"]);
          await auditAdmin(sql,actor,action,target.player_id,{telegram_id:target.telegram_id,source:"web_admin"});
          return json({ok:true,playerId:target.player_id,banned:action==="ban_player"},200,cors);
        }
        if (action === "add_admin" || action === "remove_admin") {
          if (!owner) return json({error:"owner_only"},403,cors);
          const targetTelegramId = String(body.telegramId || "");
          if (!/^\d{5,20}$/.test(targetTelegramId) || targetTelegramId === actor) return json({error:"invalid_admin_id"},400,cors);
          if (action === "add_admin") {
            await sql.query("INSERT INTO game_admins(telegram_id,added_by) VALUES($1::bigint,$2::bigint) ON CONFLICT(telegram_id) DO NOTHING",[targetTelegramId,actor]);
          } else {
            await sql.query("DELETE FROM game_admins WHERE telegram_id=$1::bigint",[targetTelegramId]);
          }
          await auditAdmin(sql,actor,action,null,{telegram_id:targetTelegramId,source:"web_admin"});
          return json({ok:true,telegramId:targetTelegramId},200,cors);
        }
        return json({error:"unknown_admin_action"},400,cors);
      }
      if (url.pathname === "/api/game/state/sync" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const body=await request.json().catch(()=>({}));
        const world=typeof body.world==="string"&&/^[a-z0-9-]{1,32}$/.test(body.world)?body.world:"main";
        const expected=Number(body.expectedStateVersion);
        if(!Number.isSafeInteger(expected)||expected<1)return json({error:"invalid_state_version"},400,cors);
        const sql=neon(env.DATABASE_URL);
        await sql.query("SELECT rise_settle_resources($1::uuid,$2::text)",[user.id,world]);
        const rows=await sql.query(
          "SELECT p.id::text AS player_id,p.state FROM players p JOIN worlds w ON w.id=p.world_id "+
          "WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' LIMIT 1",
          [user.id,world]
        );
        if(!rows.length)return json({error:"player_not_found_in_world"},404,cors);
        const current=rows[0].state||{};
        if(Number(current.stateVersion)!==expected)return json({error:"state_version_conflict",stateVersion:Number(current.stateVersion)||0},409,cors);
        let next;
        try{
          next=cleanLegacyPlayerState({...body.state,resources:current.resources||{}},{
            ...current,
            troops:current.troops||current.leaderboard?.troops||{},
            cmd:current.cmd||{},
            wounded:current.wounded||{},
            healing:current.healing||[]
          },false);
        }catch(error){return json({error:error.message||"invalid_player_state"},400,cors);}
        // Resource balances, mine levels, timed queues and castle position are server-owned.
        // Castle coordinates may only change through /api/game/profile/castle-position.
        next.homePos=current.homePos;
        next.resources=current.resources||{};
        next.buildings=current.buildings||next.buildings;
        next.upgrades=current.upgrades||[];
        next.training=current.training||{};
        next.lastTickAt=current.lastTickAt||new Date().toISOString();
        next.troops=current.troops||current.leaderboard?.troops||{};
        next.cmd=current.cmd||next.cmd;
        next.wounded=current.wounded||{};
        next.healing=current.healing||[];
        next.leaderboard=current.leaderboard||next.leaderboard;
        next.pvpPendingDelta=current.pvpPendingDelta||{};
        next.stateVersion=expected+1;
        const saved=await sql.query(
          "UPDATE players SET state=$2::jsonb,last_active_at=now() WHERE id=$1::uuid AND state=$3::jsonb RETURNING state->>'stateVersion' AS state_version",
          [rows[0].player_id,JSON.stringify(next),JSON.stringify(current)]
        );
        if(!saved.length)return json({error:"state_version_conflict",stateVersion:expected},409,cors);
        return json({ok:true,stateVersion:Number(saved[0].state_version)||expected+1,resources:next.resources,state:next},200,cors);
      }
      if (url.pathname === "/api/game/state/import" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const body=await request.json().catch(()=>({}));
        const world=typeof body.world==="string"&&/^[a-z0-9-]{1,32}$/.test(body.world)?body.world:"main";
        const sql=neon(env.DATABASE_URL);
        const rows=await sql.query(
          "SELECT p.id::text AS player_id,p.state FROM players p JOIN worlds w ON w.id=p.world_id "+
          "WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' LIMIT 1",
          [user.id,world]
        );
        if(!rows.length)return json({error:"player_not_found_in_world"},404,cors);
        const current=rows[0].state||{};
        if(Number(current.stateVersion)>0)return json({ok:true,imported:false,state:current,stateVersion:Number(current.stateVersion)},200,cors);
        if(!hasPersistentPlayerProgress(body.state,false)&&!hasPersistentPlayerProgress(current,true))
          return json({ok:true,imported:false,deferred:true,state:current,stateVersion:0},200,cors);
        let imported;
        try{imported=cleanLegacyPlayerState(body.state,current); imported.lastTickAt=new Date().toISOString();}
        catch(error){return json({error:error.message||"invalid_player_state"},400,cors);}
        const saved=await sql.query(
          "UPDATE players SET state=(COALESCE(state,'{}'::jsonb)||$2::jsonb)||jsonb_build_object('pvpPendingDelta',COALESCE(state->'pvpPendingDelta','{}'::jsonb)),last_active_at=now() "+
          "WHERE id=$1::uuid AND COALESCE(NULLIF(state->>'stateVersion','')::int,0)=0 AND state=$3::jsonb RETURNING state",
          [rows[0].player_id,JSON.stringify(imported),JSON.stringify(current)]
        );
        if(!saved.length){
          const latest=await sql.query("SELECT state FROM players WHERE id=$1::uuid",[rows[0].player_id]);
          return json({ok:true,imported:false,state:latest[0]?.state||current,stateVersion:Number(latest[0]?.state?.stateVersion)||0},200,cors);
        }
        return json({ok:true,imported:true,state:saved[0].state,stateVersion:1},200,cors);
      }
      if (url.pathname === "/api/game/snapshot" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const world = url.searchParams.get("world") || "main";
        const sql = neon(env.DATABASE_URL);
        await sql.query("SELECT rise_settle_resources($1::uuid,$2::text)",[user.id,world]);
        const rows = await sql.query(
          "SELECT p.id::text AS player_id,p.display_name,p.state,wa.gold,w.slug AS world,w.season_number,w.season_started_at,w.season_ends_at " +
          "FROM players p JOIN worlds w ON w.id=p.world_id LEFT JOIN wallets wa ON wa.player_id=p.id " +
          "WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' LIMIT 1",
          [user.id, world]
        );
        if (!rows.length) return json({ error: "player_not_found_in_world" }, 404, cors);
        // Advertise authority only from this Worker version; clients keep legacy mining until this flag is present.
        return json({ snapshot: rows[0], serverTime: new Date().toISOString(), resourceAuthority: true }, 200, cors);
      }


      if (url.pathname === "/api/game/battle-reports" && request.method === "GET") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const limit=Math.max(1,Math.min(50,Number(url.searchParams.get("limit"))||20));
        const sql=neon(env.DATABASE_URL);
        const rows=await sql.query(
          "SELECT r.id::text,r.outcome,r.attacker_sent,r.attacker_losses,r.defender_losses,r.loot,r.details,r.created_at,"+
          "r.attacker_player_id::text,r.defender_player_id::text,r.target_npc_id,"+
          "COALESCE(a.display_name,r.details->>'attackerName') AS attacker_name,COALESCE(d.display_name,n.name,r.details->>'targetName') AS defender_name "+
          "FROM game_battle_reports r "+
          "LEFT JOIN players a ON a.id=r.attacker_player_id "+
          "LEFT JOIN players d ON d.id=r.defender_player_id "+
          "LEFT JOIN npc_settlements n ON n.world_id=r.world_id AND n.id=r.target_npc_id "+
          "WHERE r.world_id=(SELECT p.world_id FROM players p JOIN worlds w ON w.id=p.world_id "+
          "WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1) "+
          "AND (r.attacker_player_id=(SELECT id FROM players WHERE user_id=$1::uuid AND world_id=r.world_id) "+
          "OR r.defender_player_id=(SELECT id FROM players WHERE user_id=$1::uuid AND world_id=r.world_id)) "+
          "ORDER BY r.created_at DESC LIMIT $2",
          [user.id,limit]
        );
        return json({reports:rows,serverTime:new Date().toISOString()},200,cors);
      }
      if (url.pathname === "/api/game/battle-reports/claim" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL);
        // Backfilled claims protect reports that existed before this endpoint was deployed.
        // INSERT ... ON CONFLICT makes simultaneous requests and multiple devices safe.
        const claimed=await sql.query(
          "WITH claimed AS (INSERT INTO game_battle_report_claims(report_id,player_id) "+
          "SELECT r.id,p.id FROM game_battle_reports r "+
          "JOIN players p ON p.id=r.attacker_player_id AND p.world_id=r.world_id "+
          "JOIN worlds w ON w.id=p.world_id "+
          "WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' "+
          "AND r.created_at>=now()-interval '3 days' "+
          "AND r.loot IS NOT NULL AND r.loot<>'{}'::jsonb "+
          "ON CONFLICT(report_id) DO NOTHING RETURNING report_id) "+
          "SELECT c.report_id::text,r.loot FROM claimed c JOIN game_battle_reports r ON r.id=c.report_id",
          [user.id]
        );
        const loot={food:0,wood:0,stone:0,iron:0};
        // Loot is credited server-side, atomically, in the battle statement itself. Returning it here as well
        // made every NPC win pay twice (server credit + client claim). Claims are now bookkeeping only.
        return json({loot,claimedReportIds:claimed.map(row=>row.report_id),claimedCount:claimed.length,serverTime:new Date().toISOString()},200,cors);
      }
      if (url.pathname === "/api/game/marches" && request.method === "GET") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        // opportunistic tick: arrivals resolve within seconds instead of waiting for the next cron minute
        if(ctx&&Date.now()-lastTickAt>15000)ctx.waitUntil(runEngineTick(env).catch(error=>console.error("engine_tick_failed",error?.message||error)));
        const sql=neon(env.DATABASE_URL);
        const rows=await sql.query(
          "SELECT m.id::text,m.attacker_player_id::text,m.target_player_id::text,m.target_npc_id,m.army,m.status,"+
          "m.launched_at,m.arrives_at,m.origin_x,m.origin_y,m.target_x,m.target_y,m.route,m.result,m.sent_army,m.command_id,"+
          "a.display_name AS attacker_name,COALESCE(d.display_name,n.name) AS defender_name,EXTRACT(EPOCH FROM (m.arrives_at-now()))::int AS seconds_left "+
          "FROM marches m JOIN players a ON a.id=m.attacker_player_id LEFT JOIN players d ON d.id=m.target_player_id LEFT JOIN npc_settlements n ON n.world_id=m.world_id AND n.id=m.target_npc_id "+
          "WHERE m.world_id=(SELECT world_id FROM players WHERE user_id=$1::uuid AND world_id=(SELECT id FROM worlds WHERE slug='main' AND status='active') LIMIT 1) "+
          "AND (m.attacker_player_id=(SELECT id FROM players WHERE user_id=$1::uuid AND world_id=m.world_id) OR m.target_player_id=(SELECT id FROM players WHERE user_id=$1::uuid AND world_id=m.world_id)) "+
          "AND m.status IN ('traveling','returning') ORDER BY m.arrives_at",
          [user.id]
        );
        const npcRows=await sql.query(
          "SELECT m.id::text,NULL::text AS attacker_player_id,m.target_player_id::text,m.npc_id AS target_npc_id,m.army,'traveling' AS status,"+
          "m.launched_at,m.arrives_at,n.x AS origin_x,n.y AS origin_y,"+
          "(p.state->'homePos'->>'x')::double precision AS target_x,(p.state->'homePos'->>'y')::double precision AS target_y,"+
          "jsonb_build_array(jsonb_build_object('x',n.x,'y',n.y),jsonb_build_object('x',(p.state->'homePos'->>'x')::double precision,'y',(p.state->'homePos'->>'y')::double precision)) AS route,"+
          "m.army AS sent_army,n.name AS attacker_name,p.display_name AS defender_name,"+
          "EXTRACT(EPOCH FROM (m.arrives_at-now()))::int AS seconds_left "+
          "FROM npc_player_marches m JOIN npc_settlements n ON n.world_id=m.world_id AND n.id=m.npc_id "+
          "JOIN players p ON p.id=m.target_player_id WHERE p.user_id=$1::uuid AND m.status='traveling' ORDER BY m.arrives_at",
          [user.id]
        );
        return json({marches:[...rows,...npcRows],serverTime:new Date().toISOString()},200,cors);
      }
      if (url.pathname === "/api/game/marches" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const body=await request.json().catch(()=>({}));
        const targetId=String(body.targetPlayerId||""),requestId=String(body.requestId||""),commandId=String(body.commandId||"");
        if(commandId&&!CMD[commandId])return json({error:"invalid_commander"},400,cors);
        if(!/^[0-9a-f-]{36}$/i.test(targetId)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
          return json({error:"invalid_march_request"},400,cors);
        let sent;
        try{sent=cleanArmy(body.troops,{allowSpy:false});}catch(error){return json({error:error.message},400,cors);}
        if(!armyCount(sent))return json({error:"empty_attack"},400,cors);
        const sql=neon(env.DATABASE_URL);
        const meRows=await sql.query(
          "SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.state,p.social_clan_id::text AS clan_id,p.display_name "+
          "FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",[user.id]);
        if(!meRows.length)return json({error:"player_not_found_in_world"},404,cors);
        const me=meRows[0];
        const oldMarch=await sql.query("SELECT id::text,status,arrives_at FROM marches WHERE attacker_player_id=$1::uuid AND request_id=$2::uuid LIMIT 1",[me.player_id,requestId]);
        if(oldMarch.length)return json({ok:true,march:oldMarch[0],duplicate:true},200,cors);
        const maxArmy=playerArmyLimit(me.state,commandId);
        if(armyCount(sent)>maxArmy)return json({error:"army_capacity_exceeded",capacity:maxArmy},409,cors);
        if(commandId) {
          if(!(me.state?.cmd?.unlocked||[]).includes(commandId))return json({error:"commander_not_unlocked"},403,cors);
          const busy=await sql.query("SELECT 1 FROM marches WHERE attacker_player_id=$1::uuid AND command_id=$2 AND status IN ('traveling','returning') LIMIT 1",[me.player_id,commandId]);
          if(busy.length)return json({error:"commander_busy"},409,cors);
        }
        const targetRows=await sql.query(
          "SELECT p.id::text AS player_id,p.state,p.social_clan_id::text AS clan_id,p.display_name,u.telegram_id::text AS telegram_id "+
          "FROM players p JOIN users u ON u.id=p.user_id WHERE p.id=$1::uuid AND p.world_id=$2::uuid LIMIT 1",[targetId,me.world_id]);
        if(!targetRows.length)return json({error:"target_not_found"},404,cors);
        const target=targetRows[0];
        if(targetId===me.player_id)return json({error:"cannot_attack_self"},400,cors);
        if(me.clan_id&&target.clan_id&&me.clan_id===target.clan_id)return json({error:"cannot_attack_ally"},403,cors);
        const ownState=me.state||{},targetState=target.state||{};
        const available=effectiveArmy(ownState);
        for(const [kind,count] of Object.entries(sent))if(count>(available[kind]||0))
          return json({error:"not_enough_troops",troop:kind,available:available[kind]||0},409,cors);
        const origin=validWorldPosition(ownState.homePos||body.origin),destination=validWorldPosition(targetState.homePos||body.destination);
        if(!origin||!destination)return json({error:"castle_position_unavailable"},409,cors);
        const active=await sql.query("SELECT count(*)::int AS n FROM marches WHERE attacker_player_id=$1::uuid AND status IN ('traveling','returning')",[me.player_id]);
        if(Number(active[0]?.n||0)>=playerMarchLimit(me.state))return json({error:"march_limit_reached"},409,cors);
        const after={...available};for(const [kind,count] of Object.entries(sent))after[kind]=Math.max(0,(after[kind]||0)-count);
        const next=dispatchArmyState(ownState,sent);
        const commanderSpeed=commandId?(cmdFx(me.state,commandId).speed||0):0;
        const seconds=marchDurationSeconds(origin,destination,{speed:.12*(1+commanderSpeed),minSeconds:45});
        const rows=await sql.query(
          "WITH changed AS (UPDATE players SET state=$2::jsonb,last_active_at=now() WHERE id=$1::uuid AND state=$3::jsonb RETURNING world_id), "+
          "created AS (INSERT INTO marches(world_id,attacker_player_id,target_player_id,army,status,launched_at,arrives_at,"+
          "origin_x,origin_y,target_x,target_y,return_to_x,return_to_y,route,request_id,command_id,sent_army) "+
          "SELECT world_id,$1::uuid,$4::uuid,$5::jsonb,'traveling',now(),now()+($6::int*interval '1 second'),"+
          "$7::float8,$8::float8,$9::float8,$10::float8,$7::float8,$8::float8,$11::jsonb,$12::uuid,NULLIF($13,'')::text,$5::jsonb FROM changed RETURNING id::text,arrives_at,status,army) "+
          "SELECT * FROM created",
          [me.player_id,JSON.stringify(next),JSON.stringify(ownState),targetId,JSON.stringify(sent),seconds,
           origin.x,origin.y,destination.x,destination.y,JSON.stringify([origin,destination]),requestId,commandId]);
        if(!rows.length)return json({error:"march_conflict_retry"},409,cors);
        try{if(env.BOT_TOKEN&&target.telegram_id)await telegramApi("sendMessage",env,{chat_id:target.telegram_id,
          text:"🚩 هشدار لشکرکشی به قلعه شما در RISE\n\n👤 مهاجم: "+(me.display_name||"فرمانروا")+
          "\n👥 تعداد نیروها: "+armyCount(sent)+"\n⏱ زمان تقریبی رسیدن: "+seconds+" ثانیه\n\nبرای دیدن وضعیت، بازی را از ربات باز کنید."});}
        catch(error){console.error("march_notice_failed",error?.message||error);}
        return json({ok:true,march:{...rows[0],target_player_id:targetId,army:sent,origin,destination,seconds_left:seconds}},201,cors);
      }
      const recallMatch=url.pathname.match(/^\/api\/game\/marches\/([0-9a-f-]{36})\/recall$/i);
      if(recallMatch&&request.method==="POST"){
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL),id=recallMatch[1];
        const rows=await sql.query(
          "UPDATE marches m SET status='returning',arrives_at=now()+(GREATEST(5,LEAST(86400,ceil(LEAST(EXTRACT(EPOCH FROM (now()-m.launched_at)),sqrt(power(m.target_x-m.origin_x,2)+power(m.target_y-m.origin_y,2))/.12))))::int*interval '1 second'),"+
          "updated_at=now() FROM players p JOIN worlds w ON w.id=p.world_id "+
          "WHERE m.id=$1::uuid AND m.attacker_player_id=p.id AND p.user_id=$2::uuid AND w.slug='main' AND m.status='traveling' "+
          "AND m.arrives_at>now() AND (m.locked_until IS NULL OR m.locked_until<now()) "+
          "RETURNING m.id::text,m.status,m.arrives_at,m.army,EXTRACT(EPOCH FROM (m.arrives_at-now()))::int AS seconds_left",
          [id,user.id]);
        if(!rows.length)return json({error:"march_not_recallable"},409,cors);
        return json({ok:true,march:rows[0]},200,cors);
      }

      if (url.pathname === "/api/game/pvp/attack" && request.method === "POST") {
        // Legacy instant attack: bypasses march travel time, walls, wounds and reports. Use POST /api/game/marches.
        return json({error:"endpoint_retired_use_marches"},410,cors);
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const body = await request.json().catch(()=>({}));
        const targetId = String(body.targetPlayerId || "");
        const requestId = String(body.requestId || "");
        if (!/^[0-9a-f-]{36}$/i.test(targetId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
          return json({error:"invalid_attack_request"},400,cors);
        const allowedPower = {swordsman:12,spearman:10,archer:14,axeman:16,guard:20,cavalry:28,camel:34,knight:44,royal:60,ram:70,ballista:82,catapult:105};
        const sent = {};
        let sentCount = 0, attackPower = 0;
        if (!body.troops || typeof body.troops !== "object" || Array.isArray(body.troops)) return json({error:"invalid_troops"},400,cors);
        for (const [kind,raw] of Object.entries(body.troops)) {
          const n = Number(raw);
          if (!(kind in allowedPower) || !Number.isSafeInteger(n) || n < 0 || n > 1000000) return json({error:"invalid_troop_selection"},400,cors);
          if (n) { sent[kind]=n; sentCount+=n; attackPower+=n*allowedPower[kind]; }
        }
        if (!sentCount || sentCount>1000000) return json({error:"empty_attack"},400,cors);
        const sql = neon(env.DATABASE_URL);
        const meRows = await sql.query(
          "SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.social_clan_id::text AS clan_id,p.display_name AS attacker_name,p.state " +
          "FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",
          [user.id]
        );
        if (!meRows.length) return json({error:"player_not_found_in_world"},404,cors);
        const me = meRows[0];
        if (targetId === me.player_id) return json({error:"cannot_attack_self"},400,cors);
        const enemyRows = await sql.query(
          "SELECT p.id::text AS player_id,p.display_name,p.social_clan_id::text AS clan_id,p.state,u.telegram_id::text AS telegram_id " +
          "FROM players p JOIN users u ON u.id=p.user_id WHERE p.id=$1::uuid AND p.world_id=$2::uuid LIMIT 1",
          [targetId,me.world_id]
        );
        if (!enemyRows.length) return json({error:"target_not_found"},404,cors);
        const enemy = enemyRows[0];
        if (me.clan_id && enemy.clan_id && me.clan_id === enemy.clan_id) return json({error:"cannot_attack_ally"},403,cors);
        const readArmy = state => {
          const raw = state?.leaderboard?.troops || state?.troops || {};
          const out = {};
          for (const kind of Object.keys(allowedPower)) {
            const n = Number(raw[kind] || 0);
            if (!Number.isSafeInteger(n) || n < 0) throw new Error("invalid_saved_troops");
            out[kind] = n;
          }
          const spies = Number(raw.spy || 0);
          if (!Number.isSafeInteger(spies) || spies < 0) throw new Error("invalid_saved_troops");
          out.spy = spies;
          return out;
        };
        const applyPending = (army,state) => {
          for (const [kind,delta] of Object.entries(state?.pvpPendingDelta || {})) if (kind in allowedPower)
            army[kind]=Math.max(0,(army[kind]||0)+Number(delta||0));
          return army;
        };
        const attackerBefore = applyPending(readArmy(me.state),me.state), defenderBefore = applyPending(readArmy(enemy.state),enemy.state);
        for (const [kind,n] of Object.entries(sent)) if (n > (attackerBefore[kind] || 0)) return json({error:"not_enough_troops",troop:kind,available:attackerBefore[kind]||0},409,cors);
        const defenderPower = Object.entries(defenderBefore).reduce((sum,[kind,n])=>sum+n*(allowedPower[kind]||0),0);
        const win = attackPower > defenderPower * 1.02;
        const ratio = attackPower / Math.max(1,defenderPower);
        const attackerLossRate = win ? Math.min(0.6,0.03+0.5*Math.pow(Math.min(1,defenderPower/Math.max(1,attackPower)),1.5))
          : Math.min(0.9,0.45+0.5*(1-Math.min(1,ratio)));
        const defenderLossRate = win ? 1 : Math.min(0.6,0.6*ratio);
        const lossesFor = (army,rate) => Object.fromEntries(Object.entries(army).filter(([k])=>k!=="spy").map(([k,n])=>[k,Math.min(n,Math.max(0,Math.floor(n*rate+0.5)))]).filter(([,n])=>n>0));
        const attackerLosses = lossesFor(sent,attackerLossRate);
        const defenderLosses = lossesFor(defenderBefore,defenderLossRate);
        const attackerSurvivors = {...sent};
        for (const [k,n] of Object.entries(attackerLosses)) attackerSurvivors[k]=Math.max(0,(attackerSurvivors[k]||0)-n);
        const attackerAfter = {...attackerBefore};
        for (const [k,n] of Object.entries(sent)) attackerAfter[k]=Math.max(0,(attackerAfter[k]||0)-n+(attackerSurvivors[k]||0));
        const defenderAfter = {...defenderBefore};
        for (const [k,n] of Object.entries(defenderLosses)) defenderAfter[k]=Math.max(0,(defenderAfter[k]||0)-n);
        const powerOf = army => Object.entries(army).reduce((sum,[kind,n])=>sum+n*(allowedPower[kind]||0),0);
        const delta = {...(enemy.state?.pvpPendingDelta || {})};
        for (const kind of Object.keys(defenderAfter)) {
          const change=(Number(defenderAfter[kind])||0)-(Number(defenderBefore[kind])||0);
          const total=(Number(delta[kind])||0)+change;
          if(total)delta[kind]=total;else delete delta[kind];
        }
        const defenderLossCount=Object.values(defenderLosses).reduce((a,b)=>a+b,0);
        const updated = await sql.query(
          "WITH participants AS MATERIALIZED (SELECT id,state FROM players WHERE id IN ($1::uuid,$2::uuid) AND world_id=$3::uuid FOR UPDATE), " +
          "pair AS MATERIALIZED (SELECT a.state AS astate,d.state AS dstate FROM participants a CROSS JOIN participants d " +
          "WHERE a.id=$1::uuid AND d.id=$2::uuid " +
          "AND COALESCE(a.state->'leaderboard'->'troops',a.state->'troops','{}'::jsonb)=$11::jsonb " +
          "AND COALESCE(d.state->'leaderboard'->'troops',d.state->'troops','{}'::jsonb)=$12::jsonb " +
          "AND COALESCE(a.state->'pvpPendingDelta','{}'::jsonb)=$13::jsonb AND COALESCE(d.state->'pvpPendingDelta','{}'::jsonb)=$14::jsonb " +
          "AND NOT (COALESCE(a.state->'pvpRecentRequests','[]'::jsonb) @> jsonb_build_array($9::text))), " +
          "changed AS (UPDATE players p SET state=CASE WHEN p.id=$1::uuid THEN " +
          "jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(COALESCE(p.state,'{}'::jsonb),'{leaderboard}',COALESCE(p.state->'leaderboard','{}'::jsonb),true),'{leaderboard,troops}',$4::jsonb,true),'{leaderboard,power}',to_jsonb($5::bigint),true),'{pvpRecentRequests}',(COALESCE(p.state->'pvpRecentRequests','[]'::jsonb)||jsonb_build_array($9::text)),true),'{pvpPendingDelta}','{}'::jsonb,true),'{leaderboard,kills}',to_jsonb(COALESCE((p.state->'leaderboard'->>'kills')::bigint,0)+$10::bigint),true) " +
          "ELSE jsonb_set(jsonb_set(jsonb_set(jsonb_set(COALESCE(p.state,'{}'::jsonb),'{leaderboard}',COALESCE(p.state->'leaderboard','{}'::jsonb),true),'{leaderboard,troops}',$6::jsonb,true),'{leaderboard,power}',to_jsonb($7::bigint),true),'{pvpPendingDelta}',$8::jsonb,true) END " +
          "FROM pair WHERE p.id IN ($1::uuid,$2::uuid) RETURNING p.id::text AS player_id) SELECT player_id FROM changed",
          [me.player_id,targetId,me.world_id,JSON.stringify(attackerAfter),powerOf(attackerAfter),JSON.stringify(defenderAfter),powerOf(defenderAfter),JSON.stringify(delta),requestId,defenderLossCount,JSON.stringify(me.state?.leaderboard?.troops||me.state?.troops||{}),JSON.stringify(enemy.state?.leaderboard?.troops||enemy.state?.troops||{}),JSON.stringify(me.state?.pvpPendingDelta||{}),JSON.stringify(enemy.state?.pvpPendingDelta||{})]
        );
        if (updated.length !== 2) return json({error:"attack_conflict_or_duplicate"},409,cors);
        try {
          if (env.BOT_TOKEN && enemy.telegram_id) {
            const sentCountText = Object.values(sent).reduce((a,b)=>a+b,0).toLocaleString('en-US');
            const lostCountText = defenderLossCount.toLocaleString('en-US');
            await telegramApi('sendMessage',env,{chat_id:enemy.telegram_id,
              text:'⚔️ هشدار حمله به قلعه شما در RISE\n\n👤 مهاجم: '+(me.attacker_name||'فرمانروا')+'\n👥 تعداد مهاجمان: '+sentCountText+'\n🛡 نتیجه: '+(win?'دفاع شما شکست خورد':'دفاع شما موفق شد')+'\n☠️ تلفات نیروهای شما: '+lostCountText+'\n\nبرای مشاهده گزارش کامل، بازی RISE را از ربات باز کنید.'});
          }
        } catch (notifyError) { console.error('pvp_telegram_notification_failed',notifyError?.message||notifyError); }
        return json({ok:true,win,attackerPower:attackPower,defenderPower,attackerLosses,attackerSurvivors,defenderLosses,
          defenderName:enemy.display_name||"فرمانروا",defenderRemaining:Object.values(defenderAfter).reduce((a,b)=>a+b,0),kills:win?defenderLossCount:0},200,cors);
      }
      if (url.pathname === "/api/game/profile/castle-position" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const body = await request.json().catch(()=>({}));
        const x = Number(body.x), y = Number(body.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 3 || y < 3 || x > 797 || y > 557 ||
            Math.abs((x % 1) - 0.5) > 0.001 || Math.abs((y % 1) - 0.5) > 0.001) {
          return json({error:"invalid_castle_position"},400,cors);
        }
        const sql = neon(env.DATABASE_URL);
        const rows = await sql.query(
          "WITH world_lock AS MATERIALIZED (SELECT pg_advisory_xact_lock(hashtext(w.id::text)) FROM worlds w " +
          "WHERE w.slug='main' AND w.status='active'), " +
          "me AS MATERIALIZED (SELECT p.id,p.world_id FROM players p JOIN worlds w ON w.id=p.world_id CROSS JOIN world_lock " +
          "WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' FOR UPDATE), " +
          "changed AS (UPDATE players p SET state=jsonb_set(COALESCE(p.state,'{}'::jsonb),'{homePos}'," +
          "jsonb_build_object('x',$2::double precision,'y',$3::double precision),true),last_active_at=now() " +
          "FROM me WHERE p.id=me.id AND NOT EXISTS (SELECT 1 FROM players other JOIN me m ON other.world_id=m.world_id " +
          "WHERE other.id<>m.id AND other.state ? 'homePos' " +
          "AND sqrt(power(((other.state->'homePos'->>'x')::double precision)-$2::double precision,2)+" +
          "power(((other.state->'homePos'->>'y')::double precision)-$3::double precision,2))<8) " +
          "RETURNING p.state->'homePos' AS position) SELECT position FROM changed",
          [user.id,x,y]
        );
        if (!rows.length) return json({error:"castle_location_occupied"},409,cors);
        return json({ok:true,position:rows[0].position},200,cors);
      }
      if (url.pathname === "/api/game/profile/castle-skin" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const body = await request.json().catch(()=>({}));
        const allowedSkins = new Set(["castle-dragon","castle-ice","castle-gold","castle-phoenix","castle-shadow","castle-lion","castle-storm","castle-royal"]);
        const skin = String(body.castleSkinId || "");
        if (!allowedSkins.has(skin)) return json({error:"invalid_castle_skin"},400,cors);
        const sql = neon(env.DATABASE_URL);
        const rows = await sql.query(
          "UPDATE players p SET castle_skin_id=$2,last_active_at=now() FROM worlds w " +
          "WHERE p.world_id=w.id AND p.user_id=$1::uuid AND w.slug='main' AND w.status='active' " +
          "RETURNING p.castle_skin_id",
          [user.id,skin]
        );
        if (!rows.length) return json({error:"player_not_found_in_world"},404,cors);
        return json({ok:true,castleSkinId:rows[0].castle_skin_id},200,cors);
      }
      if (url.pathname === "/api/game/leaderboard/sync" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const body = await request.json().catch(() => ({}));
        const allowedPower = { swordsman:12, spearman:10, archer:14, axeman:16, guard:20, cavalry:28, camel:34, knight:44, royal:60, ram:70, ballista:82, catapult:105, spy:0 };
        if (!body.troops || typeof body.troops !== "object" || Array.isArray(body.troops)) return json({error:"invalid_troops"},400,cors);
        const troops = {};
        let total = 0, power = 0;
        for (const [kind,countRaw] of Object.entries(body.troops)) {
          if (!(kind in allowedPower)) return json({error:"invalid_troop_type"},400,cors);
          const count = Number(countRaw);
          if (!Number.isSafeInteger(count) || count < 0 || count > 10000000) return json({error:"invalid_troop_count"},400,cors);
          troops[kind] = count;
          total += count;
          power += count * allowedPower[kind];
          if (!Number.isSafeInteger(total) || !Number.isSafeInteger(power)) return json({error:"troop_totals_too_large"},400,cors);
        }
        if (total > 10000000) return json({error:"troop_totals_too_large"},400,cors);
        const kills = Number(body.kills);
        const level = Number(body.level);
        if (!Number.isSafeInteger(kills) || kills < 0 || kills > 1000000000) return json({error:"invalid_kills"},400,cors);
        if (!Number.isSafeInteger(level) || level < 1 || level > 30) return json({error:"invalid_keep_level"},400,cors);
        const sql = neon(env.DATABASE_URL);
        const pendingRows = await sql.query(
          "SELECT p.state->'pvpPendingDelta' AS delta,p.state->'cmd' AS cmd,p.state AS state FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' LIMIT 1",
          [user.id,typeof body.world==="string" && /^[a-z0-9-]{1,32}$/.test(body.world)?body.world:"main"]
        );
        const pending = pendingRows[0]?.delta || {};
        let commanders,hospital=null;
        const serverKeep=Number((pendingRows[0]?.state?.buildings||[]).find(b=>b.type==="keep")?.level)||1;
        try{
          commanders=cleanCommanderState(body.commanders,serverKeep,pendingRows[0]?.cmd||{},false);
          if(body.hospital&&typeof body.hospital==="object")hospital=cleanHospitalState(body.hospital,pendingRows[0]?.state||{});
        }catch(error){return json({error:error.message},400,cors);}
        for (const [kind,deltaRaw] of Object.entries(pending)) if (kind in allowedPower) troops[kind]=Math.max(0,(troops[kind]||0)+Number(deltaRaw||0));
        power = Object.entries(troops).reduce((sum,[kind,count])=>sum+count*allowedPower[kind],0);
        const rows = await sql.query(
          "UPDATE players p SET state=jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(COALESCE(p.state,'{}'::jsonb),'{cmd}',$8::jsonb,true),"+
          "'{wounded}',CASE WHEN $9::jsonb IS NULL THEN COALESCE(p.state->'wounded','{}'::jsonb) ELSE $9::jsonb END,true),"+
          "'{healing}',CASE WHEN $10::jsonb IS NULL THEN COALESCE(p.state->'healing','[]'::jsonb) ELSE $10::jsonb END,true),'{leaderboard}', " +
          "jsonb_build_object('power',$3::bigint,'kills',GREATEST(COALESCE((p.state->'leaderboard'->>'kills')::bigint,0),$4::bigint),'troops',$5::jsonb,'level',$6::int),true),'{pvpPendingDelta}','{}'::jsonb,true),last_active_at=now() " +
          "FROM worlds w WHERE p.world_id=w.id AND p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' AND COALESCE(p.state->'pvpPendingDelta','{}'::jsonb)=$7::jsonb " +
          "RETURNING p.state->'leaderboard' AS leaderboard",
          [user.id,typeof body.world==="string" && /^[a-z0-9-]{1,32}$/.test(body.world)?body.world:"main",power,kills,JSON.stringify(troops),level,JSON.stringify(pending),JSON.stringify(commanders),hospital?JSON.stringify(hospital.wounded):null,hospital?JSON.stringify(hospital.healing):null]
        );
        if (!rows.length) return json({error:"pvp_sync_conflict"},409,cors);
        return json({ok:true,leaderboard:rows[0].leaderboard},200,cors);
      }
      if (url.pathname === "/api/game/npc/settlements" && request.method === "GET") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL);
        const worlds=await sql.query("SELECT p.world_id::text FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",[user.id]);
        if(!worlds.length)return json({error:"player_not_found_in_world"},404,cors);
        const rows=await sql.query("SELECT n.id,n.faction_id,n.name,n.x,n.y,n.level,n.wall,n.garrison,n.loot,n.owner_player_id::text,n.ai_state,n.protected_until::text,p.display_name AS owner_display_name FROM npc_settlements n LEFT JOIN players p ON p.id=n.owner_player_id WHERE n.world_id=$1::uuid ORDER BY n.id",[worlds[0].world_id]);
        const territories=await sql.query("SELECT territory_key,title,owner_player_id::text,bonus,captured_at FROM game_territories WHERE world_id=$1::uuid ORDER BY territory_key",[worlds[0].world_id]);
        return json({settlements:rows,territories,bootstrapRequired:rows.length===0},200,cors);
      }
      if (url.pathname === "/api/game/npc/settlements/bootstrap" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const body=await request.json().catch(()=>({}));
        const input=Array.isArray(body.settlements)?body.settlements:[];
        if(input.length!==600)return json({error:"invalid_npc_seed_count"},400,cors);
        const ids=new Set(),positions=[];
        const factions=["siah-jamegan","daylamian","espahbadan","ziyarid","bavandid"];
        const names=["سیاه‌جامگان","دیلمیان","اسپهبدان","زیاریان","باوندیان"];
        const rows=[];
        for(const item of input) {
          const match=String(item?.id||"").match(/^t(\d{1,3})$/),idx=match?Number(match[1]):-1;
          const x=Number(item?.x),y=Number(item?.y),level=Number(item?.level);
          if(idx<0||idx>=600||ids.has(idx)||!Number.isFinite(x)||!Number.isFinite(y)||x<3||x>797||y<3||y>557||!Number.isInteger(level)||level<1||level>30)
            return json({error:"invalid_npc_seed"},400,cors);
          ids.add(idx);positions.push({x,y});
          const faction=idx%5,rng=makeRng((0x51f15e+idx*7919+level*17)>>>0);
          const garrison=genGarrison(level,rng),lv=Math.pow(level,1.45);
          const loot={food:Math.floor(220*lv*(.8+rng()*.5)),wood:Math.floor(180*lv*(.8+rng()*.5)),
            stone:Math.floor(140*lv*(.8+rng()*.5)),iron:Math.floor(90*lv*(.8+rng()*.5))};
          rows.push({id:"t"+idx,faction_id:factions[faction],name:names[faction]+" "+(idx+1),x,y,level,wall:Math.floor(level/4),garrison,loot});
        }
        if(ids.size!==600)return json({error:"incomplete_npc_seed"},400,cors);
        for(let i=0;i<positions.length;i++)for(let j=i+1;j<positions.length;j++)
          if(Math.hypot(positions[i].x-positions[j].x,positions[i].y-positions[j].y)<5.5)return json({error:"npc_seed_overlap"},400,cors);
        const sql=neon(env.DATABASE_URL);
        const worlds=await sql.query("SELECT p.world_id::text FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",[user.id]);
        if(!worlds.length)return json({error:"player_not_found_in_world"},404,cors);
        const existing=await sql.query("SELECT count(*)::int AS n FROM npc_settlements WHERE world_id=$1::uuid",[worlds[0].world_id]);
        if(Number(existing[0]?.n||0)>0) {
          const saved=await sql.query("SELECT n.id,n.faction_id,n.name,n.x,n.y,n.level,n.wall,n.garrison,n.loot,n.owner_player_id::text,n.ai_state,n.protected_until::text,p.display_name AS owner_display_name FROM npc_settlements n LEFT JOIN players p ON p.id=n.owner_player_id WHERE n.world_id=$1::uuid ORDER BY n.id",[worlds[0].world_id]);
          const territories=await sql.query("SELECT territory_key,title,owner_player_id::text,bonus,captured_at FROM game_territories WHERE world_id=$1::uuid ORDER BY territory_key",[worlds[0].world_id]);
          return json({settlements:saved,territories,alreadyInitialized:true},200,cors);
        }
        await sql.query(
          "INSERT INTO npc_settlements(world_id,id,faction_id,name,x,y,level,wall,garrison,loot) "+
          "SELECT $1::uuid,x.id,x.faction_id,x.name,x.x,x.y,x.level,x.wall,x.garrison,x.loot "+
          "FROM jsonb_to_recordset($2::jsonb) AS x(id text,faction_id text,name text,x double precision,y double precision,level integer,wall integer,garrison jsonb,loot jsonb) "+
          "ON CONFLICT(world_id,id) DO NOTHING",
          [worlds[0].world_id,JSON.stringify(rows)]
        );
        const territories=factions.map((key,i)=>({key,title:names[i],bonus:{production:0.05,loot:0.05}}));
        await sql.query(
          "INSERT INTO game_territories(world_id,territory_key,title,bonus) "+
          "SELECT $1::uuid,x.key,x.title,x.bonus FROM jsonb_to_recordset($2::jsonb) AS x(key text,title text,bonus jsonb) "+
          "ON CONFLICT(world_id,territory_key) DO NOTHING",
          [worlds[0].world_id,JSON.stringify(territories)]
        );
        const saved=await sql.query("SELECT n.id,n.faction_id,n.name,n.x,n.y,n.level,n.wall,n.garrison,n.loot,n.owner_player_id::text,n.ai_state,n.protected_until::text,p.display_name AS owner_display_name FROM npc_settlements n LEFT JOIN players p ON p.id=n.owner_player_id WHERE n.world_id=$1::uuid ORDER BY n.id",[worlds[0].world_id]);
        if(saved.length!==600)return json({error:"npc_seed_incomplete"},503,cors);
        const territoriesSaved=await sql.query("SELECT territory_key,title,owner_player_id::text,bonus,captured_at FROM game_territories WHERE world_id=$1::uuid ORDER BY territory_key",[worlds[0].world_id]);
        return json({settlements:saved,territories:territoriesSaved,initialized:true},201,cors);
      }
      if (url.pathname === "/api/game/npc/attack" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const body=await request.json().catch(()=>({}));
        const npcId=String(body.npcId||""),requestId=String(body.requestId||""),commandId=String(body.commandId||"");
        if(commandId&&!CMD[commandId])return json({error:"invalid_commander"},400,cors);
        if(!/^t\d{1,3}$/.test(npcId)||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(requestId))
          return json({error:"invalid_npc_attack"},400,cors);
        let sent;try{sent=cleanArmy(body.troops,{allowSpy:false});}catch(error){return json({error:error.message},400,cors);}
        if(!armyCount(sent))return json({error:"empty_attack"},400,cors);
        const sql=neon(env.DATABASE_URL);
        const meRows=await sql.query("SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.state,p.display_name FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",[user.id]);
        if(!meRows.length)return json({error:"player_not_found_in_world"},404,cors);
        const me=meRows[0];
        const old=await sql.query("SELECT id::text,status,arrives_at FROM marches WHERE attacker_player_id=$1::uuid AND request_id=$2::uuid LIMIT 1",[me.player_id,requestId]);
        if(old.length)return json({ok:true,march:old[0],duplicate:true},200,cors);
        const maxArmy=playerArmyLimit(me.state,commandId);
        if(armyCount(sent)>maxArmy)return json({error:"army_capacity_exceeded",capacity:maxArmy},409,cors);
        if(commandId) {
          if(!(me.state?.cmd?.unlocked||[]).includes(commandId))return json({error:"commander_not_unlocked"},403,cors);
          const busy=await sql.query("SELECT 1 FROM marches WHERE attacker_player_id=$1::uuid AND command_id=$2 AND status IN ('traveling','returning') LIMIT 1",[me.player_id,commandId]);
          if(busy.length)return json({error:"commander_busy"},409,cors);
        }
        const targetRows=await sql.query("SELECT id,name,x,y,owner_player_id::text,garrison,protected_until FROM npc_settlements WHERE world_id=$1::uuid AND id=$2 LIMIT 1",[me.world_id,npcId]);
        if(!targetRows.length)return json({error:"npc_not_found"},404,cors);
        const target=targetRows[0];
        if(target.owner_player_id===me.player_id)return json({error:"already_owned"},409,cors);
        if(target.protected_until && new Date(target.protected_until).getTime()>Date.now())return json({error:"npc_protected",protectedUntil:target.protected_until},409,cors);
        const available=effectiveArmy(me.state||{});
        for(const [kind,count] of Object.entries(sent))if(count>(available[kind]||0))
          return json({error:"not_enough_troops",troop:kind,available:available[kind]||0},409,cors);
        const origin=validWorldPosition(me.state?.homePos);
        if(!origin)return json({error:"castle_position_unavailable"},409,cors);
        const destination={x:Number(target.x),y:Number(target.y)};
        const active=await sql.query("SELECT count(*)::int AS n FROM marches WHERE attacker_player_id=$1::uuid AND status IN ('traveling','returning')",[me.player_id]);
        if(Number(active[0]?.n||0)>=playerMarchLimit(me.state))return json({error:"march_limit_reached"},409,cors);
        const after={...available};for(const [kind,count] of Object.entries(sent))after[kind]=Math.max(0,(after[kind]||0)-count);
        const next=dispatchArmyState(me.state||{},sent);
        const commanderSpeed=commandId?(cmdFx(me.state,commandId).speed||0):0;
        const seconds=marchDurationSeconds(origin,destination,{speed:.12*(1+commanderSpeed),minSeconds:45});
        const rows=await sql.query(
          "WITH changed AS (UPDATE players SET state=$2::jsonb,last_active_at=now() WHERE id=$1::uuid AND state=$3::jsonb RETURNING world_id), "+
          "created AS (INSERT INTO marches(world_id,attacker_player_id,target_npc_id,army,status,launched_at,arrives_at,origin_x,origin_y,target_x,target_y,return_to_x,return_to_y,route,request_id,command_id,sent_army) "+
          "SELECT world_id,$1::uuid,$4,$5::jsonb,'traveling',now(),now()+($6::int*interval '1 second'),$7::float8,$8::float8,$9::float8,$10::float8,$7::float8,$8::float8,$11::jsonb,$12::uuid,NULLIF($13,'')::text,$5::jsonb FROM changed "+
          "RETURNING id::text,arrives_at,status,army) SELECT * FROM created",
          [me.player_id,JSON.stringify(next),JSON.stringify(me.state),npcId,JSON.stringify(sent),seconds,origin.x,origin.y,destination.x,destination.y,JSON.stringify([origin,destination]),requestId,commandId]
        );
        if(!rows.length)return json({error:"march_conflict_retry"},409,cors);
        return json({ok:true,march:{...rows[0],target_npc_id:npcId,army:sent,origin,destination,seconds_left:seconds}},201,cors);
      }
      if (url.pathname === "/api/game/season" && request.method === "GET") {
        const user=await requireUser(request,env);if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL),slug=/^[a-z0-9-]{1,32}$/.test(url.searchParams.get("world")||"")?url.searchParams.get("world"):"main";
        const me=await sql.query("SELECT p.id::text AS pid,w.id::text AS wid FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active'",[user.id,slug]);
        if(!me.length)return json({error:"player_not_found_in_world"},404,cors);
        const st=await seasonStandings(sql,me[0].wid,50),mine=st.board.find(r=>r.player_id===me[0].pid)||null;
        const skins=await sql.query("SELECT skin_id,kind,season_number FROM player_skins WHERE player_id=$1::uuid ORDER BY granted_at DESC",[me[0].pid]);
        return json({...st,me:mine,skins,serverTime:new Date().toISOString()},200,cors);
      }
      if (url.pathname === "/api/game/honors" && request.method === "GET") {
        const user=await requireUser(request,env);if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL),slug=/^[a-z0-9-]{1,32}$/.test(url.searchParams.get("world")||"")?url.searchParams.get("world"):"main";
        const rows=await sql.query("SELECT s.number AS season,a.title,a.rank,a.display_name,a.created_at FROM account_achievements a JOIN seasons s ON s.id=a.season_id JOIN worlds w ON w.id=s.world_id WHERE w.slug=$1 ORDER BY s.number DESC,a.rank LIMIT 100",[slug]);
        return json({honors:rows},200,cors);
      }
      if (url.pathname === "/api/game/season/winners" && request.method === "GET") {
        const user=await requireUser(request,env);if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL);
        const slug=/^[a-z0-9-]{1,32}$/.test(url.searchParams.get("world")||"")?url.searchParams.get("world"):"main";
        const requested=Number(url.searchParams.get("season"));
        const rows=await sql.query(
          "SELECT s.number AS season,sw.user_id::text AS user_id,sw.display_name,sw.rank,sw.power,sw.kills,sw.score,sw.reward_gold,sw.skin_id,sw.recorded_at,"+
          "COALESCE(p.state#>>'{profile,avatarId}','base-warrior-f') AS avatar_id " +
          "FROM season_winners sw JOIN seasons s ON s.id=sw.season_id JOIN worlds w ON w.id=s.world_id " +
          "LEFT JOIN players p ON p.user_id=sw.user_id AND p.world_id=s.world_id " +
          "WHERE w.slug=$1 AND ($2::int IS NULL OR s.number=$2::int) ORDER BY s.number DESC,sw.rank ASC LIMIT 200",
          [slug,Number.isSafeInteger(requested)&&requested>0?requested:null]
        );
        return json({winners:rows},200,cors);
      }
      if (url.pathname === "/api/game/achievements" && request.method === "GET") {
        const user=await requireUser(request,env);if(!user)return json({error:"unauthorized"},401,cors);
        const sql=neon(env.DATABASE_URL);
        const rows=await sql.query(
          "SELECT a.achievement_key,a.title,a.display_name,a.rank,s.number AS season,a.created_at " +
          "FROM account_achievements a JOIN seasons s ON s.id=a.season_id " +
          "WHERE a.user_id=$1::uuid ORDER BY s.number DESC,a.rank ASC LIMIT 200",
          [user.id]
        );
        return json({achievements:rows},200,cors);
      }
      if (url.pathname === "/api/game/map" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const worldSlug = url.searchParams.get("world") || "main";
        const sql = neon(env.DATABASE_URL);
        const rows = await sql.query(
          "SELECT p.id::text AS player_id,p.display_name,p.social_clan_id::text AS clan_id,c.name AS clan_name,c.emblem AS clan_emblem,c.color AS clan_color,p.castle_skin_id,p.last_active_at,p.state, " +
          "(p.last_active_at > now()-interval '5 minutes') AS online, " +
          "(row_number() OVER (ORDER BY p.created_at,p.id)-1)::int AS map_slot " +
          "FROM players p JOIN worlds w ON w.id=p.world_id LEFT JOIN social_clans c ON c.id=p.social_clan_id " +
          "WHERE w.slug=$1 AND w.status='active' ORDER BY p.created_at,p.id",
          [worldSlug]
        );
        return json({ players: rows, world: worldSlug, serverTime: new Date().toISOString() }, 200, cors);
      }
      if (url.pathname === "/api/game/gold/spend" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const body = await request.json();
        const amount = Number(body.amount);
        const requestId = body.requestId;
        const world = typeof body.world === "string" && /^[a-z0-9-]{1,32}$/.test(body.world) ? body.world : "main";
        const reason = String(body.reason || "");
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return json({error:"invalid_gold_amount"},400,cors);
        if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) return json({error:"valid_request_id_required"},400,cors);
        const sql = neon(env.DATABASE_URL);
        const rows = await sql.query("SELECT rise_spend_gold($1::uuid,$2::text,$3::uuid,$4::bigint,$5::text) AS result",
          [user.id,world,requestId,amount,reason]);
        const result = rows[0]?.result || {};
        return json(result,result.ok?200:(result.error==="insufficient_gold"?409:400),cors);
      }
      if (url.pathname === "/api/game/shop/resources/buy" && request.method === "POST") {
        const user=await requireUser(request,env);
        if(!user)return json({error:"unauthorized"},401,cors);
        const body=await request.json().catch(()=>({}));
        const world=typeof body.world==="string"&&/^[a-z0-9-]{1,32}$/.test(body.world)?body.world:"main";
        const resource=String(body.resource||"");
        const amount=Number(body.amount);
        const requestId=String(body.requestId||"");
        // Keep accepted package sizes aligned with the price matrix in migration 018.
        if(!["food","wood","stone","iron"].includes(resource)||![50000,150000,500000].includes(amount)||!Number.isSafeInteger(amount)||
           !/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(requestId))
          return json({error:"invalid_resource_pack"},400,cors);
        const sql=neon(env.DATABASE_URL);
        const rows=await sql.query(
          "SELECT rise_buy_resource_pack($1::uuid,$2::text,$3::uuid,$4::text,$5::bigint) AS result",
          [user.id,world,requestId,resource,amount]);
        const result=rows[0]?.result||{ok:false,error:"resource_purchase_failed"};
        return json(result,result.ok?200:(result.error==="insufficient_gold"?409:400),cors);
      }
      if (url.pathname === "/api/game/command" && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const body = await request.json();
        const action = body?.action;
        const supported = ["collect", "upgrade", "train", "speed_upgrade", "speed_all", "speed_training", "cancel_training"];
        if (!supported.includes(action)) {
          return json({ error: "unsupported_command", supported }, 400, cors);
        }
        const world = typeof body.world === "string" && /^[a-z0-9-]{1,32}$/.test(body.world) ? body.world : "main";
        const requestId = body.requestId;
        if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
          return json({ error: "valid_request_id_required" }, 400, cors);
        }
        const sql = neon(env.DATABASE_URL);
        await sql.query("SELECT rise_settle_resources($1::uuid,$2::text)",[user.id,world]);
        const rows = await sql.query(
          "SELECT rise_apply_command($1::uuid,$2::text,$3::uuid,$4::text,$5::jsonb) AS result",
          [user.id, world, requestId, action, JSON.stringify(body.payload || {})]
        );
        return json({ snapshot: rows[0].result, action }, 200, cors);
      }
      if (url.pathname === "/api/social/clans" && request.method === "GET") {
        const user = await requireUser(request, env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);
        const world = url.searchParams.get("world") || "main";
        const sql = neon(env.DATABASE_URL);
        const me = await sql.query("SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.social_clan_id::text FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug=$2 AND w.status='active' LIMIT 1",[user.id,world]);
        if (!me.length) return json({error:"player_not_found_in_world"},404,cors);
        const clans = await sql.query(
          "SELECT c.id::text,c.name,c.emblem,c.color,c.owner_player_id::text,op.display_name AS owner_name,COUNT(cm.player_id)::int AS member_count, " +
          "COALESCE(SUM(COALESCE(NULLIF(p.state->'leaderboard'->>'power','')::bigint,0)),0)::text AS power, " +
          "bool_or(cm.player_id=$2::uuid) AS is_member " +
          "FROM social_clans c JOIN players op ON op.id=c.owner_player_id LEFT JOIN social_clan_members cm ON cm.clan_id=c.id " +
          "LEFT JOIN players p ON p.id=cm.player_id " +
          "WHERE c.world_id=$1::uuid GROUP BY c.id,op.display_name ORDER BY COALESCE(SUM(COALESCE(NULLIF(p.state->'leaderboard'->>'power','')::bigint,0)),0) DESC,c.created_at",
          [me[0].world_id,me[0].player_id]);
        const members = me[0].social_clan_id ? await sql.query(
          "SELECT cm.player_id::text,cm.role,p.display_name,p.state FROM social_clan_members cm JOIN players p ON p.id=cm.player_id WHERE cm.clan_id=$1::uuid ORDER BY CASE WHEN cm.role='owner' THEN 0 ELSE 1 END,cm.joined_at",
          [me[0].social_clan_id]) : [];
        const requests = me[0].social_clan_id ? await sql.query(
          "SELECT r.id::text,r.player_id::text,p.display_name,r.created_at FROM social_clan_requests r JOIN players p ON p.id=r.player_id JOIN social_clans c ON c.id=r.clan_id WHERE r.clan_id=$1::uuid AND c.owner_player_id=$2::uuid AND r.status='pending' ORDER BY r.created_at",
          [me[0].social_clan_id,me[0].player_id]) : [];
        return json({clans,myClanId:me[0].social_clan_id,members,requests,playerId:me[0].player_id},200,cors);
      }
      if (url.pathname === "/api/social/clans" && request.method === "POST") {
        diagnosticStage = "clan_create_auth";
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        diagnosticStage = "clan_create_read_body";
        const body = await request.json();
        const name = String(body.name || "").trim().replace(/\s+/g," ");
        if (name.length < 3 || name.length > 24) return json({error:"invalid_clan_name"},400,cors);
        const sql = neon(env.DATABASE_URL);
        diagnosticStage = "clan_create_load_player";
        const rows = await sql.query("SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.social_clan_id::text FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",[user.id]);
        if (!rows.length) return json({error:"player_not_found_in_world"},404,cors);
        if (rows[0].social_clan_id) return json({error:"already_in_clan"},409,cors);
        // Repair a membership left behind by the previous multi-statement creator.
        diagnosticStage = "clan_create_check_membership";
        const dangling = await sql.query(
          "SELECT clan_id::text AS clan_id FROM social_clan_members WHERE player_id=$1::uuid LIMIT 1",
          [rows[0].player_id]
        );
        if (dangling.length) {
          await sql.query(
            "UPDATE players SET social_clan_id=$2::uuid WHERE id=$1::uuid AND social_clan_id IS NULL",
            [rows[0].player_id,dangling[0].clan_id]
          );
          return json({error:"already_in_clan",clanId:dangling[0].clan_id,repaired:true},409,cors);
        }
        diagnosticStage = "clan_create_insert";
        const created = await sql.query(
          "WITH new_clan AS (" +
          " INSERT INTO social_clans(world_id,name,name_key,owner_player_id) " +
          " SELECT $1::uuid,$2::text,lower($2::text),$3::uuid " +
          " WHERE EXISTS(SELECT 1 FROM players WHERE id=$3::uuid AND world_id=$1::uuid AND social_clan_id IS NULL) " +
          " RETURNING id,name,owner_player_id" +
          "), new_member AS (" +
          " INSERT INTO social_clan_members(clan_id,player_id,role) " +
          " SELECT id,owner_player_id,'owner' FROM new_clan RETURNING clan_id" +
          "), linked AS (" +
          " UPDATE players p SET social_clan_id=c.id FROM new_clan c " +
          " JOIN new_member m ON m.clan_id=c.id WHERE p.id=c.owner_player_id " +
          " RETURNING p.social_clan_id" +
          ") " +
          "SELECT c.id::text AS id,c.name FROM new_clan c " +
          "JOIN new_member m ON m.clan_id=c.id JOIN linked l ON l.social_clan_id=c.id",
          [rows[0].world_id,name,rows[0].player_id]
        );
        if (!created.length) return json({error:"already_in_clan"},409,cors);
        return json({clan:created[0]},201,cors);
      }
      const clanAction = url.pathname.match(/^\/api\/social\/clans\/([0-9a-f-]{36})\/(request|approve|reject|leave|kick|transfer|disband|customize|invite)$/i);
      if (clanAction && request.method === "POST") {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const [,clanId,action] = clanAction;
        const body = await request.json().catch(()=>({}));
        const sql = neon(env.DATABASE_URL);
        const meRows = await sql.query(
          "SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.social_clan_id::text " +
          "FROM players p JOIN worlds w ON w.id=p.world_id " +
          "WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",
          [user.id]
        );
        if (!meRows.length) return json({error:"player_not_found_in_world"},404,cors);
        const me = meRows[0];
        const clanRows = await sql.query(
          "SELECT id::text,owner_player_id::text,world_id::text FROM social_clans " +
          "WHERE id=$1::uuid AND world_id=$2::uuid",
          [clanId,me.world_id]
        );
        if (!clanRows.length) return json({error:"clan_not_found"},404,cors);
        const clan = clanRows[0];

        if (action === "customize") {
          if (clan.owner_player_id !== me.player_id) return json({error:"clan_owner_only"},403,cors);
          const name = String(body.name || "").trim().replace(/\s+/g," ");
          const emblem = String(body.emblem || "").trim();
          const color = String(body.color || "").trim();
          if (name.length < 3 || name.length > 24) return json({error:"invalid_clan_name"},400,cors);
          if (!emblem || [...emblem].length > 4 || emblem.length > 16) return json({error:"invalid_clan_emblem"},400,cors);
          if (!/^#[0-9a-fA-F]{6}$/.test(color)) return json({error:"invalid_clan_color"},400,cors);
          const duplicate = await sql.query("SELECT id FROM social_clans WHERE world_id=$1::uuid AND name_key=lower($2::text) AND id<>$3::uuid LIMIT 1",[me.world_id,name,clanId]);
          if (duplicate.length) return json({error:"clan_name_taken"},409,cors);
          const updated = await sql.query("UPDATE social_clans SET name=$2,name_key=lower($2::text),emblem=$3,color=$4 WHERE id=$1::uuid AND owner_player_id=$5::uuid RETURNING id::text,name,emblem,color",[clanId,name,emblem,color,me.player_id]);
          return updated.length?json({ok:true,clan:updated[0]},200,cors):json({error:"clan_update_failed"},409,cors);
        }

        if (action === "invite") {
          if (clan.owner_player_id !== me.player_id) return json({error:"clan_owner_only"},403,cors);
          const targetId = String(body.playerId || "");
          if (!targetId || targetId === me.player_id) return json({error:"invalid_target"},400,cors);
          const joined = await sql.query(
            "WITH locked AS (SELECT id FROM social_clans WHERE id=$1::uuid AND world_id=$2::uuid AND owner_player_id=$3::uuid FOR UPDATE), " +
            "capacity AS (SELECT COUNT(*)::int AS n FROM social_clan_members WHERE clan_id=$1::uuid), " +
            "candidate AS (SELECT p.id FROM players p,locked,capacity WHERE p.id=$4::uuid AND p.world_id=$2::uuid AND p.social_clan_id IS NULL " +
            "AND NOT EXISTS(SELECT 1 FROM social_clan_members old WHERE old.player_id=p.id) AND capacity.n<15), " +
            "member AS (INSERT INTO social_clan_members(clan_id,player_id,role) SELECT $1::uuid,id,'member' FROM candidate ON CONFLICT(player_id) DO NOTHING RETURNING player_id), " +
            "linked AS (UPDATE players p SET social_clan_id=$1::uuid FROM member m WHERE p.id=m.player_id AND p.social_clan_id IS NULL RETURNING p.id) " +
            "SELECT id::text FROM linked",
            [clanId,me.world_id,me.player_id,targetId]
          );
          if (joined.length) return json({ok:true},200,cors);
          const count = await sql.query("SELECT COUNT(*)::int AS n FROM social_clan_members WHERE clan_id=$1::uuid",[clanId]);
          return json({error:count[0].n>=15?"clan_full":"target_unavailable_or_already_in_clan"},409,cors);
        }

        if (action === "request") {
          if (me.social_clan_id) return json({error:"already_in_clan"},409,cors);
          const result = await sql.query(
            "WITH locked AS (SELECT id FROM social_clans WHERE id=$1::uuid AND world_id=$2::uuid FOR UPDATE), " +
            "capacity AS (SELECT COUNT(*)::int AS n FROM social_clan_members WHERE clan_id=$1::uuid), " +
            "eligible AS (SELECT p.id FROM players p,locked,capacity WHERE p.id=$3::uuid AND p.world_id=$2::uuid " +
            "AND p.social_clan_id IS NULL AND NOT EXISTS(SELECT 1 FROM social_clan_members old WHERE old.player_id=p.id) AND capacity.n<15) " +
            "INSERT INTO social_clan_requests(clan_id,player_id,status) " +
            "SELECT $1::uuid,id,'pending' FROM eligible " +
            "ON CONFLICT(clan_id,player_id) DO UPDATE SET status='pending',created_at=now(),reviewed_at=NULL " +
            "RETURNING id::text",
            [clanId,me.world_id,me.player_id]
          );
          if (result.length) return json({ok:true},200,cors);
          const current = await sql.query("SELECT social_clan_id::text FROM players WHERE id=$1::uuid",[me.player_id]);
          if (current[0]?.social_clan_id) return json({error:"already_in_clan"},409,cors);
          const count = await sql.query("SELECT COUNT(*)::int AS n FROM social_clan_members WHERE clan_id=$1::uuid",[clanId]);
          return json({error:count[0].n>=15?"clan_full":"membership_conflict"},409,cors);
        }

        if (action === "approve" || action === "reject") {
          if (clan.owner_player_id !== me.player_id) return json({error:"clan_owner_only"},403,cors);
          if (action === "reject") {
            const result = await sql.query(
              "UPDATE social_clan_requests r SET status='rejected',reviewed_at=now() " +
              "WHERE r.id=$1::uuid AND r.clan_id=$2::uuid AND r.status='pending' " +
              "AND EXISTS(SELECT 1 FROM social_clans c WHERE c.id=r.clan_id AND c.owner_player_id=$3::uuid) " +
              "RETURNING r.id",
              [body.requestId,clanId,me.player_id]
            );
            return result.length?json({ok:true},200,cors):json({error:"request_not_found"},404,cors);
          }
          const result = await sql.query(
            "WITH locked AS (SELECT id FROM social_clans WHERE id=$1::uuid AND world_id=$3::uuid AND owner_player_id=$4::uuid FOR UPDATE), " +
            "pending AS (SELECT r.id,r.player_id FROM social_clan_requests r JOIN locked c ON c.id=r.clan_id " +
            "WHERE r.id=$2::uuid AND r.status='pending' FOR UPDATE), " +
            "capacity AS (SELECT COUNT(*)::int AS n FROM social_clan_members WHERE clan_id=$1::uuid), " +
            "candidate AS (SELECT p.id FROM players p JOIN pending q ON q.player_id=p.id,capacity " +
            "WHERE p.world_id=$3::uuid AND p.social_clan_id IS NULL " +
            "AND NOT EXISTS(SELECT 1 FROM social_clan_members old WHERE old.player_id=p.id) AND capacity.n<15), " +
            "joined AS (INSERT INTO social_clan_members(clan_id,player_id,role) " +
            "SELECT $1::uuid,id,'member' FROM candidate ON CONFLICT(player_id) DO NOTHING RETURNING player_id), " +
            "linked AS (UPDATE players p SET social_clan_id=$1::uuid FROM joined j WHERE p.id=j.player_id AND p.social_clan_id IS NULL RETURNING p.id), " +
            "reviewed AS (UPDATE social_clan_requests r SET status='approved',reviewed_at=now() " +
            "FROM pending q,linked l WHERE r.id=q.id AND r.player_id=l.id RETURNING r.id) " +
            "SELECT id FROM reviewed",
            [clanId,body.requestId,me.world_id,me.player_id]
          );
          if (result.length) return json({ok:true},200,cors);
          const count = await sql.query("SELECT COUNT(*)::int AS n FROM social_clan_members WHERE clan_id=$1::uuid",[clanId]);
          return json({error:count[0].n>=15?"clan_full":"request_or_membership_conflict"},409,cors);
        }

        if (action === "leave") {
          if (me.social_clan_id !== clanId) return json({error:"not_a_member"},403,cors);
          if (clan.owner_player_id === me.player_id) return json({error:"owner_must_transfer_or_disband"},409,cors);
          const result = await sql.query(
            "WITH removed AS (DELETE FROM social_clan_members WHERE clan_id=$1::uuid AND player_id=$2::uuid RETURNING player_id), " +
            "unlinked AS (UPDATE players p SET social_clan_id=NULL FROM removed r WHERE p.id=r.player_id AND p.social_clan_id=$1::uuid RETURNING p.id), " +
            "requests AS (DELETE FROM social_clan_requests WHERE clan_id=$1::uuid AND player_id=$2::uuid) " +
            "SELECT id FROM unlinked",
            [clanId,me.player_id]
          );
          return result.length?json({ok:true},200,cors):json({error:"not_a_member"},409,cors);
        }

        if (action === "kick") {
          if (clan.owner_player_id !== me.player_id) return json({error:"clan_owner_only"},403,cors);
          const targetId = String(body.playerId || "");
          if (!targetId || targetId === me.player_id) return json({error:"invalid_target"},400,cors);
          const result = await sql.query(
            "WITH removed AS (DELETE FROM social_clan_members WHERE clan_id=$1::uuid AND player_id=$2::uuid RETURNING player_id), " +
            "unlinked AS (UPDATE players p SET social_clan_id=NULL FROM removed r WHERE p.id=r.player_id AND p.social_clan_id=$1::uuid RETURNING p.id), " +
            "requests AS (DELETE FROM social_clan_requests WHERE clan_id=$1::uuid AND player_id=$2::uuid) " +
            "SELECT id FROM unlinked",
            [clanId,targetId]
          );
          return result.length?json({ok:true},200,cors):json({error:"member_not_found"},404,cors);
        }

        if (action === "transfer") {
          if (clan.owner_player_id !== me.player_id) return json({error:"clan_owner_only"},403,cors);
          const targetId = String(body.playerId || "");
          if (!targetId || targetId === me.player_id) return json({error:"invalid_target"},400,cors);
          const result = await sql.query(
            "WITH locked AS (SELECT id,owner_player_id FROM social_clans WHERE id=$1::uuid AND owner_player_id=$2::uuid FOR UPDATE), " +
            "target AS (SELECT player_id FROM social_clan_members WHERE clan_id=$1::uuid AND player_id=$3::uuid), " +
            "changed AS (UPDATE social_clans c SET owner_player_id=$3::uuid FROM locked l,target t WHERE c.id=l.id RETURNING c.id), " +
            "roles AS (UPDATE social_clan_members m SET role=CASE WHEN m.player_id=$3::uuid THEN 'owner' ELSE 'member' END " +
            "FROM changed c WHERE m.clan_id=c.id RETURNING m.player_id) " +
            "SELECT player_id FROM roles WHERE player_id=$3::uuid",
            [clanId,me.player_id,targetId]
          );
          return result.length?json({ok:true,ownerPlayerId:targetId},200,cors):json({error:"target_not_a_member"},404,cors);
        }

        if (action === "disband") {
          if (clan.owner_player_id !== me.player_id) return json({error:"clan_owner_only"},403,cors);
          const result = await sql.query(
            "DELETE FROM social_clans WHERE id=$1::uuid AND owner_player_id=$2::uuid RETURNING id",
            [clanId,me.player_id]
          );
          return result.length?json({ok:true},200,cors):json({error:"clan_not_found"},404,cors);
        }
      }
      if (url.pathname === "/api/social/chat" && (request.method === "GET" || request.method === "POST")) {
        const user = await requireUser(request, env);
        if (!user) return json({error:"unauthorized"},401,cors);
        const sql = neon(env.DATABASE_URL);
        const meRows = await sql.query("SELECT p.id::text AS player_id,p.world_id::text AS world_id,p.social_clan_id::text FROM players p JOIN worlds w ON w.id=p.world_id WHERE p.user_id=$1::uuid AND w.slug='main' AND w.status='active' LIMIT 1",[user.id]);
        if (!meRows.length) return json({error:"player_not_found_in_world"},404,cors);
        const me = meRows[0];
        if (request.method === "POST") {
          const body = await request.json();
          const message = String(body.message || "").trim();
          if (!message || message.length > 500) return json({error:"invalid_message"},400,cors);
          if (body.clanId) {
            if (me.social_clan_id !== body.clanId) return json({error:"not_a_clan_member"},403,cors);
            const inserted = await sql.query("INSERT INTO chat_messages(world_id,sender_player_id,clan_id,body) VALUES($1::uuid,$2::uuid,$3::uuid,$4) RETURNING id,body,created_at",[me.world_id,me.player_id,body.clanId,message]);
            return json({message:{...inserted[0],senderId:me.player_id,senderName:user.first_name||"فرمانروا"}},201,cors);
          }
          const peerId = String(body.peerId || "");
          const peer = await sql.query("SELECT id FROM players WHERE id=$1::uuid AND world_id=$2::uuid",[peerId,me.world_id]);
          if (!peer.length || peerId === me.player_id) return json({error:"invalid_recipient"},400,cors);
          const inserted = await sql.query("INSERT INTO chat_messages(world_id,sender_player_id,recipient_player_id,body) VALUES($1::uuid,$2::uuid,$3::uuid,$4) RETURNING id,body,created_at",[me.world_id,me.player_id,peerId,message]);
          return json({message:{...inserted[0],senderId:me.player_id,senderName:user.first_name||"فرمانروا"}},201,cors);
        }
        const clanId = url.searchParams.get("clan");
        if (clanId) {
          if (me.social_clan_id !== clanId) return json({error:"not_a_clan_member"},403,cors);
          const rows = await sql.query("SELECT m.id,m.sender_player_id::text AS \"senderId\",p.display_name AS \"senderName\",m.body,m.created_at FROM chat_messages m JOIN players p ON p.id=m.sender_player_id WHERE m.clan_id=$1::uuid ORDER BY m.id DESC LIMIT 100",[clanId]);
          return json({messages:rows.reverse()},200,cors);
        }
        const peerId = url.searchParams.get("peer");
        if (!peerId) return json({error:"peer_required"},400,cors);
        const rows = await sql.query("SELECT m.id,m.sender_player_id::text AS \"senderId\",p.display_name AS \"senderName\",m.body,m.created_at FROM chat_messages m JOIN players p ON p.id=m.sender_player_id WHERE m.world_id=$1::uuid AND ((m.sender_player_id=$2::uuid AND m.recipient_player_id=$3::uuid) OR (m.sender_player_id=$3::uuid AND m.recipient_player_id=$2::uuid)) ORDER BY m.id DESC LIMIT 100",[me.world_id,me.player_id,peerId]);
        return json({messages:rows.reverse()},200,cors);
      }
      return json({ error: "not_found" }, 404, cors);
    } catch (error) {
      console.error("rise_worker_request_failed", {
        path: url.pathname,
        method: request.method,
        stage: diagnosticStage,
        message: error?.message || String(error),
        code: error?.code || null,
        detail: error?.detail || null,
        constraint: error?.constraint || null,
        stack: error?.stack || null
      });
      if (error instanceof SyntaxError) return json({ error: "invalid_json" }, 400, cors);
      if (error?.code === "23505" && (url.pathname === "/api/game/marches" || url.pathname === "/api/game/npc/attack"))
        return json({error:"commander_busy_or_duplicate_march"},409,cors);
      if (error?.code === "23505") return json({ error: "clan_name_taken_or_membership_conflict" }, 409, cors);
      const known = new Set([
        "invalid_init_data","invalid_hash","hash_mismatch","init_data_expired","invalid_user",
        "account_unavailable","world_not_available","bot_token_not_configured","session_secret_too_short","channel_membership_required",
        "player_not_found_in_world","building_not_found","building_busy","building_max_level","insufficient_resources",
        "invalid_train_count","barracks_not_found","unknown_troop","troop_locked","training_queue_full","unsupported_command",
        "invalid_gold_amount","invalid_gold_reason","wallet_not_found"
      ]);
      const code = known.has(error?.message) ? error.message : "internal_error";
      const status = code === "internal_error" ? 500 : (code === "channel_membership_required" ? 403 : 400);
      return json({ error: code, ...(url.pathname === "/api/social/clans" && request.method === "POST" ? { stage: diagnosticStage } : {}) }, status, cors);
    }
  }
};
