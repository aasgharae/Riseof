import type { LegacyApi } from "./legacy-api.js";
export type ResourceId = "food" | "wood" | "stone" | "iron" | "gold";
export type ResourceBag = Record<ResourceId, number>;
export interface Point { x: number; y: number; }
export type NpcFaction = "siah-jamegan" | "daylamian" | "espahbadan" | "ziyarid" | "bavandid";
export interface TelegramMiniAppUser { id: number; first_name?: string; last_name?: string; username?: string; name?: string; photo_url?: string; }
export interface PlayerProfile { id: string; name: string; avatarId: string; title?: string; bio?: string; }
export interface BuildingState { id: string; type: string; x: number; y: number; level: number; }
export interface TroopBag { swordsman?: number; spearman?: number; archer?: number; axeman?: number; guard?: number; cavalry?: number; camel?: number; knight?: number; royal?: number; ram?: number; ballista?: number; catapult?: number; spy?: number; }
export interface LegacyPlayerState { v?: number; day?: number; resources?: Partial<ResourceBag>; buildings?: BuildingState[]; upgrades?: unknown[]; training?: Record<string, unknown[]>; troops?: TroopBag; marches?: unknown[]; camps?: unknown[]; profile?: PlayerProfile; homePos?: Point; [extension: string]: unknown; }
export interface LegacyMapPlayer { player_id: string; map_slot: number; display_name?: string; state?: LegacyPlayerState & { leaderboard?: Record<string, unknown> }; clan_id?: string | null; clan_emblem?: string; clan_color?: string; castle_skin_id?: string | null; online?: boolean; }
export interface LegacyMapPayload { players: LegacyMapPlayer[]; [extension: string]: unknown; }
export interface LegacySnapshot { player_id: string; state?: LegacyPlayerState & { stateVersion?: number }; gold?: number; stateVersion?: number; display_name?: string; seasonResetAt?: string; [extension: string]: unknown; }
export interface LegacyOnlineSession { api: LegacyApi; user: TelegramMiniAppUser; player: { id: string }; snapshot: LegacySnapshot & { resourceAuthority?: boolean }; map: LegacyMapPayload; }
export type ClassicSheetId = "build" | "train" | "attack" | "detail" | "search" | "reports" | "empire" | "board" | "hospital" | "quests" | "cmd" | "boss" | "campSetup" | "mapcell" | "msgs" | "mapmenu" | "clan" | "clanchat" | "shop" | "profile" | "settings" | "admin" | "help";
export type ClassicDrawerId = "profile" | "quests" | "board" | "empire" | "clan" | "msgs" | "reports" | "shop" | "settings" | "admin" | "help";
