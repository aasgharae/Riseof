import type {Army,BattleResolution,ResourceKey,TroopId} from "./rules.js";
export type JsonPrimitive=string|number|boolean|null;
export type JsonValue=JsonPrimitive|readonly JsonValue[]|{readonly [key:string]:JsonValue};
export type ApiError=Readonly<{error:string}>;
export type GameResourceState=Readonly<Record<ResourceKey,string|number>>;
export type BattleCommand=Readonly<{targetX:number;targetY:number;commanderCode:string|null;idempotencyKey:string}>;
export type BattleReport=Readonly<{
 battleId:string;won:boolean;attack:number;defence:number;
 attackerLosses:Army;defenderLosses:Army;
 attackerSurvivors:Army;defenderSurvivors:Army;
 shieldConsumed:boolean;resolvedAt:string;
}>;
export type ServerBattleResult=Readonly<{resolution:BattleResolution;attackerBefore:Army;defenderBefore:Army;attackerAfter:Army;defenderAfter:Army}>;
export type TrainTroopsCommand=Readonly<{code:TroopId;count:number;idempotencyKey:string}>;
export type UpgradeBuildingCommand=Readonly<{buildingId:string;idempotencyKey:string}>;
export function isRecord(value:unknown):value is Record<string,unknown>{
 return typeof value==="object"&&value!==null&&!Array.isArray(value);
}
export function isNonEmptyString(value:unknown,maxLength=256):value is string{
 return typeof value==="string"&&value.trim().length>0&&value.length<=maxLength;
}
export function isSafeInteger(value:unknown,min=Number.MIN_SAFE_INTEGER,max=Number.MAX_SAFE_INTEGER):value is number{
 return typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max;
}
export function parseBattleCommand(value:unknown):BattleCommand|null{
 if(!isRecord(value))return null;
 const {targetX,targetY,commanderCode,idempotencyKey}=value;
 if(!isSafeInteger(targetX,0,799)||!isSafeInteger(targetY,0,559))return null;
 if(commanderCode!==null&&!isNonEmptyString(commanderCode,24))return null;
 if(!isNonEmptyString(idempotencyKey,36)||!/^[0-9a-f-]{36}$/i.test(idempotencyKey))return null;
 return {targetX,targetY,commanderCode,idempotencyKey};
}
