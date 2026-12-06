// Deterministic server-side war calculations shared by Worker request and cron handlers.
export const TROOP_POWER = Object.freeze({
  swordsman:12,spearman:10,archer:14,axeman:16,guard:20,cavalry:28,
  camel:34,knight:44,royal:60,ram:70,ballista:82,catapult:105,spy:0
});
export const TROOP_TYPES = Object.freeze(Object.keys(TROOP_POWER));
export function cleanArmy(input,{maxPerType=1000000,maxTotal=1000000,allowSpy=true}={}) {
  if(!input || typeof input!=="object" || Array.isArray(input)) throw new Error("invalid_troops");
  const army={}; let total=0;
  for(const [kind,raw] of Object.entries(input)){
    if(!(kind in TROOP_POWER) || (!allowSpy && kind==="spy")) throw new Error("invalid_troop_type");
    const count=Number(raw);
    if(!Number.isSafeInteger(count)||count<0||count>maxPerType) throw new Error("invalid_troop_count");
    if(count){army[kind]=count;total+=count;}
  }
  if(total>maxTotal) throw new Error("troop_totals_too_large");
  return army;
}
export function armyPower(army={}) {
  return Object.entries(army).reduce((sum,[kind,count])=>sum+(TROOP_POWER[kind]||0)*Math.max(0,Number(count)||0),0);
}
export function armyCount(army={}) {
  return Object.values(army).reduce((sum,count)=>sum+Math.max(0,Number(count)||0),0);
}
export function lossesFor(army,rate) {
  const out={};
  for(const [kind,countRaw] of Object.entries(army||{})){
    if(kind==="spy") continue;
    const count=Math.max(0,Number(countRaw)||0);
    const lost=Math.min(count,Math.max(0,Math.floor(count*rate+0.5)));
    if(lost)out[kind]=lost;
  }
  return out;
}
export function subtractArmy(army,losses) {
  const out={};
  for(const [kind,countRaw] of Object.entries(army||{})){
    const count=Math.max(0,Number(countRaw)||0)-(Number(losses?.[kind])||0);
    if(count>0)out[kind]=count;
  }
  return out;
}
const TROOP_CLASS = Object.freeze({
  swordsman:"inf",axeman:"inf",guard:"inf",spearman:"spear",archer:"archer",
  cavalry:"cav",camel:"cav",knight:"cav",royal:"cav",ram:"siege",ballista:"siege",catapult:"siege"
});
function classPower(army={}) {
  const out={inf:0,spear:0,archer:0,cav:0,siege:0};
  for(const [kind,count] of Object.entries(army)) {
    const cls=TROOP_CLASS[kind];
    if(cls)out[cls]+=(TROOP_POWER[kind]||0)*Math.max(0,Number(count)||0);
  }
  return out;
}
function modifiedArmyPower(army,mods={},enemyArmy={}) {
  const shares=classPower(army),enemyShares=classPower(enemyArmy);
  let total=0;
  for(const [cls,power] of Object.entries(shares))total+=power*(Number(mods.cls?.[cls])||1);
  const weak=mods.weakTo;
  if(weak&&enemyShares[weak]>0){
    // Match the client: only the exposed share of the weak class applies the penalty.
    const enemyTotal=Object.values(enemyShares).reduce((a,b)=>a+b,0);
    const exposed=enemyTotal>0?enemyShares[weak]/enemyTotal:0;
    total*=1-Math.max(0,Math.min(.45,(Number(mods.weakPenalty)||0)*exposed));
  }
  return total*Math.max(.25,Number(mods.atk)||1);
}
export function resolvePlayerBattle(attacking,defending,{wallLevel=0,attackerMods={},defenderMods={},attackerCounter=1,defenderCounter=1}={}) {
  const atkArmy=cleanArmy(attacking,{allowSpy:false}),defArmy=cleanArmy(defending,{allowSpy:false});
  const atk=modifiedArmyPower(atkArmy,attackerMods,defArmy)*Math.max(.25,Number(attackerCounter)||1);
  const defTroops=modifiedArmyPower(defArmy,defenderMods,atkArmy)*Math.max(.25,Number(defenderCounter)||1);
  const wallBase=Math.max(0,Number(wallLevel)||0)*15;
  const wall=wallBase*(1-Math.max(0,Math.min(.9,Number(attackerMods.wallIgnore)||0)));
  const def=(defTroops+wall)*(1+Math.max(0,Number(defenderMods.home)||0));
  const ratio=atk/Math.max(1,def),win=atk>def*1.02;
  const aBase=win?Math.min(.6,.03+.5*Math.pow(Math.min(1,def/Math.max(1,atk)),1.5))
    :Math.min(.9,.45+.5*(1-Math.min(1,ratio)));
  const dBase=win?1:Math.min(.6,.6*ratio);
  const aRate=Math.max(0,Math.min(.9,aBase*Math.max(.1,Number(attackerMods.lossMul)||1)));
  const dRate=Math.max(0,Math.min(.9,dBase*Math.max(.1,Number(defenderMods.lossMul)||1)));
  const attackerLosses=lossesFor(atkArmy,aRate),defenderLosses=lossesFor(defArmy,dRate);
  const survivors=subtractArmy(atkArmy,attackerLosses);
  return {win,attackerPower:atk,defenderPower:def,attackerLosses,defenderLosses,
    attackerSurvivors:survivors,defenderSurvivors:subtractArmy(defArmy,defenderLosses),
    attackerCount:armyCount(atkArmy),defenderCount:armyCount(defArmy)};
}

export function marchDurationSeconds(from,to,{speed=.1,minSeconds=30,maxSeconds=86400}={}) {
  const distance=Math.hypot(Number(to.x)-Number(from.x),Number(to.y)-Number(from.y));
  if(!Number.isFinite(distance)||distance<=0) throw new Error("invalid_march_route");
  return Math.max(minSeconds,Math.min(maxSeconds,Math.ceil(distance/Math.max(.001,speed))));
}
export function npcDecision({power=0,nearby=[],now=Date.now(),cooldownMs=60000,aggression=.35}={}) {
  const candidates=nearby.filter(x=>x&&Number.isFinite(x.x)&&Number.isFinite(x.y)&&Number(x.power)>0)
    .filter(x=>Number(x.power)<=Number(power)*1.3 && Number(x.distance)>=4 && Number(x.distance)<=70)
    .sort((a,b)=>a.distance-b.distance);
  if(!candidates.length || Math.random()>aggression) return null;
  return {target:candidates[0],nextThinkAt:now+cooldownMs};
}
