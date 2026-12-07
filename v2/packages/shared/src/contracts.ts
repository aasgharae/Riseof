import type {Army,BattleResolution,ResourceKey,TroopId} from "./rules.js";
export type JsonPrimitive=string|number|boolean|null;
export type JsonValue=JsonPrimitive|readonly JsonValue[]|{readonly [key:string]:JsonValue};
export type ApiError=Readonly<{error:string}>;
export type GameResourceState=Readonly<Record<ResourceKey,string|number>>;
export type Profile=Readonly<{id:string;telegram_id:string;first_name:string;last_name:string|null;username:string|null;photo_url:string|null;gold:string|number;is_owner?:boolean;selected_avatar_code?:string|null}>;
export type Player=Readonly<{id:string;first_name:string;last_name:string|null;username:string|null;photo_url:string|null}>;
export type Message=Readonly<{id:string;sender_id:string;recipient_id:string;body:string;created_at:string;read_at:string|null}>;
export type Page<T>={players?:T[];messages?:T[];nextCursor:unknown};
export type GameState=Readonly<{membershipId:string;worldSlug:string;seasonNumber:number;seasonEndsAt:string;resources:GameResourceState;buildings:readonly {id:string;code:string;level:number;slot:string;x:number;y:number}[];troops:Readonly<Record<string,number>>;commanders:readonly {code:string;level:number}[];queues:readonly {id:string;type:string;payload:Readonly<Record<string,unknown>>;completesAt:string}[];castle:{x:number;y:number;skin:string|null}|null}>;
export type MapTile=Readonly<{kind:"player"|"npc"|"camp";x:number;y:number;name:string;membership_id:string|null;skin:string|null;faction:string|null;level:number|null;owner_membership_id?:string|null;owner_name?:string|null;capture_lock_until?:string|null}>;
export type Commander=Readonly<{code:string;display_name:string;asset_path:string;definition:Readonly<Record<string,unknown>>;enabled:boolean;level:number|null;tokens:number;emblems:number}>;
export type Clan=Readonly<{id:string;name:string;tag:string;leader_membership_id:string;member_count:number;my_role:string|null}>;
export type LeaderboardEntry=Readonly<{rank:number;membership_id:string;display_name:string;score:number|string;boss_damage:number|string;kills:number|string;clan_captures:number|string;boss_points:number|string;kill_points:number|string;capture_points:number|string;x:number|null;y:number|null}>;
export type BossState=Readonly<{active:boolean;season_number?:number;ends_at?:string;boss_starts_at?:string;state?:string;weakness?:{weak_class:string;resist_class:string;next_rotation_at:string};player_damage?:number|string;npc_score?:number|string;npc_count?:number}>;
export type BossHitResult=Readonly<{damage:number|string;total_damage:number|string;total_hits:number;loss_fraction:number;weak_class:string;resist_class:string}>;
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
