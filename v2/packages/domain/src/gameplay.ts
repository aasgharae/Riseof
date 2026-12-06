export const MAX_ARMY_PER_PLAYER = 10_000_000;
export type ResourceBundle = Readonly<{food:bigint;wood:bigint;stone:bigint;iron:bigint}>;
export function addResources(current:ResourceBundle,production:ResourceBundle):ResourceBundle {
 const keys=["food","wood","stone","iron"] as const;
 const next={} as Record<(typeof keys)[number],bigint>;
 for(const key of keys){if(current[key]<0n||production[key]<0n)throw new RangeError("negative_resource");next[key]=current[key]+production[key]}
 return next;
}
export function assertArmyTotal(counts:readonly bigint[]):bigint {
 let total=0n;for(const count of counts){if(count<0n)throw new RangeError("negative_troops");total+=count}
 if(total>BigInt(MAX_ARMY_PER_PLAYER))throw new RangeError("army_limit_exceeded");return total;
}
export const BASE_AVATARS = Object.freeze([
 {code:"sarbadar-king",asset:"assets/avatars/sarbadar-king.jpg",gender:"male"},
 {code:"zoroastrian-king",asset:"assets/avatars/zoroastrian-king.jpg",gender:"male"},
 {code:"shirazi-queen",asset:"assets/avatars/shirazi-queen.jpg",gender:"female"},
 {code:"warrior-queen",asset:"assets/avatars/warrior-queen.jpg",gender:"female"}
] as const);
export const COMMANDERS = Object.freeze([
 "ariana","arthur","celine","dragon","elric","freya","kayan","lagerta","leon","morgana","rozhan","victor"
] as const);
export const NPC_FACTIONS = Object.freeze([
 {code:"siah-jamegan",name:"سیاه‌جامگان",color:"#171717",symbol:"shield"},
 {code:"daylamian",name:"دیلمیان",color:"#25834a",symbol:"leaf"},
 {code:"espahbadan",name:"اسپهبدان",color:"#2878c7",symbol:"spear"},
 {code:"ziyarid",name:"زیاریان",color:"#e5c52b",symbol:"moon"},
 {code:"bavandid",name:"باوندیان",color:"#8b5a2b",symbol:"sun"}
] as const);
