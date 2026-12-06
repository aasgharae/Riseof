export type Profile={id:string;telegram_id:string;first_name:string;last_name:string|null;username:string|null;photo_url:string|null;gold:string|number;is_owner?:boolean;selected_avatar_code?:string|null};
export type Player={id:string;first_name:string;last_name:string|null;username:string|null;photo_url:string|null};
export type Message={id:string;sender_id:string;recipient_id:string;body:string;created_at:string;read_at:string|null};
type Page<T>={players?:T[];messages?:T[];nextCursor:unknown};
export class Api {
 constructor(private base:string,private initData:string){}
 private async request<T>(path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(this.base+path,{...init,cache:"no-store",headers:{"content-type":"application/json","x-telegram-init-data":this.initData,...init.headers}});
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
 map(x:number,y:number,radius=12){const p=new URLSearchParams({x:String(x),y:String(y),radius:String(radius)});return this.request<{center:{x:number;y:number};own:{x:number;y:number}|null;tiles:MapTile[]}>("/api/v2/map?"+p)}
 upgradeBuilding(buildingId:string,idempotencyKey:string){return this.request("/api/v2/buildings/upgrade",{method:"POST",body:JSON.stringify({buildingId,idempotencyKey})})}
 train(code:string,count:number,idempotencyKey:string){return this.request("/api/v2/troops/train",{method:"POST",body:JSON.stringify({code,count,idempotencyKey})})}
 commanders(){return this.request<{commanders:Commander[]}>("/api/v2/commanders")}
 unlockCommander(code:string){return this.request("/api/v2/commanders/unlock",{method:"POST",body:JSON.stringify({code})})}
 upgradeCommander(code:string){return this.request("/api/v2/commanders/upgrade",{method:"POST",body:JSON.stringify({code})})}
 clans(){return this.request<{clans:Clan[]}>("/api/v2/clans")}
 createClan(name:string,tag:string){return this.request("/api/v2/clans",{method:"POST",body:JSON.stringify({name,tag})})}
 requestClan(clanId:string){return this.request("/api/v2/clans/request",{method:"POST",body:JSON.stringify({clanId})})}



 leaderboard(){return this.request<{players:LeaderboardEntry[]}>("/api/v2/leaderboard?limit=100")}
 seasonHistory(){return this.request<{seasons:Array<{season_number:number;rank:number;total:number;score:number|string;gold:number|string;emblems:number;reward_label:string;ends_at:string}>}>("/api/v2/seasons/history")}
 hitBoss(commanderCode?:string){return this.request<{damage:number|string;total_damage:number|string;total_hits:number;loss_fraction:number;weak_class:string;resist_class:string}>("/api/v2/boss/hit",{method:"POST",body:JSON.stringify({commanderCode:commanderCode??null})})}\n boss(){return this.request<BossState>("/api/v2/boss")}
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

export type GameState={membershipId:string;worldSlug:string;seasonNumber:number;seasonEndsAt:string;resources:{food:number|string;wood:number|string;stone:number|string;iron:number|string};buildings:Array<{id:string;code:string;level:number;slot:string;x:number;y:number}>;troops:Record<string,number>;commanders:Array<{code:string;level:number}>;queues:Array<{id:string;type:string;payload:Record<string,unknown>;completesAt:string}>;castle:{x:number;y:number;skin:string|null}|null};
export type MapTile={kind:"player"|"npc";x:number;y:number;name:string;membership_id:string|null;skin:string|null;faction:string|null;level:number|null};
export type Commander={code:string;display_name:string;asset_path:string;definition:Record<string,unknown>;enabled:boolean;level:number|null;tokens:number;emblems:number};
export type Clan={id:string;name:string;tag:string;leader_membership_id:string;member_count:number;my_role:string|null};

export type LeaderboardEntry={rank:number;membership_id:string;display_name:string;score:number|string;x:number|null;y:number|null};
export type BossState={active:boolean;season_number?:number;ends_at?:string;boss_starts_at?:string;state?:string;weakness?:{weak_class:string;resist_class:string;next_rotation_at:string};player_damage?:number|string;npc_score?:number|string;npc_count?:number};
