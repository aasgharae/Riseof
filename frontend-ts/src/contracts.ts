import type { LegacyApi } from "./legacy-api.js";

/** Stable typed contracts for the classic RISE interface.
 * These describe the existing online game; they do not change its runtime or save format.
 */

export type ResourceId = "food" | "wood" | "stone" | "iron" | "gold";
export type ResourceBag = Record<ResourceId, number>;

export interface Point {
  x: number;
  y: number;
}

export type NpcFaction =
  | "siah-jamegan"
  | "daylamian"
  | "espahbadan"
  | "ziyarid"
  | "bavandid";

export interface TelegramMiniAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

export interface PlayerProfile {
  id: string;
  name: string;
  avatarId: string;
  title?: string;
  bio?: string;
}

export interface BuildingState {
  id: string;
  type: string;
  x: number;
  y: number;
  level: number;
}

export interface TroopBag {
  swordsman?: number;
  spearman?: number;
  archer?: number;
  axeman?: number;
  guard?: number;
  cavalry?: number;
  camel?: number;
  knight?: number;
  royal?: number;
  ram?: number;
  ballista?: number;
  catapult?: number;
  spy?: number;
}

export interface LegacyPlayerState {
  v: number;
  day: number;
  resources: ResourceBag;
  buildings: BuildingState[];
  upgrades: unknown[];
  training: Record<string, unknown[]>;
  troops: TroopBag;
  marches: unknown[];
  camps: unknown[];
  profile?: PlayerProfile;
  homePos?: Point;
  [extension: string]: unknown;
}

export interface LegacyMapPlayer {
  id: string;
  name: string;
  x: number;
  y: number;
  faction?: NpcFaction | null;
  isNpc?: boolean;
}

export interface LegacyMapPayload {
  players: LegacyMapPlayer[];
  [extension: string]: unknown;
}

export interface LegacySnapshot {
  player_id: string;
  state: LegacyPlayerState;
  gold?: number;
  stateVersion?: number;
  [extension: string]: unknown;
}

export interface LegacyLoginResult {
  token: string;
  user: TelegramMiniAppUser;
}

export interface LegacyOnlineSession {
  api: LegacyApi;
  user: TelegramMiniAppUser;
  player: { id: string };
  snapshot: LegacyPlayerState & { resourceAuthority?: boolean };
  map: LegacyMapPayload;
}

/** Screens already implemented by the classic app's sheet renderer. */
export type ClassicSheetId =
  | "build"
  | "train"
  | "attack"
  | "detail"
  | "search"
  | "reports"
  | "empire"
  | "board"
  | "hospital"
  | "quests"
  | "cmd"
  | "boss"
  | "campSetup"
  | "mapcell"
  | "msgs"
  | "mapmenu"
  | "clan"
  | "clanchat"
  | "shop"
  | "profile"
  | "settings"
  | "admin"
  | "help";

export type ClassicDrawerId =
  | "profile"
  | "quests"
  | "board"
  | "empire"
  | "clan"
  | "msgs"
  | "reports"
  | "shop"
  | "settings"
  | "admin"
  | "help";
