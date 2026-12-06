export type MessageOrder=Readonly<{createdAt:string;id:string}>;
export function compareNewestFirst(a:MessageOrder,b:MessageOrder):number {const t=b.createdAt.localeCompare(a.createdAt);return t||b.id.localeCompare(a.id)}
export const PLAYER_DIRECTORY_DEFAULT_PAGE_SIZE=30; export const PLAYER_DIRECTORY_MAX_PAGE_SIZE=100;
export function clampPageSize(size:number):number {if(!Number.isFinite(size))return PLAYER_DIRECTORY_DEFAULT_PAGE_SIZE;return Math.min(PLAYER_DIRECTORY_MAX_PAGE_SIZE,Math.max(1,Math.trunc(size)))}
