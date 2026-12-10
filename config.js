export const CONFIG={seasonLength:45,dayMs:86400000,tickMs:1000};

// ---- اقتصاد متعادل: شروع محدود و رشد تدریجی ----
export const START_RESOURCES={food:100000,wood:100000,stone:100000,iron:100000,gold:0};
export const SEASON_START_RESOURCES={food:10000,wood:10000,stone:10000,iron:10000,gold:0};
export const STORAGE_BASE=10000;
export const BATCH_OPTIONS=[1,10,100,1000,10000];
export const MAX_LEVEL=30;

// ---- جهان بزرگ‌تر ----
export const WORLD_W=800,WORLD_H=560;
export const CASTLE_COUNT=600;

// ---- ۵ قبیله بزرگ NPC: هر کدام قلمرو، رنگ و نام خودشان را دارند ----
export const FACTIONS=[
 {id:'wolf',name:'سیاه‌جامگان',icon:'☠',color:'#24262b'},
 {id:'falcon',name:'دیلمیان',icon:'♌',color:'#39804f'},
 {id:'dragon',name:'اسپهبدان',icon:'🦅',color:'#347da8'},
 {id:'bear',name:'زیاریان',icon:'☾',color:'#d5aa28'},
 {id:'serpent',name:'باوندیان',icon:'☀',color:'#8a603d'}];

// قلمرو قبیله‌ها: جهان به ۵ قطاع زاویه‌ای دور مرکز تقسیم می‌شود
export function factionAt(x,y){
  const cx=WORLD_W/2,cy=WORLD_H/2;
  let a=Math.atan2(y-cy,x-cx);if(a<0)a+=Math.PI*2;
  const idx=Math.floor(a/(Math.PI*2/FACTIONS.length))%FACTIONS.length;
  return{...FACTIONS[idx],idx};}

// سطح قلعه بر اساس فاصله از خانه: نزدیک‌ها ضعیف، دورها قوی
export function tribeLevelAt(distRatio){
  return 1+Math.floor((MAX_LEVEL-1)*Math.pow(Math.max(0,Math.min(1,distRatio)),0.75));}

// ---- troops: 12 types, no gold in costs (gold is only for speed-ups) ----
export const TROOPS={
swordsman:{name:'شمشیرزن',icon:'🗡️',cost:{food:20,wood:5,iron:5},time:20,power:55,attack:55,defense:45,unlock:1},
spearman:{name:'نیزه‌دار',icon:'🔱',cost:{food:18,wood:8},time:18,power:50,attack:50,defense:60,unlock:1},
archer:{name:'کماندار',icon:'🏹',cost:{food:18,wood:12},time:22,power:70,attack:70,defense:35,unlock:1},
axeman:{name:'تبرزن',icon:'🪓',cost:{food:22,wood:8,iron:4},time:24,power:75,attack:75,defense:40,unlock:3},
guard:{name:'سپردار',icon:'🛡️',cost:{food:30,wood:10,stone:5,iron:10},time:35,power:55,attack:55,defense:65,unlock:5},
cavalry:{name:'سواره‌نظام',icon:'🐎',cost:{food:45,wood:10,iron:15},time:55,power:80,attack:80,defense:45,unlock:7},
camel:{name:'شترسوار',icon:'🐫',cost:{food:50,wood:8,iron:18},time:65,power:85,attack:85,defense:45,unlock:9},
knight:{name:'شوالیه',icon:'⚜️',cost:{food:70,wood:15,stone:10,iron:30},time:90,power:90,attack:90,defense:60,unlock:11},
royal:{name:'گارد سلطنتی',icon:'👑',cost:{food:90,wood:20,stone:20,iron:45},time:120,power:85,attack:85,defense:65,unlock:14},
ram:{name:'دژکوب',icon:'🐏',cost:{wood:120,stone:40,iron:50},time:150,power:70,attack:70,defense:35,unlock:17},
ballista:{name:'بالیستا',icon:'🎯',cost:{wood:100,stone:60,iron:70},time:180,power:90,attack:90,defense:30,unlock:20},
catapult:{name:'منجنیق',icon:'💣',cost:{wood:180,stone:120,iron:90},time:220,power:100,attack:100,defense:25,unlock:24},
spy:{name:'جاسوس',icon:'🕵️',cost:{food:25,wood:10,iron:5},time:30,power:0,attack:55,defense:40,unlock:4}};

// ---- کلاس نیروها و تقابل: پیاده > نیزه‌دار > سواره > کماندار > پیاده (چرخه) ----
export const TROOP_CLASS={swordsman:'inf',axeman:'inf',guard:'inf',spearman:'spear',archer:'archer',
 cavalry:'cav',camel:'cav',knight:'cav',royal:'cav',ram:'siege',ballista:'siege',catapult:'siege',spy:'spy'};
export const CLASS_INFO={inf:{name:'پیاده',icon:'🗡️'},spear:{name:'نیزه‌دار',icon:'🔱'},archer:{name:'کماندار',icon:'🏹'},
 cav:{name:'سواره',icon:'🐎'},siege:{name:'محاصره',icon:'💣'},spy:{name:'جاسوس',icon:'🕵️'}};
// COUNTER[مهاجم][مدافع] = ضریب قدرت مهاجم در برابر آن کلاس
export const COUNTER={
 inf:{inf:1.1,spear:1.65,archer:0.825,cav:1.1,siege:1.43},
 spear:{inf:0.77,spear:1.1,archer:1.1,cav:1.76,siege:1.32},
 archer:{inf:1.65,spear:1.1,archer:1.1,cav:0.715,siege:1.1},
 cav:{inf:1.1,spear:0.66,archer:1.76,cav:1.1,siege:1.54},
 siege:{inf:1.32,spear:1.1,archer:1.1,cav:0.77,siege:1.1}};

// ---- buildings: gold mine removed in v13 ----
export const BUILD_DEFS={
keep:{name:'قلعه',icon:'🏰',max:30,baseTime:40},
farm:{name:'مزرعه',icon:'🌾',max:30,baseTime:25},
lumber:{name:'چوب‌بری',icon:'🪵',max:30,baseTime:25},
quarry:{name:'معدن سنگ',icon:'🪨',max:30,baseTime:30},
ironmine:{name:'معدن آهن',icon:'⛓️',max:30,baseTime:35},
barracks:{name:'سربازخانه',icon:'⚔️',max:30,baseTime:50},
muster:{name:'لشکر',icon:'🚩',max:30,baseTime:60},
wall:{name:'دیوار',icon:'🧱',max:30,baseTime:45},
hospital:{name:'بیمارستان',icon:'🏥',max:30,baseTime:50},
hideout:{name:'مخفیگاه',icon:'🕳️',max:30,baseTime:55}};

// ---- بیمارستان: ظرفیت مجروح، هزینه و زمان درمان ----
export const WOUNDED_RATIO=0.55;   // سهم مجروح از تلفات (بقیه کشته)
export const HEAL_COST_RATIO=0.35;  // هزینه درمان = ۳۵٪ هزینه ساخت
export const HEAL_TIME_RATIO=0.25;  // زمان درمان = ۲۵٪ زمان ساخت
export function hospitalCap(l){return l<=0?0:Math.floor(250*l*(1+l*0.1));}

export function buildingProd(t,l){
  if(t==='farm')return{food:30*l};
  if(t==='lumber')return{wood:24*l};
  if(t==='quarry')return{stone:18*l};
  if(t==='ironmine')return{iron:12*l};
  return{};}

// هزینه ارتقا با رشد کنترل‌شده؛ سکه در هزینه ساختمان‌ها مصرف نمی‌شود.
export function upgradeCost(t,l){const m=Math.pow(1.32,l);
  return{food:Math.floor(260*m),wood:Math.floor(230*m),stone:Math.floor(180*m),iron:Math.floor(130*m)};}

// each upgrade takes 18% longer than the previous one
export function upgradeTime(t,l){const d=BUILD_DEFS[t];return Math.ceil(d.baseTime*Math.pow(1.18,l)*10);}
// ظرفیت مستقل مخفیگاه برای هر منبع؛ سطح ۳۰ = ۱٫۵۵ میلیون از هر منبع
export function hideoutCap(level){return level<=0?0:50000+50000*Math.min(30,level);}
export function formatDuration(sec){sec=Math.max(0,Math.ceil(sec||0));if(sec<60)return sec+'ث';const m=Math.ceil(sec/60);if(m<60)return m+'د';const h=Math.ceil(m/60);if(h<24)return h+'س';return Math.ceil(h/24)+'روز';}

// ---- gold speed-up: the ONLY use of gold ----
export function speedCost(sec){return Math.max(1,Math.ceil(sec/60*2));}

// ---- expedition (لشکر) ----
export const ARMY_CAP_MAX=70000;
export function expeditionCap(s){const m=s.buildings.find(b=>b.type==='muster')?.level||1;return Math.round(m*ARMY_CAP_MAX/30);} // سطح ۳۰ = ۷۰٬۰۰۰ سرباز
export function maxMarches(s){const m=s.buildings.find(b=>b.type==='muster')?.level||1;return 1+Math.floor(m/3);}
export function marchSpeed(){return 0.1;} // tiles per second؛ حرکت واقعی و کندتر

export const EXTRA_NAMES=['گرگ','شاهین','اژدها','پلنگ','عقاب','خرس','روباه','شیر','مار','گراز','کلاغ','ببر','کرم','سیاه‌پوش','آذرخش','بهشتی','سرداب','دریا','باد','باران','صخره','توفان','خنجر','سپر','نیزه','تاج','ستاره','ماه','خورشید','رعد'];

// ---- NPC: رشد، جنگ بین خودشان، حمله به بازیکن ----
// قدرت اثر تقابل: ۱ = جدول کامل، ۰ = بدون تقابل. ضریب نهایی = 1 + (ضریب جدول − 1) × این عدد
export const COUNTER_STRENGTH=0.35;
// ظرفیت حمل غنیمت هر سرباز زنده‌ی مهاجم (مجموع همه‌ی منابع)
export const CARRY_PER_UNIT=40;
// قدرت پایه‌ی گارد هر قلعه/گنج = 150 × سطح^NPC_POWER_EXP (قبلاً ۱٫۷۵). سطح ۳۰ حدود ۶٫۵ برابر قوی‌تر از قبل است.
export const NPC_POWER_EXP=1.95,NPC_POWER_EXP_OLD=1.75;
// غنیمت هر قلعه/گنج ∝ سطح^NPC_LOOT_EXP (قبلاً ۱٫۰) تا با قدرت بیشتر هماهنگ باشد
export const NPC_LOOT_EXP=1.45;
export const NPC={buff:1.35,growCap:1.35,growStep:1.008,warEverySec:12,raidMinSec:150,raidMaxSec:330,firstRaidSec:240,raidSpeed:0.05,warSpeed:0.05,
 respawnMinSec:45,respawnMaxSec:120,siteCooldownSec:480};

// ---- انرژی روزانه، فصل، تهاجم دریایی، کمپ ----
export const ENERGY={max:100,move:5,spy:2};           // هر جابجایی لشکر ۵ واحد از ۱۰۰ واحد روزانه
export const INTEL_TTL=600;                           // ثانیه اعتبار اطلاعات جاسوسی
export const SEASON={days:CONFIG.seasonLength,bossHours:48,rotHours:6,itemPool:20,maxHits:16};
export const CAMP={surprise:0.2,wallIgnore:0.3,speed:0.5,radius:9};
export const maxCamps=s=>{const m=s.buildings.find(b=>b.type==='muster')?.level||1;return 1+(m>=12?1:0)+(m>=24?1:0);};
export const BOSS_POS={x:WORLD_W/2,y:WORLD_H/2};
