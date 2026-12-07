import type { LegacyMapPayload, LegacyPlayerState, LegacySnapshot, ResourceId, ResourceBag, TelegramMiniAppUser } from "./contracts.js";
export interface LegacyLoginResult { token: string; user: TelegramMiniAppUser & { name?: string }; }
export interface LegacySnapshotResult { snapshot: LegacySnapshot; resourceAuthority?: boolean; }
export interface LegacyCommand { action: string; world?: string; payload?: Record<string, unknown>; requestId?: string; }
export interface PointLike { x: number; y: number; }
export interface LegacyApi {
 loginWithTelegram(initData: string): Promise<LegacyLoginResult>; me(): Promise<unknown>;
 adminOverview(): Promise<{ owner?: boolean; [key: string]: unknown }>;
 adminAction(action: string, payload?: Record<string, unknown>): Promise<unknown>; worlds(): Promise<unknown>;
 snapshot(world?: string): Promise<LegacySnapshotResult>;
 importLegacyState(state: LegacyPlayerState | Record<string, unknown>, world?: string): Promise<{ state?: LegacyPlayerState; stateVersion?: number }>;
 syncPlayerState(state: Record<string, unknown>, expectedStateVersion: number, resourceDelta?: Partial<Record<ResourceId, number>>, world?: string): Promise<{ stateVersion?: number; state?: LegacyPlayerState; resources?: Partial<ResourceBag>; leaderboard?: Record<string, unknown> }>;
 buyResourcePack(resource: ResourceId, amount: number, world?: string): Promise<unknown>; map(world?: string): Promise<LegacyMapPayload>;
 npcSettlements(): Promise<unknown>; bootstrapNpcSettlements(settlements: Array<{id:string;x:number;y:number;level:number}>): Promise<unknown>;
 attackNpc(npcId:string,troops:Record<string,number>,commandId?:string|null):Promise<unknown>;
 syncLeaderboard(payload:Record<string,unknown>):Promise<unknown>; pvpAttack(targetPlayerId:string,troops:Record<string,number>):Promise<unknown>;
 marches():Promise<{marches?:Array<Record<string,unknown>>}>; battleReports(limit?:number):Promise<unknown>;
 seasonWinners(season?:number|string|null,world?:string):Promise<{winners?:Array<Record<string,unknown>>}>;
 seasonAchievements():Promise<unknown>; claimBattleLoot():Promise<{loot?:Partial<ResourceBag>;claimedReportIds?:string[]}>;
 createMarch(targetPlayerId:string,troops:Record<string,number>,origin:PointLike,destination:PointLike,commandId?:string|null):Promise<unknown>;
 recallMarch(marchId:string):Promise<unknown>; setCastleSkin(castleSkinId:string):Promise<unknown>; setCastlePosition(x:number,y:number):Promise<unknown>;
 spendGold(amount:number,reason:string,world?:string):Promise<unknown>; command(command:LegacyCommand):Promise<unknown>;
 collect(world?:string):Promise<unknown>; upgrade(buildingId:string,world?:string):Promise<unknown>;
 train(troopId:string,count:number,barracksId?:string,world?:string,instant?:boolean):Promise<unknown>;
 speedUpgrade(buildingId:string,world?:string):Promise<unknown>; speedAll(world?:string):Promise<unknown>;
 speedTraining(barracksId:string,world?:string):Promise<unknown>; cancelTraining(barracksId:string,index:number,world?:string):Promise<unknown>;
 clans(world?:string):Promise<unknown>; createClan(name:string):Promise<unknown>;
 clanAction(clanId:string,action:string,payload?:Record<string,unknown>):Promise<unknown>;
 chatHistory(options?:{peerId?:string;clanId?:string}):Promise<unknown>; sendChat(payload:Record<string,unknown>):Promise<unknown>; logout():void;
}
