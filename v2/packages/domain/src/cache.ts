export type CachePolicy=Readonly<{ttlSeconds:0;maxValueBytes:0;private:boolean}>;
// Player-facing v2 data is deliberately not retained in an application cache.
// The browser and Worker also emit explicit no-store headers.
export const CACHE_POLICIES=Object.freeze({
 publicPlayerDirectory:{ttlSeconds:0,maxValueBytes:0,private:false},
 publicWorldMetadata:{ttlSeconds:0,maxValueBytes:0,private:false},
 privatePlayerState:{ttlSeconds:0,maxValueBytes:0,private:true},
 privateMessages:{ttlSeconds:0,maxValueBytes:0,private:true},
 walletAndPurchases:{ttlSeconds:0,maxValueBytes:0,private:true}
} satisfies Record<string,CachePolicy>);
export function scopedCacheKey(kind:string,playerId:string,worldId:string,seasonId:string):string {
 for(const v of [kind,playerId,worldId,seasonId])if(!v||v.includes(":"))throw new Error("invalid_cache_key_part");
 return ["rise:v2",kind,playerId,worldId,seasonId].join(":");
}
