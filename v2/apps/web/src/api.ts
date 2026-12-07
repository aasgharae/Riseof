import type {Profile,Player,Message,Page,GameState,MapTile,Commander,Clan,LeaderboardEntry,BossState,BossHitResult} from "@rise/shared/contracts";
export type {Profile,Player,Message,GameState,MapTile,Commander,Clan,LeaderboardEntry,BossState} from "../../../packages/shared/src/contracts.js";
export type MarchState={id:string;target_x:number;target_y:number;troops:Record<string,number>;status:string;arrives_at:string;commander_code:string|null;speedup_seconds:number;result:Record<string,unknown>|null;created_at:string;march_type?:string};
export type ShieldState={shield:{active:boolean;expires_at:string|null;source:string;free_claimed:boolean};products:Array<{code:"shield_12h"|"shield_24h";duration:string;gold_cost:number|string|null;enabled:boolean}>};
export type ActivityState={
 hospital:{level:number;wounded:number;troops:Array<{code:string;wounded:number;quantity:number}>;queue:{id:string;troopCode:string;quantity:string;completesAt:string}|null};
 quests:Array<{code:string;period:string;title:string;description:string;target_amount:number|string;progress:number|string;status:string;reward_gold:number|string;period_start:string}>;
 achievements:Array<{code:string;title:string;description:string;target_amount:number|string;progress:number|string;reward_gold:number|string;completed_at:string|null;claimed_at:string|null}>;
};
export type NpcRaidState={raids:Array<{id:string;npc_name:string;raid_troops:Record<string,number>;attack_power:number|string;scheduled_at:string;resolves_at:string;status:string;result:Record<string,unknown>|null}>};
export type SeasonalShopState={tokenBalance:number|string;items:Array<{item_code:string;name:string;category:string;metadata:Record<string,unknown>;token_cost:number;owned:boolean}>};
export type WeeklyLeaderboard={weekStart:string;players:Array<{rank:number;membership_id:string;display_name:string;score:number|string;battle_wins:number;kills:number|string;npc_captures:number;boss_damage:number|string;marches:number}>};
export type ClanDashboard={
 clan:{id:string;name:string;tag:string;leader_membership_id:string;my_role:string;member_count:number}|null;
 members:Array<{membership_id:string;display_name:string;role:string;joined_at:string}>;
 requests:Array<{id:string;membership_id:string;display_name:string;requested_at:string}>;
 messages:Array<{id:string;body:string;created_at:string;sender_membership_id:string;display_name:string}>;
};
export class Api {
 constructor(private base:string,private initData:string){}
 private async request<T>(path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(this.base+path,{...init,signal:init.signal??AbortSignal.timeout(15000),cache:"no-store",headers:{"content-type":"application/json","x-telegram-init-data":this.initData,...init.headers}});
  const body:unknown=await response.json();
  if(!response.ok){const message=typeof body==="object"&&body!==null&&"error" in body&&typeof body.error==="string"?body.error:"request_failed";throw new Error(message)}
  return body as T;
 }
 me(){return this.request<Profile>("/api/v2/me")}
 join(worldSlug:string){return this.request<{gold_balance:string;gold_credited:string}>("/api/v2/seasons/join",{method:"POST",body:JSON.stringify({worldSlug})})}
 players(q="",before?:string){const p=new URLSearchParams({limit:"40"});if(q)p.set("q",q);if(before)p.set("before",before);return this.request<Page<Player>>("/api/v2/chat/players?"+p)}
 messages(peer:string,before?:{before:string;beforeId:string}){const p=new URLSearchParams({with:peer,limit:"40"});if(before){p.set("before",before.before);p.set("beforeId",before.beforeId)}return this.request<Page<Message>>("/api/v2/chat/messages?"+p)}
 send(recipientId:string,text:string){return this.request("/api/v2/chat/messages",{method:"POST",body:JSON.stringify({recipientId,text})})}

 gameState(){return this.request<GameState|null>("/api/v2/game/state")}
 marches(){return this.request<{marches:MarchState[]}>("/api/v2/marches")}
 launchMarch(targetX:number,targetY:number,troops:Record<string,number>,commanderCode:string|null,reference:string){return this.request<Record<string,unknown>>("/api/v2/marches/launch",{method:"POST",body:JSON.stringify({targetX,targetY,troops,commanderCode,reference})})}
 launchCamp(targetX:number,targetY:number,troops:Record<string,number>,commanderCode:string|null,reference:string){return this.request<Record<string,unknown>>("/api/v2/camps/launch",{method:"POST",body:JSON.stringify({targetX,targetY,troops,commanderCode,reference})})}
 recallCamp(reference:string){return this.request<Record<string,unknown>>("/api/v2/camps/recall",{method:"POST",body:JSON.stringify({reference})})}
 speedUpMarch(marchId:string,minutes:5|15|30|60,reference:string){return this.request<Record<string,unknown>>("/api/v2/marches/speed-up",{method:"POST",body:JSON.stringify({marchId,minutes,reference})})}
 battleAction(action:"attack"|"spy",targetX:number,targetY:number,troops:Record<string,number>,reference:string,commanderCode?:string|null){return this.request<Record<string,unknown>>("/api/v2/battle/action",{method:"POST",body:JSON.stringify({action,targetX,targetY,troops,reference,commanderCode:commanderCode??null})})}
 battleReports(limit=20){return this.request<{reports:Array<{battle_id:string;report:Record<string,unknown>;created_at:string}>}>("/api/v2/battle/reports?limit="+limit)}
 map(x:number,y:number,radius=12){const p=new URLSearchParams({x:String(x),y:String(y),radius:String(radius)});return this.request<{center:{x:number;y:number};own:{x:number;y:number}|null;tiles:MapTile[]}>("/api/v2/map?"+p)}
 worldMap(){return this.request<{width:number;height:number;own:{x:number;y:number}|null;tiles:MapTile[]}>("/api/v2/world-map")}
 upgradeBuilding(buildingId:string,idempotencyKey:string){return this.request("/api/v2/buildings/upgrade",{method:"POST",body:JSON.stringify({buildingId,idempotencyKey})})}
 train(code:string,count:number,idempotencyKey:string){return this.request("/api/v2/troops/train",{method:"POST",body:JSON.stringify({code,count,idempotencyKey})})}
 speedUpTraining(queueId:string,minutes:5|15|30|60,reference:string){return this.request("/api/v2/training/speed-up",{method:"POST",body:JSON.stringify({queueId,minutes,reference})})}
 commanders(){return this.request<{commanders:Commander[]}>("/api/v2/commanders")}
 unlockCommander(code:string){return this.request("/api/v2/commanders/unlock",{method:"POST",body:JSON.stringify({code})})}
 upgradeCommander(code:string){return this.request("/api/v2/commanders/upgrade",{method:"POST",body:JSON.stringify({code})})}
 clans(){return this.request<{clans:Clan[]}>("/api/v2/clans")}
 clanDashboard(){return this.request<ClanDashboard>("/api/v2/clans/me")}
 reviewClanRequest(requestId:string,approve:boolean){return this.request("/api/v2/clans/review",{method:"POST",body:JSON.stringify({requestId,approve})})}
 leaveClan(){return this.request("/api/v2/clans/leave",{method:"POST",body:JSON.stringify({})})}
 kickClanMember(targetMembershipId:string){return this.request("/api/v2/clans/kick",{method:"POST",body:JSON.stringify({targetMembershipId})})}
 setClanRole(targetMembershipId:string,role:"member"|"officer"){return this.request("/api/v2/clans/role",{method:"POST",body:JSON.stringify({targetMembershipId,role})})}
 clanMessages(text:string){return this.request("/api/v2/clans/messages",{method:"POST",body:JSON.stringify({text})})}
 createClan(name:string,tag:string){return this.request("/api/v2/clans",{method:"POST",body:JSON.stringify({name,tag})})}
 requestClan(clanId:string){return this.request("/api/v2/clans/request",{method:"POST",body:JSON.stringify({clanId})})}



 activities(){return this.request<ActivityState>("/api/v2/activities")}
 npcRaids(){return this.request<NpcRaidState>("/api/v2/npc-raids")}
 seasonalShop(){return this.request<SeasonalShopState>("/api/v2/shop/seasonal")}
 buySeasonalItem(itemCode:string,reference:string){return this.request<{token_balance:number|string;item_code:string;quantity:number}>("/api/v2/shop/seasonal/purchase",{method:"POST",body:JSON.stringify({itemCode,reference})})}
 ambushCamp(targetX:number,targetY:number,troops:Record<string,number>,commanderCode:string|null,reference:string){return this.request<Record<string,unknown>>("/api/v2/camps/ambush",{method:"POST",body:JSON.stringify({targetX,targetY,troops,commanderCode,reference})})}
 heal(code:string,quantity:number,reference:string){return this.request("/api/v2/hospital/heal",{method:"POST",body:JSON.stringify({troopCode:code,quantity,reference})})}
 claimQuest(code:string){return this.request("/api/v2/quests/claim",{method:"POST",body:JSON.stringify({code})})}
 claimAchievement(code:string){return this.request("/api/v2/achievements/claim",{method:"POST",body:JSON.stringify({code})})}
 weeklyLeaderboard(){return this.request<WeeklyLeaderboard>("/api/v2/leaderboard/weekly")}
 shield(){return this.request<ShieldState>("/api/v2/shield")}
 buyShield(productCode:"shield_12h"|"shield_24h",reference:string){return this.request<{gold_balance:string|number;expires_at:string;extended_hours:number}>("/api/v2/shop/shield",{method:"POST",body:JSON.stringify({productCode,reference})})}
 leaderboard(){return this.request<{players:LeaderboardEntry[]}>("/api/v2/leaderboard?limit=100")}
 seasonHistory(){return this.request<{seasons:Array<{season_number:number;rank:number;total:number;score:number|string;gold:number|string;emblems:number;reward_label:string;ends_at:string}>}>("/api/v2/seasons/history")}
 hitBoss(commanderCode?:string){return this.request<BossHitResult>("/api/v2/boss/hit",{method:"POST",body:JSON.stringify({commanderCode:commanderCode??null})})}
 boss(){return this.request<BossState>("/api/v2/boss")}
 bossBoard(){return this.request<{players:Array<{display_name:string;damage:number|string;hits:number}>}>("/api/v2/boss/board")}
 cosmetics(){return this.request<{selectedAvatar:string|null;avatars:Array<{code:string;asset_path:string;gender:string}>;frames:Array<{code:string;name:string;metadata:Record<string,unknown>;quantity:number}>;season:{id:string;hero_skin_code:string|null;castle_skin_code:string|null}|null;ownedSeasonal:Array<{code:string;name:string;category:string;metadata:Record<string,unknown>}>;catalog:Array<{code:string;name:string;category:string;metadata:Record<string,unknown>}>}>("/api/v2/cosmetics")}
 setAvatar(code:string){return this.request("/api/v2/profile/avatar",{method:"POST",body:JSON.stringify({code})})}
 setHeroSkin(code:string){return this.request("/api/v2/profile/hero-skin",{method:"POST",body:JSON.stringify({code})})}
 setCastleSkin(code:string){return this.request("/api/v2/profile/castle-skin",{method:"POST",body:JSON.stringify({code})})}
 buyFrame(code:string,reference:string){return this.request("/api/v2/shop/profile-frame",{method:"POST",body:JSON.stringify({code,reference})})}
 adminOverview(){return this.request<Record<string,number|string>>("/api/v2/admin/overview")}
 adminPlayers(q=""){return this.request<{players:Array<{id:string;telegram_id:string;first_name:string;username:string|null;is_banned:boolean;gold:string|number}>}>("/api/v2/admin/players?q="+encodeURIComponent(q))}
 adminGold(telegramId:string,delta:number,reason:string,referenceKey:string){return this.request("/api/v2/admin/gold",{method:"POST",body:JSON.stringify({telegramId,delta,reason,referenceKey})})}
 adminBan(telegramId:string,banned:boolean,referenceKey:string){return this.request("/api/v2/admin/ban",{method:"POST",body:JSON.stringify({telegramId,banned,referenceKey})})}
 markRead(senderId:string){return this.request<{updated:number}>("/api/v2/chat/read",{method:"POST",body:JSON.stringify({senderId})})}
}


