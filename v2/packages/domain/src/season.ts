import {classShares,TROOPS,type Army,type TroopId} from "./rules.js";
import type {CommanderFx} from "./commanders.js";
export const SEASON_LENGTH_DAYS=45;
export const BOSS_WINDOW_HOURS=72;
export const BOSS_ROTATION_HOURS=6;
export const BOSS_MAX_HITS=16;
export const BOSS_WEAK_ORDER=["cav","archer","inf","spear","siege"] as const;
export type BossClass=typeof BOSS_WEAK_ORDER[number];
export type SeasonWindow=Readonly<{id:number;start:number;end:number;bossStart:number;bossEnd:number}>;
export function createSeason(id:number,now:number):SeasonWindow{
 if(!Number.isSafeInteger(id)||id<1||!Number.isFinite(now))throw new RangeError("invalid_season");
 const end=now+SEASON_LENGTH_DAYS*86400000;return {id,start:now,end,bossStart:now+41*86400000,bossEnd:now+44*86400000};
}
export function bossPhase(season:SeasonWindow,now:number):"before"|"active"|"ended"{
 return now<season.bossStart?"before":now<season.bossEnd?"active":"ended";
}
export function bossWeakness(season:SeasonWindow,now:number){
 const index=Math.max(0,Math.floor((now-season.bossStart)/(BOSS_ROTATION_HOURS*3600000)));
 return {weak:BOSS_WEAK_ORDER[index%BOSS_WEAK_ORDER.length],resist:BOSS_WEAK_ORDER[(index+2)%BOSS_WEAK_ORDER.length],
  nextAt:season.bossStart+(index+1)*BOSS_ROTATION_HOURS*3600000};
}
export function calculateBossHit(army:Army,fx:CommanderFx,season:SeasonWindow,now:number){
 const {weak,resist}=bossWeakness(season,now),shares=classShares(army);let multiplier=0;
 for(const [cls,share] of Object.entries(shares))multiplier+=share*(cls===weak?1.6:cls===resist?0.7:1);
 if(!multiplier)multiplier=1;
 let raw=0;for(const [id,count] of Object.entries(army)){const troop=TROOPS[id as TroopId];if(!troop||troop.cls==="spy")continue;raw+=(count??0)*troop.power*(1+(fx.cls?.[troop.cls]??0))}
 raw*=(1+(fx.atk??0))*(1+(fx.boss??0));
 const damage=Math.floor(raw*multiplier);
 const lossFraction=Math.max(.12,Math.min(.75,(.45/Math.sqrt(multiplier))*(1-(fx.loss??0)+(fx.lossUp??0))));
 return {damage,multiplier,lossFraction,weak,resist};
}
export type NpcBossSnapshot=Readonly<{id:string;name:string;color:string;power:number;k:number;h:number}>;
export function deterministicNpcBossScore(npc:NpcBossSnapshot,progress:number):number{
 const p=Math.max(0,Math.min(1,progress));const hits=Math.min(BOSS_MAX_HITS,Math.floor(p*BOSS_MAX_HITS*(.7+.6*npc.h)));
 return Math.floor(npc.power*npc.k*hits);
}
export type SeasonReward=Readonly<{label:string;gold:number;emblems:number}>;
export function seasonRewardFor(rank:number,total:number):SeasonReward{
 if(!Number.isInteger(rank)||!Number.isInteger(total)||rank<1||total<1||rank>total)throw new RangeError("invalid_season_rank");
 if(rank===1)return {label:"🥇 قهرمان فصل",gold:3000,emblems:4};
 if(rank<=10)return {label:"🏅 ۱۰ نفر برتر",gold:1500,emblems:2};
 if(rank<=Math.max(10,Math.ceil(total*.1)))return {label:"⭐ ۱۰٪ برتر",gold:800,emblems:1};
 if(rank<=Math.ceil(total*.5))return {label:"✔ ۵۰٪ برتر",gold:300,emblems:0};
 return {label:"شرکت‌کننده",gold:100,emblems:0};
}

export const SEASON_SCORE_WEIGHTS=Object.freeze({boss:0.70,kills:0.15,clanCaptures:0.15});
export type CompetitiveMetrics=Readonly<{bossDamage:number;kills:number;clanCaptures:number}>;
export function weightedSeasonScore(metrics:CompetitiveMetrics,maxima:CompetitiveMetrics):number{
 const values=[metrics.bossDamage,metrics.kills,metrics.clanCaptures];const max=[maxima.bossDamage,maxima.kills,maxima.clanCaptures];
 if(values.some(v=>!Number.isSafeInteger(v)||v<0)||max.some(v=>!Number.isSafeInteger(v)||v<0))throw new RangeError('invalid_season_metrics');
 const ratio=(v:number,m:number)=>m>0?v/m:0;
 return Math.round(700000*ratio(values[0]!,max[0]!)+150000*ratio(values[1]!,max[1]!)+150000*ratio(values[2]!,max[2]!));
}
