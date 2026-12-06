import {resolveBattle} from "./rules.js";
import type {Army,BattleModifiers,BattleResolution,TroopClass} from "./rules.js";
type CombatClass=Exclude<TroopClass,"spy">;
export type CommanderFx={
 atk?:number;cls?:Partial<Record<CombatClass,number>>;weakTo?:CombatClass;weakPenalty?:number;
 speed?:number;camp?:number;energy?:number;loss?:number;home?:number;loot?:number;cap?:number;
 wall?:number;spy?:number;boss?:number;item?:number;heal?:number;lossUp?:number
};
export type CommanderDefinition=Readonly<{id:string;name:string;title:string;icon:string;image:string;gender:"زن"|"مرد";color:string;rarity:"افسانه‌ای"|"حماسی"|"نخبه";skill:{name:string;desc:string};lure:string;fx:CommanderFx}>;
export const COMMANDERS:readonly CommanderDefinition[]=Object.freeze([
 {id:"lagerta",name:"لاگرتا",title:"ملکه جنگ • مهاجم افسانه‌ای",icon:"👑",image:"assets/commanders/lagerta.webp",gender:"زن",color:"#d8a13b",rarity:"افسانه‌ای",skill:{name:"خشم ملکه",desc:"ضربه تهاجمی سنگین به خط مقدم دشمن"},lure:"بالاترین قدرت تهاجمی؛ اما در برابر کمانداران آسیب‌پذیر است.",fx:{atk:.34,cls:{inf:.12,cav:.12},weakTo:"archer",weakPenalty:.22}},
 {id:"ariana",name:"آریانا",title:"بانوی سواره‌نظام",icon:"🐎",image:"assets/commanders/ariana.webp",gender:"زن",color:"#5b91d6",rarity:"حماسی",skill:{name:"یورش برق‌آسا",desc:"افزایش قدرت و سرعت سواره‌نظام"},lure:"یورش سریع سواره‌نظام؛ در برابر نیزه‌داران گرفتار می‌شود.",fx:{cls:{cav:.38},speed:.28,weakTo:"spear",weakPenalty:.24}},
 {id:"morgana",name:"مورگانا",title:"فرمانده سایه‌ها",icon:"🌙",image:"assets/commanders/morgana.webp",gender:"زن",color:"#8d62c7",rarity:"حماسی",skill:{name:"کمین سایه",desc:"تقویت حمله غافلگیرانه و کاهش هزینه انرژی"},lure:"ضربه آغازین و عملیات غافلگیرانه؛ در نبرد طولانی ضعیف‌تر است.",fx:{camp:.45,atk:.12,energy:1,weakTo:"inf",weakPenalty:.2}},
 {id:"freya",name:"فریا",title:"بانوی سپرها",icon:"🛡️",image:"assets/commanders/freya.webp",gender:"زن",color:"#4d9873",rarity:"حماسی",skill:{name:"دیوار آهنین",desc:"کاهش تلفات و تقویت دفاع قلعه"},lure:"کاهش تلفات و تقویت دفاع؛ سرعت و قدرت حمله پایین‌تر.",fx:{loss:.28,home:.28,weakTo:"siege",weakPenalty:.2}},
 {id:"celine",name:"سلین",title:"فرمانده کمانداران",icon:"🏹",image:"assets/commanders/celine.webp",gender:"زن",color:"#d5dce8",rarity:"حماسی",skill:{name:"باران تیر",desc:"افزایش چشمگیر قدرت کمانداران"},lure:"آتش دوربرد و نابودی پیاده‌نظام؛ در برابر سواره‌نظام شکننده است.",fx:{cls:{archer:.42},weakTo:"cav",weakPenalty:.28}},
 {id:"rozhan",name:"روژان",title:"فرمانده یورش و غنیمت",icon:"🦅",image:"assets/commanders/rozhan.webp",gender:"زن",color:"#bd6247",rarity:"نخبه",skill:{name:"غنیمت‌گیری",desc:"افزایش غنیمت و ظرفیت حمل لشکر"},lure:"ظرفیت غنیمت بیشتر؛ در دفاع از قلعه آسیب‌پذیر است.",fx:{loot:.38,cap:.12,weakTo:"archer",weakPenalty:.18}},
 {id:"arthur",name:"آرتور",title:"شاه پیاده‌نظام",icon:"🦁",image:"assets/commanders/arthur.webp",gender:"مرد",color:"#b64d3f",rarity:"حماسی",skill:{name:"آرایش شاهانه",desc:"تقویت پیاده‌نظام و کاهش تلفات"},lure:"آرایش سنگین پیاده‌نظام؛ در برابر حمله دوربرد آسیب‌پذیر.",fx:{cls:{inf:.4},loss:.08,weakTo:"archer",weakPenalty:.22}},
 {id:"leon",name:"لئون",title:"گرگ میدان نبرد",icon:"⚔️",image:"assets/commanders/leon.webp",gender:"مرد",color:"#477eb7",rarity:"حماسی",skill:{name:"شکار سواران",desc:"یورش سواره‌نظام با سرعت بیشتر"},lure:"ضدحمله سریع و شکار سواره‌نظام؛ در برابر نیزه‌داران ضعیف است.",fx:{atk:.12,cls:{cav:.3},speed:.18,weakTo:"spear",weakPenalty:.25}},
 {id:"dragon",name:"دراگون",title:"ویرانگر قلعه‌ها",icon:"🐉",image:"assets/commanders/dragon.webp",gender:"مرد",color:"#7650a6",rarity:"حماسی",skill:{name:"شکاف دیوار",desc:"تقویت ماشین‌های محاصره و نفوذ به دیوار"},lure:"ماشین‌های محاصره و شکستن دیوار؛ در میدان باز آسیب‌پذیر.",fx:{cls:{siege:.48},wall:.45,weakTo:"cav",weakPenalty:.24}},
 {id:"victor",name:"ویکتور",title:"استاد تاکتیک",icon:"♟️",image:"assets/commanders/victor.webp",gender:"مرد",color:"#58805a",rarity:"نخبه",skill:{name:"آرایش تاکتیکی",desc:"تقویت متوازن ترکیب‌های چندکلاسه"},lure:"تقویت ارتش‌های ترکیبی؛ در ارتش تک‌کلاسه اثر کمتری دارد.",fx:{atk:.1,cls:{inf:.1,spear:.1,archer:.1,cav:.1,siege:.1},weakTo:"spear",weakPenalty:.16}},
 {id:"elric",name:"الریک",title:"نگهبان پادشاهی",icon:"🏰",image:"assets/commanders/elric.webp",gender:"مرد",color:"#c4cbd8",rarity:"حماسی",skill:{name:"آخرین سنگر",desc:"افزایش مقاومت مدافعان و حفظ سربازان"},lure:"دفاع و حفظ جان سربازان؛ در حمله قدرت کمتری دارد.",fx:{loss:.24,home:.35,weakTo:"siege",weakPenalty:.24}},
 {id:"kayan",name:"کایان",title:"شکارچی فرماندهان",icon:"☠️",image:"assets/commanders/kayan.webp",gender:"مرد",color:"#8a64a5",rarity:"نخبه",skill:{name:"شکار سران",desc:"افزایش قدرت در نبرد با ارتش فرمانده‌دار"},lure:"برتری در نبرد با ارتش‌های فرمانده‌دار؛ در برابر نیروهای بی‌فرمانده معمولی است.",fx:{atk:.18,spy:.2,weakTo:"inf",weakPenalty:.18}}
]);
export const MAX_COMMANDER_LEVEL=10,MAX_UNLOCKED_COMMANDERS=4,COMMANDER_TOKEN_KEEP_LEVELS=[10,20,30] as const;
export const commanderUpgradeCost=(currentLevel:number)=>Math.ceil(currentLevel/2);
export const commanderScale=(level:number)=>1+.12*(Math.max(1,level)-1);
export function commanderEffects(id:string,level:number):CommanderFx{
 const commander=COMMANDERS.find(c=>c.id===id);if(!commander)throw new Error("unknown_commander");
 if(!Number.isInteger(level)||level<1||level>MAX_COMMANDER_LEVEL)throw new RangeError("invalid_commander_level");
 const scale=commanderScale(level),out:CommanderFx={};
 for(const [key,value] of Object.entries(commander.fx)){
  if(key==="cls"){out.cls={};for(const [cls,n] of Object.entries(value as Record<CombatClass,number>))out.cls[cls as CombatClass]=n*scale}
  else if(key==="energy")out.energy=level>=6?2:1;
  else if(key==="weakTo")out.weakTo=value as CombatClass;
  else if(typeof value==="number"){
   const n=value*scale;
   switch(key){
    case "atk":out.atk=n;break;case "weakPenalty":out.weakPenalty=n;break;case "speed":out.speed=n;break;
    case "camp":out.camp=n;break;case "loss":out.loss=n;break;case "home":out.home=n;break;
    case "loot":out.loot=n;break;case "cap":out.cap=n;break;case "wall":out.wall=n;break;
    case "spy":out.spy=n;break;case "boss":out.boss=n;break;case "item":out.item=n;break;
    case "heal":out.heal=n;break;case "lossUp":out.lossUp=n;break;
   }
  }
 }
 return out;
}
export function commanderBattleModifiers(fx:CommanderFx,extra:{atk?:number;wall?:number}={}):BattleModifiers{
 const cls:Partial<Record<CombatClass,number>>={};for(const [k,v] of Object.entries(fx.cls??{}))cls[k as CombatClass]=1+v;
 const result:BattleModifiers={atk:(1+(fx.atk??0))*(1+(extra.atk??0)),cls,wallIgnore:Math.min(.9,(fx.wall??0)+(extra.wall??0)),lossMul:1-(fx.loss??0)+(fx.lossUp??0)};
 if(fx.weakTo)result.weakTo=fx.weakTo;
 if(fx.weakPenalty!==undefined)result.weakPenalty=fx.weakPenalty;
 return result;
}
export function commanderEnergyCost(moveCost:number,fx:CommanderFx):number{return Math.max(2,moveCost-(fx.energy??0))}
export function commanderMarchCapacity(base:number,fx:CommanderFx):number{return Math.min(70000,Math.floor(base*(1+(fx.cap??0))))}
export function freeCommanders(unlocked:readonly string[],busy:readonly string[]):string[]{const occupied=new Set(busy);return unlocked.filter(id=>!occupied.has(id))}

/** Shared deterministic formula; only the server may persist its result. */
export function resolveBattleWithCommander(attacker:Army,defender:Army,wallLevel:number,commanderCode:string|null,commanderLevel:number|null):BattleResolution{
 if(!Number.isSafeInteger(wallLevel)||wallLevel<0||wallLevel>30)throw new RangeError("invalid_wall_level");
 if(commanderCode===null){
  if(commanderLevel!==null)throw new RangeError("invalid_commander_state");
  return resolveBattle(attacker,defender,wallLevel);
 }
 if(commanderLevel===null)throw new RangeError("invalid_commander_state");
 return resolveBattle(attacker,defender,wallLevel,15,commanderBattleModifiers(commanderEffects(commanderCode,commanderLevel)));
}
