import {MAX_ARMY_PER_PLAYER} from "./gameplay.js";
export type ResourceKey="food"|"wood"|"stone"|"iron";
export type TroopClass="inf"|"spear"|"archer"|"cav"|"siege"|"spy";
export const TROOPS=Object.freeze({
 swordsman:{name:"شمشیرزن",icon:"🗡️",cost:{food:60,iron:20},time:15,power:12,unlock:1,cls:"inf"},
 spearman:{name:"نیزه‌دار",icon:"🔱",cost:{food:50,wood:30},time:14,power:10,unlock:1,cls:"spear"},
 archer:{name:"کماندار",icon:"🏹",cost:{food:70,wood:50},time:18,power:14,unlock:1,cls:"archer"},
 axeman:{name:"تبرزن",icon:"🪓",cost:{food:80,wood:40},time:20,power:16,unlock:3,cls:"inf"},
 guard:{name:"سپردار",icon:"🛡️",cost:{food:90,wood:60,iron:30},time:24,power:20,unlock:5,cls:"inf"},
 cavalry:{name:"سواره‌نظام",icon:"🐎",cost:{food:120,iron:40},time:30,power:28,unlock:7,cls:"cav"},
 camel:{name:"شترسوار",icon:"🐫",cost:{food:130,wood:50,iron:45},time:34,power:34,unlock:9,cls:"cav"},
 knight:{name:"شوالیه",icon:"⚜️",cost:{food:160,iron:90,stone:40},time:42,power:44,unlock:11,cls:"cav"},
 royal:{name:"گارد سلطنتی",icon:"👑",cost:{food:220,iron:130,stone:80},time:55,power:60,unlock:14,cls:"cav"},
 ram:{name:"دژکوب",icon:"🐏",cost:{wood:260,iron:110,stone:120},time:60,power:70,unlock:17,cls:"siege"},
 ballista:{name:"بالیستا",icon:"🎯",cost:{wood:220,iron:130},time:65,power:82,unlock:20,cls:"siege"},
 catapult:{name:"منجنیق",icon:"💣",cost:{wood:280,stone:220,iron:100},time:80,power:105,unlock:24,cls:"siege"},
 spy:{name:"جاسوس",icon:"🕵️",cost:{food:90,wood:50,iron:15},time:22,power:1,unlock:4,cls:"spy"}
} as const);
export type TroopId=keyof typeof TROOPS;
export const BUILDINGS=Object.freeze({
 keep:{name:"قلعه",max:30,baseTime:40},farm:{name:"مزرعه",max:30,baseTime:25},
 lumber:{name:"چوب‌بری",max:30,baseTime:25},quarry:{name:"معدن سنگ",max:30,baseTime:30},
 ironmine:{name:"معدن آهن",max:30,baseTime:35},barracks:{name:"سربازخانه",max:30,baseTime:50},
 muster:{name:"لشکر",max:30,baseTime:60},wall:{name:"دیوار",max:30,baseTime:45},
 hospital:{name:"بیمارستان",max:30,baseTime:50},hideout:{name:"مخفیگاه",max:30,baseTime:55}
} as const);
export function buildingProduction(type:keyof typeof BUILDINGS,level:number):Partial<Record<ResourceKey,bigint>>{
 if(!Number.isInteger(level)||level<0||level>30)throw new RangeError("invalid_building_level");
 const rate:Partial<Record<keyof typeof BUILDINGS,{key:ResourceKey;perLevel:bigint}>>={
  farm:{key:"food",perLevel:30n},lumber:{key:"wood",perLevel:24n},quarry:{key:"stone",perLevel:18n},ironmine:{key:"iron",perLevel:12n}
 };
 const r=rate[type];return r?{[r.key]:r.perLevel*BigInt(level)}:{};
}
export function buildingUpgradeCost(level:number):Record<ResourceKey,bigint>{
 if(!Number.isInteger(level)||level<0||level>=30)throw new RangeError("invalid_building_level");
 const m=Math.pow(1.55,level);return {food:BigInt(Math.floor(100*m)),wood:BigInt(Math.floor(90*m)),stone:BigInt(Math.floor(60*m)),iron:BigInt(Math.floor(20*m))};
}
export function buildingUpgradeTime(type:keyof typeof BUILDINGS,level:number):number{
 if(!Number.isInteger(level)||level<0||level>=30)throw new RangeError("invalid_building_level");
 return Math.ceil(BUILDINGS[type].baseTime*Math.pow(1.18,level)*10);
}
export function troopTrainingCost(type:TroopId,count:number):Record<ResourceKey,bigint>{
 if(!Number.isSafeInteger(count)||count<1)throw new RangeError("invalid_troop_count");
 const cost={food:0n,wood:0n,stone:0n,iron:0n};for(const [key,value] of Object.entries(TROOPS[type].cost))cost[key as ResourceKey]=BigInt(value)*BigInt(count);return cost;
}
export function troopTrainingTime(type:TroopId,count:number):number{
 if(!Number.isSafeInteger(count)||count<1)throw new RangeError("invalid_troop_count");return TROOPS[type].time*count;
}
export function speedUpGoldCost(seconds:number):number{
 if(!Number.isFinite(seconds)||seconds<0)throw new RangeError("invalid_duration");return Math.max(1,Math.ceil(seconds/60*2));
}
export function expeditionCapacity(musterLevel:number):number{return Math.round(Math.max(1,Math.min(30,musterLevel))*70000/30)}
export function maxConcurrentMarches(musterLevel:number):number{return 1+Math.floor(Math.max(1,Math.min(30,musterLevel))/3)}
export function maxCamps(musterLevel:number):number{const l=Math.max(1,Math.min(30,musterLevel));return 1+(l>=12?1:0)+(l>=24?1:0)}
export const COUNTER:Readonly<Record<Exclude<TroopClass,"spy">,Readonly<Record<Exclude<TroopClass,"spy">,number>>>>=Object.freeze({
 inf:{inf:1,spear:1.5,archer:0.75,cav:1,siege:1.3},
 spear:{inf:0.7,spear:1,archer:1,cav:1.6,siege:1.2},
 archer:{inf:1.5,spear:1,archer:1,cav:0.65,siege:1},
 cav:{inf:1,spear:0.6,archer:1.6,cav:1,siege:1.4},
 siege:{inf:1.2,spear:1,archer:1,cav:0.7,siege:1}
});
export const COUNTER_STRENGTH=0.6;
export const CARRY_PER_UNIT=40;
export type Army=Partial<Record<TroopId,number>>;
const damp=(m:number)=>1+(m-1)*COUNTER_STRENGTH;
export function armyCount(army:Army):number{return Object.values(army).reduce((n,v)=>n+(v??0),0)}
export function assertValidArmy(army:Army):void{
 for(const [id,count] of Object.entries(army)){
  if(!Object.hasOwn(TROOPS,id)||!Number.isSafeInteger(count)||count===undefined||count<0)throw new RangeError("invalid_army");
 }
 if(armyCount(army)>MAX_ARMY_PER_PLAYER)throw new RangeError("army_limit_exceeded");
}
export function armyPower(army:Army):number{return Object.entries(army).reduce((sum,[id,n])=>sum+(TROOPS[id as TroopId]?.cls==="spy"?0:(TROOPS[id as TroopId]?.power??0)*(n??0)),0)}
export function classShares(army:Army):Record<Exclude<TroopClass,"spy">,number>{
 const shares={inf:0,spear:0,archer:0,cav:0,siege:0};let total=0;
 for(const [id,n0] of Object.entries(army)){const t=TROOPS[id as TroopId];const n=n0??0;if(!t||t.cls==="spy"||n<=0)continue;const p=n*t.power;shares[t.cls]+=p;total+=p}
 if(total>0)for(const k of Object.keys(shares) as (keyof typeof shares)[])shares[k]/=total;return shares;
}
export function counterMultiplier(a:Army,b:Army):number{
 const sa=classShares(a),sb=classShares(b);let m=0;
 for(const x of Object.keys(sa) as (keyof typeof sa)[])for(const y of Object.keys(sb) as (keyof typeof sb)[])m+=sa[x]*sb[y]*COUNTER[x][y];
 return m>0?damp(m):1;
}
function roundedLosses(army:Army,f:number):Army{
 const out:Army={};for(const [id,n0] of Object.entries(army)){const n=n0??0;const loss=Math.min(n,Math.floor(n*f+0.5));if(loss>0)out[id as TroopId]=loss}return out;
}
export type BattleModifiers={atk?:number;cls?:Partial<Record<Exclude<TroopClass,"spy">,number>>;weakTo?:Exclude<TroopClass,"spy">;weakPenalty?:number;wallIgnore?:number;lossMul?:number};
export function resolveBattle(attacker:Army,defender:Army,wall=0,wallPowerPerLevel=15,mods:BattleModifiers={}){
 assertValidArmy(attacker);assertValidArmy(defender);
 if(!Number.isFinite(wall)||wall<0||wall>30||!Number.isFinite(wallPowerPerLevel)||wallPowerPerLevel<=0)throw new RangeError("invalid_wall");
 let atkRaw=0;for(const [id,n] of Object.entries(attacker)){const t=TROOPS[id as TroopId];if(t&&t.cls!=="spy")atkRaw+=(n??0)*t.power*(mods.cls?.[t.cls]??1)}
 atkRaw*=mods.atk??1;
 if(mods.weakTo&&mods.weakPenalty){const exposed=classShares(defender)[mods.weakTo]??0;atkRaw*=1-Math.min(0.45,mods.weakPenalty*exposed)}
 if((attacker.royal??0)>0)atkRaw*=1.15;else if((attacker.knight??0)>0)atkRaw*=1.1;
 const defBase=armyPower(defender),siege=classShares(attacker).siege;
 const wallBonus=wall*wallPowerPerLevel*(1-Math.min(0.7,siege*0.9))*(1-(mods.wallIgnore??0));
 const atkMul=counterMultiplier(attacker,defender),defMul=counterMultiplier(defender,attacker);
 const attack=Math.floor(atkRaw*atkMul),defence=Math.floor((defBase+wallBonus)*defMul),win=attack>defence*1.02;
 let attackerLoss:number,defenderLoss:number;
 if(win){attackerLoss=Math.min(0.6,0.03+0.5*Math.pow(Math.min(1,defence/Math.max(1,attack)),1.5));defenderLoss=1}
 else{const ratio=Math.min(1,attack/Math.max(1,defence));attackerLoss=Math.min(0.9,0.45+0.5*(1-ratio));defenderLoss=Math.min(0.6,0.6*ratio)}
 attackerLoss=Math.max(0.01,Math.min(0.95,attackerLoss*(mods.lossMul??1)));
 return {win,attack,defence,atkMul,defMul,attackerLoss,defenderLoss,attackerCasualties:roundedLosses(attacker,attackerLoss),defenderCasualties:roundedLosses(defender,defenderLoss)};
}
export function carryLoot(wanted:Record<ResourceKey,bigint>,survivors:number,bonus=0){
 if(!Number.isSafeInteger(survivors)||survivors<0||!Number.isFinite(bonus)||bonus<0)throw new RangeError("invalid_carry_parameters");
 for(const value of Object.values(wanted))if(value<0n)throw new RangeError("negative_loot");
 const cap=BigInt(Math.floor(Math.max(1,survivors)*CARRY_PER_UNIT*(1+bonus)));
 const total=Object.values(wanted).reduce((a,b)=>a+b,0n);if(total<0n)throw new RangeError("negative_loot");
 const result={} as Record<ResourceKey,bigint>;
 for(const k of ["food","wood","stone","iron"] as const)result[k]=total>cap?wanted[k]*cap/total:wanted[k];
 return {loot:result,capacity:cap,wanted:total,capped:total>cap};
}

export type BattleResolution=ReturnType<typeof resolveBattle>;
