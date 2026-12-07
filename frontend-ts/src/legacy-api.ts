import type {
  LegacyLoginResult,
  LegacyMapPayload,
  LegacySnapshot,
  ResourceId,
  LegacyPlayerState
} from "./contracts.js";

/** Typed surface of online/client/api.js.
 * The classic API remains authoritative until a separately tested backend adapter is ready.
 */
export interface LegacyApi {
  loginWithTelegram(initData: string): Promise<LegacyLoginResult>;
  me(): Promise<unknown>;
  adminOverview(): Promise<{ owner?: boolean; [key: string]: unknown }>;
  worlds(): Promise<unknown>;
  snapshot(world?: string): Promise<{ snapshot: LegacySnapshot; resourceAuthority?: boolean }>;
  map(world?: string): Promise<LegacyMapPayload>;
  importLegacyState(state: LegacyPlayerState, world?: string): Promise<unknown>;
  syncPlayerState(
    state: LegacyPlayerState,
    expectedStateVersion: number,
    resourceDelta?: Partial<Record<ResourceId, number>>,
    world?: string
  ): Promise<unknown>;
  buyResourcePack(resource: ResourceId, amount: number, world?: string): Promise<unknown>;
  command(command: {
    action: string;
    world?: string;
    payload?: Record<string, unknown>;
    requestId?: string;
  }): Promise<unknown>;
  train(
    troopId: string,
    count: number,
    barracksId?: string,
    world?: string,
    instant?: boolean
  ): Promise<unknown>;
  upgrade(buildingId: string, world?: string): Promise<unknown>;
  collect(world?: string): Promise<unknown>;
  battleReports(limit?: number): Promise<unknown>;
  clans(world?: string): Promise<unknown>;
  createClan(name: string): Promise<unknown>;
  logout(): void;
}
