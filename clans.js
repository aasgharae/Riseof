// ===== قبیله‌های بازیکنی، جادوی محافظت و فروشگاه =====
import{save}from'./state.js';
import{addSys,playerById}from'./social.js';

export const CLAN_COST=0;        // هزینه‌ی ساخت قبیله با سکه
export const CLAN_MAX_CASTLES=7;      // سقف اعضای هر سندیکا، شامل بنیان‌گذار
export const PROT_DAY1_MS=24*3600*1000; // جادوی روز اول

// ---------- قبیله ----------
export function createClan(S,name){
  name=(name||'').trim();if(!name)return toastErr('نام سندیکا را بنویس');
  if(S.clans.some(c=>c.name===name))return toastErr('این نام قبلاً گرفته شده');
  if(S.myClan)return toastErr('قبلاً عضو یک سندیکا هستی');
  const c={id:'cl'+Date.now(),name,owner:'me',members:['me'],created:Date.now()};
  S.clans.push(c);S.myClan=c.id;
  const me=playerById(S,'me');me.clanId=c.id;me.clanRole='owner';
  addSys(S,'🏴 سندیکای «'+name+'» تأسیس شد');
  save(S);return true;}
function toastErr(m){if(typeof toast==='function')toast(m);alert(m);return false;}

export function myClan(S){return S.clans.find(c=>c.id===S.myClan)||null;}
export function clanById(S,id){return S.clans.find(c=>c.id===id)||null;}
export function clanMembers(S,c){return c.members.map(id=>playerById(S,id)).filter(Boolean);}
export function castleCount(S,c){return c.members.length;} // هر عضو = یک قلعه

// عضویت: حداکثر ۱۵ قلعه؛ بعد از عضویت با همه‌ی اعضا متحد است
export function joinClan(S,clanId,who='me'){
  const c=clanById(S,clanId);if(!c)return false;
  if(c.members.length>=CLAN_MAX_CASTLES){toastErr('ظرفیت سندیکا ۷ نفر است');return false;}
  if(c.members.includes(who))return false;
  if(S.clans.some(x=>x!==c&&x.members.includes(who))){toastErr('ابتدا باید از سندیکای فعلی خارج شوی');return false;}
  c.members.push(who);
  const p=playerById(S,who);if(p){p.clanId=clanId;}
  if(who==='me')S.myClan=clanId;
  addSys(S,'🏴 '+(p?.name||who)+' به سندیکای «'+c.name+'» پیوست');
  save(S);return true;}
// درخواست عضویت: تا زمان تأیید مدیر، بازیکن عضو قبیله نمی‌شود.
export function requestClan(S,clanId,who='me'){
  const c=clanById(S,clanId);if(!c)return{ok:false,msg:'سندیکا پیدا نشد'};
  if(c.members.length>=CLAN_MAX_CASTLES)return{ok:false,msg:'ظرفیت سندیکا پر است (۷ نفر)'};
  if(c.members.includes(who))return{ok:false,msg:'عضو این سندیکا هستی'};
  if(S.clans.some(x=>x.members.includes(who)))return{ok:false,msg:'ابتدا باید از سندیکای فعلی خارج شوی'};
  S.clanRequests=Array.isArray(S.clanRequests)?S.clanRequests:[];
  if(S.clanRequests.some(r=>r.clanId===clanId&&r.playerId===who&&r.status==='pending'))return{ok:false,msg:'درخواست قبلاً ارسال شده'};
  S.clanRequests.push({id:'cr'+Date.now()+Math.random().toString(36).slice(2,6),clanId,playerId:who,created:Date.now(),status:'pending'});save(S);
  return{ok:true};
}
export function approveClanRequest(S,requestId,approver='me'){
  const r=(S.clanRequests||[]).find(x=>x.id===requestId&&x.status==='pending');if(!r)return{ok:false,msg:'درخواست معتبر نیست'};
  const c=clanById(S,r.clanId);if(!c||c.owner!==approver)return{ok:false,msg:'فقط بنیان‌گذار می‌تواند تأیید کند'};
  if(c.members.length>=CLAN_MAX_CASTLES)return{ok:false,msg:'ظرفیت سندیکا پر است (۷ نفر)'};
  const p=playerById(S,r.playerId);if(!p||S.clans.some(x=>x.members.includes(r.playerId)))return{ok:false,msg:'بازیکن دیگر قابل عضویت نیست'};
  c.members.push(r.playerId);p.clanId=c.id;p.clanRole='member';r.status='approved';r.reviewed=Date.now();
  addSys(S,'🏴 '+p.name+' با تأیید مدیر به سندیکای «'+c.name+'» پیوست');save(S);return{ok:true};
}
export function rejectClanRequest(S,requestId,approver='me'){
  const r=(S.clanRequests||[]).find(x=>x.id===requestId&&x.status==='pending');if(!r)return{ok:false,msg:'درخواست معتبر نیست'};
  const c=clanById(S,r.clanId);if(!c||c.owner!==approver)return{ok:false,msg:'فقط بنیان‌گذار می‌تواند رد کند'};
  r.status='rejected';r.reviewed=Date.now();save(S);return{ok:true};
}
export function leaveClan(S,who='me'){
  const c=myClan(S);if(!c)return;
  c.members=c.members.filter(m=>m!==who);
  const p=playerById(S,who);if(p){p.clanId=null;p.clanRole=null;}
  if(who==='me')S.myClan=null;
  if(!c.members.length)S.clans=S.clans.filter(x=>x!==c);
  else if(c.owner===who){
    c.owner=c.members[0];const np=playerById(S,c.owner);if(np)np.clanRole='owner';}
  addSys(S,'🏴 '+(p?.name||who)+' سندیکای «'+c.name+'» را ترک کرد');
  save(S);}
export function kickClan(S,who){
  const c=myClan(S);if(!c||c.owner!=='me')return toastErr('فقط بنیان‌گذار می‌تواند اخراج کند');
  if(who===c.owner||!c.members.includes(who))return;
  c.members=c.members.filter(m=>m!==who);
  const p=playerById(S,who);if(p){p.clanId=null;p.clanRole=null;}
  addSys(S,'🏴 '+(p?.name||who)+' از سندیکا اخراج شد');save(S);}

// اتحاد: حمله به هم‌قبیله‌ای‌ها ممنوع
export function allied(S,tribeId){
  const t=S.tribes.find(x=>x.id===tribeId);
  if(t&&t.clanId){
    // قلعه‌ی NPC عضو قبیله‌ای که من هم عضوش هستم
    return t.clanId===S.myClan;}
  if(t&&t.playerId){
    const p=playerById(S,t.playerId);
    return p&&p.clanId&&p.clanId===S.myClan;}
  return false;}

// ---------- جادوی محافظت ----------
export function ensureShield(S,now=Date.now()){
  if(S.shield==null)S.shield={until:0,day1:true};
  if(S.shield.day1){S.shield.until=now+PROT_DAY1_MS;S.shield.day1=false;}
  return S.shield;}
export const shieldActive=(S,now=Date.now())=>{ensureShield(S,now);return S.shield.until>now;};
// هر کسی حمله کند، شیلد خودش از بین می‌رود
export function breakShield(S,now=Date.now()){ensureShield(S,now);const was=S.shield.until>now;S.shield.until=0;return was;}
export const shieldLeft=(S,now=Date.now())=>Math.max(0,ensureShield(S,now).until-now);
export function buyShield(){return{ok:false,msg:'خرید محافظت با سکه در اقتصاد جدید غیرفعال است'};}

// ---------- فروشگاه ----------
export const SHOP={
  food:{name:'بسته غذا',icon:'🌾',cost:120,amount:2500},
  wood:{name:'بسته چوب',icon:'🪵',cost:120,amount:2200},
  stone:{name:'بسته سنگ',icon:'🪨',cost:150,amount:1800},
  iron:{name:'بسته آهن',icon:'⛓️',cost:200,amount:1300}};
export function buyItem(S,key){
  const it=SHOP[key];if(!it)return{ok:false,msg:'نامعتبر'};
  if(S.resources.gold<it.cost)return{ok:false,msg:'سکه کافی نیست ('+it.cost+'🪙)'};
  S.resources.gold-=it.cost;S.resources[key]=(S.resources[key]||0)+it.amount;addSys(S,'🛒 '+it.name+' خریداری شد');save(S);
  return{ok:true};}

// ---------- چت گروهی قبیله ----------
export function clanChatOf(S,clanId){return S.clanChats[clanId]||(S.clanChats[clanId]=[]);}
export function pushClanMsg(S,clanId,from,fromColor,text,me=false){
  const a=clanChatOf(S,clanId);a.push({t:Date.now(),from,fromColor,text,me});
  if(a.length>100)S.clanChats[clanId]=a.slice(-100);}
export function unreadClan(S){return S.unreadClan||0;}
