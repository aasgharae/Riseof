import{attachClassicNavigation}from'./frontend-ts/runtime/classic-navigation.js';
import{connectRiseOnlineV2}from'./frontend-ts/runtime/online/bootstrap-v2.js?v=unified-v2-20261207';
import{TROOPS,BUILD_DEFS,BATCH_OPTIONS,EXTRA_NAMES,FACTIONS,MAX_LEVEL,CLASS_INFO,TROOP_CLASS,COUNTER,NPC,hospitalCap,buildingProd,upgradeCost,upgradeTime,speedCost,expeditionCap,maxMarches,marchSpeed,factionAt,tribeLevelAt,WORLD_W,WORLD_H,CASTLE_COUNT,hideoutCap,formatDuration}from'./config.js';
import{BASE_AVATARS,HERO_SKINS,CASTLE_SKINS,PROFILE_FRAMES,DEFAULT_AVATAR_ID,avatarById,castleSkinById}from'./cosmetics.js';
import{SAVE_KEY,freshState,load,save,addLog,setPlayerStorageId}from'./state.js';
import{armyPower,armyDefensePower,armyCount,battle,genGarrison,troopMultVs,bestCounters,marginFactor,carryLimit}from'./combat.js';
import{hospitalLevel,woundedCount,healingCount,addWounded,healCost,healTime}from'./hospital.js';
import{buildTribe,scaleTribe,queueRespawn,processRespawns,npcGrow,startWar,resolveWar,maybeRaid,resolveRaid,TRIBE_ARCHETYPES,tribeTypeForId,tribeNameForId}from'./npc.js?v=five-iranian-tribes-20261202c';
import{genSites,siteReady,lootSite,SITE_KINDS}from'./sites.js';
import{ensureQuests,questsHTML,claimQuest,claimAch,countClaimable,bump,ACH,getStat}from'./quests.js';
import{COMMANDERS,CMD,MAX_UNLOCK,MAX_CMD_LEVEL,TOKEN_LEVELS,ensureCmd,grantTokens,unlockCmd,upgradeCmd,upgradeCost as cmdUpCost,busyCmds,freeCmds,cmdFx,homeFx,battleMods,energyCost,armyCap,fxChips,scaleOf}from'./commanders.js';
import{runSpy,getIntel,estPower,enemySpies}from'./spy.js';
import{ensureEnergy,spendEnergy}from'./energy.js';
import{ensureSeason,fmtDur}from'./season.js';
import{campSpotError,campAmbush,campMods,campSpeed}from'./camps.js';
import{ensurePlayers,others,playerById,threadOf,pushMsg,unreadFor,markRead,bumpUnread,totalUnread,addSys,ambientReply,ambientRandom}from'./social.js';
import{initAdmin}from'./admin.js';
import{createClan,myClan,clanById,clanMembers,castleCount,joinClan,requestClan,approveClanRequest,rejectClanRequest,leaveClan,kickClan,allied,ensureShield,shieldActive,breakShield,shieldLeft,SHOP,buyItem,CLAN_COST,CLAN_MAX_CASTLES,clanChatOf,pushClanMsg,unreadClan}from'./clans.js';
import{ENERGY,SEASON,CAMP,maxCamps,BOSS_POS}from'./config.js';
import{Renderer}from'./js/renderer.js?v=npc-owner-protection-20261204c';
import{findPath}from'./js/pathfinding.js';
import{placeCastles,findHome,generateWorld,BIOME}from'./js/worldgen.js';
import{makeRng}from'./js/noise.js';
import{rankBoard,factionBoard,npcKillsInit,npcTick,ownedArmy}from'./leaderboard.js';
let ONLINE;
try {
  ONLINE = await connectRiseOnlineV2();
  // Keep the loading artwork visible until the game UI and first map frame are ready.
} catch (error) {
  const gate = document.getElementById('onlineGate');
  if (gate) {
    gate.hidden = false;
    const message = gate.querySelector('[data-online-message]');
    if (message) {
      message.hidden = false;
      if (error?.payload?.error === 'channel_membership_required' && error?.channelUrl) {
        message.textContent = '';
        const title = document.createElement('p');
        title.textContent = 'برای ورود به RISE ابتدا عضو کانال رسمی شو، سپس عضویتت را بررسی کن.';
        const join = document.createElement('a');
        join.href = error.channelUrl; join.target = '_blank'; join.rel = 'noopener noreferrer';
        join.textContent = 'عضویت در کانال RISE';
        const verify = document.createElement('button');
        verify.type = 'button'; verify.textContent = 'عضو شدم؛ بررسی دوباره';
        verify.addEventListener('click', () => window.location.reload());
        message.append(title, join, verify);
      } else {
        message.textContent = 'ورود به حساب آنلاین انجام نشد: ' + (error?.message || 'خطای اتصال');
      }
    }
    gate?.classList.add('has-error');
  }
  throw error;
}
window.__RISE_PLAYER_ID__ = ONLINE.player.id;
window.__RISE_ONLINE_API__ = ONLINE.api;
ONLINE.api.adminOverview().then(data=>{const item=document.getElementById("adminMenuItem");if(item)item.hidden=!data?.owner;}).catch(()=>{const item=document.getElementById("adminMenuItem");if(item)item.hidden=true;});
setPlayerStorageId(ONLINE.player.id);
let S=load();S.pirateEvent=ONLINE.pirateEvent||S.pirateEvent||null;const $=id=>document.getElementById(id);
if(ONLINE?.api?.seasonWinners){
  ONLINE.api.seasonWinners().then(({winners=[]}={})=>{
    const grouped=new Map();
    for(const w of winners){
      const season=Number(w.season)||0;
      if(!grouped.has(season))grouped.set(season,{season,champions:[]});
      grouped.get(season).champions.push({
        id:w.user_id,name:w.display_name,rank:Number(w.rank)||0,
        avatarId:w.avatar_id||DEFAULT_AVATAR_ID,dmg:Number(w.score)||0,
        power:Number(w.power)||0,kills:Number(w.kills)||0
      });
    }
    S.seasonHallOfFame=[...grouped.values()].sort((a,b)=>b.season-a.season);
  }).catch(()=>{});
}
if(ONLINE?.api?.seasonAchievements){
  ONLINE.api.seasonAchievements().then(({achievements=[]}={})=>{
    S.accountAchievements=achievements;
  }).catch(()=>{});
}
function onlineLegacyStatePayload(state={}){
  state=state&&typeof state==='object'?state:{};
  return{
    resources:state.resources,buildings:state.buildings,upgrades:state.upgrades,training:state.training,camps:state.camps,
    troops:state.troops,cmd:state.cmd,wounded:state.wounded,healing:state.healing,
    homePos:state.homePos,profile:state.profile,kills:state.kills,stats:state.stats,quests:state.quests,
    conquered:state.conquered,factionKills:state.factionKills,lastTickAt:state.lastTickAt
  };
}
function hydrateOnlinePlayerState(local,remote){
  if(!remote)return local;
  if(Number(remote.stateVersion||0)<1)return {...local,
    stats:remote.stats&&typeof remote.stats==='object'?remote.stats:{},
    quests:remote.quests&&typeof remote.quests==='object'?remote.quests:(local.quests||{}),
    kills:Math.max(0,Number(remote.kills)||0),
    conquered:Math.max(0,Number(remote.conquered)||0),
    factionKills:{},
    ...(remote.energy?{energy:remote.energy}:{}),...(remote.intel?{intel:remote.intel}:{})};
  const seasonChanged=!!remote.seasonResetAt&&String(remote.seasonResetAt)!==String(local.seasonResetAt||'');
  const preserve={
    tribes:local.tribes,sites:local.sites,respawns:local.respawns,
    seasonHallOfFame:local.seasonHallOfFame,accountAchievements:local.accountAchievements,
    ...(!seasonChanged?{
      npcMarches:local.npcMarches,players:local.players,log:local.log,
      clans:local.clans,chats:local.chats,unread:local.unread,sysMsgs:local.sysMsgs,
      pastSeasons:local.pastSeasons,seasonsList:local.seasonsList,mySeason:local.mySeason
    }:{})
  };
  const seasonReset=seasonChanged?{
    npcMarches:[],players:[],log:[],clans:[],chats:[],unread:{},sysMsgs:[],
    pastSeasons:[],seasonsList:[],mySeason:null,marches:[],camps:[],homePos:null,
    wounded:{},healing:[]
  }:{};
  const now=Date.now(),upgrades=(remote.upgrades||[]).map(u=>{
    const finish=Date.parse(u.finishAt),start=Date.parse(u.startedAt),total=Number(u.total)||Math.max(1,(finish-start)/1000);
    return {...u,total,left:Number.isFinite(finish)?Math.max(0,(finish-now)/1000):Math.max(0,Number(u.left)||0)};
  });
  const training={};
  for(const [bar,queue] of Object.entries(remote.training||{}))training[bar]=(queue||[]).map((q,i)=>{
    const finish=Date.parse(q.finishAt),start=Date.parse(q.startedAt),total=Number(q.total)||Math.max(1,(finish-start)/1000);
    return {...q,total,left:Number.isFinite(finish)?(i===0?Math.max(0,(finish-now)/1000):total):Math.max(0,Number(q.left)||0)};
  });
  const defaultBuildings=freshState().buildings;
  const buildingLayout=new Map(defaultBuildings.map(b=>[b.id,b]));
  const buildingLayoutByType=new Map();
  for(const building of defaultBuildings)if(!buildingLayoutByType.has(building.type))buildingLayoutByType.set(building.type,building);
  // The V2 catalog includes a hospital that was not in the legacy starter layout.
  buildingLayoutByType.set('hospital',{id:'hospital-1',type:'hospital',x:22,y:11,level:1});
  const hydratedBuildings=(remote.buildings||[]).map(b=>{const layout=buildingLayout.get(b.id)||buildingLayoutByType.get(b.type)||{};return{...layout,...b,x:Number.isFinite(Number(b.x))?Number(b.x):layout.x,y:Number.isFinite(Number(b.y))?Number(b.y):layout.y};});
  const state={...local,...remote,...preserve,...seasonReset,buildings:hydratedBuildings,
    resources:{...(local.resources||{}),...(remote.resources||{}),gold:Number(local.resources?.gold)||0},
    upgrades,training,marches:[],camps:[],
    lastTickAt:Date.parse(remote.lastTickAt)||now};
  return state;
}
function hasPlayerProgress(state={},server=false){
  state=state&&typeof state==='object'?state:{};
  const keep=Math.max(1,...(state.buildings||[]).filter(b=>b.type==='keep').map(b=>Number(b.level)||1));
  const troops=Object.values({...state.leaderboard?.troops,...state.troops}).reduce((sum,n)=>sum+(Number(n)||0),0);
  const resources=state.resources||{};
  const cmd=state.cmd||{},profile=state.profile||{};
  const training=Object.values(state.training||{}).some(q=>Array.isArray(q)&&q.length);
  return keep>1||troops>0||(server&&!!state.lastTickAt)||
    (server?['food','wood','stone','iron'].some(k=>Number(resources[k]??100000)!==100000):
      ['food','wood','stone','iron'].some(k=>Number(resources[k]??100000)<100000))||
    (state.upgrades||[]).length>0||training||(state.camps||[]).length>0||
    (cmd.unlocked||[]).length>0||Number(cmd.tokens||0)>1||Number(cmd.emblems||0)>0||
    Number(state.kills||state.leaderboard?.kills||0)>0||
    (profile.avatarId&&profile.avatarId!==DEFAULT_AVATAR_ID)||
    (profile.unlockedHeroSkins||[]).length>0||(profile.unlockedCastleSkins||[]).length>0||
    Object.values(state.stats||{}).some(n=>Number(n)>0)||Number(state.conquered||0)>0||
    Object.values(state.factionKills||{}).some(n=>Number(n)>0)||
    Object.values(state.quests?.ach||{}).some(n=>Number(n)>0)||
    [...(state.quests?.daily||[]),...(state.quests?.weekly||[])].some(q=>q?.claimed)||
    Object.values(state.wounded||{}).some(n=>Number(n)>0)||(state.healing||[]).length>0;
}
let serverState=ONLINE.snapshot.state||null;
if(Number(serverState?.stateVersion)>0){
  S=hydrateOnlinePlayerState(S,serverState);
}else if(hasPlayerProgress(S)||hasPlayerProgress(serverState||{},true)){
  const imported=await ONLINE.api.importLegacyState(onlineLegacyStatePayload(S));
  if(!imported?.state)throw new Error('ذخیره اولیه پیشرفت بازیکن در سرور انجام نشد؛ بازی را دوباره باز کن.');
  serverState=imported.state;
  if(Number(serverState.stateVersion)>0)S=hydrateOnlinePlayerState(S,serverState);
  else window.__RISE_PENDING_SAVE_WARNING__=true;
}else{
  window.__RISE_PENDING_SAVE_WARNING__=true;
}
S.pirateEvent=ONLINE.pirateEvent||S.pirateEvent||null;
window.__S=S;
S.resources.gold = Math.max(0, Number(ONLINE.snapshot.gold) || 0);
S.profile = S.profile || {};
S.profile.name = ONLINE.user.name || ONLINE.snapshot.display_name || 'فرمانروا';
save(S);
const cv=$('cv'),R=new Renderer(cv);R.otherPlayers=[];R.setState(S);
// Load the old land mask only to preserve the historical map_slot layout.
// It is never displayed and never replaces the seeded gameplay terrain.
let legacyMaskReady=false;
try{
  legacyMaskReady=await Promise.race([
    R.worldTiles.readyPromise,
    new Promise(resolve=>setTimeout(()=>resolve(false),10000))
  ]);
}catch(error){console.warn('Legacy slot mask unavailable; retaining seeded fallback slots.',error);}
R.worldMapPreview=false;

// ---- جهان: ۶۰۰ سکونتگاه قبیله‌ای، ۵ قلمرو، گنج و غار در مرکز ----
(function populate(){
  // Rebuild the original seeded slots first, then move only positions that
  // conflict with the master-map land mask. Valid legacy castles keep coords.
  const legacyTerrain=generateWorld(1337);
  const legacyHome=findHome(legacyTerrain);
  const legacySpots=placeCastles(legacyTerrain,CASTLE_COUNT+1000,555)
    .filter(p=>Math.hypot(p.x-legacyHome.x,p.y-legacyHome.y)>11);
  const correction=legacyMaskReady&&R.worldTiles?.maskReady
    ? R.worldTiles.correctPoints([{...legacyHome,id:'__home__'},...legacySpots.map((p,i)=>({...p,id:'slot-'+i}))],{castleSpacing:6,homeSpacing:11,maxRadius:180})
    : {points:[legacyHome,...legacySpots],moved:0,checked:legacySpots.length+1,moves:[],unresolved:[]};
  const home=correction.points[0]||legacyHome;
  const spots=correction.points.slice(1).map(({x,y})=>({x,y}));
  window.__RISE_CASTLE_RELOCATION__={moved:correction.moved,checked:correction.checked,unresolved:correction.unresolved,moves:correction.moves};
  window.__RISE_PLAYER_SPOTS__=spots;
  if(!S.tribes.length){
    S.homePos=home;
    const rng=makeRng(20240907);
    const maxDist=Math.hypot(WORLD_W,WORLD_H)/2;
    S.tribes=spots.slice(0,CASTLE_COUNT).map((sp,i)=>{
      const dRatio=Math.hypot(sp.x-home.x,sp.y-home.y)/maxDist;
      const level=Math.max(1,Math.min(30,tribeLevelAt(dRatio)+Math.floor(rng()*5)-2));
      return buildTribe('t'+i,'قبیله '+EXTRA_NAMES[i%EXTRA_NAMES.length]+' '+(Math.floor(i/EXTRA_NAMES.length)+1),sp.x,sp.y,level,rng,NPC.buff);});
    S.buffed=true;S.buffVer=2;
    addLog(S,'info','🌍 جهان جدید ساخته شد: '+S.tribes.length+' سکونتگاه قبیله‌ای در نقشه');
  }
  if((S.buffVer||0)<2){const k=S.buffed?NPC.buff/1.4:NPC.buff;for(const t of S.tribes){scaleTribe(t,k);t.base=t.power;}S.buffed=true;S.buffVer=2;}
  // Stable IDs t0..t599 map to corrected slots. Only invalid positions move;
  // all valid NPC coordinates, IDs, stats and progress remain unchanged.
  const correctedNpcSpots=spots.slice(0,CASTLE_COUNT);
  for(const t of S.tribes){
    const match=String(t.id||'').match(/^t(\d+)$/),idx=match?Number(match[1]):-1;
    const pos=correctedNpcSpots[idx];
    if(pos){t.x=pos.x;t.y=pos.y;}
  }
  for(const t of S.tribes){if(!t.base)t.base=t.power;const tribeType=tribeTypeForId(t.id);const archetype=TRIBE_ARCHETYPES[tribeType];t.tribeType=tribeType;t.tribeIcon=archetype.icon;t.factionName=archetype.name;t.color=archetype.color;t.name=tribeNameForId(t.id);}
  if(!S.sites||!S.sites.length){S.sites=genSites(legacyTerrain,S.tribes,S.homePos,makeRng(777),30);
    addLog(S,'info','💎 '+S.sites.length+' گنج و غار در قلب نقشه کشف شد');}
  for(const t of S.tribes)if(t.spies==null)t.spies=Math.floor(t.level*6*0.8);
  for(const x of S.sites){if(x.spies==null)x.spies=Math.floor(x.level*5*0.8);if(x.item==null)x.item=Math.random()<0.13;}
  const onlinePlayers=ONLINE.map.players.slice();
  const ownOnline=onlinePlayers.find(p=>p.player_id===ONLINE.player.id);
  const assignedPositions=new Map();
  const validHome=pos=>pos&&Number.isFinite(Number(pos.x))&&Number.isFinite(Number(pos.y))&&Number(pos.x)>=3&&Number(pos.x)<=WORLD_W-3&&Number(pos.y)>=3&&Number(pos.y)<=WORLD_H-3;
  // Coordinates returned by V2 are authoritative; never replace them with local map slots.
  for(const p of onlinePlayers){
    const pos={x:Number(p.x??p.state?.homePos?.x),y:Number(p.y??p.state?.homePos?.y)};
    if(validHome(pos))assignedPositions.set(p.player_id,pos);
  }
  const ownSpot=assignedPositions.get(ONLINE.player.id)||ownOnline?.state?.homePos||home;
  S.homePos={x:Number(ownSpot.x),y:Number(ownSpot.y)};
  const ownClan=ownOnline?.clan_id?{id:ownOnline.clan_id,emblem:ownOnline.clan_emblem||'🏳️',color:ownOnline.clan_color||'#d4af37'}:null;
  R.myClanIdentity=ownClan;
  R.otherPlayers=onlinePlayers.filter(p=>p.player_id!==ONLINE.player.id).map(p=>{
    const actual=assignedPositions.get(p.player_id),st=p.state&&typeof p.state==='object'?p.state:{},lb=st.leaderboard||{};
    return actual?{id:p.player_id,name:p.display_name||'فرمانروا',x:actual.x,y:actual.y,clanId:p.clan_id,clanEmoji:p.clan_emblem||'🏳️',clanColor:p.clan_color||'#d4af37',castleSkinId:p.castle_skin_id||null,power:Number(lb.power)||0,level:Number(lb.level)||1,garrison:lb.troops||st.troops||{}}:null;
  }).filter(Boolean);
  const realBoardPlayers=onlinePlayers.filter(p=>p.player_id!==ONLINE.player.id).map(p=>{
    const st=p.state&&typeof p.state==='object'?p.state:{};
    const troops=st.troops&&typeof st.troops==='object'?st.troops:{};
    const buildings=Array.isArray(st.buildings)?st.buildings:[];
    const keep=buildings.find(x=>x.type==='keep'),lb=st.leaderboard||{};
    return{id:p.player_id,userId:p.player_id,isRealPlayer:true,name:p.display_name||'فرمانروا',
      displayName:p.display_name||'فرمانروا',color:'#65c9ff',power:Number(lb.power)||armyPower(troops),
      kills:Number(lb.kills)||Number(st.kills)||0,wins:Number(st.stats?.won)||0,conquered:Number(st.conquered)||0,level:Number(lb.level)||Number(keep?.level)||1,avatarId:st.profile?.avatarId||DEFAULT_AVATAR_ID,profile:st.profile||{},
      clanName:p.clan_name||'',clanId:p.clan_id||null,clanEmoji:p.clan_emblem||'🏳️',clanColor:p.clan_color||'#d4af37',castleSkinId:p.castle_skin_id||null,garrison:troops,online:!!p.online,blocked:false,chatBanned:false,season:1};
  });
  S.players=[...(S.players||[]).filter(p=>p.me||!p.isRealPlayer),...realBoardPlayers];
  ensureQuests(S);ensureCmd(S);ensureEnergy(S);if(!ONLINE?.api)ensureSeason(S);else S.boss=null;
  R.setState(S);R.centerOn(S.homePos.x,S.homePos.y);R.bossOn=ONLINE?.pirateEvent?.event?.phase==='active';save(S);
})();
ensurePlayers(S);if(!S.profile)S.profile={name:playerById(S,'me')?.name||'فرمانروا',avatarId:DEFAULT_AVATAR_ID,flag:'🏰',title:'فرمانروای قلمرو',bio:'',unlockedHeroSkins:[],unlockedCastleSkins:[]};
S.profile.avatarId=BASE_AVATARS.some(a=>a.id===S.profile.avatarId)?S.profile.avatarId:(HERO_SKINS.some(a=>a.id===S.profile.avatarId)?S.profile.avatarId:DEFAULT_AVATAR_ID);S.profile.unlockedHeroSkins=Array.isArray(S.profile.unlockedHeroSkins)?S.profile.unlockedHeroSkins:[];S.profile.unlockedCastleSkins=Array.isArray(S.profile.unlockedCastleSkins)?S.profile.unlockedCastleSkins:[];for(const id of ['castle-dragon','castle-ice','castle-gold'])if(!S.profile.unlockedCastleSkins.includes(id))S.profile.unlockedCastleSkins.push(id);ensureShield(S);initAdmin(S);R.setView('world'); // ورود: دوربین روی قلعه خودت، زوم نزدیک


const toast=m=>{const t=$('toast');if(!t)return;t.innerHTML=m;clearTimeout(t._h);t._h=setTimeout(()=>t.textContent='',2600);};
if(window.__RISE_PENDING_SAVE_WARNING__)toast('اگر قبلاً با تلگرام یا دستگاه دیگری بازی کرده‌ای، قبل از شروع پیشرفت جدید، همان نسخه قبلی را یک‌بار باز کن تا سیوش به سرور منتقل شود.');
function fmt(n){n=Math.floor(n);if(n>=1e12)return(n/1e12).toFixed(1)+'T';if(n>=1e9)return(n/1e9).toFixed(1)+'B';if(n>=1e6)return(n/1e6).toFixed(1)+'M';if(n>=1e3)return(n/1e3).toFixed(1)+'K';return n;}
function origin(){const k=detailCamp&&S.camps.find(x=>x.id===detailCamp);return k?{x:k.x,y:k.y,camp:k}:{x:S.homePos.x,y:S.homePos.y};}
function dist(t){const o=origin();return Math.hypot(t.x-o.x,t.y-o.y);}
function legSpeed(cmd){const o=origin();return o.camp&&!o.camp.field?campSpeed(S,o.camp.cmd):marchSpeed()*(1+(cmdFx(S,cmd).speed||0));}
function eta(t){return Math.ceil(dist(t)/legSpeed(selCmd));}
function pvpEta(t){const o=origin(),speed=.12*(1+(cmdFx(S,selCmd).speed||0));return Math.max(45,Math.ceil(Math.hypot(Number(t.x)-o.x,Number(t.y)-o.y)/Math.max(.001,speed)));}
const intelOf=t=>getIntel(S,t.serverId||t.id,Date.now(),homeFx(S,'spy'));
const powTxt=t=>intelOf(t)?'🛡'+fmt(armyDefensePower(t.garrison||{})):'🛡≈'+fmt(estPower(t))+' ؟';
function updBadges(){
  const cb=document.querySelector('#dock [data-act=train] .badge');if(cb){const t=ensureCmd(S).tokens,ok=t>0&&S.cmd.unlocked.length<MAX_UNLOCK;cb.hidden=!ok;cb.textContent=t;}
  const en=$('res-energy');if(en&&S.energy)en.innerHTML='<img src="assets/ui/energy.svg" alt="">'+S.energy.v+'/'+ENERGY.max;
  const qb=document.querySelector('#dock [data-act=quests] .badge'),ab=document.querySelector('#dock [data-act=attack] .badge'),al=$('alertBar');
  const n=countClaimable(S);if(qb){qb.hidden=!n;qb.textContent=n;}
  const inc=S.incoming||[];notifyNewIncoming(inc.length);if(ab){ab.hidden=!inc.length;ab.textContent=inc.length;}
  const mb=document.querySelector('#dock [data-act=msgs] .badge');
  if(mb){const rd=S.msgRead||{rep:0,sys:0};
    const u=totalUnread(S)+unreadClan(S)+(S.log||[]).filter(l=>l.t>rd.rep).length+(S.sysMsgs||[]).filter(m=>m.t>rd.sys).length+(S.unreadOnlineBattleReports||[]).length;
    mb.hidden=!u;mb.textContent=u>9?'9+':u;}
  if(al){if(inc.length){const r=inc.reduce((a,b)=>a.left<b.left?a:b);al.hidden=false;
    al.textContent='⚠️ حمله '+r.name+' — '+formatDuration(r.left)+' تا رسیدن • ⚔'+fmt(r.power)+' در برابر دفاع شما ⚔'+fmt(armyDefensePower(S.troops));}else al.hidden=true;}}
function updTop(){updBadges();
if($('res-food')){$('res-food').innerHTML='<img src="assets/ui/food.svg" alt="">'+fmt(S.resources.food);$('res-wood').innerHTML='<img src="assets/ui/wood.svg" alt="">'+fmt(S.resources.wood);$('res-stone').innerHTML='<img src="assets/ui/stone.svg" alt="">'+fmt(S.resources.stone);$('res-iron').innerHTML='<img src="assets/ui/iron.svg" alt="">'+fmt(S.resources.iron);$('res-gold').innerHTML='<img src="assets/ui/gold.svg" alt="">'+fmt(S.resources.gold);
const keepLv=S.buildings.find(b=>b.type==='keep')?.level||1;
$('dayLabel').textContent='🏰Lv'+keepLv+' • ⚔'+fmt(armyPower(S.troops))+' / 🛡'+fmt(armyDefensePower(S.troops))+' • 👥'+fmt(armyCount(S.troops));}}

function setViewUI(v){R.setView(v);const b=$('btnView');if(b)b.innerHTML='<img src="assets/ui/'+(v==='world'?'castle':'world')+'.svg" alt="">';if(typeof setDock==='function')setDock();}
window.toggleView=()=>{setViewUI(R.view==='world'?'castle':'world');};
function canPay(c){for(const k in c)if((S.resources[k]||0)<c[k])return false;return true;}
function pay(c){for(const k in c)S.resources[k]-=c[k];}
async function spendOnlineGold(amount,reason){
  if(window.__RISE_GOLD_SPENDING)return null;
  window.__RISE_GOLD_SPENDING=true;
  try{
    const result=await ONLINE.api.spendGold(amount,reason,'main');
    if(!result.ok){if(Number.isFinite(Number(result.gold)))S.resources.gold=Number(result.gold);toast('🪙 سکه کافی نیست');updTop();return null;}
    return Number(result.gold)||0;
  }catch(e){
    if(Number.isFinite(Number(e.payload?.gold)))S.resources.gold=Number(e.payload.gold);
    toast('خرج سکه ثبت نشد: '+e.message);updTop();return null;
  }finally{window.__RISE_GOLD_SPENDING=false;}
}

// ================= UPGRADES =================
window.upg=async(id)=>{const b=S.buildings.find(x=>x.id===id);if(!b)return;
  if(b.level>=MAX_LEVEL)return toast('به بیشینه سطح رسید');
  if(ONLINE?.api){
    const pending=window.__RISE_UPGRADE_PENDING__||(window.__RISE_UPGRADE_PENDING__=new Set());
    if(pending.has(id))return;
    pending.add(id);
    try{
      // Online upgrades must be charged, queued and timed by the authoritative server.
      const result=await ONLINE.api.upgrade(id,'main');
      const remote=result?.snapshot?.state;
      if(!remote)throw new Error('upgrade_state_missing');
      serverState=remote;
      S=hydrateOnlinePlayerState(S,remote);window.__S=S;R.setState(S);save(S);
      updTop();renderSheet();
      toast('⚒ ارتقای '+BUILD_DEFS[b.type].name+' در سرور ثبت شد');
    }catch(error){
      let recovered=false;
      try{
        const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
        if(remote){
          const currentBuilding=(remote.buildings||[]).find(x=>x.id===id);
          recovered=(remote.upgrades||[]).some(x=>x.id===id)||Number(currentBuilding?.level)>Number(b.level);
          serverState=remote;
          S=hydrateOnlinePlayerState(S,remote);window.__S=S;R.setState(S);save(S);
          updTop();renderSheet();
        }
      }catch(refreshError){console.warn('online_upgrade_reconcile_failed',refreshError?.message||refreshError);}
      if(recovered)toast('⚒ ارتقا در سرور ثبت شده و وضعیت بازی بازیابی شد');
      else{
        const code=error?.payload?.error||error?.message||'upgrade_failed';
        const messages={insufficient_resources:'منابع کافی نیست',building_busy:'این ساختمان در حال ارتقاست',
          building_max_level:'ساختمان به بیشترین سطح رسیده',building_not_found:'ساختمان در سرور پیدا نشد'};
        toast('ارتقا ثبت نشد: '+(messages[code]||code));
        console.warn('online_upgrade_failed',code);
      }
    }finally{pending.delete(id);}
    return;
  }
  const c=upgradeCost(b.type,b.level);if(!canPay(c))return toast('منابع کافی نیست');
  if(S.upgrades.find(u=>u.id===id))return toast('این ساختمان در حال ارتقاست');
  pay(c);S.upgrades.push({id,type:b.type,left:upgradeTime(b.type,b.level),total:upgradeTime(b.type,b.level)});
  save(S);renderSheet();toast('⚒ ارتقای '+BUILD_DEFS[b.type].name+' شروع شد');};
async function applyOnlineGameCommand(request,successText){
  try{
    await request;
    const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
    if(!remote)throw new Error('game_state_missing');
    serverState=remote;onlineStateVersion=Number(remote.stateVersion)||onlineStateVersion;
    onlineSyncedResources={...(remote.resources||{})};
    S=hydrateOnlinePlayerState(S,remote);S.resources.gold=Math.max(0,Number(fresh.snapshot.gold)||0);
    window.__S=S;R.setState(S);save(S);updTop();renderSheet();if(successText)toast(successText);return true;
  }catch(error){const code=error?.payload?.error||error?.message||'game_command_failed';
    const messages={insufficient_resources:'منابع کافی نیست',insufficient_gold:'سکه کافی نیست',training_queue_full:'صف سربازسازی پر است',troop_locked:'برای آزادسازی این سرباز، لول همین سربازخانه کافی نیست',
      training_queue_empty:'صف سربازسازی خالی است',training_item_not_found:'این مورد در صف پیدا نشد',upgrade_not_found:'ارتقای موردنظر پیدا نشد',
      no_upgrades:'ارتقایی در جریان نیست',troop_locked:'این سرباز هنوز آزاد نشده',barracks_not_found:'سربازخانه پیدا نشد',
      invalid_train_count:'تعداد سرباز نامعتبر است',building_busy:'این ساختمان در حال ارتقاست',building_max_level:'ساختمان به بیشترین سطح رسیده'};
    toast('عملیات انجام نشد: '+(messages[code]||errFa(error)));console.warn('online_game_command_failed',code,error);
    try{const fresh=await ONLINE.api.snapshot('main'),state=fresh?.snapshot?.state;if(state){serverState=state;S=hydrateOnlinePlayerState(S,state);
      S.resources.gold=Math.max(0,Number(fresh.snapshot.gold)||0);window.__S=S;R.setState(S);save(S);updTop();renderSheet();}}
    catch(reconcileError){console.warn('online_game_reconcile_failed',reconcileError);}return false;
  }
}
window.speedUp=async(id)=>{const u=S.upgrades.find(x=>x.id===id);if(!u)return;
  if(ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.speedUpgrade(id,'main'),'⚡ ارتقا با موفقیت تکمیل شد');
  const cost=speedCost(u.left),balance=await spendOnlineGold(cost,'speed_up');if(balance===null)return;S.resources.gold=balance;
  S.upgrades=S.upgrades.filter(x=>x.id!==id);const b=S.buildings.find(x=>x.id===id);if(b)b.level++;bump(S,'upgraded');save(S);renderSheet();updTop();toast('⚡ ارتقا فوری تکمیل شد! (-'+cost+'🪙)');};
window.speedAll=async()=>{if(!S.upgrades.length)return toast('ارتقایی در جریان نیست');
  if(ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.speedAll('main'),'⚡ همه ارتقاها تکمیل شدند');
  let total=0;for(const u of S.upgrades)total+=speedCost(u.left);const balance=await spendOnlineGold(total,'speed_all');if(balance===null)return;S.resources.gold=balance;
  for(const u of S.upgrades){const b=S.buildings.find(x=>x.id===u.id);if(b)b.level++;}bump(S,'upgraded',S.upgrades.length);S.upgrades=[];save(S);renderSheet();updTop();toast('⚡ همه ارتقاها فوری شد (-'+total+'🪙)');};
window.train=async(barId,tid,count)=>{const T=TROOPS[tid];if(!T)return;
  if(ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.train(tid,count,barId,'main',false),'⚔ سربازها به صف آموزش اضافه شدند');
  const cost={};for(const k in T.cost)cost[k]=T.cost[k]*count;if(!canPay(cost))return toast('منابع کافی نیست');pay(cost);
  const lvl=(S.buildings.find(b=>b.id===barId)?.level||1),total=T.time*Math.pow(count,0.7)/(1+lvl*0.22)*10;
  S.training[barId].push({tid,count,left:total,total});save(S);renderSheet();toast('⚔ '+count+'× '+T.name+' به صف رفت');};
window.instantTrain=async(barId,tid,count)=>{const T=TROOPS[tid];if(!T)return;
  if(ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.train(tid,count,barId,'main',true),'⚡ سربازها با موفقیت آماده شدند');
  const cost={};for(const k in T.cost)cost[k]=T.cost[k]*count;if(!canPay(cost))return toast('منابع کافی نیست');
  const lvl=(S.buildings.find(b=>b.id===barId)?.level||1),t=T.time*Math.pow(count,0.7)/(1+lvl*0.22)*10,gc=speedCost(t);
  const balance=await spendOnlineGold(gc,'instant_train');if(balance===null)return;S.resources.gold=balance;pay(cost);
  S.troops[tid]=(S.troops[tid]||0)+count;bump(S,'trained',count);save(S);renderSheet();updTop();toast('⚡ '+count+'× '+T.name+' لحظه‌ای آماده شد (-'+gc+'🪙)');};
window.cancelQ=async(barId,i)=>{const q=S.training[barId]?.[i];if(!q)return;
  if(ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.cancelTraining(barId,i,'main'),'صف آموزش به‌روزرسانی شد');
  const T=TROOPS[q.tid];for(const k in T.cost)S.resources[k]+=Math.floor(T.cost[k]*q.count*0.7);S.training[barId].splice(i,1);save(S);renderSheet();};
window.finishQ=async(barId)=>{const q=S.training[barId];if(!q||!q.length)return;
  if(ONLINE?.api)return applyOnlineGameCommand(ONLINE.api.speedTraining(barId,'main'),'⚡ کل صف سربازسازی تکمیل شد');
  let tLeft=0;for(const j of q)tLeft+=j.left;const gc=speedCost(tLeft),balance=await spendOnlineGold(gc,'finish_training');if(balance===null)return;S.resources.gold=balance;
  for(const j of q){S.troops[j.tid]=(S.troops[j.tid]||0)+j.count;bump(S,'trained',j.count);}S.training[barId]=[];save(S);renderSheet();updTop();toast('⚡ کل صف فوری تحویل شد (-'+gc+'🪙)');};
async function refreshOnlineHospitalState(){
  if(!ONLINE?.api)return;
  const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
  if(!remote)return;
  serverState=remote;onlineStateVersion=Number(remote.stateVersion)||onlineStateVersion;
  onlineSyncedResources={...(remote.resources||{})};
  S=hydrateOnlinePlayerState(S,remote);
  S.resources.gold=Math.max(0,Number(fresh.snapshot.gold)||0);
  window.__S=S;R.setState(S);save(S);updTop();renderSheet();
}
window.heal=async(tid,count)=>{
  const n=Math.min(count,S.wounded[tid]||0);if(n<=0)return;
  if(ONLINE?.api?.heal){
    try{await ONLINE.api.heal(tid,n);await refreshOnlineHospitalState();toast('🏥 صف درمان '+n+'× '+TROOPS[tid].name+' در سرور ثبت شد');}
    catch(error){toast('درمان ثبت نشد: '+(error?.message||'خطای سرور'));}return;
  }
  const cost=healCost(tid,n,homeFx(S,'heal')*1.2);if(!canPay(cost))return toast('منابع کافی نیست');
  pay(cost);S.wounded[tid]-=n;if(S.wounded[tid]<=0)delete S.wounded[tid];
  const total=healTime(tid,n,hospitalLevel(S));S.healing.push({tid,count:n,left:total,total});
  save(S);renderSheet();updTop();toast('🏥 درمان '+n+'× '+TROOPS[tid].name+' شروع شد');
};
window.healAll=async()=>{
  const tids=Object.keys(S.wounded);if(!tids.length)return;
  if(ONLINE?.api?.heal){
    try{for(const tid of tids){const n=Number(S.wounded[tid])||0;if(n>0)await ONLINE.api.heal(tid,n);}
      await refreshOnlineHospitalState();toast('🏥 درمان همه مجروحان در سرور ثبت شد');}
    catch(error){await refreshOnlineHospitalState().catch(()=>{});toast('درمان کامل نشد: '+(error?.message||'خطای سرور'));}return;
  }
  const tot={};for(const t of tids){const cost=healCost(t,S.wounded[t],homeFx(S,'heal')*1.2);for(const k in cost)tot[k]=(tot[k]||0)+cost[k];}
  if(!canPay(tot))return toast('منابع کافی نیست');pay(tot);
  for(const t of tids){const n=S.wounded[t];S.healing.push({tid:t,count:n,left:healTime(t,n,hospitalLevel(S)),total:healTime(t,n,hospitalLevel(S))});}
  S.wounded={};save(S);renderSheet();updTop();toast('🏥 درمان همه مجروحان شروع شد');
};
window.finishHeal=async()=>{
  if(!S.healing.length)return;
  if(ONLINE?.api?.speedHealing){
    try{await ONLINE.api.speedHealing('main');await refreshOnlineHospitalState();toast('⚡ صف درمان با سکه تکمیل شد');}
    catch(error){toast('تکمیل فوری درمان انجام نشد: '+(error?.message||'خطای سرور'));}return;
  }
  let left=0;for(const j of S.healing)left+=j.left;
  const gc=speedCost(left);const balance=await spendOnlineGold(gc,'finish_heal');if(balance===null)return;S.resources.gold=balance;
  for(const j of S.healing){S.troops[j.tid]=(S.troops[j.tid]||0)+j.count;bump(S,'healed',j.count);}
  S.healing=[];save(S);renderSheet();updTop();toast('⚡ همه مجروحان فوری تحویل شدند (-'+gc+'🪙)');
};
window.cancelHeal=async i=>{
  const j=S.healing[i];if(!j)return;
  if(ONLINE?.api?.cancelHealing){
    try{await ONLINE.api.cancelHealing(i);await refreshOnlineHospitalState();toast('درخواست درمان لغو شد؛ مجروحان حفظ شدند');}
    catch(error){toast('لغو درمان ناموفق بود: '+(error?.message||'خطای سرور'));}return;
  }
  const cost=healCost(j.tid,j.count);for(const k in cost)S.resources[k]+=Math.floor(cost[k]*0.7);
  S.wounded[j.tid]=(S.wounded[j.tid]||0)+j.count;S.healing.splice(i,1);save(S);renderSheet();
};

// ================= EXPEDITIONS =================
let selTroops={},detailId=null;
const getTarget=id=>S.tribes.find(t=>t.id===id)||(S.sites||[]).find(s=>s.id===id)||(()=>{const p=(R.otherPlayers||[]).find(x=>x.id===id);if(!p)return null;const row=(S.players||[]).find(x=>x.id===id);return{...(row||{}),...p,id,playerId:id,isRealPlayer:true,name:p.name||row?.name||'فرمانروا',x:p.x,y:p.y,garrison:p.garrison||row?.garrison||{},power:Number(p.power??row?.power)||0,level:Number(p.level??row?.level)||1,wall:Number(p.wall??row?.wall)||0,clanId:p.clanId||row?.clanId||null,clanEmoji:p.clanEmoji||row?.clanEmoji||'🏳️',clanColor:p.clanColor||row?.clanColor||'#d4af37'};})();
// The Worker accepts at most 50,000 troops of each type and 70,000 total.
const MAX_TROOPS_PER_TYPE=50000;
window.setSel=(tid,n)=>{n=Math.max(0,Math.min(MAX_TROOPS_PER_TYPE,S.troops[tid]||0,parseInt(n||0)||0));selTroops[tid]=n;updateDetailTotals();};
window.selMax=(tid)=>{selTroops[tid]=Math.min(MAX_TROOPS_PER_TYPE,S.troops[tid]||0,Math.max(0,armyCap(S,expeditionCap(S),selCmd)-selCount()+(selTroops[tid]||0)));renderSheet();};
const selCount=()=>Object.values(selTroops).reduce((a,b)=>a+(b||0),0);
window.selAll=()=>{const cap=armyCap(S,expeditionCap(S),selCmd);let room=cap;selTroops={};
  for(const tid of Object.keys(TROOPS)){if(tid==='spy')continue;const take=Math.min(MAX_TROOPS_PER_TYPE,S.troops[tid]||0,room);if(take>0)selTroops[tid]=take;room-=take;}
  renderSheet();};
window.selClear=()=>{selTroops={};renderSheet();};
window.openDetail=(id)=>{detailId=id;selTroops={};if(getTarget(id)?.isRealPlayer)detailCamp=null;openSheet('detail');};
window.backToAttack=()=>{detailId=null;openSheet('attack');};
const BOSS_T={id:'boss',name:'ناوگان دزدان دریایی',x:Number(ONLINE?.pirateEvent?.event?.landing?.x)||BOSS_POS.x,y:Number(ONLINE?.pirateEvent?.event?.landing?.y)||BOSS_POS.y};
window.setSelCmd=id=>{selCmd=selCmd===id?null:id;selTroops={};renderSheet();};
// اعزام: حمله عادی، نبرد با ناوگان دزدان، یا حمله‌ی غافلگیرانه از کمپ
const ownMarchCount=()=>(S.marches||[]).filter(m=>!m.incoming&&(!m.serverManaged||m.status==='marching'||m.status==='returning')).length;
const ERR_FA={army_capacity_exceeded:'ظرفیت لشکر پر است',march_limit_reached:'همه صف‌های لشکر پر است',not_enough_troops:'نیروی کافی در قلعه نداری',
  commander_busy:'این فرمانده همین حالا در مأموریت یا کمپ دیگری است',commander_not_unlocked:'این فرمانده هنوز آزاد نشده',commander_required_for_camp:'برای برپایی کمپ باید فرمانده انتخاب کنی',insufficient_energy:'انرژی کافی نیست',idempotency_key_reused:'درخواست تکراری با اطلاعات متفاوت بود؛ صفحه را تازه کن',site_cooldown:'این غار یا گنج هنوز در حال بازسازی است',site_not_found:'این مکان دیگر در نقشه وجود ندارد',settlement_owned_by_player:'این قبیله قبلاً توسط یک بازیکن تصرف شده',
  already_owned:'این قبیله همین حالا در اختیار توست',npc_protected:'این قلعه پس از تصرف تا پایان محافظت ۶ ساعته قابل حمله نیست',cannot_attack_ally:'حمله به هم‌سندیکایی ممنوع است',cannot_attack_self:'نمی‌توانی به خودت حمله کنی',
  march_conflict_retry:'همزمان تغییری ثبت شد؛ دوباره امتحان کن',camp_not_ready:'کمپ هنوز به مقصد نرسیده است؛ کمی صبر کن.',camp_not_found:'کمپ پیدا نشد یا دیگر در اختیار تو نیست.',castle_position_unavailable:'موقعیت قلعه ثبت نشده؛ یک‌بار قلعه را روی نقشه تنظیم کن',
  target_not_found:'هدف پیدا نشد',npc_not_found:'قبیله پیدا نشد',march_not_recallable:'این لشکر دیگر قابل فراخوانی نیست',insufficient_energy:'انرژی کافی نیست',empty_attack:'سربازی انتخاب نشده',
  unauthorized:'نشست تو منقضی شده؛ بازی را دوباره باز کن',pvp_sync_conflict:'همگام‌سازی همزمان شد؛ چند ثانیه بعد دوباره امتحان کن'};
const errFa=e=>ERR_FA[e?.message]||e?.message||'خطای سرور';
window.launch=async(targetId)=>{
  const isBoss=targetId==='boss',tr=isBoss?BOSS_T:getTarget(targetId);if(!tr)return;
  
  if(isBoss&&ONLINE?.pirateEvent?.event?.phase!=='active')return toast('ناوگان هنوز به جبهه ساحلی نرسیده یا رویداد پایان یافته است.');
  if(tr.kind&&!siteReady(tr,Date.now()))return toast('این مکان در حال بازسازی است');
  
  if(allied(S,targetId))return toast('🏳 حمله به هم‌سندیکایی ممنوع است');
  if(tr.serverManaged&&tr.ownerPlayerId===ONLINE?.player?.id)return toast('این قبیله همین حالا در اختیار توست؛ نمی‌توانی به خودت حمله کنی');
  const camp=detailCamp?S.camps.find(k=>k.id===detailCamp):null;
  // Online player/NPC marches are validated by the Worker; local S.marches may be stale.
  const serverMarchTarget=!!tr.isRealPlayer||(!tr.isRealPlayer&&Number.isInteger(Number(tr.tribeType))&&!!ONLINE?.api?.attackNpc);
  if(!isBoss&&!serverMarchTarget&&ownMarchCount()>=maxMarches(S))return toast('همه صف‌های لشکر پر است (سطح لشکر را بالا ببرید)');
  let army={},count=0,cmd=null;
  if(camp){if(camp.status&&camp.status!=='active')return toast(camp.status==='deploying'?'⛺ نیروها هنوز در مسیر استقرارند.':'⛺ نیروها در حال بازگشت‌اند.');army={...camp.army};count=armyCount(army);cmd=camp.cmd;if(!count)return toast('کمپ لشکری ندارد');}
  else{
    cmd=isBoss?null:(selCmd&&freeCmds(S).includes(selCmd)?selCmd:null);
    for(const tid in selTroops){const n=parseInt(selTroops[tid]||0);if(n>0&&tid!=='spy'){army[tid]=Math.min(n,MAX_TROOPS_PER_TYPE,S.troops[tid]||0);count+=army[tid];}}
    if(!count)return toast('سربازی انتخاب نشده');
    const cap=armyCap(S,expeditionCap(S),cmd);if(count>cap)return toast('ظرفیت لشکر: '+fmt(cap)+' سرباز');
  }
  if(tr.kind&&ONLINE?.api){
    if(camp)return toast('برای غارت غار یا گنج، لشکر را از قلعه اصلی اعزام کن.');
    try{
      if(!await syncOnlineProgress())return toast('ذخیره بازی روی سرور انجام نشد؛ عملیات متوقف شد.');
      const result=await ONLINE.api.lootSite(tr.id,army);
      const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
      if(remote){S.troops=remote.troops||S.troops;S.wounded=remote.wounded||S.wounded;S.resources=remote.resources||S.resources;S.stats=remote.stats||S.stats;S.quests=remote.quests||S.quests;}
      await refreshOnlineMap();save(S);updTop();selTroops={};openSheet('attack');
      toast(result?.win?'💎 غارت موفق؛ منابع به خزانه اضافه شد. تلفات در سرور ثبت شد.':'⚔️ نگهبانان مقاومت کردند؛ تلفات در سرور ثبت شد.');
    }catch(error){toast('غارت ناموفق بود: '+errFa(error));}
    return;
  }
  if(isBoss){
    const event=ONLINE?.pirateEvent?.event||S.pirateEvent?.event;
    if(event?.phase!=='active')return toast('ناوگان هنوز به جبهه ساحلی نرسیده یا رویداد پایان یافته است.');
    if(camp)return toast('برای حمله به ناوگان باید نیرو را از قلعه اصلی اعزام کنی.');
    if(!ONLINE?.api?.attackPirates)return toast('اتصال رویداد دریایی در دسترس نیست.');
    try{
      const result=await ONLINE.api.attackPirates(army);
      if(!result?.marchId)return toast('حمله به ناوگان در سرور ثبت نشد.');
      addLog(S,'info','🚢 لشکر برای نبرد با ناوگان مهاجم اعزام شد — '+formatDuration(result.durationSeconds||60));
      save(S);selTroops={};openSheet('attack');
      await refreshOnlineMap();
      ONLINE.pirateEvent=await ONLINE.api.pirateEvent();
      S.pirateEvent=ONLINE.pirateEvent;
      BOSS_T.x=Number(ONLINE.pirateEvent?.event?.landing?.x)||BOSS_T.x;
      BOSS_T.y=Number(ONLINE.pirateEvent?.event?.landing?.y)||BOSS_T.y;
      R.bossOn=ONLINE.pirateEvent?.event?.phase==='active';
      save(S);updTop();
      toast('🚢 حمله ثبت شد؛ نتیجه و تلفات پس از رسیدن لشکر در سرور محاسبه می‌شود.');
    }catch(error){toast('حمله به ناوگان ناموفق بود: '+errFa(error));}
    return;
  }
  const o=origin(),path=tr.isRealPlayer?{ok:true,points:[{x:o.x,y:o.y},{x:tr.x,y:tr.y}]}:findPath(R.terr,{x:o.x,y:o.y},{x:tr.x,y:tr.y});
  if(!path.ok)return toast('⛔ مسیر زمینی قابل عبور تا این قلعه پیدا نشد');
  const cost=energyCost(S,cmd);
  if(tr.isRealPlayer){
    if(!ONLINE?.api?.createMarch)return toast('سامانه لشکرکشی آنلاین در دسترس نیست');
    if((S.energy?.v||0)<cost)return toast('⚡ انرژی کافی نیست ('+cost+' لازم)');
    if(shieldActive(S)&&!confirm('🛡 با حمله، محافظتت از بین می‌رود. ادامه می‌دهی؟'))return;
    try{
      if(!await syncOnlineProgress())return toast('ذخیره بازی روی سرور انجام نشد؛ حمله فعلاً متوقف شد.');
      const result=camp?await ONLINE.api.createMarchFromCamp(camp.id,tr.playerId||tr.id,null,army,cmd):await ONLINE.api.createMarch(tr.playerId||tr.id,army,{x:o.x,y:o.y},{x:tr.x,y:tr.y},cmd);
      if(!result?.ok||!result.march?.id)return toast('لشکرکشی ثبت نشد');
      if(!camp)for(const tid of Object.keys(army))S.troops[tid]=Math.max(0,(S.troops[tid]||0)-(army[tid]||0));
      spendEnergy(S,cost);
      if(breakShield(S))addLog(S,'info','🛡 محافظت با آغاز لشکرکشی از بین رفت');
      const m=result.march;
      S.marches.push({id:m.id,serverManaged:true,cmd:cmd||null,army:{...army},sentArmy:{...army},target:tr.id,targetName:tr.name,
        tx:tr.x,ty:tr.y,hx:o.x,hy:o.y,route:[{x:o.x,y:o.y},{x:tr.x,y:tr.y}],
        travelLeft:Number(m.seconds_left)||Number(result.seconds)||60,
        travelTotal:Number(m.seconds_left)||Number(result.seconds)||60,status:'traveling'});
      addLog(S,'info','🚩 لشکر به سوی قلعه '+tr.name+' حرکت کرد — '+formatDuration(m.seconds_left||result.seconds||60));
      save(S);updTop();selTroops={};detailCamp=null;openSheet('attack');
      toast('🚩 لشکرکشی ثبت شد؛ نبرد پس از رسیدن در سرور حل می‌شود');
      await refreshOnlineMap();
    }catch(error){toast('لشکرکشی ناموفق بود: '+errFa(error));}
    return;
  }
  if(!tr.isRealPlayer&&Number.isInteger(Number(tr.tribeType))&&ONLINE?.api?.attackNpc){
    if((S.energy?.v||0)<cost)return toast('⚡ انرژی کافی نیست ('+cost+' لازم)');
    if(shieldActive(S)&&!confirm('🛡 با حمله، محافظتت از بین می‌رود. ادامه می‌دهی؟'))return;
    try{
      if(!await syncOnlineProgress())return toast('ذخیره بازی روی سرور انجام نشد؛ حمله فعلاً متوقف شد.');
      const result=camp?await ONLINE.api.createMarchFromCamp(camp.id,null,tr.serverId||tr.id,army,cmd):await ONLINE.api.attackNpc(tr.serverId||tr.id,army,cmd);
      if(!result?.ok||!result.march?.id)return toast('لشکرکشی به قبیله ثبت نشد');
      if(!camp)for(const tid of Object.keys(army))S.troops[tid]=Math.max(0,(S.troops[tid]||0)-(army[tid]||0));
      spendEnergy(S,cost);
      if(breakShield(S))addLog(S,'info','🛡 محافظت با آغاز لشکرکشی از بین رفت');
      const m=result.march,seconds=Number(m.seconds_left)||60;
      S.marches.push({id:m.id,serverManaged:true,cmd:cmd||null,army:{...army},sentArmy:{...army},target:tr.id,targetName:tr.name,
        tx:tr.x,ty:tr.y,hx:o.x,hy:o.y,route:[{x:o.x,y:o.y},{x:tr.x,y:tr.y}],
        travelLeft:seconds,travelTotal:seconds,status:'traveling'});
      addLog(S,'info','🚩 لشکر به سوی '+tr.name+' حرکت کرد — '+formatDuration(seconds));
      save(S);updTop();selTroops={};detailCamp=null;openSheet('attack');
      toast('🚩 لشکرکشی به قبیله ثبت شد؛ نبرد در سرور حل می‌شود');
      await refreshOnlineMap();
    }catch(error){toast('حمله به قبیله ناموفق بود: '+errFa(error));}
    return;
  }
  if(shieldActive(S)&&!confirm('🛡 جادوی محافظت فعال است. اگر حمله کنی شیلدت از بین می‌رود. ادامه می‌دهی؟'))return;
  if(!spendEnergy(S,cost))return toast('⚡ انرژی امروز کافی نیست ('+cost+' لازم، '+S.energy.v+' مانده)');
  if(camp)camp.army={};else for(const tid in army)S.troops[tid]-=army[tid];
  const travel=path.cost/legSpeed(cmd);
  S.marches.push({army,target:targetId,tx:tr.x,ty:tr.y,hx:o.x,hy:o.y,route:path.points,travelLeft:travel,travelTotal:travel,cmd,fromCamp:camp?camp.id:null,surprise:!!camp&&!camp.field});
  bump(S,'marches');
  if(breakShield(S))addLog(S,'info','🛡 چون حمله کردی، جادوی محافظتت از بین رفت');
  addLog(S,'info','🚩 '+(camp?'حمله‌ی غافلگیرانه از کمپ':'لشکر')+' به سمت '+tr.name+' حرکت کرد ('+fmt(armyCount(army))+' نفر'+(cmd?' • '+CMD[cmd].icon+CMD[cmd].name:'')+')');
  selTroops={};save(S);updTop();openSheet('attack');toast('🚩 به سمت '+tr.name+' — '+formatDuration(travel)+' • ⚡-'+cost);};
// برپایی کمپ: لشکر + فرمانده ارشد به یک نقطه‌ی خالی می‌روند و همان‌جا می‌مانند
window.startCamp=()=>{
  if(S.camps.filter(k=>!k.field).length>=maxCamps(S))return toast('حداکثر '+maxCamps(S)+' کمپ (با سطح لشکر بیشتر می‌شود)');
  $('sheet').hidden=true;R.campMode=false;R.setView('world');setViewUI('world');toast('خانه‌ی خالی نقشه را لمس کن و «کمپ کردن» را انتخاب کن');};
window.cancelCamp=()=>{R.campMode=false;$('modeBar').hidden=true;};
window.deployCamp=async()=>{
  if(!campDraft)return;const err=campSpotError(S,R.terr,campDraft.x,campDraft.y);if(err)return toast(err);
  if(campDraftMode==='camp'&&S.camps.filter(k=>!k.field&&k.status!=='returning').length>=maxCamps(S))return toast('حداکثر کمپ پر است');
  if(ownMarchCount()>=maxMarches(S))return toast('همه صف‌های لشکر پر است');
  const cmd=selCmd&&freeCmds(S).includes(selCmd)?selCmd:null;if(campDraftMode==='camp'&&!cmd)return toast('برای برپایی کمپ باید یک فرمانده ارشد انتخاب کنی');
  const army={};let count=0;for(const tid in selTroops){const n=parseInt(selTroops[tid]||0);if(n>0&&tid!=='spy'){army[tid]=Math.min(n,MAX_TROOPS_PER_TYPE,S.troops[tid]||0);count+=army[tid];}}
  if(!count)return toast('سربازی انتخاب نشده');if(count>armyCap(S,expeditionCap(S),cmd))return toast('بیش از ظرفیت لشکر');
  if(ONLINE?.api){
    try{
      const deployResult=await ONLINE.api.createCamp(campDraft.x,campDraft.y,army,cmd,campDraftMode==='camp'?'camp':'field');
      const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
      if(remote){S.troops=remote.troops||S.troops;S.wounded=remote.wounded||S.wounded;S.resources=remote.resources||S.resources;S.energy=remote.energy||S.energy;}
      campDraft=null;selTroops={};detailCamp=null;await refreshOnlineMap();save(S);updTop();openSheet('attack');
      toast((campDraftMode==='camp'?'⛺ نیروها برای استقرار کمپ حرکت کردند.':'🚩 نیروها برای استقرار موضع حرکت کردند.')+' • '+formatDuration(Number(deployResult?.durationSeconds)||20));
    }catch(error){toast('استقرار ناموفق بود: '+errFa(error));}
    return;
  }
  const path=findPath(R.terr,{x:S.homePos.x,y:S.homePos.y},{x:campDraft.x,y:campDraft.y});if(!path.ok)return toast('⛔ مسیر زمینی تا محل کمپ وجود ندارد');
  const cost=energyCost(S,cmd);if(!spendEnergy(S,cost))return toast('⚡ انرژی کافی نیست ('+cost+' لازم)');
  for(const tid in army)S.troops[tid]-=army[tid];
  const d=path.cost/legSpeed(cmd);
  S.marches.push({army,target:null,deployCamp:campDraftMode==='camp',deployField:campDraftMode==='move',tx:campDraft.x,ty:campDraft.y,hx:S.homePos.x,hy:S.homePos.y,route:path.points,travelLeft:d,travelTotal:d,cmd});
  bump(S,'marches');addLog(S,'info',campDraftMode==='camp'?'⛺ لشکر برای برپایی کمپ حرکت کرد':'🚩 لشکر برای جابه‌جایی به نقطه‌ی انتخابی حرکت کرد');const mode=campDraftMode;campDraft=null;selTroops={};save(S);updTop();openSheet('attack');toast((mode==='camp'?'⛺ در راه برپایی کمپ':'🚩 لشکر در حال جابه‌جایی')+' — ⚡-'+cost);};
window.useCamp=(id)=>{detailCamp=id;openSheet('attack');};
window.homeMode=()=>{detailCamp=null;openSheet('attack');};
window.recallCamp=async(id)=>{if(ONLINE?.api){try{const result=await ONLINE.api.recallCamp(id);await refreshOnlineMap();save(S);renderSheet();toast(result?.status==='returning'?'⛺ فراخوان ثبت شد؛ نیروها در مسیر بازگشت‌اند.':'⛺ وضعیت کمپ به‌روزرسانی شد.');}catch(error){toast('فراخوان کمپ ناموفق بود: '+errFa(error));}return;}const k=S.camps.find(x=>x.id===id);
  S.camps=S.camps.filter(x=>x!==k);
  if(armyCount(k.army)>0){const path=findPath(R.terr,{x:k.x,y:k.y},{x:S.homePos.x,y:S.homePos.y});if(path.ok){const d=path.cost/(!k.field?campSpeed(S,k.cmd):marchSpeed()*(1+(cmdFx(S,k.cmd).speed||0)));
    S.marches.push({army:k.army,target:null,returning:true,cmd:k.cmd,tx:S.homePos.x,ty:S.homePos.y,hx:k.x,hy:k.y,route:path.points,travelLeft:d,travelTotal:d});}else addLog(S,'lose','⛔ مسیر بازگشت کمپ پیدا نشد');}
  detailCamp=null;save(S);renderSheet();toast('⛺ کمپ جمع شد و لشکر برمی‌گردد');};
function renderSpyReportCard(t){
  if(!spyReport)return '';
  const r=spyReport, intel=r.intel||null, rows=[];
  const number=v=>fmt(Math.max(0,Number(v)||0));
  rows.push(['🎯 هدف عملیات',safeHtml(r.targetName||t.name||'هدف')]);
  rows.push(['🕵️ جاسوس اعزامی',number(r.sent)]);
  rows.push(['⚰️ تلفات جاسوسی',number(r.lost)]);
  rows.push(['⚔️ قدرت جاسوسان ما',number(r.mine)]);
  rows.push(['🛡 قدرت جاسوسان دشمن',number(r.theirs)]);
  rows.push(['📡 نتیجه',r.ok?'<b style="color:var(--green)">موفق — اطلاعات دریافت شد</b>':'<b style="color:var(--red)">لو رفت — عملیات ناموفق</b>']);
  if(intel){
    rows.push(['🏰 سطح قلعه',number(intel.level)]);
    rows.push(['⚔️ قدرت رزمی مدافع',number(intel.power)]);
    rows.push(['🧱 سطح دیوار',number(intel.wall)]);
    rows.push(['🕵️ جاسوس دشمن',number(intel.spies)]);
    const g=Object.entries(intel.garrison||{}).filter(([k,v])=>k!=='spy'&&Number(v)>0)
      .map(([k,v])=>(TROOPS[k]?.icon||'•')+' '+safeHtml(TROOPS[k]?.name||k)+': '+number(v)).join(' • ');
    rows.push(['🛡 پادگان رزمی',g||'اطلاعاتی ثبت نشده']);
    const loot=Object.entries(intel.loot||{}).filter(([,v])=>Number(v)>0)
      .map(([k,v])=>safeHtml(k)+': '+number(v)).join(' • ');
    rows.push(['💰 منابع',loot||'اطلاعاتی ثبت نشده']);
    rows.push(['⏳ اعتبار اطلاعات',r.intelExpiresAt?new Date(r.intelExpiresAt).toLocaleString():'۱۰ دقیقه از زمان عملیات']);
  }
  return '<div class="card"><div class="bhead"><b>📋 گزارش محرمانهٔ جاسوسی</b><span class="lvl">'+(r.ok?'موفق':'ناموفق')+'</span></div>'
    +'<table style="width:100%;border-collapse:collapse;font-size:12px"><tbody>'
    +rows.map(([k,v])=>'<tr><th style="text-align:right;padding:8px 5px;border-bottom:1px solid var(--line);color:var(--dim);font-weight:600;width:42%">'+k+'</th><td style="text-align:right;padding:8px 5px;border-bottom:1px solid var(--line)">'+v+'</td></tr>').join('')
    +'</tbody></table><div class="q" style="margin-top:8px">این گزارش فقط اطلاعات شناسایی‌شده را نشان می‌دهد؛ جاسوس‌ها در قدرت و تلفات نبرد عادی محاسبه نمی‌شوند.</div></div>';
}
// جاسوسی
window.setSpyN=n=>{const have=Math.max(0,Number(S.troops.spy)||0);spyN=Math.max(1,Math.min(70000,have,parseInt(n)||1));};
window.doSpy=async(id)=>{const t=getTarget(id);if(!t)return;
  const have=Math.max(0,Number(S.troops.spy)||0),n=Math.min(spyN,have,70000);if(n<1)return toast('جاسوس نداری — در سربازخانه (فیلتر 🕵️ جاسوس) بساز');
  if(ONLINE?.api?.scout){
    try{
      const targetId=t.isRealPlayer?(t.playerId||t.id):(t.serverId||t.id);
      const result=await ONLINE.api.scout(targetId,n,t.isRealPlayer?'player':'npc','main');
      spyReport={...result,targetId:String(targetId),targetName:t.name,sent:n,intelExpiresAt:result.ok?Date.now()+(homeFx(S,'spy')>=0.9?1200000:600000):null};
      const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
      if(remote){
        S=hydrateOnlinePlayerState(S,remote);
        if(remote.troops)S.troops={...S.troops,...remote.troops};
        if(remote.intel)S.intel=remote.intel;
        if(remote.energy)S.energy=remote.energy;
        window.__S=S;R.setState(S);save(S);
      }
      if(result.ok){addLog(S,'info','🕵️ جاسوسی از '+t.name+' موفق بود — اطلاعات تا ۱۰ دقیقه معتبر'+(result.lost?' ('+result.lost+' جاسوس از دست رفت)':''));toast('🕵️ جاسوسی موفق: اطلاعات '+t.name+' آشکار شد');}
      else{addLog(S,'lose','🕵️ جاسوسی از '+t.name+' لو رفت — جاسوس‌های دشمن قوی‌تر بودند ('+result.lost+' جاسوس کشته شد)');toast('🕵️ جاسوس‌هایت لو رفتند! جاسوس بیشتر یا قوی‌تر بفرست');}
      updTop();renderSheet();
    }catch(error){const code=error?.payload?.error||error?.message||'scout_failed';const msg={insufficient_spies:'جاسوس کافی نداری',insufficient_energy:'انرژی کافی نیست',settlement_owned_by_player:'این سکونتگاه در اختیار بازیکن دیگری است',target_not_found:'هدف جاسوسی پیدا نشد یا دیگر در دسترس نیست',cross_season_scout_forbidden:'این بازیکن در فصل دیگری است',cannot_scout_self:'نمی‌توانی از قلعه خودت جاسوسی کنی',invalid_scout_payload:'تعداد جاسوس انتخاب‌شده معتبر نیست'};toast('جاسوسی انجام نشد: '+(msg[code]||code));}
    return;
  }
  if(!spendEnergy(S,ENERGY.spy))return toast('⚡ انرژی کافی نیست');
  const r=runSpy(S,t,n,homeFx(S,'spy'),Math.random);S.troops.spy-=r.lost;
  spyReport={...r,targetId:String(t.serverId||t.id),targetName:t.name,sent:n,intelExpiresAt:r.ok?Date.now()+(homeFx(S,'spy')>=0.9?1200000:600000):null};
  if(r.ok){addLog(S,'info','🕵️ جاسوسی از '+t.name+' موفق بود — اطلاعات تا ۱۰ دقیقه معتبر'+(r.lost?' ('+r.lost+' جاسوس از دست رفت)':''));toast('🕵️ جاسوسی موفق: اطلاعات '+t.name+' آشکار شد');}
  else{addLog(S,'lose','🕵️ جاسوسی از '+t.name+' لو رفت — جاسوس‌های دشمن قوی‌تر بودند ('+r.lost+' جاسوس کشته شد)');toast('🕵️ جاسوس‌هایت لو رفتند! جاسوس بیشتر یا قوی‌تر بفرست');}
  save(S);updTop();renderSheet();};
window.speedMarch=async(idx)=>{const m=S.marches[idx];if(!m)return;
  const gc=speedCost(m.travelLeft);const balance=await spendOnlineGold(gc,'march_speed');if(balance===null)return;S.resources.gold=balance;
  m.travelLeft=0;save(S);updTop();toast('⚡ لشکر فوری رسید (-'+gc+'🪙)');};window.cancelMarch=(idx)=>{const m=S.marches[idx];if(!m)return;
  for(const tid in m.army)S.troops[tid]=(S.troops[tid]||0)+m.army[tid];
  S.marches.splice(idx,1);save(S);renderSheet();toast('لشکر فراخوانده شد');};
window.recallServerMarch=async(id)=>{try{await ONLINE.api.recallMarch(id);toast('↩ فرمان بازگشت لشکر ثبت شد');await refreshOnlineMap();renderSheet();}catch(e){toast('فراخوان ناموفق بود: '+errFa(e));}};

const ICO={food:'🌾',wood:'🪵',stone:'🪨',iron:'⛓️',gold:'🪙'};
const mulNote=(m)=>m>=1.15?' • 🎯 تقابل به نفع تو ×'+m.toFixed(2):m<=0.88?' • ⚠ تقابل بر ضد تو ×'+m.toFixed(2):'';
function sendBack(army,hx,hy,m){
  if(armyCount(army)<=0)return;
  const camp=m&&m.fromCamp?S.camps.find(k=>k.id===m.fromCamp):null;
  const tx=camp?camp.x:S.homePos.x,ty=camp?camp.y:S.homePos.y;
  const sp=camp&&!camp.field?campSpeed(S,m.cmd):marchSpeed()*(1+(cmdFx(S,m?.cmd).speed||0));
  const path=findPath(R.terr,{x:hx,y:hy},{x:tx,y:ty});
  if(!path.ok){addLog(S,'lose','⛔ مسیر بازگشت زمینی پیدا نشد؛ لشکر در موقعیت فعلی باقی ماند');return;}
  const d=path.cost/sp;
  S.marches.push({army,target:null,returning:true,toCamp:camp?camp.id:null,cmd:m?.cmd||null,tx,ty,hx,hy,route:path.points,travelLeft:d,travelTotal:d});}
const sendHome=(army,hx,hy)=>sendBack(army,hx,hy,null);
function takeLosses(army,losses){const sv={};for(const k in army){const n=army[k]-(losses[k]||0);if(n>0)sv[k]=n;}return sv;}
function resolveBoss(m){
  addLog(S,'info','🚢 نبرد با ناوگان فقط از مسیر آنلاین و با تأیید سرور انجام می‌شود؛ لشکر به مبدأ بازمی‌گردد.');
  sendBack(m.army,m.tx,m.ty,m);
}
function resolveMarch(m){
  const now=Date.now();
  if(m.deployCamp||m.deployField){const field=!!m.deployField,k={id:(field?'f':'c')+now,x:m.tx,y:m.ty,army:m.army,cmd:m.cmd||null,cmdIcon:m.cmd?CMD[m.cmd].icon:'',since:now,field};
    S.camps.push(k);addLog(S,'info',field?'🚩 لشکر به نقطه‌ی انتخابی رسید و موضع گرفت':'⛺ کمپ برپا شد — حالا کمین می‌کند و حمله‌ی سریع‌تر دارد');toast(field?'🚩 لشکر به مقصد رسید':'⛺ کمپ برپا شد');return;}
  if(m.target==='boss')return resolveBoss(m);
  const tr=getTarget(m.target);
  if(!tr||(tr.kind&&!siteReady(tr,now))){
    addLog(S,'info','🏳️ هدف دیگر در دسترس نبود — لشکر برگشت');toast('🏳️ هدف دیگر وجود ندارد — لشکر برمی‌گردد');
    sendBack(m.army,m.tx,m.ty,m);return;}
  const site=!!tr.kind,gcount=armyCount(tr.garrison||{}),fx=cmdFx(S,m.cmd);
  const garSnap={...(tr.garrison||{})},wallSnap=tr.wall||0,sent={...m.army};
  const mods=m.surprise?campMods(S,{cmd:m.cmd}):battleMods(fx);
  const r=battle(m.army,{army:tr.garrison||{},power:tr.power},tr.wall||0,15,mods);
  const survivors=takeLosses(m.army,r.attLosses);
  const hurt=addWounded(S,r.attLosses,fx.heal||homeFx(S,'heal')),lostTxt=armyCount(r.attLosses)?' — 🩹'+fmt(hurt.wounded)+' مجروح • ☠'+fmt(hurt.dead)+' کشته':'';
  delete S.intel[tr.id];
  const tag=(m.surprise?' • ⛺ غافلگیری':'')+(m.cmd?' • '+CMD[m.cmd].icon:'');
  const det=(extra)=>({type:site?'site':'attack',win:r.win,target:{name:tr.name,level:tr.level,faction:tr.factionName||''},cmd:m.cmd?CMD[m.cmd].icon+' '+CMD[m.cmd].name:null,surprise:!!m.surprise,
    atk:r.atk,def:r.def,atkMul:r.atkMul,defMul:r.defMul,wall:wallSnap,
    ours:{sent,lost:r.attLosses,wounded:hurt.wounded,dead:hurt.dead,survivors},
    enemy:{army:garSnap,lost:r.defLosses,kills:r.win?gcount:Math.floor(gcount*r.dLoss)},...extra});
  if(r.win){
    const lm=1+(fx.loot||0),share=0.35+0.65*marginFactor(r.atk/Math.max(1,r.def)),want={};
    for(const k in tr.loot)if(site||k!=='gold')want[k]=Math.floor(tr.loot[k]*lm*share);
    const cl=carryLimit(want,armyCount(survivors),fx.loot||0),loot=cl.loot;
    for(const k in loot)S.resources[k]=(S.resources[k]||0)+loot[k];
    const lootNotes=['🎒 سهم غنیمت از اختلاف قدرت: '+Math.round(share*100)+'٪'+(cl.capped?' • ظرفیت حمل بازماندگان محدودکننده بود ('+fmt(cl.want)+' → '+fmt(cl.cap)+')':'')];
    S.kills=(S.kills||0)+gcount;bump(S,'won');
    if(site){
      const lucky=(tr.item||Math.random()<(fx.item||0))&&S.season.itemPool>0;
      if(lucky){S.season.itemPool--;S.cmd.emblems++;}
      lootSite(tr,now,Math.random);bump(S,'sites');
      addLog(S,'win','💎 '+tr.name+' غارت شد — '+fmt(loot.gold||0)+'🪙 '+fmt(loot.iron||0)+'⛓️ '+fmt(loot.stone||0)+'🪨'+(lucky?' • 🎖 نشان ارتقای فرمانده پیدا شد!':'')+lostTxt+mulNote(r.atkMul)+tag,det({loot,emblem:!!lucky,notes:lootNotes}));
      toast(lucky?'🎖 <b>نشان ارتقای فرمانده</b> از '+tr.name+' پیدا کردی!':'💎 <b>'+tr.name+'</b> غارت شد! +'+fmt(loot.gold||0)+'🪙');
    }else{
      S.tribes=S.tribes.filter(t=>t.id!==tr.id);S.conquered++;
      S.factionKills=S.factionKills||{};S.factionKills[tr.faction]=(S.factionKills[tr.faction]||0)+1;
      queueRespawn(S,tr,now,Math.random);
      addLog(S,'win','🏰 پیروزی! '+tr.name+' (Lv'+tr.level+') فتح شد — ☠'+fmt(gcount)+' دشمن'+lostTxt+' — غنیمت منابع: '+fmt(loot.food||0)+'🌾 '+fmt(loot.wood||0)+'🪵 '+fmt(loot.stone||0)+'🪨 '+fmt(loot.iron||0)+'⛓️'+mulNote(r.atkMul)+tag,det({loot,notes:lootNotes}));
      toast('🏰 <b>پیروزی!</b> '+tr.name+' فتح شد؛ منابع معمولی به غنیمت گرفتی.');}
  }else{
    S.kills=(S.kills||0)+Math.floor(gcount*r.dLoss);
    scaleTribe(tr,Math.max(0.3,1-r.dLoss));
    addLog(S,'lose','❌ شکست از '+tr.name+' — قدرت مؤثر ما '+fmt(r.atk)+' در برابر '+fmt(r.def)+lostTxt+mulNote(r.atkMul)+tag,det({}));
    toast('❌ شکست از '+tr.name+' — '+fmt(r.atk)+' در برابر '+fmt(r.def));}
  sendBack(survivors,tr.x,tr.y,m);
}

// حمله NPC به قلعه من
function handleRaid(raid){
  if(shieldActive(S,Date.now())){addLog(S,'win','🛡 جادوی محافظت فعال بود؛ حمله '+raid.name+' خنثی شد و هیچ خسارتی وارد نشد',{type:'raid',win:true,attacker:raid.name,enemy:{army:{...raid.army}},notes:['🛡 جادوی محافظت فعال بود؛ هیچ نبردی رخ نداد و هیچ خسارتی وارد نشد']});toast('🛡 محافظت فعال بود؛ حمله دشمن خنثی شد');return;}
  const before={...S.troops},wallLv=S.buildings.find(b=>b.type==='wall')?.level||0;
  const o=resolveRaid(S,raid,Math.random),hurt=addWounded(S,o.myLosses);
  const rdet=(extra)=>({type:'raid',win:!o.attackerWon,attacker:raid.name,atk:o.r.atk,def:o.r.def,atkMul:o.r.atkMul,defMul:o.r.defMul,wall:wallLv,
    ours:{sent:before,lost:o.myLosses,wounded:hurt.wounded,dead:hurt.dead},
    enemy:{army:{...raid.army},lost:o.r.attLosses,kills:o.kills},...extra});
  S.kills=(S.kills||0)+o.kills;
  const lostTxt=armyCount(o.myLosses)?' — 🩹'+fmt(hurt.wounded)+' مجروح • ☠'+fmt(hurt.dead)+' کشته':'';
  if(o.attackerWon){
    const lootTxt=Object.keys(o.loot).filter(k=>o.loot[k]>0).map(k=>fmt(o.loot[k])+ICO[k]).join(' ');
    addLog(S,'lose','🔥 '+raid.name+' قلعه‌ات را غارت کرد'+lostTxt+' — غارت‌شده: '+lootTxt,rdet({loot:o.loot,notes:o.carry&&o.carry.capped?['🎒 غارت‌گر بیشتر می‌خواست ببرد ولی ظرفیت حمل لشکرش محدود بود ('+fmt(o.carry.want)+' → '+fmt(o.carry.cap)+')']:[]}));
    toast('🔥 <b>'+raid.name+'</b> قلعه‌ات را غارت کرد! سرباز و دیوار بیشتری لازم داری');
  }else{
    bump(S,'defended');
    const gold=o.loot.gold||0;
    addLog(S,'win','🛡 حمله '+raid.name+' دفع شد! ☠'+fmt(o.kills)+' دشمن'+lostTxt+' — بدون انتقال منابع از مهاجم',rdet({loot:o.loot}));
    toast('🛡 <b>حمله '+raid.name+' دفع شد!</b> ☠'+fmt(o.kills)+' دشمن کشته شد');}}

// ---------- منوی ۵گانه روی قلعه‌های نقشه (دکمه پنجم: پروفایل) ----------
window.mapMenu=(id)=>{const t=getTarget(id);if(!t)return;mapMenuTarget=id;const o=origin();mapMenuPath=findPath(R.terr,{x:o.x,y:o.y},{x:t.x,y:t.y});openSheet('mapmenu');};
let mapMenuTarget=null,mapMenuPath=null;
let mapCellDraft=null;
function renderMapCellMenu(){const B=$('sheetBody');if(!mapCellDraft){B.innerHTML='<div class="card">نقطه‌ای انتخاب نشده.</div>';return;}
 const c=mapCellDraft.cell;B.innerHTML='<div class="card hero"><div class="bhead">📍 <b>خانه‌ی خالی نقشه</b></div><div class="q">مختصات: '+c.col+' ، '+c.row+' • شناسه: #'+c.id+'</div></div>'
 +'<div class="map-actions"><button class="map-action" onclick="beginCellMove()">🏰<br>انتقال قلعه به این نقطه</button><button class="map-action" onclick="beginCellCamp()">⛺<br>کمپ کردن در این نقطه</button><button class="map-action" onclick="beginCellField()">🚩<br>استقرار موضع میدانی</button></div>'
 +'<div class="q">انتقال قلعه، فوری و مستقل از اعزام لشکر است؛ کمپ‌کردن همچنان یک عملیات جداگانه است.</div>'; }
function castleSpotError(x,y){
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<3||y<3||x>WORLD_W-3||y>WORLD_H-3)return'این نقطه خارج از محدوده امن نقشه است';
  const tile=R.terr?.[Math.floor(y)*WORLD_W+Math.floor(x)];if(tile==null||tile<BIOME.SAND)return'قلعه را نمی‌توان روی آب یا زمین غیرقابل‌استقرار منتقل کرد';
  if(!findPath(R.terr,{x:S.homePos.x,y:S.homePos.y},{x,y}).ok)return'مسیر زمینی به این نقطه وجود ندارد یا مقصد قابل‌عبور نیست';
  if(Math.hypot(x-S.homePos.x,y-S.homePos.y)<8)return'مقصد باید حداقل ۸ خانه با قلعه فعلی فاصله داشته باشد';
  if(S.tribes.some(t=>Math.hypot(t.x-x,t.y-y)<8))return'این نقطه بیش از حد به قلعه یک قبیله نزدیک است';
  if((S.sites||[]).some(t=>Math.hypot(t.x-x,t.y-y)<6))return'این نقطه به گنج یا غار نزدیک است';
  if((S.camps||[]).some(t=>Math.hypot(t.x-x,t.y-y)<6))return'این نقطه به یکی از کمپ‌ها نزدیک است';
  if((R.otherPlayers||[]).some(p=>Math.hypot(p.x-x,p.y-y)<8))return'این نقطه به قلعه بازیکن دیگری نزدیک است';
  return null;
}
window.beginCellMove=async()=>{if(!mapCellDraft)return;const{x,y}=mapCellDraft,err=castleSpotError(x,y);if(err)return toast('⛔ '+err);
  if(!ONLINE?.api?.setCastlePosition)return toast('اتصال ذخیره‌سازی موقعیت قلعه در دسترس نیست');
  if(!confirm('قلعه اصلی‌ات به این نقطه منتقل شود؟ این جابه‌جایی فوری است و ساختمان‌ها، منابع و نیروها حفظ می‌شوند.'))return;
  try{await ONLINE.api.setCastlePosition(x,y);S.homePos={x,y};R.setState(S);R.centerOn(x,y);save(S);$('sheet').hidden=true;mapCellDraft=null;toast('🏰 قلعه با موفقیت به مختصات جدید منتقل شد');await refreshOnlineMap();}
  catch(error){const code=error?.message||'';const message=code==='castle_location_occupied'?'این نقطه توسط قلعه دیگری اشغال شده است':code==='invalid_castle_position'?'مختصات مقصد معتبر نیست':'انتقال قلعه انجام نشد: '+(code||'خطای سرور');toast(message);}};
window.beginCellCamp=()=>{if(!mapCellDraft)return;campDraft={x:mapCellDraft.x,y:mapCellDraft.y};campDraftMode='camp';selTroops={};detailCamp=null;openSheet('campSetup');};
window.beginCellField=()=>{if(!mapCellDraft)return;campDraft={x:mapCellDraft.x,y:mapCellDraft.y};campDraftMode='move';selTroops={};detailCamp=null;openSheet('campSetup');};
function renderMapMenu(){const B=$('sheetBody'),t=getTarget(mapMenuTarget);
  if(!t){cur='attack';renderSheet();return;}
  const isAlly=!!(t.playerId&&t.clanId&&t.clanId===R.myClanIdentity?.id)||allied(S,mapMenuTarget),isPlayer=!!t.playerId;
  const menuEta=t.isRealPlayer?formatDuration(pvpEta(t)):(mapMenuPath?.ok?formatDuration(Math.ceil(mapMenuPath.cost/legSpeed(selCmd))):'—');
  B.innerHTML='<div class="card hero"><div class="bhead"><span class="fdot" style="background:'+(t.color||'#b08a5a')+'"></span><b>'+(t.isRealPlayer?'🏰 ':((t.tribeIcon||'⚑')+' '))+t.name+'</b><span class="lvl">Lv'+t.level+'</span></div>'
    +'<div class="q">⚔ پاور '+powTxt(t)+' • 📏'+Math.round(dist(t))+' • ⏱'+menuEta+'ث</div></div>'
    +'<div class="map-actions">'
    +'<button class="map-action" '+(isAlly?'disabled':'')+' onclick="openDetail(\''+t.id+'\')">🚩<br>حمله</button>'
    +'<button class="map-action" onclick="quickSpy(\''+t.id+'\')">🕵️<br>جاسوسی</button>'
    +'<button class="map-action" '+(!isPlayer?'disabled':'')+' onclick="openThreadByTribe(\''+t.id+'\')">✉️<br>پیام</button>'
    +'<button class="map-action" '+(!isPlayer?'disabled':'')+' onclick="inviteClan(\''+t.id+'\')">🏳️<br>دعوت به سندیکا</button>'
    +'<button class="map-action" onclick="openTargetProfile(\''+t.id+'\')">👤<br>پروفایل</button></div>'
    +'<div class="q" style="justify-content:center;margin-top:10px">'+(isAlly?'این قلعه متعلق به هم‌سندیکایی توست؛ حمله غیرفعال است':!isPlayer?'اطلاعات این قبیله و جنگجویانش را مشاهده کن':'یک عملیات انتخاب کن')+'</div>';}
window.quickSpy=(id)=>{const t=getTarget(id);if(!t)return;detailId=id;detailCamp=null;openSheet('detail');};
window.openThreadByTribe=(id)=>{const t=getTarget(id);
  if(t&&t.playerId){msgsPeer=t.playerId;msgsTab='thread';markRead(S,t.playerId);openSheet('msgs');}
  else toast('این قبیله NPC است و پیام خصوصی ندارد');};
window.inviteClan=async(id)=>{const t=getTarget(id);if(!t?.playerId)return toast('قبایل NPC قابل دعوت نیستند — فقط بازیکنان');
  if(ONLINE){try{const d=window.__onlineClanData||await ONLINE.api.clans('main'),c=(d.clans||[]).find(x=>x.id===d.myClanId);if(!c)return toast('اول سندیکا تأسیس کن یا به یکی بپیوند');if(c.owner_player_id!==d.playerId)return toast('فقط بنیان‌گذار می‌تواند دعوت کند');if(c.member_count>=CLAN_MAX_CASTLES)return toast('ظرفیت ۷ نفره سندیکا پر است');await ONLINE.api.clanAction(c.id,'invite',{playerId:t.playerId});toast('🏳 '+t.name+' به سندیکا اضافه شد');await renderOnlineClan();await refreshOnlineMap();}catch(e){toast('دعوت ناموفق بود: '+e.message);}return;}
  const c=myClan(S);if(!c)return toast('اول سندیکا تأسیس کن یا به یکی بپیوند (منوی 🏳️)');if(c.owner!=='me')return toast('فقط بنیان‌گذار می‌تواند دعوت کند');if(castleCount(S,c)>=CLAN_MAX_CASTLES)return toast('ظرفیت ۷ نفره سندیکا پر است');if(joinClan(S,c.id,t.playerId)){toast('🏳 '+t.name+' به سندیکا پیوست');renderSheet();}};

// ---------- قبیله ----------
// درخواست‌های اجتماعی محدود می‌شوند تا رابط کاربری روی پاسخ کند سرور قفل نماند.
async function waitOnlineSocial(promise){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('پاسخ سرور بیش از ۱۲ ثانیه طول کشید؛ دوباره تلاش کن.')),12000);})]);}
  finally{clearTimeout(timer);}
}
function onlineMessagesHtml(messages){
  return messages.length?messages.map(m=>'<div class="msg'+(m.senderId===ONLINE.player.id?' me':'')+'">'+(m.senderId===ONLINE.player.id?'':'<div class="who">'+escSocial(m.senderName)+'</div>')+escSocial(m.body)+'<div class="who time">'+new Date(m.created_at).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'})+'</div></div>').join(''):'<div class="card">هنوز پیامی نیست؛ شروع‌کننده باش.</div>';
}
function escSocial(v){return String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
let onlineClanRenderSeq=0;
async function renderOnlineClan(){
  const seq=++onlineClanRenderSeq;
  const B=$('sheetBody');
  if(!B||cur!=='clan'||$('sheet').hidden)return;
  B.innerHTML='<div class="card">در حال دریافت سندیکاهای جهان…</div>';
  try{
    const data=await waitOnlineSocial(ONLINE.api.clans('main'));
    if(seq!==onlineClanRenderSeq||cur!=='clan'||$('sheet').hidden)return;
    window.__onlineClanData=data;
    const mine=(data.clans||[]).find(x=>x.id===data.myClanId);
    let h='';
    if(!mine){
      h+='<div class="card hero"><div class="bhead">🏳 <b>تأسیس سندیکا</b><span class="lvl">رایگان</span></div><div class="q">حداکثر ۷ عضو، با احتساب بنیان‌گذار • پیمان همکاری و چت اختصاصی</div><div class="row"><input id="onlineClanName" class="sinput" maxlength="24" placeholder="نام سندیکا"><button id="onlineClanCreateBtn" class="btn" onclick="onlineClanCreate()">تأسیس</button></div></div>';
      h+='<div class="bhead">🏴 سندیکاهای جهان ('+(data.clans||[]).length+')</div>';
      h+=(data.clans||[]).length?(data.clans||[]).map(x=>'<div class="res"><span style="display:inline-flex;align-items:center;justify-content:center;background:'+escSocial(x.color||'#d4af37')+';border-radius:7px;padding:5px 8px">'+escSocial(x.emblem||'🏳️')+'</span><div><b>'+escSocial(x.name)+'</b><br><span style="color:var(--dim);font-size:11px">👑 '+escSocial(x.owner_name||'—')+' • '+x.member_count+'/7 عضو</span></div><div class="meta">'+(x.is_member?'<span class="chip">عضو</span>':x.member_count>=7?'<span class="chip">تکمیل</span>':'<button class="btn sm" onclick="onlineClanRequest(\''+x.id+'\')">درخواست عضویت</button>')+'</div></div>').join(''):'<div class="card">هنوز سندیکایی ساخته نشده؛ اولین سندیکا را تو تأسیس کن.</div>';
    }else{
      h+='<div class="card hero"><div class="bhead"><span style="display:inline-flex;align-items:center;justify-content:center;background:'+escSocial(mine.color||'#d4af37')+';border-radius:8px;padding:5px 9px">'+escSocial(mine.emblem||'🏳️')+'</span><b>'+escSocial(mine.name)+'</b><span class="lvl">'+mine.member_count+'/7 عضو</span></div><div class="q">👑 بنیان‌گذار: '+escSocial(mine.owner_name||'—')+'</div><button class="btn wide" onclick="openSheet(\'clanchat\')">💬 گفتگوی زنده سندیکا</button>'+(mine.owner_player_id===data.playerId?'<button class="btn wide ghost" onclick="onlineClanDisband()">🗑 انحلال سندیکا</button>':'<button class="btn wide ghost" onclick="onlineClanLeave()">🚪 خروج از سندیکا</button>')+'</div>';
      if(mine.owner_player_id===data.playerId){
        h+='<div class="card"><b>🎨 هویت اختصاصی سندیکا</b><div class="q">نام، نماد و رنگ پرچم برای تمام قلعه‌های اعضا روی نقشه جهان نمایش داده می‌شود.</div><label class="q">نام سندیکا</label><input id="onlineClanEditName" class="sinput" maxlength="24" value="'+escSocial(mine.name)+'"><label class="q">ایموجی پرچم</label><input id="onlineClanEditEmblem" class="sinput" maxlength="8" value="'+escSocial(mine.emblem||'🏳️')+'" placeholder="مثلاً 🐉"><label class="q">رنگ پرچم</label><input id="onlineClanEditColor" type="color" value="'+escSocial(mine.color||'#d4af37')+'" style="width:100%;height:44px;border:0;background:transparent"><button class="btn wide" onclick="onlineClanCustomize()">💾 ذخیره نشان سندیکا</button></div>';
      }
      if(mine.owner_player_id===data.playerId){
        h+='<div class="card"><b>📨 درخواست‌های عضویت ('+(data.requests||[]).length+')</b>';
        h+=(data.requests||[]).length?data.requests.map(q=>'<div class="res"><b>'+escSocial(q.display_name)+'</b><div class="meta"><button class="btn sm" onclick="onlineClanReview(\''+q.id+'\',\'approve\')">تأیید</button> <button class="btn sm ghost" onclick="onlineClanReview(\''+q.id+'\',\'reject\')">رد</button></div></div>').join(''):'<div class="q">درخواستی در انتظار نیست.</div>';h+='</div>';
      }
      h+='<div class="bhead">اعضای سندیکا</div>'+(data.members||[]).map(m=>'<div class="res"><div><b>'+escSocial(m.display_name)+'</b><br><span style="font-size:11px;color:var(--dim)">'+(m.role==='owner'?'👑 بنیان‌گذار':'عضو')+'</span></div>'+(mine.owner_player_id===data.playerId&&m.player_id!==data.playerId?'<div class="meta"><button class="btn sm" onclick="onlineClanTransfer(\''+m.player_id+'\')">انتقال مالکیت</button> <button class="btn sm ghost" onclick="onlineClanKick(\''+m.player_id+'\')">اخراج</button></div>':'')+'</div>').join('');
    }
    if(seq===onlineClanRenderSeq&&cur==='clan'&&!$('sheet').hidden)B.innerHTML=h;
  }catch(e){
    if(seq===onlineClanRenderSeq&&cur==='clan'&&!$('sheet').hidden)
      B.innerHTML='<div class="card">خطا در دریافت سندیکاها: '+escSocial(e.message)+'</div>';
  }
}
window.onlineClanCreate=async()=>{if(window.__onlineClanCreating)return;const input=$('onlineClanName'),btn=$('onlineClanCreateBtn'),name=input?.value.trim();if(!name)return toast('نام سندیکا را وارد کن');const body=$('sheetBody'),card=$('sheetCard'),bodyTop=body?.scrollTop||0,cardTop=card?.scrollTop||0;window.__onlineClanCreating=true;if(btn){btn.disabled=true;btn.textContent='در حال ساخت…';}input?.blur();try{await ONLINE.api.createClan(name);toast('سندیکا تأسیس شد');await renderOnlineClan();refreshOnlineMap();}catch(e){if(String(e.message).includes('already_in_clan')){toast('عضویت قبلی سندیکا بازیابی شد');await renderOnlineClan();refreshOnlineMap();}else{toast('خطا: '+e.message+(e.stage?' • مرحله: '+e.stage:''));}}finally{window.__onlineClanCreating=false;const nextBtn=$('onlineClanCreateBtn');if(nextBtn){nextBtn.disabled=false;nextBtn.textContent='تأسیس';}requestAnimationFrame(()=>{if(body)body.scrollTop=bodyTop;if(card)card.scrollTop=cardTop;});}};
window.onlineClanCustomize=async()=>{const d=window.__onlineClanData,m=(d?.clans||[]).find(x=>x.id===d.myClanId);if(!m||m.owner_player_id!==d.playerId)return toast('فقط بنیان‌گذار می‌تواند نشان سندیکا را تغییر دهد');const name=$('onlineClanEditName')?.value.trim(),emblem=$('onlineClanEditEmblem')?.value.trim(),color=$('onlineClanEditColor')?.value;if(!name||!emblem||!color)return toast('نام، نماد و رنگ را کامل کن');try{await ONLINE.api.clanAction(m.id,'customize',{name,emblem,color});toast('🎨 نشان سندیکا ذخیره شد');await renderOnlineClan();await refreshOnlineMap();}catch(e){toast('ذخیره نشان ناموفق بود: '+e.message);}};
window.onlineClanRequest=async id=>{try{await ONLINE.api.clanAction(id,'request');toast('درخواست عضویت ثبت شد');renderOnlineClan();}catch(e){toast('خطا: '+e.message);}};
window.onlineClanReview=async(id,action)=>{const d=window.__onlineClanData,m=(d?.clans||[]).find(x=>x.id===d.myClanId);if(!m)return;try{await ONLINE.api.clanAction(m.id,action,{requestId:id});renderOnlineClan();toast(action==='approve'?'عضویت تأیید شد':'درخواست رد شد');}catch(e){toast('خطا: '+e.message);}};
window.onlineClanLeave=async()=>{const d=window.__onlineClanData;if(!d?.myClanId||!confirm('از سندیکا خارج می‌شوی؟'))return;try{await ONLINE.api.clanAction(d.myClanId,'leave');renderOnlineClan();refreshOnlineMap();}catch(e){toast('خطا: '+e.message);}};
window.onlineClanKick=async playerId=>{const d=window.__onlineClanData;if(!d?.myClanId||!confirm('این بازیکن از سندیکا اخراج شود؟'))return;try{await ONLINE.api.clanAction(d.myClanId,'kick',{playerId});renderOnlineClan();refreshOnlineMap();}catch(e){toast('خطا: '+e.message);}};
window.onlineClanTransfer=async playerId=>{const d=window.__onlineClanData;if(!d?.myClanId||!confirm('رهبری سندیکا به این عضو منتقل شود؟ پس از انتقال، دیگر مالک نخواهی بود.'))return;try{await ONLINE.api.clanAction(d.myClanId,'transfer',{playerId});toast('رهبری سندیکا منتقل شد');await renderOnlineClan();refreshOnlineMap();}catch(e){toast('خطا: '+e.message);}};
window.onlineClanDisband=async()=>{const d=window.__onlineClanData;if(!d?.myClanId||!confirm('سندیکا و عضویت همه اعضا حذف شود؟ این کار برگشت‌پذیر نیست.'))return;try{await ONLINE.api.clanAction(d.myClanId,'disband');toast('سندیکا منحل شد');await renderOnlineClan();refreshOnlineMap();}catch(e){toast('خطا: '+e.message);}};
function renderClan(){if(ONLINE){renderOnlineClan();return;}const B=$('sheetBody');const c=myClan(S);
  let h='';
  if(!c){
    h+='<div class="card hero"><div class="bhead">🏳 <b>تأسیس سندیکا</b><span class="lvl">رایگان</span></div>'
      +'<div class="q">• هر سندیکا حداکثر ۷ عضو دارد، با احتساب بنیان‌گذار<br>• اعضای سندیکا متحدند و حمله به هم ممنوع است<br>• گفتگوی اختصاصی سندیکا</div>'
      +'<div class="row"><input id="clanName" class="sinput" style="flex:1" placeholder="نام سندیکا…" maxlength="20"><button class="btn" onclick="doCreateClan()">🏳 تأسیس</button></div></div>';
    const open=S.clans.filter(x=>x.members.length<CLAN_MAX_CASTLES&&x.owner!=='me');
    if(open.length)h+='<div class="q"><b>سندیکاهای موجود</b></div>'+open.map(x=>'<div class="res"><div><b>'+x.name+'</b><br><span style="color:var(--dim);font-size:11.5px">'+x.members.length+'/'+CLAN_MAX_CASTLES+' عضو</span></div><div class="meta"><button class="btn sm" onclick="doJoinClan(\''+x.id+'\')">درخواست عضویت</button></div></div>').join('');
    B.innerHTML=h;return;}
  const members=clanMembers(S,c);
  h+='<div class="card hero"><div class="bhead">🏳 <b>'+c.name+'</b><span class="lvl">'+c.members.length+'/'+CLAN_MAX_CASTLES+' عضو</span></div>'
    +'<div class="q">👑 بنیان‌گذار: '+(playerById(S,c.owner)?.name||'—')+'</div>'
    +(S.shieldUntilTxt?'':'')
    +'<div class="q">گفتگوی اختصاصی اعضای سندیکا</div><button class="btn wide" onclick="openSheet(\'clanchat\')">ورود به گفتگوی سندیکا</button></div>';
  const pending=(S.clanRequests||[]).filter(r=>r.clanId===c.id&&r.status==='pending');
  if(c.owner==='me'){h+='<div class="card"><b>📨 درخواست‌های عضویت ('+pending.length+')</b>';
    h+=pending.length?pending.map(r=>{const p=playerById(S,r.playerId);return '<div class="res"><div><b>'+(p?.name||r.playerId)+'</b><br><span class="q">درخواست عضویت</span></div><div class="meta"><button class="btn sm" onclick="approveClanJoin(\''+r.id+'\')">تأیید</button> <button class="btn sm ghost" onclick="rejectClanJoin(\''+r.id+'\')">رد</button></div></div>';}).join(''):'<div class="q">درخواستی در انتظار نیست</div>';
    h+='</div>';}
  h+='<div class="q"><b>اعضا (همه با هم متحدند)</b></div>';
  h+=members.map(p=>'<div class="res"><span class="fdot" style="background:'+p.color+'"></span><div><b>'+p.name+'</b>'+(p.id===c.owner?' 👑':'')+'<br><span style="color:var(--dim);font-size:11.5px">⚔'+fmt(p.power||0)+'</span></div>'
    +(c.owner==='me'&&p.id!=='me'?'<div class="meta"><button class="btn sm ghost" onclick="doKickClan(\''+p.id+'\')">اخراج</button></div>':'')+'</div>').join('');
  h+='<button '+(!ONLINE?.snapshot?.resourceAuthority?'disabled ':'')+'class="btn wide ghost" onclick="doLeaveClan()">🚪 خروج از سندیکا</button>';
  B.innerHTML=h;}
window.doCreateClan=()=>{const n=$('clanName')?.value.trim();if(!n)return toast('نام سندیکا را بنویس');
  if(createClan(S,n)){updTop();renderSheet();toast('🏳 سندیکای «'+n+'» تأسیس شد!');}};
window.doJoinClan=id=>{const r=requestClan(S,id,'me');if(!r.ok)return toast(r.msg);renderSheet();toast('درخواست عضویت برای بنیان‌گذار سندیکا ارسال شد');};
window.approveClanJoin=id=>{const r=approveClanRequest(S,id,'me');if(!r.ok)return toast(r.msg);updTop();renderSheet();toast('درخواست عضویت تأیید شد');};
window.rejectClanJoin=id=>{const r=rejectClanRequest(S,id,'me');if(!r.ok)return toast(r.msg);renderSheet();toast('درخواست رد شد');};
window.doLeaveClan=()=>{if(confirm('سندیکا را ترک می‌کنی؟')){leaveClan(S,'me');renderSheet();}};
window.doKickClan=id=>{kickClan(S,id);renderSheet();};

// ---------- فروشگاه ----------
const RESOURCE_SHOP=[
  {key:'food',name:'غذا',icon:'🌾',packs:[{amount:50000,price:80},{amount:150000,price:210},{amount:500000,price:600}]},
  {key:'wood',name:'چوب',icon:'🪵',packs:[{amount:50000,price:90},{amount:150000,price:240},{amount:500000,price:680}]},
  {key:'stone',name:'سنگ',icon:'🪨',packs:[{amount:50000,price:110},{amount:150000,price:290},{amount:500000,price:820}]},
  {key:'iron',name:'آهن',icon:'⛓️',packs:[{amount:50000,price:130},{amount:150000,price:340},{amount:500000,price:960}]}
];
let shopTab='resources';
function renderShop(){
  const B=$('sheetBody');
  let h='<div class="seg"><button class="'+(shopTab==='resources'?'on':'')+'" onclick="setShopTab(\'resources\')">📦 خرید منابع</button><button class="'+(shopTab==='stars'?'on':'')+'" onclick="setShopTab(\'stars\')">⭐ خرید سکه با Stars</button></div>';
  if(shopTab==='stars'){
    h+='<div class="card hero"><div class="bhead"><b>⭐ خرید سکه با Telegram Stars</b><span class="lvl">فعلاً غیرفعال</span></div><div class="q">پرداخت با استارز تلگرام هنوز فعال نشده است. در حال حاضر هیچ پرداختی انجام نمی‌شود و این بخش صرفاً برای معرفی قابلیت آینده است.</div></div>';
  }else{
    h+='<div class="card hero"><div class="bhead"><b>🏪 فروشگاه منابع</b><span class="lvl">'+(ONLINE?.snapshot?.resourceAuthority?'فعال':'در انتظار فعال‌سازی')+'</span></div><div class="q">بسته‌های مستقیم منابع با سکه داخل بازی. تولید معادن جداگانه و حتی هنگام آفلاین بودن ادامه دارد.</div><div class="q">موجودی سکه: <b style="color:var(--gold)">'+fmt(S.resources.gold)+' 🪙</b></div></div>';
    for(const item of RESOURCE_SHOP){
      h+='<div class="card"><div class="bhead"><b>'+item.icon+' '+item.name+'</b><span class="chip">۳ بسته</span></div>';
      for(const pack of item.packs){
        const amount=fmt(pack.amount),price=fmt(pack.price);
        h+='<button class="btn wide ghost" style="display:flex;justify-content:space-between;align-items:center;margin-top:7px" onclick="buyResourcePack(\''+item.key+'\','+pack.amount+')"><span>'+item.icon+' '+amount+' '+item.name+'</span><b style="color:var(--gold)">'+price+' 🪙</b></button>';
      }
      h+='</div>';
    }
    h+='<div class="q">قیمت هر بسته پیش از خرید مشخص است؛ کسر سکه و افزودن منابع در یک تراکنش امن سمت سرور انجام می‌شود.'+(!ONLINE?.snapshot?.resourceAuthority?' فروشگاه پس از استقرار نسخه جدید سرور فعال خواهد شد.':'')+'</div>';
  }
  B.innerHTML=h;
}
window.setShopTab=tab=>{shopTab=tab==='stars'?'stars':'resources';renderShop();};
window.buyResourcePack=async(resource,amount)=>{
  if(!ONLINE?.api)return toast('فروشگاه منابع فقط در حساب آنلاین در دسترس است.');
  if(!ONLINE?.snapshot?.resourceAuthority)return toast('فروشگاه منابع پس از فعال‌سازی موتور اقتصادی سرور باز می‌شود.');
  try{
    const result=await ONLINE.api.buyResourcePack(resource,amount);
    if(!result?.ok)throw new Error(result?.error||'resource_purchase_failed');
    if(result.state&&Number(result.state.stateVersion)>0){
      serverState=result.state;S=hydrateOnlinePlayerState(S,result.state);window.__S=S;R.setState(S);
    }
    S.resources=S.resources||{};
    for(const key of ['food','wood','stone','iron'])S.resources[key]=Number(result.resources?.[key]??S.resources[key])||0;
    S.resources.gold=Number(result.gold)||0;
    onlineSyncedResources={food:S.resources.food,wood:S.resources.wood,stone:S.resources.stone,iron:S.resources.iron};
    save(S);updTop();renderShop();
    const names={food:'غذا',wood:'چوب',stone:'سنگ',iron:'آهن'};
    toast('✅ '+fmt(amount)+' '+names[resource]+' خریداری شد');
  }catch(error){
    const messages={insufficient_gold:'سکه کافی نیست.',invalid_resource_pack:'این بسته معتبر نیست.'};
    toast(messages[error?.payload?.error||error?.message]||'خرید انجام نشد؛ دوباره تلاش کن.');
  }
};

// ---------- تب‌های پیام‌رسان ----------
const MSG_TABS=[['inbox','چت‌ها'],['reports','گزارش‌ها'],['sys','سیستم']];
const msgTabsHtml=()=>'<div class="seg">'+MSG_TABS.map(([k,l])=>'<button class="'+((msgsTab===k||(k==='reports'&&msgsTab==='report'))?'on':'')+'" onclick="setMsgsTab(\''+k+'\')">'+l+'</button>').join('')+'</div>';
// ---------- گزارش‌های جنگ (تب پیام‌رسان) ----------
let repId=null,repFilter='battle';
const repKey=e=>e.id||String(e.t);
const fmtT=t=>new Date(t).toLocaleString('fa-IR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const troopList=a=>{const e=Object.entries(a||{}).filter(([k,v])=>v>0&&TROOPS[k]);return e.length?e.map(([k,v])=>TROOPS[k].icon+' '+TROOPS[k].name+' <b>'+fmt(v)+'</b>').join('<br>'):'—';};
const troopBattleTable=(label,survivors,wounded,dead)=>{const keys=Object.keys(TROOPS).filter(k=>(Number(survivors?.[k])||0)+(Number(wounded?.[k])||0)+(Number(dead?.[k])||0)>0);if(!keys.length)return '<div class="q">نیرویی ثبت نشده.</div>';const cell='padding:7px 6px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap;font-size:11px';const rows=keys.map(k=>'<tr><th style="'+cell+';text-align:right">'+TROOPS[k].icon+' '+TROOPS[k].name+'</th><td style="'+cell+';font-variant-numeric:tabular-nums">'+fmt(Math.max(0,Number(wounded?.[k])||0))+'</td><td style="'+cell+';font-variant-numeric:tabular-nums">'+fmt(Math.max(0,Number(dead?.[k])||0))+'</td><td style="'+cell+';font-variant-numeric:tabular-nums">'+fmt(Math.max(0,Number(survivors?.[k])||0))+'</td></tr>').join('');return '<div class="card" style="margin-top:10px"><b>'+label+'</b><div style="overflow-x:auto;margin-top:8px"><table style="width:100%;min-width:300px;border-collapse:collapse"><thead><tr><th style="'+cell+';text-align:right">سرباز</th><th style="'+cell+'">🩹 مجروحین</th><th style="'+cell+'">☠️ تلفات</th><th style="'+cell+'">🛡 باقی‌مانده</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';};
const localTroopBattleTable=(label,sent,lost,survivors,woundedTotal,deadTotal)=>{const keys=Object.keys(TROOPS).filter(k=>(Number(sent?.[k])||0)+(Number(lost?.[k])||0)+(Number(survivors?.[k])||0)>0);if(!keys.length)return '<div class="q">اطلاعات نیرو ثبت نشده.</div>';const cell='padding:7px 6px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap;font-size:11px';const rows=keys.map(k=>'<tr><th style="'+cell+';text-align:right">'+TROOPS[k].icon+' '+TROOPS[k].name+'</th><td style="'+cell+'">'+fmt(Number(sent?.[k])||0)+'</td><td style="'+cell+'">'+fmt(Number(lost?.[k])||0)+'</td><td style="'+cell+'">'+fmt(Number(survivors?.[k])||0)+'</td></tr>').join('');return '<div class="card"><div class="bhead"><b>'+label+'</b><span class="chip">🩹 مجروح کل: '+fmt(woundedTotal||0)+' • ☠️ کشته کل: '+fmt(deadTotal||0)+'</span></div><div style="overflow-x:auto;margin-top:8px"><table style="width:100%;min-width:300px;border-collapse:collapse"><thead><tr><th style="'+cell+';text-align:right">سرباز</th><th style="'+cell+'">🚩 اعزام</th><th style="'+cell+'">☠️ تلفات</th><th style="'+cell+'">🛡 باقی‌مانده</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';};
const lootList=l=>{const e=Object.entries(l||{}).filter(([k,v])=>v>0&&ICO[k]);return e.length?e.map(([k,v])=>ICO[k]+' '+fmt(v)).join(' • '):'—';};
window.setRepFilter=k=>{repFilter=k;repId=null;msgsTab='reports';renderSheet();};
window.openReport=id=>{repId=id;if(String(id).startsWith('online:')){const rid=String(id).slice(7);S.seenOnlineBattleReports=Array.isArray(S.seenOnlineBattleReports)?S.seenOnlineBattleReports:[];if(!S.seenOnlineBattleReports.includes(rid))S.seenOnlineBattleReports.push(rid);S.unreadOnlineBattleReports=(S.unreadOnlineBattleReports||[]).filter(x=>x!==rid);save(S);updBadges();}msgsTab='report';renderSheet();};
window.closeReport=()=>{repId=null;msgsTab='reports';renderSheet();};
let serverWarReports=[],serverWarReportsLoaded=false,serverWarReportsLoading=false,serverTerritories=[],serverNpcSyncAt=0;
function renderReports(){const B=$('sheetBody');let h=msgTabsHtml();
  if(msgsTab==='report'){if(String(repId).startsWith('online:')){const r=serverWarReports.find(x=>String(x.id)===String(repId).slice(7));if(r){B.innerHTML=h+renderServerBattleReportDetail(r);return;}msgsTab='reports';}
    const e=(S.log||[]).find(x=>repKey(x)===repId);
    if(!e){msgsTab='reports';}
    else{B.innerHTML=h+renderReportDetail(e);return;}}
  const fl='<div class="seg">'+[['battle','⚔ نبردها'],['all','📋 همه رویدادها']].map(([k,l])=>'<button class="'+(repFilter===k?'on':'')+'" onclick="setRepFilter(\''+k+'\')">'+l+'</button>').join('')+'</div>';
  const L=(S.log||[]).filter(e=>repFilter==='all'||e.d);
  h+=fl;
  if(serverTerritories.length){
    h+='<div class="card"><b>🗺 قلمروهای پنج‌گانه</b>';
    h+=serverTerritories.map(t=>{
      const mine=t.owner_player_id===ONLINE?.player?.id;
      const owner=t.owner_player_id?(mine?'در اختیار شما':'تصرف‌شده'):'آزاد';
      return '<div class="q"><span>'+escSocial(t.title)+'</span><b>'+(mine?'👑 ':t.owner_player_id?'⚑ ':'◌ ')+owner+'</b></div>';
    }).join('');
    h+='</div>';
  }
  h+=(L.length?L.map(e=>'<div class="msg sys rep-'+e.kind+'"'+(e.d?' style="cursor:pointer" onclick="openReport(\''+repKey(e)+'\')"':'')+'>'+e.text+(e.d?' <span class="chip">جزئیات ›</span>':'')
    +'<br><span style="font-size:10.5px;color:var(--dim)">'+fmtT(e.t)+'</span></div>').join(''):'<div class="card">هنوز گزارش محلی ثبت نشده.</div>');
  if(serverWarReports.length){
    h+='<div class="card hero"><div class="bhead"><b>📨 گزارش‌های نبرد آنلاین</b><button class="btn sm ghost" onclick="refreshServerWarReports()">↻ تازه‌سازی</button></div>';
    h+=serverWarReports.map(r=>{
      const mine=r.attacker_player_id===ONLINE?.player?.id,npc=!!r.target_npc_id&&!!r.attacker_player_id,won=r.outcome==='attacker_win';
      const title=mine?'حمله شما به '+(r.defender_name||r.details?.targetName||'هدف'):'دفاع در برابر '+(r.attacker_name||r.details?.attackerName||'مهاجم');
      const result=npc?(won?'🏰 سکونتگاه تصرف شد':'🛡 تصرف ناموفق بود'):(won?'⚔ پیروزی مهاجم':'🛡 دفاع موفق');
      const unread=(S.unreadOnlineBattleReports||[]).includes(String(r.id));
      return '<div class="msg sys" style="cursor:pointer" onclick="openReport(\'online:'+escSocial(String(r.id))+'\')"><b>'+(unread?'🟡 ':'📜 ')+escSocial(title)+'</b><br><span class="chip">'+result+'</span><span class="chip">جزئیات کامل ›</span><br><span style="font-size:10.5px;color:var(--dim)">'+fmtT(r.created_at)+'</span></div>';
    }).join('');
    h+='</div>';
  }else if(ONLINE?.api?.battleReports){
    h+='<div class="card"><div class="bhead"><b>📨 گزارش‌های نبرد آنلاین</b><button class="btn sm ghost" onclick="refreshServerWarReports()">↻ تازه‌سازی</button></div><div class="q">'+(serverWarReportsLoaded?'هنوز نبرد آنلاینی ثبت نشده.':'در حال دریافت گزارش‌ها…')+'</div></div>';
  }
  B.innerHTML=h;
  if(ONLINE?.api?.battleReports&&!serverWarReportsLoaded&&!serverWarReportsLoading)refreshServerWarReports();
}
window.refreshServerWarReports=async function(){
  if(!ONLINE?.api?.battleReports||serverWarReportsLoading)return;
  serverWarReportsLoading=true;
  try{
    const result=await ONLINE.api.battleReports(50),incoming=Array.isArray(result.reports)?result.reports:[];
    const known=Array.isArray(S.seenOnlineBattleReports)?S.seenOnlineBattleReports:[];
    if(!serverWarReportsLoaded){S.seenOnlineBattleReports=[...new Set([...known,...incoming.map(r=>String(r.id))])].slice(-500);S.unreadOnlineBattleReports=[];}
    else{const fresh=incoming.filter(r=>!known.includes(String(r.id)));if(fresh.length){S.seenOnlineBattleReports=[...new Set([...known,...fresh.map(r=>String(r.id))])].slice(-500);S.unreadOnlineBattleReports=[...new Set([...(S.unreadOnlineBattleReports||[]),...fresh.map(r=>String(r.id))])].slice(-100);toast('📨 گزارش نبرد جدید رسید؛ در پیام‌ها ← گزارش‌ها بازش کن.');}}
    serverWarReports=incoming;serverWarReportsLoaded=true;save(S);updBadges();
  }catch(error){toast('گزارش‌های آنلاین دریافت نشد: '+(error?.message||'خطای سرور'));}
  finally{serverWarReportsLoading=false;if(cur==='msgs'&&(msgsTab==='reports'||msgsTab==='report'))renderSheet();}
};
function renderServerBattleReportDetail(r){
  const d=r.details||{},mine=r.attacker_player_id===ONLINE?.player?.id,npc=!!r.target_npc_id&&!!r.attacker_player_id,won=r.outcome==='attacker_win';
  const attacker=r.attacker_name||d.attackerName||'فرمانروا',defender=r.defender_name||d.defenderName||d.targetName||(npc?'سکونتگاه قبیله‌ای':'فرمانروا');
  const row=(a,b)=>'<div class="q"><span>'+a+'</span><b>'+b+'</b></div>';
  const atkSurv=d.attackerSurvivors||{},defSurv=d.defenderSurvivors||{};
  const atkW=d.attackerWounded||{},atkD=d.attackerDead||r.attacker_losses||{};
  const defW=d.defenderWounded||{},defD=d.defenderDead||r.defender_losses||{};
  const total=o=>Object.values(o||{}).reduce((a,n)=>a+(Number(n)||0),0);
  const result=npc?(won?'🏰 سکونتگاه تصرف شد':'🛡 سکونتگاه تصرف نشد؛ مالکیت تغییر نکرد'):(won?'⚔ مهاجم پیروز شد':'🛡 مدافع حمله را دفع کرد');
  let h='<button class="btn sm ghost" onclick="closeReport()">‹ بازگشت به گزارش‌ها</button>'
   +'<div class="card hero"><div class="bhead"><b>⚔ '+(mine?'گزارش حمله':'گزارش دفاع')+'</b><span class="lvl">'+(won?'پیروزی مهاجم':'دفاع موفق')+'</span></div>'
   +row('🕒 زمان نبرد',fmtT(r.created_at))+row('🚩 مهاجم',escSocial(attacker))+row('🛡 مدافع / هدف',escSocial(defender))
   +row('🎯 نوع هدف',npc?'سکونتگاه قبیله‌ای / NPC':(r.target_npc_id?'حمله قبیله به قلعه بازیکن':'قلعه بازیکن'))+row('📌 نتیجه نهایی',result)
   +row('⚖️ قدرت حمله مهاجم',fmt(d.attackerPower||0))+row('🛡 قدرت دفاع مدافع',fmt(d.defenderPower||0))
   +(d.attackerCounter!=null?row('🎯 ضریب تقابل مهاجم','×'+Number(d.attackerCounter).toFixed(2)):'')
   +(d.defenderCounter!=null?row('🎯 ضریب دفاع مدافع','×'+Number(d.defenderCounter).toFixed(2)):'')+'</div>';
  const addArmies=(...armies)=>{const out={};for(const army of armies)for(const [k,v] of Object.entries(army||{}))out[k]=(out[k]||0)+(Number(v)||0);return out;};
  const atkSent=r.attacker_sent||addArmies(atkSurv,atkW,atkD),defSent=addArmies(defSurv,defW,defD);
  const fullTable=(label,sent,surv,wounded,dead)=>{
    const keys=Object.keys(TROOPS).filter(k=>[sent,surv,wounded,dead].some(a=>(Number(a?.[k])||0)>0));
    if(!keys.length)return '<div class="card">اطلاعات نیرو ثبت نشده.</div>';
    const cell='padding:7px 5px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap;font-size:10.5px';
    const rows=keys.map(k=>'<tr><th style="'+cell+';text-align:right">'+TROOPS[k].icon+' '+TROOPS[k].name+'</th><td style="'+cell+'">'+fmt(sent?.[k]||0)+'</td><td style="'+cell+'">'+fmt(wounded?.[k]||0)+'</td><td style="'+cell+'">'+fmt(dead?.[k]||0)+'</td><td style="'+cell+'">'+fmt(surv?.[k]||0)+'</td></tr>').join('');
    return '<div class="card" style="margin-top:10px"><b>'+label+'</b><div style="overflow-x:auto;margin-top:8px"><table style="width:100%;min-width:340px;border-collapse:collapse"><thead><tr><th style="'+cell+';text-align:right">سرباز</th><th style="'+cell+'">🚩 اعزام</th><th style="'+cell+'">🩹 مجروح</th><th style="'+cell+'">☠️ کشته</th><th style="'+cell+'">🛡 زنده</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';
  };
  h+=fullTable('🚩 نیروهای مهاجم',atkSent,atkSurv,atkW,atkD)+fullTable('🛡 نیروهای مدافع',defSent,defSurv,defW,defD);
  h+='<div class="card"><b>📋 جمع‌بندی نبرد</b>'+row('نیروی اعزامی مهاجم',troopList(r.attacker_sent||{}))+row('تلفات مهاجم',fmt(total(atkD)))+row('مجروحان مهاجم',fmt(total(atkW)))+row('نیروی باقی‌مانده مهاجم',fmt(total(atkSurv)))+row('تلفات مدافع',fmt(total(defD)))+row('مجروحان مدافع',fmt(total(defW)))+'</div>';
  if(r.loot&&Object.keys(r.loot).length)h+='<div class="card"><b>🎁 غنیمت و منابع</b><div class="q">'+lootList(r.loot)+'</div></div>';
  h+='<div class="card"><b>📍 سرنوشت حمله</b><div class="q">'+(mine?'نیروهای زنده مهاجم پس از نبرد به قلعه مبدأ بازمی‌گردند.':'نتیجه نبرد و تلفات نیروهای شما در گزارش ثبت شده است.')+'</div></div>';
  return h;
}
function renderReportDetail(e){const d=e.d||{};
  const title={attack:'🏰 حمله به قلعه',site:'💎 غارت گنج/غار',raid:'🔥 حمله دشمن به قلعه‌ی تو',boss:'🚢 نبرد با ناوگان دزدان دریایی',ambush:'⛺ کمین کمپ'}[d.type]||'⚔ نبرد';
  const res=d.type==='boss'?'<span style="color:var(--gold)">💥 '+fmt(d.damage)+' امتیاز</span>':d.win?'<span style="color:var(--green)">✅ پیروزی</span>':'<span style="color:var(--red)">❌ شکست</span>';
  const row=(a,b)=>'<div class="q"><span>'+a+'</span><b>'+b+'</b></div>';
  let h='<button class="btn sm ghost" onclick="closeReport()">‹ بازگشت به گزارش‌ها</button>'
   +'<div class="card hero"><div class="bhead"><b>'+title+'</b><span class="lvl">'+res+'</span></div>'
   +row('🕒 زمان',fmtT(e.t))
   +(d.target?row('🎯 هدف',d.target.name+(d.target.level?' (Lv'+d.target.level+')':'')+(d.target.faction?' • '+d.target.faction:'')):'')
   +(d.attacker?row('🚩 مهاجم',d.attacker):'')
   +(d.cmd?row('🎖 فرمانده',d.cmd):'')
   +(d.surprise?row('⛺ نوع حمله','غافلگیرانه از کمپ'):'')+'</div>';
  if(d.atk!=null||d.def!=null)h+='<div class="card"><div class="bhead">⚖️ قدرت‌ها</div>'
   +row('⚔ قدرت مؤثر '+(d.type==='raid'?'مهاجم':'ما'),fmt(d.atk))+row('🛡 قدرت مؤثر '+(d.type==='raid'?'ما (دفاع)':'دفاع دشمن'),fmt(d.def))
   +(d.atkMul!=null?row('🎯 ضریب تقابل ('+(d.type==='raid'?'مهاجم':'ما')+')','×'+d.atkMul.toFixed(2)):'')
   +(d.defMul!=null?row('🎯 ضریب تقابل ('+(d.type==='raid'?'ما':'دشمن')+')','×'+d.defMul.toFixed(2)):'')
   +(d.wall!=null?row('🧱 سطح دیوار '+(d.type==='raid'?'ما':'دشمن'),'Lv'+d.wall):'')+'</div>';
  if(d.type==='boss')h+='<div class="card"><div class="bhead">🚢 مشارکت در تهاجم دریایی</div>'+row('💥 امتیاز ثبت‌شده',fmt(d.damage))+row('🏆 رتبه هنگام ثبت','#'+(d.rank||'—'))+'</div>';
  const ours=d.ours||{};
  h+=localTroopBattleTable('🏳️ نیروهای ما',ours.sent,ours.lost,ours.survivors||takeLosses(ours.sent||{},ours.lost||{}),ours.wounded,ours.dead);
  if(d.enemy)h+=localTroopBattleTable(d.type==='raid'?'🔥 لشکر مهاجم':'🏴 دشمن',d.enemy.army,d.enemy.lost,d.enemy.survivors||takeLosses(d.enemy.army||{},d.enemy.lost||{}),0,d.enemy.kills);
  if(d.loot)h+='<div class="card"><div class="bhead">'+(d.type==='raid'&&!d.win?'💔 غارت‌شده از تو':'🎁 غنیمت')+'</div><div class="q">'+lootList(d.loot)+'</div>'+(d.emblem?'<div class="q">🎖 نشان ارتقای فرمانده پیدا شد!</div>':'')+'</div>';
  if(d.notes&&d.notes.length)h+='<div class="card">'+d.notes.map(n=>'<div class="q">'+n+'</div>').join('')+'</div>';
  return h;}
// ---------- چت گروهی سندیکا ----------
async function renderOnlineClanChat(){
  const input=$('clanChatIn'),draft=input?.value||'',caret=input?.selectionStart??draft.length;const wasFocused=input===document.activeElement;const B=$('sheetBody');B.innerHTML='<div class="card">در حال بارگذاری گفتگوی سندیکا…</div>';
  try{
    const d=await waitOnlineSocial(ONLINE.api.clans('main'));if(!d.myClanId){B.innerHTML='<div class="card">ابتدا عضو یک سندیکا شو.</div>';return;}
    window.__onlineClanData=d;const mine=(d.clans||[]).find(x=>x.id===d.myClanId);
    const result=await waitOnlineSocial(ONLINE.api.chatHistory({clanId:d.myClanId}));
    const messages=result.messages||[];
    B.innerHTML='<button class="btn sm ghost" onclick="openSheet(\'clan\')">بازگشت به سندیکا</button><div class="q">🔐 پیام‌ها فقط در حافظه موقت گفتگوی همین فصل نگهداری می‌شوند و حداکثر پس از ۴۸ ساعت خودکار حذف می‌شوند؛ متن پیام‌ها در دیتابیس بازی ذخیره نمی‌شود.</div><div class="chatwrap"><div class="chatlog">'+(messages.length?messages.map(m=>'<div class="msg'+(m.senderId===ONLINE.player.id?' me':'')+'">'+(m.senderId===ONLINE.player.id?'':'<div class="who">'+escSocial(m.senderName)+'</div>')+escSocial(m.body)+'<div class="who time">'+new Date(m.created_at).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'})+'</div></div>').join(''):'<div class="card">هنوز پیامی نیست؛ شروع‌کننده باش.</div>')+'</div><div class="chatbar"><input id="clanChatIn" maxlength="500" placeholder="پیام به اعضای سندیکا…"><button class="btn" onclick="sendClanChat()">ارسال</button></div></div>';
    const cl=B.querySelector('.chatlog');if(cl)cl.scrollTop=cl.scrollHeight;const ci=$('clanChatIn');if(ci){ci.value=draft;ci.onkeydown=e=>{if(e.key==='Enter')window.sendClanChat();};if(wasFocused){ci.focus();ci.setSelectionRange(caret,caret);}}
  }catch(e){B.innerHTML='<div class="card">خطا در چت سندیکا: '+escSocial(e.message)+'</div>';}
}
function renderClanChat(){if(ONLINE){renderOnlineClanChat();return;}const B=$('sheetBody');const c=myClan(S);
  if(!c){B.innerHTML='<div class="card">برای استفاده از گفتگوی سندیکا ابتدا عضو یک سندیکا شو.</div>';return;}
  const L=clanChatOf(S,c.id);
  let h='<button class="btn sm ghost" onclick="openSheet(\'clan\')">بازگشت به سندیکا</button><div class="chatwrap"><div class="chatlog">'
    +(L.length?L.map(m=>'<div class="msg'+(m.me?' me':'')+'">'+(m.me?'':'<div class="who">'+m.from+'</div>')+m.text+'<div class="who time">'+new Date(m.t).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'})+'</div></div>').join('')
      :'<div class="card">چت سندیکای «'+c.name+'» — اولین پیام را بفرست!</div>')
    +'</div><div class="chatbar"><input id="clanChatIn" maxlength="200" placeholder="پیام به سندیکا…"><button class="btn" onclick="sendClanChat()">ارسال</button></div></div>';
  B.innerHTML=h;S.unreadClan=0;const cl=B.querySelector('.chatlog');if(cl)cl.scrollTop=cl.scrollHeight;
  const ci=$('clanChatIn');if(ci){ci.onkeydown=e=>{if(e.key==='Enter')window.sendClanChat();};ci.focus();}}
window.sendClanChat=async()=>{if(ONLINE){const d=window.__onlineClanData||await ONLINE.api.clans('main');if(!d.myClanId)return;const ci=$('clanChatIn'),message=(ci?.value||'').trim();if(!message)return;try{await ONLINE.api.sendChat({clanId:d.myClanId,message});if(ci)ci.value='';pollOnlineSocialChats();}catch(e){toast('ارسال ناموفق: '+e.message);}return;}const c=myClan(S);if(!c)return;
  const ci=$('clanChatIn');const txt=(ci&&ci.value||'').trim();if(!txt)return;
  pushClanMsg(S,c.id,'شما','#ffd166',txt.replace(/</g,'&lt;'),true);
  // پاسخ دمویی اعضا
  const mem=clanMembers(S,c).filter(p=>!p.me);
  if(mem.length)setTimeout(()=>{const p=mem[Math.floor(Math.random()*mem.length)];
    pushClanMsg(S,c.id,p.name,p.color,['به به 🏳','کمک می‌کنم ⚔','جای شما خالی 🛡','من هم هستم!'][Math.floor(Math.random()*4)]);save(S);
    if(window.__refreshMsgs)window.__refreshMsgs();},1200+Math.random()*1800);
  save(S);renderSheet();};

// ================= UI =================
let msgsTab='inbox',msgsPeer=null,cur='build',atkSort='near',searchQ='',boardTab='power',trainBar='bar-1',trainCls='all',trainQty=100,qTab='daily',selCmd=null,detailCamp=null,spyN=10,spyReport=null,campDraft=null,campDraftMode='camp',profileTargetTribeId=null,profileTargetId=null;
function costStr(c){return Object.entries(c).map(([k,v])=>({food:'🌾',wood:'🪵',stone:'🪨',iron:'⛓️',gold:'🪙'})[k]+' '+fmt(v)).join('  ');}
function prodStr(t,l){const p=buildingProd(t,l);const e=Object.entries(p);if(!e.length)return'—';
  return e.map(([k,v])=>({food:'🌾',wood:'🪵',stone:'🪨',iron:'⛓️',gold:'🪙'})[k]+'+'+fmt(v*20)+'/د').join('  ');}
function sortedTribes(){
  let list=[...S.tribes];
  if(atkSort==='near')list.sort((a,b)=>dist(a)-dist(b));
  else if(atkSort==='weak')list.sort((a,b)=>a.power-b.power);
  else if(atkSort==='strong')list.sort((a,b)=>b.power-a.power);
  else if(atkSort==='level')list.sort((a,b)=>a.level-b.level);
  return list;}
function tribeRow(t,onclick){return '<div class="res" onclick="'+onclick+'"><span class="fdot" style="background:'+(t.color||'#e5484d')+'"></span>'
  +'<div><b>'+t.name+'</b><br><span style="color:var(--dim);font-size:12px">'+(t.factionName||'')+'</span></div>'
  +'<div class="meta">Lv'+t.level+' • '+powTxt(t)+'<br>📏'+Math.round(dist(t))+' • ⏱' +formatDuration(eta(t))+'</div></div>';}

const costChips=c=>Object.entries(c).map(([k,v])=>'<span class="'+((S.resources[k]||0)>=v?'ok':'no')+'">'+ICO[k]+' '+fmt(v)+'</span>').join(' ');
function maxAfford(tid){const T=TROOPS[tid];let m=Infinity;for(const k in T.cost)m=Math.min(m,Math.floor((S.resources[k]||0)/T.cost[k]));return Math.max(0,Math.min(100000,m));}
function troopCard(tid,lvl){
  const T=TROOPS[tid],cls=TROOP_CLASS[tid],locked=T.unlock>lvl;
  const beats=Object.keys(COUNTER[cls]||{}).filter(d=>COUNTER[cls][d]>=1.3).map(d=>CLASS_INFO[d].icon).join(' ');
  const weak=Object.keys(COUNTER[cls]||{}).filter(d=>COUNTER[cls][d]<=0.8).map(d=>CLASS_INFO[d].icon).join(' ');
  const qty=trainQty,cost={};for(const k in T.cost)cost[k]=T.cost[k]*qty;
  const t=Math.ceil(T.time*Math.pow(qty,0.7)/(1+lvl*0.22)*10),mx=maxAfford(tid),ok=canPay(cost);
  return '<div class="tcard'+(locked?' lock':'')+'"><div class="trow"><b>'+T.icon+' '+T.name+' <span class="chip">'+CLASS_INFO[cls].icon+' '+CLASS_INFO[cls].name+'</span></b><span class="tpow">👥 '+fmt(S.troops[tid]||0)+'</span></div>'
   +(locked?'<div class="q">🔒 نیاز به سربازخانه Lv'+T.unlock+'</div>'
   :'<div class="q">⚔ حمله '+T.power+' • 🛡 دفاع '+(T.defense??T.power)+' • ⏱ '+'زمان '+formatDuration(t)+' برای '+fmt(qty)+'</div>'
   +(cls==='spy'?'<div class="q">🕵️ غیرجنگی — برای جاسوسی از قلعه‌ها و گنج‌ها. جاسوس بیشتر یا قوی‌تر از جاسوس‌های دشمن = جاسوسی موفق</div>':'')
   +'<div class="q">'+(beats?'✅ قوی در برابر: '+beats:'')+(weak?' &nbsp; ⚠️ ضعیف در برابر: '+weak:'')+'</div>'
   +'<div class="q">'+costChips(cost)+'</div>'
   +'<div class="row"><button class="btn sm" '+(ok?'':'disabled')+' onclick="train(\''+trainBar+'\',\''+tid+'\','+qty+')">⚔ ساخت '+fmt(qty)+'</button>'
   +'<button class="btn sm ghost" '+(mx<1?'disabled':'')+' onclick="trainMax(\''+trainBar+'\',\''+tid+'\')">MAX ('+fmt(mx)+')</button>'
   +'<button class="btn sm gold" '+(ok?'':'disabled')+' onclick="instantTrain(\''+trainBar+'\',\''+tid+'\','+qty+')">⚡ '+speedCost(T.time*Math.pow(qty,0.7)/(1+lvl*0.22)*10)+'🪙</button></div>')+'</div>';}
window.pickCmd=async id=>{const cm=CMD[id];if(!cm||!confirm('«'+cm.name+'» را با ۱ توکن باز کنی؟ بازگشت ندارد.'))return;
  try{
    if(ONLINE?.api?.unlockCommander){
      await ONLINE.api.unlockCommander(id);
      const fresh=await ONLINE.api.snapshot('main');S.cmd=fresh?.snapshot?.state?.cmd||S.cmd;
    }else if(!unlockCmd(S,id))return toast('توکن یا جای خالی نداری');
    addLog(S,'info','🎖 فرمانده '+cm.name+' باز شد');save(S);updTop();renderSheet();toast('🎖 '+cm.icon+' '+cm.name+' به لشکرت پیوست');
  }catch(error){toast('آزادسازی فرمانده انجام نشد: '+(error?.message||'خطای سرور'));}
};
window.upCmd=async id=>{try{
  if(ONLINE?.api?.upgradeCommander){
    const result=await ONLINE.api.upgradeCommander(id);
    const fresh=await ONLINE.api.snapshot('main');S.cmd=fresh?.snapshot?.state?.cmd||S.cmd;
  }else if(!upgradeCmd(S,id))return toast('نشان ارتقا کافی نیست');
  save(S);updTop();renderSheet();toast('⬆ '+CMD[id].name+' به Lv'+S.cmd.levels[id]+' رسید');
}catch(error){toast('ارتقای فرمانده انجام نشد: '+(error?.message||'نشان ارتقا کافی نیست'));}};
window.setTrainBar=id=>{trainBar=id;renderSheet();};
window.setTrainCls=k=>{trainCls=k;renderSheet();};
window.setTrainQty=n=>{trainQty=Math.max(1,Math.min(100000,parseInt(n)||1));renderSheet();};
window.trainMax=(barId,tid)=>{const n=maxAfford(tid);if(n<1)return toast('منابع کافی نیست');train(barId,tid,n);};
window.setQTab=k=>{qTab=k;renderSheet();};
window.claimQ=async(list,i)=>{
  if(ONLINE?.api?.claimQuest){
    try{
      const result=await ONLINE.api.claimQuest(list,i);
      const fresh=await ONLINE.api.snapshot('main');
      if(fresh?.snapshot?.state){
        S=hydrateOnlinePlayerState(S,fresh.snapshot.state);
        S.resources.gold=Math.max(0,Number(fresh.snapshot.gold)||0);
        window.__S=S;R.setState(S);save(S);
      }
      updTop();renderSheet();
      if(result?.alreadyClaimed)return toast('این جایزه قبلاً دریافت شده است.');
      const rw=result?.reward||{};
      toast('🎁 جایزه مأموریت دریافت شد: +'+fmt(rw.gold||0)+'🪙 +'+fmt(rw.food||0)+'🌾 +'+fmt(rw.wood||0)+'🪵 +'+fmt(rw.iron||0)+'⛓️');
    }catch(error){
      const code=error?.payload?.error||error?.message||'quest_claim_failed';
      toast(String(code).includes('quest_not_complete')?'هنوز به حدنصاب این مأموریت نرسیده‌ای.':'دریافت جایزه ناموفق بود: '+errFa(error));
    }
    return;
  }
  if(ONLINE?.api)return toast('اتصال دریافت آنلاین مأموریت در دسترس نیست.');
  const rw=claimQuest(S,list,i);if(!rw)return;save(S);updTop();renderSheet();toast('🎁 جایزه دریافت شد: +'+fmt(rw.gold)+'🪙');
};
window.claimA=async(id,tier=0)=>{
  if(ONLINE?.api?.claimAchievement){
    try{
      const result=await ONLINE.api.claimAchievement(id,tier);
      const fresh=await ONLINE.api.snapshot('main');
      if(fresh?.snapshot?.state){
        S=hydrateOnlinePlayerState(S,fresh.snapshot.state);
        S.resources.gold=Math.max(0,Number(fresh.snapshot.gold)||0);
        window.__S=S;R.setState(S);save(S);
      }
      updTop();renderSheet();
      if(result?.alreadyComplete)return toast('🏅 همه مراحل این دستاورد قبلاً تکمیل شده‌اند.');
      if(result?.alreadyClaimed)return toast('این جایزه قبلاً دریافت شده است.');
      const rw=result?.reward||{};
      toast('🏅 جایزه دستاورد دریافت شد: +'+fmt(rw.gold||0)+'🪙 +'+fmt(rw.food||0)+'🌾 +'+fmt(rw.iron||0)+'⛓️');
    }catch(error){
      const code=error?.payload?.error||error?.message||'achievement_claim_failed';
      toast(String(code).includes('achievement_not_complete')?'هنوز به حدنصاب این دستاورد نرسیده‌ای.':'دریافت جایزه ناموفق بود: '+errFa(error));
    }
    return;
  }
  if(ONLINE?.api)return toast('اتصال دریافت آنلاین دستاورد در دسترس نیست.');
  const rw=claimAch(S,id);if(!rw)return;save(S);updTop();renderSheet();toast('🏅 دستاورد! +'+fmt(rw.gold)+'🪙');
};
window.openSheet=k=>openSheet(k);
window.refreshPirateEvent=async()=>{
  if(!ONLINE?.api?.pirateEvent)return;
  try{
    ONLINE.pirateEvent=await ONLINE.api.pirateEvent();
    S.pirateEvent=ONLINE.pirateEvent;
    BOSS_T.x=Number(ONLINE.pirateEvent?.event?.landing?.x)||BOSS_T.x;
    BOSS_T.y=Number(ONLINE.pirateEvent?.event?.landing?.y)||BOSS_T.y;
    R.bossOn=ONLINE.pirateEvent?.event?.phase==='active';
    R.setState(S);save(S);renderSheet();
    toast('وضعیت تهاجم دریایی و رتبه‌بندی به‌روز شد.');
  }catch(error){toast('به‌روزرسانی رویداد ناموفق بود: '+errFa(error));}
};
window.upgradeHospitalFromHere=()=>{const b=S.buildings.find(x=>x.type==='hospital');if(!b)return toast('ساختمان بیمارستان پیدا نشد');upg(b.id);};

function renderSheet(){const els=[$('sheetBody'),$('sheetCard')],st=els.map(e=>e?e.scrollTop:0);
  _renderSheet();
  els.forEach((e,i)=>{if(e)e.scrollTop=st[i];});}
function _renderSheet(){const B=$('sheetBody');if(!B||$('sheet').hidden)return;
if(cur==='mapmenu'){renderMapMenu();return;}
 if(cur==='mapcell'){renderMapCellMenu();return;}
if(cur==='profile'){renderProfile();return;}
if(cur==='settings'){renderSettings();return;}
if(cur==='admin'){renderAdminHub();return;}
if(cur==='help'){B.innerHTML='<div class="card"><b>📖 راهنمای RISE</b><div class="q">در نقشه جهان قلعه‌ها و مکان‌ها را انتخاب کن؛ در نقشه قلعه ساختمان‌ها را مدیریت کن. از منوی سه‌خطی به پروفایل، دستاوردها، رتبه‌بندی، سندیکا، پیام‌ها و گزارش‌ها دسترسی داری.</div></div>';return;}
if(cur==='clan'){renderClan();return;}
if(cur==='clanchat'){renderClanChat();return;}
if(cur==='shop'){renderShop();return;}
if(cur==='build'){
  B.innerHTML=S.buildings.map(b=>{const u=S.upgrades.find(x=>x.id===b.id);
    const c=upgradeCost(b.type,b.level);
    let st='<div class="q">هزینه: '+costStr(c)+' • زمان: '+formatDuration(upgradeTime(b.type,b.level))+' • تولید: '+prodStr(b.type,b.level)+'</div>';
    if(u){const pct=Math.floor((1-u.left/u.total)*100);
      st='<div class="q">⏳ ارتقا در جریان — '+formatDuration(u.left)+' باقی <button class="btn sm" onclick="speedUp(\''+b.id+'\')">⚡ '+speedCost(u.left)+'🪙</button></div><div class="bar"><i style="width:'+pct+'%"></i></div>';}
    else st+='<div class="q"><button class="btn" onclick="upg(\''+b.id+'\')">ارتقا به Lv'+(b.level+1)+'</button></div>';
    if(b.type==='hideout')st+='<div class="q">🔒 ظرفیت امنِ جداگانه برای هر منبع: '+fmt(hideoutCap(b.level))+' واحد از هر منبع</div>';
    return '<div class="card"><div class="bhead">'+BUILD_DEFS[b.type].icon+' <b>'+BUILD_DEFS[b.type].name+'</b> <span class="lvl">Lv'+b.level+'/'+MAX_LEVEL+'</span></div>'+st+'</div>';}).join('')
    +(S.upgrades.length>1?'<button class="btn wide" onclick="speedAll()">⚡ تسریع همه ارتقاها ('+S.upgrades.reduce((a,u)=>a+speedCost(u.left),0)+'🪙)</button>':'');}
if(cur==='train'){
  const bars=Object.keys(S.training);if(!bars.includes(trainBar))trainBar=bars[0];
  const lvl=S.buildings.find(b=>b.id===trainBar)?.level||1;
  let h=''
  h+='<div class="q" style="justify-content:center;text-align:center">🔄 چرخه تقابل: 🗡️ پیاده ▶ 🔱 نیزه‌دار ▶ 🐎 سواره ▶ 🏹 کماندار ▶ 🗡️ پیاده • 💣 محاصره دیوار را می‌شکند</div>';
  h+='<div class="seg">'+bars.map((id,i)=>{const L=S.buildings.find(b=>b.id===id)?.level||1,q=S.training[id].length;
    return '<button class="'+(id===trainBar?'on':'')+'" onclick="setTrainBar(\''+id+'\')">🏰 سربازخانه '+(i+1)+' • Lv'+L+(q?' • ⏳'+q:'')+'</button>';}).join('')+'</div>';
  h+='<div class="seg"><span class="q" style="margin:0 4px">تعداد:</span>'+[1,10,100,1000,5000,10000].map(n=>'<button class="'+(trainQty===n?'on':'')+'" onclick="setTrainQty('+n+')">'+fmt(n)+'</button>').join('')
    +'<input class="qin" type="number" min="1" value="'+trainQty+'" onchange="setTrainQty(this.value)"></div>';
  h+='<div class="seg">'+[['all','همه']].concat(Object.entries(CLASS_INFO).map(([k,v])=>[k,v.icon+' '+v.name])).map(([k,l])=>'<button class="'+(trainCls===k?'on':'')+'" onclick="setTrainCls(\''+k+'\')">'+l+'</button>').join('')+'</div>';
  const ql=S.training[trainBar];
  if(ql.length){h+='<div class="card"><div class="bhead">⏳ <b>صف این سربازخانه</b><button class="btn sm" onclick="finishQ(\''+trainBar+'\')">⚡ همه ('+speedCost(ql.reduce((a,j)=>a+j.left,0))+'🪙)</button></div>'
    +ql.map((q,i)=>{const pct=Math.floor((1-q.left/q.total)*100);
      return '<div class="q">'+TROOPS[q.tid].icon+' '+TROOPS[q.tid].name+' ×'+fmt(q.count)+' — '+formatDuration(q.left)+(i?' (در انتظار)':'')+' <button class="btn sm ghost" onclick="cancelQ(\''+trainBar+'\','+i+')">لغو</button></div>'+(i?'':'<div class="bar"><i style="width:'+pct+'%"></i></div>');}).join('')+'</div>';}
  h+=Object.keys(TROOPS).filter(tid=>trainCls==='all'||TROOP_CLASS[tid]===trainCls).map(tid=>troopCard(tid,lvl)).join('');
  B.innerHTML=h;}
if(cur==='hospital'){
  const lvl=hospitalLevel(S),cap=hospitalCap(lvl),w=woundedCount(S),hc=healingCount(S);
  let h=''
  h+='<div class="card hero"><div class="bhead">🏥 <b>بیمارستان</b><span class="lvl">Lv'+lvl+'</span></div>'
    +'<div class="q">🩹 ظرفیت: '+fmt(w+hc)+' / '+fmt(cap)+' <button class="btn sm" onclick="openSheet(\'build\')">⬆ ارتقای بیمارستان</button></div>'
    +'<div class="bar"><i style="width:'+Math.min(100,Math.floor((w+hc)/Math.max(1,cap)*100))+'%"></i></div>'
    +'<div class="q">بعد از هر جنگ، ۵۵٪ تلفات مجروح می‌شوند و در بیمارستان می‌مانند (بقیه کشته). درمان فقط ۳۵٪ هزینه و ۲۵٪ زمان ساخت دارد. مجروحِ بیش از ظرفیت می‌میرد.</div></div>';
  if(S.healing.length){h+='<div class="card"><div class="bhead">⏳ <b>در حال درمان</b><button class="btn sm" onclick="finishHeal()">⚡ همه ('+speedCost(S.healing.reduce((a,j)=>a+j.left,0))+'🪙)</button></div>'
    +S.healing.map((j,i)=>'<div class="q">'+TROOPS[j.tid].icon+' '+TROOPS[j.tid].name+' ×'+fmt(j.count)+' — '+formatDuration(j.left)+(i?' (در انتظار)':'')+' <button class="btn sm ghost" onclick="cancelHeal('+i+')">لغو</button></div>'+(i?'':'<div class="bar"><i style="width:'+Math.floor((1-j.left/j.total)*100)+'%"></i></div>')).join('')+'</div>';}
  const tids=Object.keys(S.wounded);
  if(!tids.length)h+='<div class="card">✅ مجروحی نداری. هر جنگ مجروح می‌دهد؛ اینجا درمانشان کن.</div>';
  else{
    const tot={};for(const t of tids){const c=healCost(t,S.wounded[t]);for(const k in c)tot[k]=(tot[k]||0)+c[k];}
    h+='<button class="btn wide" onclick="healAll()">🩹 درمان همه ('+fmt(w)+' نفر) — '+costStr(tot)+'</button>';
    h+=tids.map(t=>{const n=S.wounded[t],c=healCost(t,n),own=canPay(c);
      return '<div class="tcard"><div class="trow"><b>'+TROOPS[t].icon+' '+TROOPS[t].name+'</b><span class="tpow">🩹 '+fmt(n)+' مجروح</span></div>'
       +'<div class="q">'+costChips(c)+' • ⏱ '+formatDuration(healTime(t,n,lvl))+'</div>'
       +'<div class="row"><button class="btn sm" '+(own?'':'disabled')+' onclick="heal(\''+t+'\','+n+')">🩹 درمان همه</button>'
       +(n>10?'<button class="btn sm ghost" onclick="heal(\''+t+'\','+Math.ceil(n/2)+')">نیمی</button>':'')+'</div></div>';}).join('');}
  B.innerHTML=h;}
if(cur==='quests'){B.innerHTML=questsHTML(S,qTab,fmt,Date.now(),!!ONLINE?.api);}
if(cur==='attack'){
  const cap=expeditionCap(S),mm=maxMarches(S),wl=S.buildings.find(b=>b.type==='wall')?.level||0;
  let h='<div class="card hero"><div class="bhead">🚩 <b>لشکر</b> <span class="lvl">ظرفیت '+fmt(cap)+' • '+S.marches.length+'/'+mm+' صف</span></div>'
    +'<div class="q">🛡 دفاع قلعه: ⚔'+fmt(armyPower(S.troops))+' • 🧱 دیوار Lv'+wl+' • 🩹 مجروح: '+fmt(woundedCount(S))+'</div></div>';
  h+='<div class="card"><div class="q">⚡ انرژی امروز: <b>'+S.energy.v+'/'+ENERGY.max+'</b> (هر حرکت لشکر '+ENERGY.move+'، جاسوسی '+ENERGY.spy+') • فردا دوباره ۱۰۰</div><div class="bar"><i style="width:'+S.energy.v+'%"></i></div></div>';
  if(ONLINE?.pirateEvent?.event){const ev=ONLINE.pirateEvent.event;h+='<div class="card danger" onclick="openSheet(\'boss\')"><b>🚢 ناوگان دزدان دریایی</b><div class="q">'+(ev.phase==='active'?'تهاجم آغاز شده؛ به جبهه ساحلی حمله کن.':ev.phase==='upcoming'?'ورود ناوگان در روز ۴۲ فصل.':'رویداد این فصل پایان یافته.')+' ›</div></div>';}
  const campNow=detailCamp&&S.camps.find(k=>k.id===detailCamp);
  if(campNow)h+='<div class="card hero"><b>'+(campNow.field?'🚩 موضع میدانی ':'⛺ حمله‌ی غافلگیرانه از کمپ ')+campNow.cmdIcon+'</b><div class="q">👥 '+fmt(armyCount(campNow.army))+' • '+(campNow.field?'حمله عادی از موضع انتخابی':'سریع‌تر، +۲۰٪ قدرت، نادیده‌گرفتن بخشی از دیوار')+' <button class="btn sm ghost" onclick="homeMode()">حالت عادی</button></div></div>';
  h+='<div class="card"><div class="bhead">🚩 <b>مواضع و کمپ‌ها</b><span class="lvl">'+S.camps.filter(k=>!k.field).length+'/'+maxCamps(S)+' کمپ</span><button class="btn sm" onclick="startCamp()">+ برپایی کمپ</button></div>'
    +(S.camps.length?S.camps.map(k=>'<div class="q">'+(k.field?'🚩 موضع':'⛺ کمپ')+' '+(k.cmdIcon||'')+' '+(k.cmd?CMD[k.cmd].name:'')+' • 👥'+fmt(armyCount(k.army))+' <button class="btn sm" onclick="useCamp(\''+k.id+'\')">⚔ حمله از موضع</button> <button class="btn sm ghost" onclick="recallCamp(\''+k.id+'\')">↩ فراخوان</button></div>').join('')
      :'<div class="q">با لشکر و فرمانده در یک نقطه‌ی خالی کمپ بزن: لشکرهای دشمن که از کنارش رد شوند کمین می‌شوند و حمله از کمپ سریع‌تر و غافلگیرانه است.</div>')+'</div>';
  for(const r of S.incoming)h+='<div class="card danger"><b>⚠️ حمله دشمن: '+r.name+'</b><div class="q">⏱ '+formatDuration(r.left)+' تا رسیدن • 👥'+fmt(armyCount(r.army))+' ⚔'+fmt(r.power)+' — دفاع شما ⚔'+fmt(armyPower(S.troops))+'</div></div>';
  h+=S.marches.map((m,i)=>{const tr=getTarget(m.target),name=m.targetName||tr?.name||'هدف';
    if(m.serverManaged)return '<div class="card"><b>'+(m.returning?'🏳️ بازگشت':'🚩 لشکرکشی')+' — '+name+'</b> — '+formatDuration(m.travelLeft)+' • 👥'+fmt(armyCount(m.army))+' ⚔'+fmt(armyPower(m.army))+' <span class="q">ثبت‌شده در سرور</span> '+(!m.returning&&!m.incoming?'<button class="btn sm ghost" onclick="recallServerMarch(\''+m.id+'\')">↩ فراخوان</button>':'')+'</div>';
    if(m.returning)return '<div class="card"><b>🏳️ بازگشت به خانه</b> — 👥'+fmt(armyCount(m.army))+' • '+formatDuration(m.travelLeft)+' <button class="btn sm" onclick="speedMarch('+i+')">⚡ '+speedCost(m.travelLeft)+'🪙</button></div>';
    return '<div class="card"><b>🎯 '+name+'</b> — '+formatDuration(m.travelLeft)+' • 👥'+fmt(armyCount(m.army))+' ⚔'+fmt(armyPower(m.army))+' <button class="btn sm" onclick="speedMarch('+i+')">⚡ '+speedCost(m.travelLeft)+'🪙</button> <button class="btn sm ghost" onclick="cancelMarch('+i+')">فراخوان</button></div>';}).join('');
  h+='<div class="seg">'
    +'<button class="'+(atkSort==='near'?'on':'')+'" onclick="setAtkSort(\'near\')">📏 نزدیک</button>'
    +'<button class="'+(atkSort==='weak'?'on':'')+'" onclick="setAtkSort(\'weak\')">🐣 ضعیف</button>'
    +'<button class="'+(atkSort==='strong'?'on':'')+'" onclick="setAtkSort(\'strong\')">🐉 قوی</button>'
    +'<button class="'+(atkSort==='level'?'on':'')+'" onclick="setAtkSort(\'level\')">🏰 سطح</button>'
    +'<button class="'+(atkSort==='sites'?'on':'')+'" onclick="setAtkSort(\'sites\')">💎 گنج و غار</button></div>';
  if(atkSort==='sites'){
    const now=Date.now(),L=[...(S.sites||[])].sort((a,b)=>dist(a)-dist(b));
    h+=L.map(t=>{const ready=siteReady(t,now);
      return '<div class="res" onclick="openDetail(\''+t.id+'\')"><span style="font-size:20px">'+SITE_KINDS[t.kind].icon+'</span>'
       +'<div><b>'+t.name+'</b><br><span style="color:var(--dim);font-size:12px">'+SITE_KINDS[t.kind].note+(ready?'':' • 💤 '+Math.ceil((t.cd-now)/1000)+'ث')+'</span></div>'
       +'<div class="meta">Lv'+t.level+' • '+powTxt(t)+'<br>📏'+Math.round(dist(t))+' • ⏱' +formatDuration(eta(t))+'</div></div>';}).join('');
  }else{
    const list=sortedTribes();
    h+=list.slice(0,25).map(t=>tribeRow(t,'openDetail(\''+t.id+'\')')).join('');
    if(list.length>25)h+='<div class="q" style="justify-content:center">… و '+(list.length-25)+' قلعه دیگر — از 🔍 جستجو یا مرتب‌سازی استفاده کنید</div>';}
  B.innerHTML=h;}
if(cur==='detail'||cur==='campSetup'){
  const isSetup=cur==='campSetup',isBoss=!isSetup&&detailId==='boss',t=isSetup?null:(isBoss?BOSS_T:getTarget(detailId));
  if(!isSetup&&!t){cur='attack';renderSheet();return;}
  if(isSetup&&!campDraft){cur='attack';renderSheet();return;}
  const free=freeCmds(S);if(selCmd&&!free.includes(selCmd))selCmd=null;
  const site=!!(t&&t.kind),now=Date.now(),camp=!isSetup&&detailCamp?S.camps.find(k=>k.id===detailCamp):null;
  const it=(!isBoss&&!isSetup)?intelOf(t):null,spyB=homeFx(S,'spy');
  let h=isSetup?'<button class="btn sm ghost" onclick="openSheet(\'attack\')">→ لغو</button>':'<button class="btn sm ghost" onclick="backToAttack()">→ بازگشت به فهرست</button>';
  if(isSetup){
    const d=Math.hypot(campDraft.x-S.homePos.x,campDraft.y-S.homePos.y);
    h+='<div class="card hero"><div class="bhead">'+(campDraftMode==='camp'?'⛺ <b>برپایی کمپ</b>':'🚩 <b>جابه‌جایی لشکر</b>')+'<span class="lvl">'+(campDraftMode==='camp'?S.camps.filter(k=>!k.field).length+'/'+maxCamps(S):'استقرار میدانی')+'</span></div>'
      +'<div class="q">📍 '+Math.round(campDraft.x)+' ، '+Math.round(campDraft.y)+' • فاصله '+Math.round(d)+' • ⏱ حدود '+formatDuration(Math.max(20,Math.ceil(d*2)))+' حرکت سروری</div>'
      +'<div class="q">'+(campDraftMode==='camp'?'نیروها در این نقطه کمپ می‌سازند و قابلیت کمین و حمله‌ی غافلگیرانه خواهند داشت.':'نیروها تا نقطه‌ی انتخابی حرکت می‌کنند و آنجا موضع می‌گیرند؛ بدون مزایای کمین کمپ.')+'</div></div>';
  }else if(isBoss){
    const ev=ONLINE?.pirateEvent||S.pirateEvent||{},event=ev.event||{},score=ev.myScore||{},board=ev.leaderboards?.players||[],clans=ev.leaderboards?.clans||[],winners=ev.winners||[],raids=ev.myRaids||[];
    h+='<div class="card hero"><div class="bhead">🚢 <b>تهاجم دریایی دزدان</b><span class="lvl">'+(event.phase==='active'?'فعال':event.phase==='upcoming'?'در راه':'پایان‌یافته')+'</span></div>'
      +'<div class="q">📍 جبهه ساحلی: '+(event.landing?.x??'—')+' ، '+(event.landing?.y??'—')+' • ورود: روز ۴۲ • عقب‌نشینی: آغاز روز ۴۵</div>'
      +'<div class="q">⚔️ امتیاز تو: <b>'+fmt(score.damage_score||0)+'</b> • ☠️ نابودی دزدان: '+fmt(score.pirates_killed||0)+' • حمله‌ها: '+fmt(score.attacks||0)+'</div>'
      +(event.phase==='active'?'<div class="q">ناوگان مهاجم نیروی نامحدود دارد؛ با اعزام نیرو به جبهه ساحلی برای خودت و سندیکایت امتیاز جمع کن.</div>':'<div class="q">رویداد فقط در بازه پایانی فصل فعال می‌شود. نتیجه‌ها پس از پایان روز ۴۴ ثبت می‌شوند.</div>')+'<button class="btn sm" onclick="refreshPirateEvent()">↻ به‌روزرسانی وضعیت و رتبه‌ها</button></div>'
      +(board.length?'<div class="card"><b>🏆 برترین مهاجمان</b>'+board.slice(0,10).map((p,i)=>'<div class="res"><span class="rank">#'+(i+1)+'</span><div><b>'+safeHtml(p.display_name||'فرمانروا')+'</b><div class="meta">☠ '+fmt(p.pirates_killed||0)+' • 💥 '+fmt(p.damage_score||0)+'</div></div></div>').join('')+'</div>':'')
      +(clans.length?'<div class="card"><b>🏴 برترین سندیکاها</b>'+clans.slice(0,10).map((c,i)=>'<div class="res"><span class="rank">#'+(i+1)+'</span><div><b>'+safeHtml(c.name||'سندیکا')+'</b><div class="meta">☠ '+fmt(c.pirates_killed||0)+' • 💥 '+fmt(c.damage_score||0)+'</div></div></div>').join('')+'</div>':'')
      +(raids.length?'<div class="card"><b>🏰 حمله‌های دزدان به قلعه تو</b>'+raids.map(r=>'<div class="res"><div><b>روز '+fmt(r.raid_day)+'</b><div class="meta">'+(r.status==='warning'?'⚠️ هشدار؛ زمان حمله '+new Date(r.warning_until).toLocaleString():(r.outcome==='repelled'?'🛡 حمله دفع شد':'⚔️ دزدان از دفاع عبور کردند'))+'</div></div><div class="meta">'+(r.status==='resolved'?'تلفات: '+safeHtml(JSON.stringify(r.troop_losses||{})):'۱۰ دقیقه فرصت آماده‌سازی')+'</div></div>').join('')+'</div>':'')
      +(winners.length?'<div class="card"><b>🎁 برندگان و پاداش‌های قطعی رویداد</b>'+winners.slice(0,20).map(w=>{const clan=w.winner_kind==='clan',name=clan?(w.clan_name||'سندیکا'):(w.display_name||'فرمانروا'),gold=Number(w.reward_payload?.goldPerRecipient)||0,status=w.reward_status==='paid'?'پرداخت شد':w.reward_status==='pending'?'در صف پرداخت':'در انتظار تنظیم';return '<div class="res"><span class="rank">#'+fmt(w.rank)+'</span><div><b>'+safeHtml(name)+'</b><div class="meta">'+(clan?'🏴 سندیکا':'👑 بازیکن')+' • '+status+'</div></div><div class="meta">'+(gold?'🪙 '+fmt(gold)+(clan?' برای هر عضو واجدشرایط':''):'—')+'</div></div>';}).join('')+'</div>':'');
  }else{
    const def=t.power+(t.wall||0)*15;
    h+='<div class="card hero"><div class="bhead">'+(site?'<span style="font-size:20px">'+SITE_KINDS[t.kind].icon+'</span>':'<span class="fdot" style="background:'+(t.color||'#e5484d')+'"></span>')+'<b>'+(t.isRealPlayer?'🏰 ':((t.tribeIcon||'⚑')+' '))+t.name+'</b><span class="lvl">Lv'+t.level+'</span></div>'
      +'<div class="q">'+(site?SITE_KINDS[t.kind].note:(t.factionName||''))+' • ⚔ پاور دفاع: '+(it?fmt(def)+(t.wall?' (🧱 دیوار Lv'+t.wall+')':''):'<b>≈'+fmt(estPower(t))+'</b> (تخمینی)')+'</div>'
      +'<div class="q">📏 فاصله: '+Math.round(dist(t))+(t.isRealPlayer?' • ⏱ رسیدن: '+formatDuration(pvpEta(t)):' • ⏱ رسیدن: '+formatDuration(eta(t)))+'</div>'
      +'<div class="q">💰 غنیمت: '+(it?costStr(site?t.loot:Object.fromEntries(Object.entries(t.loot||{}).filter(([k])=>k!=='gold'))):'❓ ناشناخته')+'</div>'
      +'<div class="q">🛡 گارد: '+(it?Object.entries(t.garrison||{}).map(([k,v])=>TROOPS[k].icon+fmt(v)).join(' ')+' • 🕵️ '+fmt(it.spies)+' جاسوس':'❓ ناشناخته — جاسوسی کن')+'</div>';
    if(it){const best=bestCounters(t.garrison||{});
      if(best.length)h+='<div class="q">💡 پیشنهاد تقابل: '+best.map(b=>b.icon+' '+b.name+' ×'+b.mult.toFixed(2)).join(' و ')+'</div>';
      if(site&&it.aura!==null)h+='<div class="q">🔮 هاله‌ی آیتم: '+(it.aura?'<b style="color:var(--gold)">احتمالاً نشان ارتقا دارد ✨</b>':'احتمالاً ندارد')+' (دقت '+(spyB>=0.9?'۱۰۰':'۶۰')+'٪)</div>';
      h+='<div class="q" style="color:var(--dim)">🕵️ اطلاعات '+Math.floor((now-S.intel[t.id].t)/60000)+' دقیقه پیش — پس از ۱۰ دقیقه منقضی می‌شود</div>';}
    h+='</div>';
    if(t.isRealPlayer)h+='<div class="card">⚔️ لشکرکشی آزمایشی بازیکن‌به‌بازیکن فعال است. نیروها با زمان حرکت به مقصد می‌رسند؛ نتیجه و تلفات در سرور ثبت می‌شود. فعلاً غنیمت یا تصرف قلعه ندارد.</div>';
    h+='<div class="card"><div class="bhead">🕵️ <b>جاسوسی</b><span class="lvl">'+fmt(S.troops.spy||0)+' جاسوس</span></div>'
      +'<div class="q">اگر جاسوس‌های دشمن بیشتر یا قوی‌تر باشند، جاسوسی لو می‌رود و جاسوس‌هایت کشته می‌شوند. هزینه: ⚡'+ENERGY.spy+'</div>'
      +'<div class="row"><input class="qin" type="number" min="1" max="'+Math.max(1,S.troops.spy||1)+'" value="'+Math.min(spyN,Math.max(1,S.troops.spy||1))+'" onchange="setSpyN(this.value)"><button class="btn sm" onclick="doSpy(\''+t.id+'\')">🕵️ جاسوسی</button></div></div>';
  }
  if(spyReport&&spyReport.targetId===String(t.serverId||t.playerId||t.id))h+=renderSpyReportCard(t);
  if(site&&!siteReady(t,now)){h+='<div class="card">💤 در حال بازسازی — '+Math.ceil((t.cd-now)/1000)+' ثانیه دیگر با نگهبانان قوی‌تر برمی‌گردد.</div>';B.innerHTML=h;return;}
  if(camp){
    const campState=camp.status==='deploying'?'در مسیر استقرار':camp.status==='returning'?'در مسیر بازگشت':'مستقر',campEta=camp.status==='deploying'?camp.arrivesAt:camp.status==='returning'?camp.returningAt:null;
    h+='<div class="card"><div class="bhead">⛺ <b>لشکر کمپ</b> '+camp.cmdIcon+' '+(camp.cmd?CMD[camp.cmd].name:'')+'<span class="lvl">'+campState+'</span></div><div class="q">👥 '+fmt(armyCount(camp.army))+' • ⚔'+fmt(armyPower(camp.army))+'</div>'
      +(campEta?'<div class="q">⏳ زمان باقی‌مانده: '+formatDuration(Math.max(0,new Date(campEta).getTime()-Date.now())/1000)+'</div>':'<div class="q">نیروها از این موضع به هدف اعزام می‌شوند؛ نبرد و تلفات در سرور محاسبه می‌شود.</div>')
      +(camp.status==='active'?'<button class="btn wide" onclick="launch(\''+t.id+'\')">🚀 حمله‌ی غافلگیرانه به '+t.name+'</button>':'')
      +(camp.status!=='returning'?'<button class="btn sm ghost" onclick="recallCamp(\''+camp.id+'\')">↩ فراخوان نیروها</button>':'')+'</div>';
    B.innerHTML=h;return;}
  // فرمانده ارشد در حمله دریایی استفاده نمی‌شود.
  if(!isBoss&&!site){
  h+='<div class="card"><div class="bhead">🎖 <b>فرمانده ارشد</b></div>'
    +(free.length?'<div class="seg">'+free.map(id=>'<button class="'+(selCmd===id?'on':'')+'" onclick="setSelCmd(\''+id+'\')">'+CMD[id].icon+' '+CMD[id].name+' Lv'+S.cmd.levels[id]+'</button>').join('')+'</div>'
      :'<div class="q">'+(S.cmd.unlocked.length?'همه‌ی فرمانده‌ها مشغول‌اند':'هنوز فرمانده‌ای باز نکرده‌ای — از دکمه‌ی 🎖 پایین انتخاب کن')+'</div>')
    +(selCmd?'<div class="q">'+fxChips(CMD[selCmd].fx,S.cmd.levels[selCmd]).join(' • ')+'</div>':'')+'</div>';
  }
  const owned=Object.keys(TROOPS).filter(tid=>tid!=='spy'&&(S.troops[tid]||0)>0);
  if(!owned.length)h+='<div class="card">سربازی نداری! از منوی ⚔️ سرباز، نیرو بساز.</div>';
  else{
    h+='<div class="row"><button class="btn sm" onclick="selAll()">✚ انتخاب همه (تا ظرفیت '+fmt(armyCap(S,expeditionCap(S),selCmd))+')</button><button class="btn sm ghost" onclick="selClear()">✕ پاک کردن</button></div>';
    h+=owned.map(tid=>{const T=TROOPS[tid],known=it&&!isBoss&&!isSetup,m=known?troopMultVs(tid,t.garrison||{}):1,col=m>1.15?'var(--green)':m<0.88?'var(--red)':'var(--dim)';
      return '<div class="armyrow"><span>'+T.icon+'</span><b>'+T.name+'</b><span class="cnt">'+CLASS_INFO[TROOP_CLASS[tid]].icon+' موجود: '+fmt(S.troops[tid])+' • ⚔'+T.power+(known?' • <b style="color:'+col+'">🎯×'+m.toFixed(2)+'</b>':'')+'</span>'
      +'<input type="number" min="0" max="'+Math.min(MAX_TROOPS_PER_TYPE,S.troops[tid]||0)+'" value="'+(selTroops[tid]||0)+'" onchange="setSel(\''+tid+'\',this.value)">'
      +'<button class="btn sm ghost" onclick="selMax(\''+tid+'\')">MAX</button></div>';}).join('');
    h+='<div class="card"><div id="selTotals"></div>'
      +(isSetup?'<button class="btn wide" onclick="deployCamp()">'+(campDraftMode==='camp'?'⛺ برپایی کمپ':'🚩 حرکت و استقرار نیروها')+'</button>':'<button class="btn wide" onclick="launch(\''+t.id+'\')">'+(isBoss?'🚢 حمله به ناوگان دزدان':t.isRealPlayer?'🚩 لشکرکشی آزمایشی به '+t.name:'🚩 اعزام لشکر به '+t.name)+'</button>')+'</div>';}
  B.innerHTML=h;updateDetailTotals();return;}
if(cur==='cmd'){
  const c=ensureCmd(S),lv=S.buildings.find(b=>b.type==='keep')?.level||1,busy=busyCmds(S),nextTok=TOKEN_LEVELS.find(L=>!c.granted.includes(L));
  let h='<div class="card hero"><div class="bhead">🎖 <b>فرماندهان ارشد</b><span class="lvl">'+c.unlocked.length+'/'+MAX_UNLOCK+'</span></div>'
    +'<div class="q">🎫 توکن آزاد: <b>'+c.tokens+'</b> • 🏅 نشان ارتقا: <b>'+c.emblems+'</b></div>'
    +'<div class="q">'+(nextTok?'🎫 توکن بعدی: وقتی قلعه به <b>Lv'+nextTok+'</b> برسد (الان Lv'+lv+')':'همه‌ی ۴ توکن گرفته شد')+'</div>'
    +'<div class="q">هر فرمانده نقطه‌ضعف مشخص دارد؛ دشمن می‌تواند با انتخاب ترکیب مناسب از آن استفاده کند.</div>'
    +'<div class="q">🎖 نشان ارتقا کمیاب و محدود است: از 🕳️ غارها و 💎 گنج‌های پنهان نقشه با شانس کم پیدا می‌شود (نشان‌های باقی‌مانده‌ی این فصل: '+(S.season?S.season.itemPool:0)+'). با 🕵️ جاسوس می‌توانی هاله‌ی آیتم را ببینی.</div></div>';
  const card=(cm,own)=>{const lvl=c.levels[cm.id]||1,st=busy.has(cm.id),cost=cmdUpCost(lvl);
    return '<div class="cmdcard" style="--c:'+cm.color+'"><div class="cport commander-portrait"><img src="'+cm.image+'" alt="'+cm.name+'"></div><div class="cbody"><div class="q">'+cm.gender+' • '+cm.rarity+'</div><div class="trow"><b>'+cm.name+' <span class="chip">'+cm.title+'</span></b>'+(own?'<span class="tpow">Lv'+lvl+'/'+MAX_CMD_LEVEL+(st?' • ⚔ در مأموریت':'')+'</span>':'')+'</div>'
      +'<div class="q"><b>✨ '+cm.skill.name+'</b> — '+cm.skill.desc+'</div>'
      +'<div class="q" style="font-style:italic;color:var(--gold)">«'+cm.lure+'»</div>'
      +'<div class="q">'+fxChips(cm.fx,lvl).map(x=>'<span class="chip">'+x+'</span>').join(' ')+'</div>'
      +(own?(lvl>=MAX_CMD_LEVEL?'<div class="q">🏆 حداکثر سطح</div>':'<button class="btn sm" '+(c.emblems>=cost?'':'disabled')+' onclick="upCmd(\''+cm.id+'\')">⬆ ارتقا به Lv'+(lvl+1)+' — 🏅'+cost+' نشان</button>')
        :'<button class="btn sm gold" '+(c.tokens>0&&c.unlocked.length<MAX_UNLOCK?'':'disabled')+' onclick="pickCmd(\''+cm.id+'\')">🎫 انتخاب با ۱ توکن</button>')+'</div></div>';};
  if(c.unlocked.length)h+='<div class="q"><b>فرماندهان تو</b></div>'+c.unlocked.map(id=>card(CMD[id],true)).join('');
  h+='<div class="q"><b>'+(c.tokens>0?'یکی را انتخاب کن — بازگشت ندارد':'فرماندهان قابل انتخاب')+'</b></div>'+COMMANDERS.filter(x=>!c.unlocked.includes(x.id)).map(x=>card(x,false)).join('');
  B.innerHTML=h;}
if(cur==='boss'){
  if(!ONLINE?.api){B.innerHTML='<div class="card hero"><div class="bhead">🚢 <b>تهاجم دزدان دریایی</b></div><div class="q">این رویداد، شمارش معکوس، نبردها و پاداش‌ها کاملاً سروری هستند و برای نمایش وضعیت واقعی باید به نسخه آنلاین متصل شوی.</div></div>';return;}
  const ev=ONLINE?.pirateEvent||S.pirateEvent||{},event=ev.event||{},score=ev.myScore||{},board=ev.leaderboards?.players||[],clans=ev.leaderboards?.clans||[],winners=ev.winners||[],raids=ev.myRaids||[];
  const now=Date.now(),arrival=event.arrivesAt?new Date(event.arrivesAt).getTime():0,retreat=event.retreatsAt?new Date(event.retreatsAt).getTime():0;
  const phase=event.phase||'upcoming',remaining=phase==='active'?retreat-now:arrival-now;
  const done=phase==='ended'?100:phase==='active'?Math.min(99,Math.max(0,Math.floor((now-arrival)/Math.max(1,retreat-arrival)*100))):Math.max(0,Math.min(99,Math.floor((42*86400000-Math.max(0,remaining))/ (42*86400000)*100)));
  let h='<div class="card hero"><div class="bhead">🚢 <b>تهاجم بزرگ دزدان دریایی</b><span class="lvl">'+(phase==='active'?'تهاجم فعال':phase==='upcoming'?'در راه':'پایان‌یافته')+'</span></div>'
    +'<div class="q">🏴‍☠️ فصل ۴۵ روزه • ۴۲ روز آماده‌سازی • سه روز نبرد دریایی (روزهای ۴۲ تا ۴۴)</div>'
    +'<div class="bar"><i style="width:'+done+'%"></i></div>'
    +(phase==='upcoming'?'<div class="q">⏳ تا ورود ناوگان: <b>'+ (arrival?fmtDur(remaining):'در انتظار زمان‌بندی سرور')+'</b></div>'
      :phase==='active'?'<div class="q">⚔️ تا عقب‌نشینی ناوگان: <b>'+fmtDur(remaining)+'</b> • جبهه ساحلی: '+(event.landing?.x??'—')+' ، '+(event.landing?.y??'—')+'</div>'
      :'<div class="q">🏁 تهاجم پایان یافته؛ نتایج و پاداش‌های فصل در ادامه ثبت شده‌اند.</div>')
    +'<div class="q">روز ۴۲: ورود ناوگان و قفل‌شدن فهرست واجدان شرایط سندیکا • روزهای ۴۲ تا ۴۴: دفاع از قلعه‌ها و ضدحمله • روز ۴۵: عقب‌نشینی و تعیین برندگان</div>'
    +'<div class="q">💥 امتیاز تو: <b>'+fmt(score.damage_score||0)+'</b> • ☠️ دزدان نابودشده: '+fmt(score.pirates_killed||0)+' • حمله‌ها: '+fmt(score.attacks||0)+' • تلفات: '+fmt(score.troops_lost||0)+'</div>'
    +'<button class="btn sm" onclick="refreshPirateEvent()">↻ دریافت آخرین وضعیت از سرور</button></div>'
    +(raids.length?'<div class="card"><b>🏰 حمله‌های ناوگان به قلعه تو</b>'+raids.map(r=>'<div class="res"><div><b>روز '+fmt(r.raid_day)+'</b><div class="meta">'+(r.status==='warning'?'⚠️ هشدار تا '+new Date(r.warning_until).toLocaleString():(r.outcome==='repelled'?'🛡 حمله دفع شد':'⚔️ خط دفاعی شکسته شد'))+'</div></div><div class="meta">'+(r.status==='resolved'?'تلفات: '+safeHtml(JSON.stringify(r.troop_losses||{})):'۱۰ دقیقه برای آماده‌سازی')+'</div></div>').join('')+'</div>':'')
    +(board.length?'<div class="card"><b>🏆 برترین فرماندهان در برابر دزدان</b>'+board.slice(0,10).map((p,i)=>'<div class="res"><span class="rank">#'+(i+1)+'</span><div><b>'+safeHtml(p.display_name||'فرمانروا')+'</b><div class="meta">☠ '+fmt(p.pirates_killed||0)+' • 💥 '+fmt(p.damage_score||0)+'</div></div></div>').join('')+'</div>':'')
    +(clans.length?'<div class="card"><b>🏴 برترین سندیکاها</b>'+clans.slice(0,10).map((c,i)=>'<div class="res"><span class="rank">#'+(i+1)+'</span><div><b>'+safeHtml(c.name||'سندیکا')+'</b><div class="meta">☠ '+fmt(c.pirates_killed||0)+' • 💥 '+fmt(c.damage_score||0)+'</div></div></div>').join('')+'</div>':'')
    +(winners.length?'<div class="card"><b>🎁 برندگان و پاداش‌های قطعی</b>'+winners.slice(0,20).map(w=>{const clan=w.winner_kind==='clan',name=clan?(w.clan_name||'سندیکا'):(w.display_name||'فرمانروا'),gold=Number(w.reward_payload?.goldPerRecipient)||0,status=w.reward_status==='paid'?'پرداخت شد':w.reward_status==='pending'?'در صف پرداخت':'در انتظار تنظیم';return '<div class="res"><span class="rank">#'+fmt(w.rank)+'</span><div><b>'+safeHtml(name)+'</b><div class="meta">'+(clan?'🏴 سندیکا':'👑 بازیکن')+' • '+status+'</div></div><div class="meta">'+(gold?'🪙 '+fmt(gold)+(clan?' برای هر عضو واجدشرایط':''):'—')+'</div></div>';}).join('')+'</div>':'');
  B.innerHTML=h;}
if(cur==='search'){
  let h='<input id="searchIn" class="sinput" placeholder="🔍 نام قلعه یا سندیکا… (مثلاً: اژدها)" value="'+searchQ+'" oninput="doSearch(this.value)">';
  let list=S.tribes;
  if(searchQ.trim()){const q=searchQ.trim();
    list=list.filter(t=>t.name.includes(q)||(t.factionName||'').includes(q));}
  list=[...list].sort((a,b)=>dist(a)-dist(b));
  h+='<div class="q">'+(searchQ?list.length+' نتیجه':'همه '+list.length+' قلعه — برای محدود کردن بنویسید')+'</div>';
  h+=list.slice(0,30).map(t=>tribeRow(t,'jumpTo(\''+t.id+'\')')).join('');
  if(list.length>30)h+='<div class="q" style="justify-content:center">… و '+(list.length-30)+' نتیجه دیگر — جستجو را دقیق‌تر کنید</div>';
  B.innerHTML=h;
  const inp=$('searchIn');if(inp&&searchQ){inp.focus();inp.setSelectionRange(inp.value.length,inp.value.length);}}
if(cur==='board'){
  const tabs='<div class="seg">'+[['power','👑 قدرت'],['kills','☠️ کشتار'],['clans','🏳️ سندیکاها']].map(([k,l])=>'<button class="'+(boardTab===k?'on':'')+'" onclick="setBoardTab(\''+k+'\')">'+l+'</button>').join('')+'</div>';
  if(boardTab==='clans'){
    const clans=window.__clanBoardData;
    if(!Array.isArray(clans)){B.innerHTML=tabs+'<div class="card">در حال دریافت رتبه‌بندی سندیکاها…</div>';return;}
    const max=Math.max(1,...clans.map(c=>Number(c.power)||0));
    B.innerHTML=tabs+(clans.length?clans.map((c,i)=>'<div class="res"><span class="rank">'+(['🥇','🥈','🥉'][i]||('#'+(i+1)))+'</span><span class="fdot" style="background:#c69b55"></span><div><b>'+escSocial(c.name)+'</b><br><span style="color:var(--dim);font-size:12px">👥 '+(Number(c.member_count)||0)+' عضو</span></div><div class="meta"><b style="color:var(--gold)">⚔ '+fmt(Number(c.power)||0)+'</b><br><span style="font-size:11px">قدرت مجموع اعضا</span></div></div><div class="bar"><i style="width:'+Math.floor((Number(c.power)||0)/max*100)+'%"></i></div>').join(''):'<div class="card">هنوز سندیکایی در جهان ساخته نشده است.</div>');
  }else if(boardTab==='fac'){
    const fb=factionBoard(S,FACTIONS),mx=Math.max(1,...fb.map(f=>f.power));
    B.innerHTML=tabs+fb.map((f,i)=>'<div class="card"><div class="bhead"><span class="rank">'+(['🥇','🥈','🥉'][i]||(i+1))+'</span><span class="fdot" style="background:'+f.color+'"></span>'+f.icon+' <b>'+f.name+'</b><span class="lvl">'+f.castles+' قلعه</span></div>'
      +'<div class="q">⚔ مجموع قدرت: <b>'+fmt(f.power)+'</b> • ☠ کشتار: <b>'+fmt(f.kills)+'</b> • 🏰 فتح‌شده توسط شما: <b>'+f.conquered+'</b></div>'
      +'<div class="bar"><i style="width:'+Math.floor(f.power/mx*100)+'%"></i></div></div>').join('');
  }else{
    const key=boardTab,l=rankBoard(S,key),me=l.find(e=>e.me);
    const row=e=>{const medal=['🥇','🥈','🥉'][e.rank-1]||('#'+e.rank);
      const a=key==='power'?'⚔'+fmt(e.power):'☠'+fmt(e.kills),b=key==='power'?'☠'+fmt(e.kills):'⚔'+fmt(e.power);
      const av=avatarById(e.avatarId||DEFAULT_AVATAR_ID);const pic=av.image?'<img class="rank-avatar" src="'+av.image+'" alt="آواتار">':'<span class="rank-avatar">'+av.emoji+'</span>';const former=(S.seasonHallOfFame||[]).some(se=>se.champions?.some(ch=>ch.id===e.id&&ch.rank===1));
      return '<div class="res'+(e.me?' me':'')+'" onclick="'+(e.me?'goHome()':'openTargetProfile(\''+String(e.id).replace(/['"\\]/g,'')+'\')')+'"><span class="rank">'+medal+'</span>'+pic+'<span class="fdot" style="background:'+e.color+'"></span>'
        +'<div><b>'+e.name+(former?' 🏆':'')+'</b><br><span style="color:var(--dim);font-size:12px">'+e.fac+(e.me?'Lv'+e.level:' • Lv'+e.level)+'</span></div>'
        +'<div class="meta"><b style="color:var(--gold)">'+a+'</b><br><span style="font-size:11.5px">'+b+'</span></div></div>';};
    B.innerHTML=tabs+'<div class="card hero"><div class="bhead">🏆 <b>رتبه شما: #'+me.rank+'</b><span class="lvl">از '+l.length+' فرمانده</span></div><div class="q">'+(key==='power'?'⚔ قدرت ارتش: ':'☠ کشته‌ها: ')+'<b>'+fmt(key==='power'?me.power:me.kills)+'</b></div></div>'
      +l.slice(0,20).map(row).join('')+(me.rank>20?'<div class="q" style="justify-content:center">⋯</div>'+row(me):'');}
}
if(cur==='msgs'){
  if(!S.msgRead)S.msgRead={rep:0,sys:0};
  const tabs=msgTabsHtml();
  if(msgsTab==='reports'||msgsTab==='report'){S.msgRead.rep=Date.now();renderReports();return;}
  if(msgsTab==='thread'&&msgsPeer){renderThread(msgsPeer);return;}
  if(msgsTab==='sys')S.msgRead.sys=Date.now();
  let h=tabs;
  if(msgsTab==='sys'){
    const L=[...(S.sysMsgs||[])].sort((a,b)=>b.t-a.t);
    h+=L.length?L.map(m=>'<div class="msg sys">'+m.text+'<br><span style="font-size:10.5px;color:var(--dim)">'+new Date(m.t).toLocaleString('fa-IR',{hour:'2-digit',minute:'2-digit'})+'</span></div>').join('')
      :'<div class="card">پیام سیستمی نداری.</div>';}
  else{ // inbox: لیست بازیکنان
    const L=(ONLINE?others(S).filter(p=>p.isRealPlayer):others(S)).map(p=>({p,u:unreadFor(S,p.id),last:(S.chats[p.id]||[]).at(-1)}))
      .sort((a,b)=>(b.last?.t||0)-(a.last?.t||0));
    if(ONLINE){
      h+='<div class="card hero"><div class="bhead">✉️ <b>ارسال پیام خصوصی جدید</b></div>';
      if(L.length){
        h+='<div class="row"><select id="privatePeerSelect" class="sinput" style="flex:1;min-width:0"><option value="">انتخاب بازیکن مقصد…</option>'+L.map(({p})=>'<option value="'+escSocial(p.id)+'">'+escSocial(p.name)+(p.online?' • آنلاین':'')+'</option>').join('')+'</select></div>'
          +'<div class="row"><input id="privateComposeInput" class="sinput" maxlength="500" placeholder="پیامت را اینجا بنویس…" style="flex:1;min-width:0"><button class="btn" onclick="sendPrivateCompose()">ارسال</button></div>';
      }else{
        h+='<div class="q">هنوز بازیکن دیگری در جهان نیست. وقتی بازیکن دیگری وارد جهان شود، می‌توانی از همین‌جا به او پیام بدهی.</div>';
      }
      h+='</div>';
    }
    h+=L.length?L.map(({p,u,last})=>{
      const blocked=p.blocked,cb=p.chatBanned;
      return '<div class="res" onclick="openThread(\''+p.id+'\')">'
        +'<span class="fdot" style="background:'+p.color+'"></span>'
        +'<div><b>'+p.name+'</b>'+(blocked?' <span class="chip">⛔ بن</span>':'')+(cb?' <span class="chip">🔇 چت</span>':'')+'<br>'
        +'<span style="color:var(--dim);font-size:11.5px">'+(last?(last.me?'تو: ':'')+last.text:'شروع گفتگو…')+'</span></div>'
        +'<div class="meta">'+(p.online?'🟢':'')+' فصل'+(p.season||'—')+(u?'<br><span class="pmbadge">'+u+'</span>':'')+'</div></div>';}).join('')
      :'<div class="card">هنوز بازیکن دیگری نیست.</div>';}
  B.innerHTML=h;return;}
if(cur==='empire'){
  const total=S.tribes.length+S.conquered;
  const perFaction='';
  const strongest=S.tribes.length?[...S.tribes].sort((a,b)=>b.power-a.power)[0]:null;
  B.innerHTML='<div class="statgrid">'
    +'<div class="stat">🏰 فتوحات<b>'+S.conquered+' از '+total+'</b></div>'
    +'<div class="stat">⚔ قدرت ارتش<b>'+fmt(armyPower(S.troops))+'</b></div>'
    +'<div class="stat">👥 جمعیت ارتش<b>'+fmt(armyCount(S.troops))+'</b></div>'
    +'<div class="stat">☠ کشته‌ها<b>'+fmt(S.kills||0)+'</b></div>'
    +'<div class="stat">🚩 صف‌های لشکر<b>'+maxMarches(S)+'</b></div>'
    +'<div class="stat">🏗 ارتقای فعال<b>'+S.upgrades.length+'</b></div>'
    +'<div class="stat">🐉 قوی‌ترین باقی‌مانده<b>'+(strongest?strongest.name+' ⚔'+fmt(strongest.power):'—')+'</b></div></div>'
    +'<div class="bhead" style="margin:12px 0 2px">🗺 قلمروها</div>'+perFaction
    +'<div class="card">'+Object.keys(TROOPS).map(tid=>TROOPS[tid].icon+' '+TROOPS[tid].name+': <b>'+fmt(S.troops[tid]||0)+'</b>').join('<br>')+'</div>';}}
window.setBoardTab=async(k)=>{boardTab=k;if(k==='clans'){window.__clanBoardData=null;renderSheet();try{const data=await ONLINE.api.clans('main');window.__clanBoardData=Array.isArray(data.clans)?data.clans:[];window.__clanBoardData.sort((a,b)=>(Number(b.power)||0)-(Number(a.power)||0));}catch(e){window.__clanBoardData=[];toast('دریافت رتبه‌بندی سندیکاها ناموفق بود: '+e.message);}if(cur==='board'&&boardTab==='clans')renderSheet();}else renderSheet();};

window.openOwnProfile=()=>{profileTargetTribeId=null;profileTargetId=null;closeDrawer();openSheet('profile');};
window.openTargetProfile=id=>{const t=getTarget(id);if(!t)return;profileTargetTribeId=t.id;profileTargetId=t.playerId||null;openSheet('profile');};
function safeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

const RISE_SETTINGS_KEY='rise_settings_v1_'+String(ONLINE?.user?.id||ONLINE?.player?.id||'guest');
function readRiseSettings(){const defaults={sound:true,vibration:true,notifications:true,mapQuality:'high'};try{return {...defaults,...JSON.parse(localStorage.getItem(RISE_SETTINGS_KEY)||'{}')};}catch{return defaults;}}
// Device settings are applied to the renderer and interaction layer.
function applyRiseSettings(v){
  R._res=v.mapQuality==='low'?2:4;
  R._bakeTerrain();
  if(window.__RISE_MAP_RENDERER__)window.__RISE_MAP_RENDERER__.resolution=R._res;
}
if(readRiseSettings().mapQuality==='low')applyRiseSettings(readRiseSettings());
function renderSettings(){
 const B=$('sheetBody');if(!B)return;const v=readRiseSettings();
 const notif=typeof Notification==='undefined'?'اعلان سیستمی در این مرورگر پشتیبانی نمی‌شود':(Notification.permission==='granted'?'مجوز اعلان فعال است':Notification.permission==='denied'?'مجوز اعلان در مرورگر مسدود است':'برای اعلان بیرون از بازی، هنگام فعال‌سازی اجازه بده');
 B.innerHTML='<div class="card hero"><div class="bhead">⚙️ <b>تنظیمات بازی</b></div><div class="q">تنظیمات روی همین دستگاه ذخیره می‌شوند و بلافاصله اعمال می‌شوند.</div>'
 +[['sound','🔊 صدای رابط','صدای کوتاه هنگام لمس دکمه‌ها'],['vibration','📳 لرزش','بازخورد لمسی کوتاه روی دستگاه‌های پشتیبانی‌شده'],['notifications','🔔 اعلان حمله','اعلان حمله هنگام خارج بودن از بازی']].map(([k,l,d])=>'<label class="setting-row"><span><b>'+l+'</b><small>'+d+'</small></span><input type="checkbox" '+(v[k]?'checked':'')+' onchange="setRiseSetting(\''+k+'\',this.checked)"></label>').join('')
 +'<div class="q">کیفیت نقشه</div><div class="seg"><button class="'+(v.mapQuality==='low'?'on':'')+'" onclick="setRiseSetting(\'mapQuality\',\'low\')">سبک‌تر</button><button class="'+(v.mapQuality==='high'?'on':'')+'" onclick="setRiseSetting(\'mapQuality\',\'high\')">جزئیات بالا</button></div><div class="q">'+safeHtml(notif)+'</div><button class="btn sm ghost" onclick="resetRiseSettings()">بازگردانی تنظیمات اولیه</button></div>';
}
window.setRiseSetting=async(key,value)=>{
  if(!['sound','vibration','notifications','mapQuality'].includes(key))return;
  const v=readRiseSettings();v[key]=value;
  if(key==='notifications'&&value&&typeof Notification!=='undefined'&&Notification.permission==='default'){
    try{await Notification.requestPermission();}catch{}
  }
  localStorage.setItem(RISE_SETTINGS_KEY,JSON.stringify(v));applyRiseSettings(v);renderSettings();toast('تنظیمات ذخیره و اعمال شد');
};
window.resetRiseSettings=()=>{localStorage.removeItem(RISE_SETTINGS_KEY);const v=readRiseSettings();applyRiseSettings(v);renderSettings();toast('تنظیمات اولیه بازگردانی شد');};
let riseAudioContext=null,lastIncomingAlertCount=(S.incoming||[]).length;
document.addEventListener('click',event=>{
  const target=event.target?.closest?.('button,.map-action');if(!target)return;
  const settings=readRiseSettings();
  if(settings.vibration&&navigator.vibrate)try{navigator.vibrate(10);}catch{}
  if(settings.sound){
    try{
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(Audio){riseAudioContext=riseAudioContext||new Audio();if(riseAudioContext.state==='suspended')riseAudioContext.resume();
        const osc=riseAudioContext.createOscillator(),gain=riseAudioContext.createGain();
        osc.type='sine';osc.frequency.value=640;gain.gain.setValueAtTime(0.025,riseAudioContext.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001,riseAudioContext.currentTime+0.035);
        osc.connect(gain);gain.connect(riseAudioContext.destination);osc.start();osc.stop(riseAudioContext.currentTime+0.04);}
    }catch{}
  }
},true);
function notifyNewIncoming(count){
  if(count<=lastIncomingAlertCount)return;
  lastIncomingAlertCount=count;
  const v=readRiseSettings();
  if(!v.notifications||!document.hidden||typeof Notification==='undefined'||Notification.permission!=='granted')return;
  try{new Notification('هشدار حمله در RISE',{body:'یک لشکر به سمت قلعه شما در حرکت است.',tag:'rise-incoming'});}catch{}
}
let adminHubData=null,adminHubRequest=null;
function renderAdminHub(){
 const B=$('sheetBody');if(!B)return;
 if(adminHubData){renderAdminHubData(adminHubData);return;}
 if(adminHubRequest)return;
 B.innerHTML='<div class="card">در حال دریافت اطلاعات امن مدیریت…</div>';
 adminHubRequest=ONLINE.api.adminOverview().then(data=>{
   if(!data?.owner)throw new Error("این بخش فقط برای مالک بازی فعال است.");
   adminHubData=data;
   window.__RISE_ADMIN_DATA__=data;
   renderAdminHubData(data);
 }).catch(error=>{
   B.innerHTML='<div class="card danger">⛔ دریافت پنل مدیریت ناموفق بود: '+safeHtml(error.message||'دسترسی ندارید')+'</div><button class="btn sm ghost" onclick="adminRefresh()">تلاش دوباره</button>';
 }).finally(()=>{adminHubRequest=null;});
}
function renderAdminHubData(data){
 const B=$('sheetBody');if(!B)return;
 const players=data.players||[],audit=data.audit||[];
 const playerCards=players.map(p=>{
   const id=String(p.player_id||''),name=safeHtml(p.display_name||'فرمانروا'),res=p.resources||{};
   const banned=!!p.is_banned;
   return '<div class="admrow"><div class="trow"><b>'+name+'</b><span class="tpow">'+(banned?'⛔ مسدود':'فعال')+'</span></div>'
     +'<div class="q">شناسه: <code>'+safeHtml(id)+'</code> • تلگرام: '+safeHtml(p.telegram_id||'—')+' • سکه: '+fmt(Number(p.gold)||0)+'</div>'
     +'<div class="q">🌾 '+fmt(Number(res.food)||0)+' • 🪵 '+fmt(Number(res.wood)||0)+' • 🪨 '+fmt(Number(res.stone)||0)+' • ⛓ '+fmt(Number(res.iron)||0)+' • ⚔ '+fmt(Number(p.leaderboard?.power)||0)+'</div>'
     +'<div class="row"><input id="adm-amount-'+id+'" class="qin" type="number" min="1" max="1000000000" value="1000" aria-label="مقدار هدیه">'
     +'<select id="adm-resource-'+id+'" class="qin"><option value="gold">🪙 سکه</option><option value="food">🌾 غذا</option><option value="wood">🪵 چوب</option><option value="stone">🪨 سنگ</option><option value="iron">⛓ آهن</option></select>'
     +'<button class="btn sm gold" onclick="adminGrant(&quot;'+id+'&quot;)">هدیه</button>'
     +(banned?'<button class="btn sm" onclick="adminPlayerAction(&quot;unban_player&quot;,&quot;'+id+'&quot;)">رفع مسدودی</button>':'<button class="btn sm ghost" onclick="adminPlayerAction(&quot;ban_player&quot;,&quot;'+id+'&quot;)">مسدودسازی</button>')
     +'</div></div>';
 }).join('');
 const auditHtml=audit.map(x=>'<div class="logrow"><b>'+safeHtml(x.action)+'</b><span>'+safeHtml(x.display_name||x.details?.telegram_id||'—')+'</span><time>'+new Date(x.created_at).toLocaleString('fa-IR')+'</time></div>').join('')||'<div class="q">هنوز عملیاتی ثبت نشده است.</div>';
 const adminTools='<div class="card"><b>مدیریت دسترسی مدیرها</b><div class="row"><input id="adminTelegramId" class="qin" inputmode="numeric" placeholder="شناسه تلگرام مدیر"><button class="btn sm" onclick="adminManageAccess(&quot;add_admin&quot;)">افزودن مدیر</button><button class="btn sm ghost" onclick="adminManageAccess(&quot;remove_admin&quot;)">حذف مدیر</button></div><div class="q">تغییر مدیرها فقط در اختیار مالک بازی است.</div></div>';
 B.innerHTML='<div class="card hero"><div class="bhead">🛡 <b>مرکز مدیریت RISE</b></div><div class="q">اتصال زنده به سرور • '+players.length+' بازیکنِ اخیر (حداکثر ۱۰۰ مورد)</div><button class="btn sm ghost" onclick="adminRefresh()">↻ تازه‌سازی</button></div>'
   +adminTools+'<div class="card"><b>بازیکنان</b><input id="adminSearch" class="sinput" placeholder="جستجو با نام، شناسه بازیکن یا تلگرام" oninput="adminFilterPlayers()"><div id="adminPlayers">'+playerCards+'</div></div>'
   +'<div class="card"><b>گزارش عملیات مدیریتی</b>'+auditHtml+'</div>';
}
window.adminRefresh=()=>{adminHubData=null;renderAdminHub();};
window.adminFilterPlayers=()=>{
 const q=String($('adminSearch')?.value||'').trim().toLowerCase();
 document.querySelectorAll('#adminPlayers .admrow').forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(q));
};
window.adminGrant=async id=>{
 const amount=Number($('adm-amount-'+id)?.value),resource=$('adm-resource-'+id)?.value||'gold';
 if(!Number.isSafeInteger(amount)||amount<1||amount>1000000000)return toast('مقدار باید بین ۱ تا یک میلیارد باشد');
 if(!confirm('هدیه '+fmt(amount)+' واحد '+resource+' به این بازیکن ثبت شود؟'))return;
 try{await ONLINE.api.adminAction(resource==='gold'?'grant_gold':'grant_resource',{playerId:id,amount,resource});toast('هدیه با موفقیت در سرور ثبت شد');adminRefresh();}
 catch(e){toast('خطا: '+(e.message||'عملیات انجام نشد'));}
};
window.adminPlayerAction=async(action,id)=>{
 if(!confirm(action==='ban_player'?'این بازیکن مسدود شود؟':'مسدودیت این بازیکن برداشته شود؟'))return;
 try{await ONLINE.api.adminAction(action,{playerId:id});toast('وضعیت بازیکن به‌روزرسانی شد');adminRefresh();}
 catch(e){toast('خطا: '+(e.message||'عملیات انجام نشد'));}
};
window.adminManageAccess=async action=>{
 const telegramId=String($('adminTelegramId')?.value||'').trim();
 if(!/^\d{5,20}$/.test(telegramId))return toast('شناسه تلگرام معتبر وارد کن');
 if(!confirm(action==='add_admin'?'این شناسه مدیر شود؟':'دسترسی این مدیر حذف شود؟'))return;
 try{await ONLINE.api.adminAction(action,{telegramId});toast('دسترسی مدیر به‌روزرسانی شد');renderAdminHub();}
 catch(e){toast('خطا: '+(e.message||'عملیات انجام نشد'));}
};
function renderProfile(){
  const B=$('sheetBody');if(!B)return;
  const self=!profileTargetTribeId&&!profileTargetId;
  const t=profileTargetTribeId?getTarget(profileTargetTribeId):null;
  const p=self?playerById(S,'me'):(profileTargetId?playerById(S,profileTargetId):null);
  const prof=self?(S.profile||(S.profile={})):((p&&p.profile)||{});
  const name=self?(prof.name||p?.name||'فرمانروا'):(prof.name||p?.name||t?.name||'فرمانروای ناشناس');
  const avatarItem=avatarById(prof.avatarId||DEFAULT_AVATAR_ID),avatar=avatarItem.emoji,avatarMarkup=avatarItem.image?'<img src="'+avatarItem.image+'" alt="آواتار فرمانروا">':safeHtml(avatar),flag=prof.flag||'🏰',title=prof.title||'فرمانروای قلمرو';
  const ownedHeroes=self?(prof.unlockedHeroSkins||[]):(prof.unlockedHeroSkins||[]),ownedCastles=self?(prof.unlockedCastleSkins||[]):(prof.unlockedCastleSkins||[]);
  const castleSkin=castleSkinById(prof.castleSkinId);const frame=PROFILE_FRAMES.find(x=>x.id===prof.frameId);
  const pos=t?{x:t.x,y:t.y}:S.homePos;
  const rank=self?(rankBoard(S,'power').find(x=>x.me)?.rank||'—'):(t?([...S.tribes].sort((a,b)=>(b.power||0)-(a.power||0)).findIndex(x=>x.id===t.id)+1):'—');
  const power=self?armyPower(ownedArmy(S)):(t?.power||0);
  const kills=self?(S.kills||0):(t?.kills||0),wins=self?((S.stats&&S.stats.won)||0):(t?.wins||0);
  const conquered=self?(S.conquered||0):(t?.conquered||0);
  const achDone=self?Object.values(S.quests?.ach||{}).reduce((a,v)=>a+(v||0),0):0;
  const featured=self?ACH.filter(a=>(S.quests?.ach?.[a.id]||0)>=a.goals.length).slice(0,3):[];
  let h='<div class="profile-hero"><div class="profile-avatar '+(frame?'profile-frame-'+frame.id:'')+'">'+avatarMarkup+'</div><div><div class="pname">'+safeHtml(name)+'</div><div class="psub">'+safeHtml(title)+' • '+safeHtml(flag)+'</div><div class="psub">'+(self?'حساب من':'پروفایل فرمانروا')+'</div></div></div>';
  if(self){
    const streak=ONLINE?.streak||{};
    const currentStreak=Math.max(0,Number(streak.currentStreak)||0);
    const bestStreak=Math.max(currentStreak,Number(streak.bestStreak)||0);
    const nextMilestone=Number(streak.nextMilestone)||0;
    const streakRewards=Array.isArray(streak.rewards)?streak.rewards:[];
    h+='<div class="card"><div class="bhead"><b>🔥 استریک روزانه</b><span class="lvl">دائمی</span></div><div class="statgrid"><div class="stat">🔥 استریک فعلی<b>'+fmt(currentStreak)+' روز</b></div><div class="stat">🏆 بیشترین استریک<b>'+fmt(bestStreak)+' روز</b></div></div><div class="q">ورود روزانه به بازی، رکوردت را حفظ می‌کند. استریک با پایان فصل پاک نمی‌شود.</div>'+(nextMilestone?'<div class="q">🎯 هدف بعدی: '+fmt(nextMilestone)+' روز • '+fmt(Math.max(0,nextMilestone-bestStreak))+' روز تا رکورد بعدی</div>':'<div class="q">👑 تمام رکوردهای فعلی استریک تکمیل شده‌اند.</div>')+(streakRewards.some(x=>x.code==='castle-streak-365')?'<div class="q">🏰 قلعه افسانه‌ای یک‌سال استریک برای حسابت آزاد شده است.</div>':'<div class="q">🎁 جایزه ویژه: قلعه افسانه‌ای پس از ۳۶۵ روز استریک</div>')+'</div>';
  }
  h+='<div class="card castle-skin-preview '+(castleSkin?safeHtml(castleSkin.className):'')+'"><b>🏰 اسکین قلعه</b><div class="castle-skin-art">'+(castleSkin?safeHtml(castleSkin.emoji):'🏰')+'</div><div class="q">'+(castleSkin?safeHtml(castleSkin.name):'دژ پایه')+'</div></div>';
  h+='<div class="statgrid" style="margin-top:10px">'
    +'<div class="stat">🏆 رتبه قدرت<b>#'+rank+'</b></div>'
    +'<div class="stat">⚔ قدرت ارتش<b>'+fmt(power)+'</b></div>'
    +'<div class="stat">☠ کشتار<b>'+fmt(kills)+'</b></div>'
    +'<div class="stat">🏅 پیروزی<b>'+fmt(wins)+'</b></div>'
    +'<div class="stat">🏰 فتوحات<b>'+fmt(conquered)+'</b></div>'
    +'<div class="stat">🎖 دستاوردها<b>'+achDone+'</b></div></div>';
  h+='<div class="card"><div class="bhead"><b>🗺️ موقعیت قلمرو</b><span class="lvl">'+(t?'قلعه هدف':'قلعه اصلی')+'</span></div>'
    +'<div class="q">📍 مختصات: X '+Math.round(pos?.x||0)+' ، Y '+Math.round(pos?.y||0)+'</div>'
    +(t?'<div class="q">🏰 '+safeHtml(t.name)+' • سطح '+(t.level||1)+' • '+safeHtml(t.factionName||'قلمرو مستقل')+'</div>':'<div class="q">🏰 قلعه اصلی شما در نقشه جهان</div>')
    +(t?'<button class="btn sm" onclick="jumpTo(\''+t.id+'\')">📍 نمایش روی نقشه</button>':'<button class="btn sm" onclick="goHome()">📍 رفتن به قلعه من</button>')+'</div>';
  if(self){
    h+='<div class="card"><div class="bhead"><b>✏️ ویرایش پروفایل</b></div>'
      +'<label class="q">نام فرمانروا</label><input class="profile-input" id="profileName" maxlength="24" value="'+safeHtml(name)+'" placeholder="نام فرمانروا">'
      +'<label class="q">شخصیت پروفایل — فقط ۴ شخصیت پایه</label><div class="cosmetic-grid">'+BASE_AVATARS.map(a=>'<button type="button" class="cosmetic-choice portrait-choice '+(a.id===(prof.avatarId||DEFAULT_AVATAR_ID)?'selected':'')+'" onclick="chooseAvatar(\''+a.id+'\')"><img src="'+a.image+'" alt="'+a.name+'"><small>'+a.name+'</small></button>').join('')+'</div>'
      +'<label class="q">اسکین‌های شخصیتِ جایزه‌ای</label><div class="cosmetic-grid">'+HERO_SKINS.filter(a=>ownedHeroes.includes(a.id)).map(a=>'<button type="button" class="cosmetic-choice '+(a.id===prof.avatarId?'selected':'')+'" onclick="chooseAvatar(\''+a.id+'\')"><span>'+a.emoji+'</span><small>'+a.name+'</small></button>').join('')+(ownedHeroes.length?'':'<div class="q">هنوز اسکین ویژه‌ای دریافت نکرده‌ای. اسکین قهرمان هر فصل به نفر اول تعلق می‌گیرد.</div>')+'</div>'
      +'<label class="q">اسکین قلعه‌های جایزه‌ای</label><div class="cosmetic-grid">'+CASTLE_SKINS.filter(a=>ownedCastles.includes(a.id)).map(a=>'<button type="button" class="cosmetic-choice '+(a.id===prof.castleSkinId?'selected':'')+'" onclick="chooseCastleSkin(\''+a.id+'\')"><span>'+a.emoji+'</span><small>'+a.name+'</small></button>').join('')+(ownedCastles.length?'':'<div class="q">اسکین قلعه ویژه پس از قهرمانی فصل آزاد می‌شود.</div>')+'</div>'
      +'<label class="q">قاب پروفایل (خرید با سکه)</label><div class="cosmetic-grid">'+PROFILE_FRAMES.map(f=>'<button type="button" class="cosmetic-choice '+(f.id===prof.frameId?'selected':'')+'" onclick="buyProfileFrame(\''+f.id+'\')"><span>'+f.emoji+'</span><small>'+f.name+' • '+f.cost+'🪙</small></button>').join('')+'</div>'
      +'<label class="q">پرچم یا نشان</label><input class="profile-input" id="profileFlag" maxlength="12" value="'+safeHtml(flag)+'" placeholder="🏰">'
      +'<label class="q">عنوان افتخاری</label><input class="profile-input" id="profileTitle" maxlength="32" value="'+safeHtml(title)+'" placeholder="فرمانروای قلمرو">'
      +'<label class="q">معرفی کوتاه</label><textarea class="profile-input" id="profileBio" maxlength="160" rows="3" placeholder="درباره قلمرو و سبک بازی خودت">'+safeHtml(prof.bio||'')+'</textarea>'
      +'<button class="btn wide" onclick="saveProfile()">💾 ذخیره پروفایل</button></div>';
    if(featured.length)h+='<div class="card"><b>🏅 افتخارات برجسته</b>'+featured.map(a=>'<div class="q">'+a.ic+' '+a.name+'</div>').join('')+'</div>';
    h+='<div class="card"><div class="bhead"><b>🏁 کارنامه فصل‌ها</b><span class="lvl">۴۵ روزه</span></div><div class="statgrid"><div class="stat">🏆 قهرمانی<b>'+(S.stats?.seasonWins||0)+'</b></div><div class="stat">🌟 تاپ ۱۰<b>'+(S.stats?.seasonTop10||0)+'</b></div><div class="stat">📅 حضور<b>'+(S.stats?.seasonParticipations||0)+'</b></div></div>'+(S.pastSeasons?.length?S.pastSeasons.map(x=>'<div class="q">فصل '+x.season+' • '+(x.rank?'رتبه #'+x.rank+' از '+x.total:'بدون رتبه')+' • '+safeHtml(x.label)+'</div>').join(''):'<div class="q">هنوز فصلی به پایان نرسیده است.</div>')+(S.accountAchievements?.length?'<div class="q"><b>🏅 افتخارات دائمی</b></div>'+S.accountAchievements.map(a=>'<div class="q">🏆 '+safeHtml(a.title)+' • فصل '+a.season+' • رتبه #'+a.rank+'</div>').join(''):'')+'</div>';
    h+='<button class="btn wide ghost" onclick="qTab=\'ach\';openSheet(\'quests\')">🏅 مشاهده همه دستاوردها</button>';
  }else{
    h+='<div class="card"><b>📜 معرفی</b><div class="q">'+safeHtml(prof.bio||(p?'این بازیکن هنوز توضیحی برای پروفایلش ثبت نکرده.':'این قلعه متعلق به یکی از فرمانروایان NPC جهان بازی است.'))+'</div></div>';
    if(!p)h+='<div class="q">توجه: این قلعه در نسخه فعلی NPC است؛ پروفایل بازیکن واقعی فقط برای قلعه‌های متصل به حساب بازیکن نمایش داده می‌شود.</div>';
  }
  B.innerHTML=h;
}
window.chooseAvatar=async id=>{const p=S.profile||{};if(!BASE_AVATARS.some(a=>a.id===id)&&!(p.unlockedHeroSkins||[]).includes(id))return toast('این اسکین هنوز آزاد نشده است');p.avatarId=id;S.profile=p;save(S);if(ONLINE?.api)await syncOnlineProgress();renderSheet();updateDrawerUser();};
window.buyProfileFrame=async id=>{const f=PROFILE_FRAMES.find(x=>x.id===id);if(!f)return;const p=S.profile||(S.profile={});p.unlockedFrames=Array.isArray(p.unlockedFrames)?p.unlockedFrames:[];if(!p.unlockedFrames.includes(id)){const balance=await spendOnlineGold(f.cost,'profile_frame');if(balance===null)return;S.resources.gold=balance;p.unlockedFrames.push(id);}p.frameId=id;save(S);if(ONLINE?.api)await syncOnlineProgress();updTop();renderSheet();toast('قاب پروفایل فعال شد');};
window.chooseCastleSkin=async id=>{const p=S.profile||{};if(!(p.unlockedCastleSkins||[]).includes(id))return toast('این اسکین قلعه هنوز آزاد نشده است');try{if(ONLINE?.api?.setCastleSkin)await ONLINE.api.setCastleSkin(id);}catch(error){return toast('ثبت اسکین روی سرور ناموفق بود: '+(error?.message||'خطا'));}p.castleSkinId=id;S.profile=p;save(S);R.setState(S);renderSheet();toast('اسکین قلعه فعال شد');};
window.saveProfile=async()=>{
  const name=$('profileName')?.value.trim()||'';
  if(name.length<3)return toast('نام فرمانروا حداقل ۳ نویسه باشد');
  const me=playerById(S,'me');
  const old=S.profile||{};S.profile={...old,name,avatarId:old.avatarId||DEFAULT_AVATAR_ID,flag:$('profileFlag')?.value.trim()||'🏰',
    title:$('profileTitle')?.value.trim()||'فرمانروا',bio:$('profileBio')?.value.trim()||'',unlockedHeroSkins:old.unlockedHeroSkins||[],unlockedCastleSkins:old.unlockedCastleSkins||[]};
  if(me){me.name=name;me.profile={...S.profile};}
  save(S);if(ONLINE?.api)await syncOnlineProgress();updateDrawerUser();renderSheet();toast('پروفایل ذخیره شد');
};
function updateDrawerUser(){
  const p=S.profile||{},n=$('drawerName'),a=$('drawerAvatar');
  if(n)n.textContent=p.name||playerById(S,'me')?.name||'فرمانروا';
  if(a){const av=avatarById(p.avatarId||DEFAULT_AVATAR_ID);a.innerHTML=av.image?'<img src="'+av.image+'" alt="آواتار">':av.emoji;}
}
window.goHome=()=>{$('sheet').hidden=true;setViewUI('world');R.setView('world');R.centerOn(S.homePos.x,S.homePos.y);};
window.setAtkSort=(k)=>{atkSort=k;renderSheet();};
window.setAtkSort2=(k)=>{atkSort=k;renderSheet();};
window.doSearch=(q)=>{searchQ=q;renderSheet();};
window.setMsgsTab=k=>{msgsTab=k;renderSheet();};
window.openThread=id=>{msgsPeer=id;msgsTab='thread';markRead(S,id);renderSheet();};
window.sendPrivateCompose=async()=>{
  const peerId=$('privatePeerSelect')?.value||'';
  const input=$('privateComposeInput');
  const message=(input?.value||'').trim();
  if(!peerId)return toast('اول بازیکن مقصد را انتخاب کن');
  if(!message)return toast('متن پیام را بنویس');
  if(message.length>500)return toast('حداکثر طول پیام ۵۰۰ نویسه است');
  try{
    await ONLINE.api.sendChat({peerId,message});
    msgsPeer=peerId;msgsTab='thread';renderSheet();
    toast('پیام خصوصی ارسال شد');
  }catch(e){toast('ارسال ناموفق: '+e.message);}
};
window.__refreshMsgs=()=>{if(cur==='msgs'&&!$('sheet').hidden)renderSheet();};
window.sendChat=async()=>{const inp=$('chatIn');const txt=(inp&&inp.value||'').trim();if(!txt)return;if(ONLINE){if(!msgsPeer)return;try{await ONLINE.api.sendChat({peerId:msgsPeer,message:txt});if(inp)inp.value='';pollOnlineSocialChats();}catch(e){toast('ارسال ناموفق: '+e.message);}return;}
  const p=playerById(S,msgsPeer);if(!p)return;
  if(p.blocked)return toast('⛔ این بازیکن بن است');
  if(S.adminState&&S.adminState.chatBanSelf)return toast('🔇 چت تو مسدود است');
  pushMsg(S,msgsPeer,'شما','#ffd166',txt.replace(/</g,'&lt;'),true);save(S);renderSheet();
  if(!ONLINE)ambientReply(S,msgsPeer);};
window.closeThread=()=>{msgsPeer=null;msgsTab='inbox';renderSheet();};
// ---------- پنل مدیریت ----------
function adminGuard(){const key=localStorage.getItem(ADMIN_KEY);if(key==='ok')return true;
  const v=prompt('رمز پنل مدیریت:');if(v==='admin123'){localStorage.setItem(ADMIN_KEY,'ok');return true;}
  toast('رمز نادرست است');return false;}
async function renderOnlineThread(pid){
  const input=$('chatIn'),draft=input?.value||'',caret=input?.selectionStart??draft.length,wasFocused=input===document.activeElement;const B=$('sheetBody'),p=playerById(S,pid);if(!p){B.innerHTML='<div class="card">بازیکن پیدا نشد.</div>';return;}
  B.innerHTML='<div class="card">در حال دریافت پیام‌ها…</div>';
  try{const result=await waitOnlineSocial(ONLINE.api.chatHistory({peerId:pid})),messages=result.messages||[];
    B.innerHTML='<button class="btn sm ghost" onclick="closeThread()">‹ بازگشت به چت‌ها</button><div class="q">🔐 اطلاعیه: پیام‌های خصوصی و سندیکایی فقط در حافظه موقت همین فصل نگهداری می‌شوند و حداکثر پس از ۴۸ ساعت خودکار حذف می‌شوند؛ متن پیام‌ها در دیتابیس بازی ذخیره نمی‌شود.</div><div class="card" style="padding:8px 12px"><b>'+escSocial(p.name)+'</b></div><div class="chatwrap"><div class="chatlog">'+(messages.length?messages.map(m=>'<div class="msg'+(m.senderId===ONLINE.player.id?' me':'')+'">'+(m.senderId===ONLINE.player.id?'':'<div class="who">'+escSocial(m.senderName)+'</div>')+escSocial(m.body)+'<div class="who time">'+new Date(m.created_at).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'})+'</div></div>').join(''):'<div class="card">شروع گفتگو با '+escSocial(p.name)+'</div>')+'</div><div class="chatbar"><input id="chatIn" maxlength="500" placeholder="پیام خصوصی…"><button class="btn" onclick="sendChat()">ارسال</button></div></div>';
    const cl=B.querySelector('.chatlog');if(cl)cl.scrollTop=cl.scrollHeight;const ci=$('chatIn');if(ci){ci.value=draft;ci.onkeydown=e=>{if(e.key==='Enter')window.sendChat();};if(wasFocused){ci.focus();ci.setSelectionRange(caret,caret);}}
  }catch(e){B.innerHTML='<div class="card">خطا در دریافت پیام‌ها: '+escSocial(e.message)+'</div>';}
}
// Poll فقط محتوای لیست پیام‌ها را تازه می‌کند؛ هرگز صفحه یا کادر تایپ را از نو نمی‌سازد.
async function pollOnlineSocialChats(){
  if(!ONLINE||$('sheet').hidden||window.__riseSocialPollBusy)return;
  const mode=cur,peer=msgsPeer;
  if(mode!=='clanchat'&&!(mode==='msgs'&&msgsTab==='thread'&&peer))return;
  window.__riseSocialPollBusy=true;
  try{
    let result;
    if(mode==='clanchat'){
      const clanId=window.__onlineClanData?.myClanId;
      if(!clanId)return;
      result=await waitOnlineSocial(ONLINE.api.chatHistory({clanId}));
    }else{
      result=await waitOnlineSocial(ONLINE.api.chatHistory({peerId:peer}));
    }
    if(mode!==cur||$('sheet').hidden||(mode==='msgs'&&peer!==msgsPeer))return;
    const log=$('sheetBody')?.querySelector('.chatlog');
    if(!log)return;
    const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<70;
    log.innerHTML=onlineMessagesHtml(result.messages||[]);
    if(nearBottom)log.scrollTop=log.scrollHeight;
  }catch(error){console.warn('online_social_chat_poll_failed',error?.message||error);}
  finally{window.__riseSocialPollBusy=false;}
}
function renderThread(pid){
  if(ONLINE){renderOnlineThread(pid);return;}
  const B=$('sheetBody'),p=playerById(S,pid);
  if(!p){closeThread();return;}
  const L=threadOf(S,pid);
  let h='<div class="seg">'+[['inbox','چت‌ها'],['sys','سیستم']].map(([k,l])=>'<button class="'+(k==='thread'?'on':'')+'" onclick="setMsgsTab(\''+k+'\')">'+l+'</button>').join('')+'</div>';
  h+='<div class="card" style="padding:8px 12px"><div class="trow"><span class="fdot" style="background:'+p.color+'"></span><b>'+p.name+'</b>'
    +(p.blocked?' <span class="chip">⛔ بن</span>':'')+(p.chatBanned?' <span class="chip">🔇 چتش مسدود</span>':'')
    +'<span class="tpow">'+(p.online?'🟢 آنلاین':' offline')+'</span></div></div>';
  h+='<div class="chatwrap"><div class="chatlog">'
    +(L.length?L.map(m=>'<div class="msg'+(m.me?' me':'')+'">'+(m.me?'':'<div class="who">'+m.from+'</div>')+m.text+'<div class="who time">'+new Date(m.t).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'})+'</div></div>').join('')
      :'<div class="card">شروع گفتگو با '+p.name+'…</div>')
    +'</div>'
    +(p.blocked?'<div class="q" style="justify-content:center">⛔ گفتگو با این بازیکن ممکن نیست</div>'
      :'<div class="chatbar"><input id="chatIn" maxlength="200" placeholder="پیام شخصی…"><button class="btn" onclick="sendChat()">ارسال</button></div>')
    +'</div>';
  B.innerHTML=h;
  const cl=B.querySelector('.chatlog');if(cl)cl.scrollTop=cl.scrollHeight;
  const ci=$('chatIn');if(ci){ci.onkeydown=e=>{if(e.key==='Enter')window.sendChat();};ci.focus();}}
function renderAdmin(){
  const B=$('sheetBody');msgsTab='manage';
  let h='<div class="seg">'+[['inbox','چت‌ها'],['sys','سیستم']].map(([k,l])=>'<button class="'+(k==='manage'?'on':'')+'" onclick="setMsgsTab(\''+k+'\')">'+l+'</button>').join('')+'</div>';
  h+='<div class="card hero"><div class="bhead">📢 <b>پیام همگانی</b></div>'
    +'<textarea id="admSys" class="sinput" rows="2" placeholder="متن اطلاعیه به همه‌ی بازیکنان…"></textarea>'
    +'<div class="row"><button class="btn" onclick="admBroadcast()">📢 ارسال به همه</button></div></div>';
  h+='<div class="card hero"><div class="bhead">🏁 <b>فصل‌ها</b><span class="lvl">فصل فعلی: '+S.mySeason+'</span></div>'
    +'<div class="q">فصل‌های موجود: '+S.seasonsList.map(se=>'<span class="chip">'+se.id+'. '+se.name+'</span>').join(' ')+'</div>'
    +'<div class="row"><input id="admSeasonName" class="qin" style="width:150px" placeholder="نام فصل جدید"><button class="btn sm" onclick="admNewSeason()">＋ ایجاد فصل</button></div>'
    +'<div class="q">بازیکنان فعلی در فصل خود می‌مانند مگر خودشان خارج یا اخراج شوند. فصل جدید برای بازیکنان تازه‌ساخت است.</div></div>';
  h+='<div class="q"><b>👥 بازیکنان ('+S.players.length+')</b></div>';
  h+=S.players.map(p=>{
    const u=unreadFor(S,p.id);
    return '<div class="admrow"><div class="trow"><span class="fdot" style="background:'+p.color+'"></span><b>'+p.name+(p.me?' (تو)':'')+'</b>'
      +(p.blocked?'<span class="chip">⛔ بن</span>':'')+(p.chatBanned?'<span class="chip">🔇 چت مسدود</span>':'')
      +(p.me?'':'<span class="tpow">فصل'+(p.season||'—')+'</span>')+'</div>'
      +'<div class="row">'
      +(p.me?'<span class="q" style="margin:0">مدیریت خودت: هدیه منابع به حساب خودت</span>'
        :'<button class="btn sm ghost" onclick="openThread(\''+p.id+'\')">💬 پیام</button>'
        +(p.blocked?'<button class="btn sm" onclick="admUnban(\''+p.id+'\')">✅ رفع بن</button>':'<button class="btn sm ghost" onclick="admBan(\''+p.id+'\')">⛔ بن</button>')
        +(p.chatBanned?'<button class="btn sm" onclick="admUnbanChat(\''+p.id+'\')">💬 بازکردن چت</button>':'<button class="btn sm ghost" onclick="admBanChat(\''+p.id+'\')">🔇 انسداد چت</button>')
        +(p.season?'<button class="btn sm ghost" onclick="admKick(\''+p.id+'\')">🚫 اخراج از فصل</button>':''))
      +'</div>'
      +'<div class="row"><input id="gift-'+p.id+'" class="qin" placeholder="مقدار" value="1000000">'
      +'<select id="giftk-'+p.id+'" class="qin"><option value="gold">🪙 سکه</option><option value="food">🌾 غذا</option><option value="wood">🪵 چوب</option><option value="stone">🪨 سنگ</option><option value="iron">⛓️ آهن</option></select>'
      +'<button class="btn sm gold" onclick="admGift(\''+p.id+'\')">🎁 هدیه</button></div></div>';}).join('');
  B.innerHTML=h;}
window.admBroadcast=()=>{const t=$('admSys')?.value.trim();if(!t)return toast('متن را بنویس');
  addSys(S,'📢 '+t);save(S);updBadges();toast('📢 اطلاعیه برای همه ارسال شد');renderAdmin();};
window.admNewSeason=()=>{const n=$('admSeasonName')?.value.trim();const id=createSeason(S,n);save(S);
  toast('🏁 فصل «'+(n||('فصل '+id))+'» ساخته شد — برای ورود بازیکنان جدید آماده است');renderAdmin();};
window.admBan=id=>{if(!adminGuard())return;banPlayer(S,id);save(S);renderAdmin();};
window.admUnban=id=>{unbanPlayer(S,id);save(S);renderAdmin();};
window.admBanChat=id=>{if(!adminGuard())return;banChat(S,id);save(S);renderAdmin();};
window.admUnbanChat=id=>{unbanChat(S,id);save(S);renderAdmin();};
window.admKick=id=>{if(!adminGuard())return;kickFromSeason(S,id);save(S);renderAdmin();};
window.admGift=(id)=>{const k=$('giftk-'+id)?.value,v=parseInt($('gift-'+id)?.value||0);
  if(!v||v<=0)return toast('مقدار نامعتبر');gift(S,id,{[k]:v});save(S);updTop();toast('🎁 هدیه ثبت شد');renderAdmin();};
window.leaveSeason=()=>{if(!confirm('از فصل فعلی خارج شوی؟ برای برگشتن باید مدیر اجازه دهد.'))return;
  addSys(S,'🏳️ از فصل خارج شدی');S.mySeason=null;save(S);toast('از فصل خارج شدی');};
window.jumpTo=(id)=>{const t=getTarget(id);if(!t)return;
  $('sheet').hidden=true;setViewUI('world');
  R.setView('world');R.centerOn(t.x,t.y);R.zoom=Math.max(R.zoom,1);
  toast('📍 '+t.name+' • Lv'+t.level+' • ⚔'+fmt(t.power));};
function updateDetailTotals(){const el=$('selTotals');if(!el)return;
  const isSetup=cur==='campSetup',isBoss=!isSetup&&detailId==='boss',t=isSetup?null:(isBoss?BOSS_T:getTarget(detailId));
  if(!isSetup&&!t)return;
  const army={};let cnt=0;for(const tid in selTroops){const n=selTroops[tid]||0;if(n>0&&tid!=='spy'){army[tid]=n;cnt+=n;}}
  const siteTarget=!!(t&&t.kind),cmd=!siteTarget&&selCmd&&freeCmds(S).includes(selCmd)?selCmd:null,fx=cmdFx(S,cmd),cap=armyCap(S,expeditionCap(S),cmd),en='⚡ '+energyCost(S,cmd)+' از '+S.energy.v+' انرژی';
  if(!cnt){el.innerHTML='<div class="q">سربازی انتخاب نشده — از ردیف‌های بالا تعداد را وارد کن • '+en+'</div>';return;}
  const head=(txt,col)=>'<div class="trow"><b>👥 '+fmt(cnt)+'/'+fmt(cap)+'</b><span class="tpow" style="color:'+col+'">'+txt+'</span></div>';
  if(isSetup){el.innerHTML=head('⚔ '+fmt(armyPower(army)),cnt>cap?'var(--red)':'var(--green)')+'<div class="q">'+(cmd?CMD[cmd].icon+' '+CMD[cmd].name:'⚠️ فرمانده انتخاب نشده (برای کمپ لازم است)')+' • زمان و استقرار توسط سرور ثبت می‌شود.</div>';return;}
  if(isBoss){
    el.innerHTML=head('⚔ قدرت اعزامی '+fmt(armyPower(army)),cnt>cap?'var(--red)':'var(--green)')
     +'<div class="q">🚢 ناوگان دزدان نیروی نامحدود دارد؛ امتیاز، تلفات و نتیجه پس از رسیدن لشکر فقط در سرور محاسبه می‌شود. • '+en+'</div>';return;}
  const it=intelOf(t);
  if(!it){el.innerHTML=head('⚔ '+fmt(armyPower(army))+' خام',cnt>cap?'var(--red)':'var(--dim)')+'<div class="q">🕵️ بدون جاسوسی پیش‌بینی دقیق نداری؛ دشمن ≈'+fmt(estPower(t))+' • '+en+'</div>';return;}
  const r=battle(army,{army:t.garrison||{},power:t.power},t.wall||0,15,battleMods(fx)),ok=r.win&&cnt<=cap;
  el.innerHTML=head('⚔'+fmt(r.atk)+' در برابر '+fmt(r.def)+' '+(cnt>cap?'⚠️ بیش از ظرفیت':ok?'✅ شانس پیروزی':'⚠️ کافی نیست'),ok?'var(--green)':'var(--red)')
   +'<div class="q">🎯 ضریب تقابل: شما ×'+r.atkMul.toFixed(2)+' • دشمن ×'+r.defMul.toFixed(2)+' • 📉 تلفات تخمینی: '+Math.round(r.aLoss*100)+'٪ • '+en+'</div>';}
function openSheet(k){cur=k;if(k==='mapmenu')mapMenuTarget=mapMenuTarget;msgsPeer=msgsPeer;$('sheet').hidden=false;
  $('sheetTitle').textContent={build:'🏗️ ساخت و ارتقا',train:'⚔️ سربازخانه',attack:'🚩 لشکرکشی',detail:'🎯 جزئیات هدف',search:'🔍 جستجو در نقشه',reports:'📜 گزارش‌ها',empire:'👑 امپراتوری',board:'🏆 لیدربرد',hospital:'🏥 بیمارستان',quests:'🎯 ماموریت‌ها و دستاوردها',cmd:'🎖 فرماندهان ارشد',boss:'🚢 دزدان دریایی',campSetup:'استقرار نیروها',mapcell:'انتخاب نقطه',msgs:'✉️ پیام‌ها',mapmenu:'🎯 انتخاب عملیات',clan:'سندیکا',clanchat:'گفتگوی سندیکا',shop:'فروشگاه',profile:'👤 پروفایل فرمانروا',settings:'⚙️ تنظیمات بازی',admin:'🛡 پنل مدیریت',help:'📖 راهنمای بازی'}[k]||'';
  renderSheet();}
function closeDrawer(){const d=$('sideDrawer');if(d)d.hidden=true;}
function openDrawer(){const d=$('sideDrawer');if(d)d.hidden=false;}
function setDock(){
  const world=R.view==='world';
  const items=world?[
    ['attack','march','لشکرها'],['search','search','جستجو'],['board','trophy','رتبه‌ها'],['clan','clan','سندیکا'],['msgs','messages','پیام‌ها']
  ]:[
    ['build','buildings','ساخت'],['train','barracks','سربازخانه'],['hospital','hospital','بیمارستان'],['attack','march','لشکر'],['cmd','commander','فرمانده']
  ];
  $('dock').innerHTML=items.map(([act,ic,label])=>'<button data-act="'+act+'" title="'+label+'"><img src="assets/ui/'+ic+'.svg" alt=""/><small>'+label+'</small>'+(['attack','train','msgs','quests'].includes(act)?'<i class="badge" hidden></i>':'')+'</button>').join('');
  $('dock').querySelectorAll('button').forEach(b=>b.onclick=()=>{
    const a=b.dataset.act;if(a==='attack')detailCamp=null;
    openSheet(a);
  });
}
setDock();updateDrawerUser();
attachClassicNavigation({
  menuToggle:$('menuToggle'),
  drawerClose:$('drawerClose'),
  drawerScrim:$('drawerScrim'),
  drawerPanel:$('drawerPanel'),
  openDrawer,
  closeDrawer,
  openSheet,
  openOwnProfile:()=>window.openOwnProfile(),
  openAdmin:()=>window.__admin?.open?.(),
  setQuestTab:()=>{qTab='ach';}
});
$('sheetClose').onclick=()=>$('sheet').hidden=true;
$('btnSearch').onclick=()=>openSheet('search');
$('btnHome2').onclick=()=>{setViewUI('world');R.setView('world');R.centerOn(S.homePos.x,S.homePos.y);};
$('zin').onclick=()=>R.zoomBy(1.3);
$('zout').onclick=()=>R.zoomBy(0.77);
R.onTap=(hit)=>{
  if(hit.kind==='empty'){mapCellDraft={x:hit.wx,y:hit.wy,cell:hit.cell};openSheet('mapcell');return;}
  if(hit.kind==='boss'){openSheet('boss');return;}
  if(hit.kind==='camp'){useCamp(hit.camp.id);return;}
  if(hit.kind==='minimap'){R.centerOn(hit.wx,hit.wy);R.hl=null;return;}
  if(hit.kind==='onlinePlayer'){window.mapMenu(hit.player.id);return;}
  if(hit.kind==='tribe'){window.mapMenu(hit.tribe.id);}
  if(hit.kind==='site'){openDetail(hit.site.id);}
  if(hit.kind==='building'){const t=hit.b.type;openSheet(t==='barracks'?'train':t==='hospital'?'hospital':t==='muster'?'attack':'build');}
  if(hit.kind==='home'){setViewUI('castle');}};
$('btnView').onclick=()=>window.toggleView();

// فهرست قلعه‌های بازیکنان واقعی هر ۱۵ ثانیه از سرور تازه می‌شود.
function onlineOwnedArmy(){
  const total=ownedArmy(S);
  for(const m of S.marches||[])if(m.serverManaged&&!m.incoming)for(const [tid,n] of Object.entries(m.army||{}))total[tid]=Math.max(0,(total[tid]||0)-n);
  return total;
}
function onlineLeaderboardPayload(){
  const keep=S.buildings.find(b=>b.type==='keep')?.level||1;
  return{troops:onlineOwnedArmy(),kills:Number(S.kills)||0,level:keep,commanders:S.cmd||{}};
}
let onlineStateVersion=Number(serverState?.stateVersion)||0;
let onlineSyncedResources=onlineStateVersion>0?{...(serverState.resources||{})}:null;
let onlineStateSyncBlocked=false,onlineStateSyncPromise=null;
async function syncOnlineProgress(){
  if(!ONLINE?.api||onlineStateSyncBlocked)return null;
  if(onlineStateSyncPromise)return onlineStateSyncPromise;
  onlineStateSyncPromise=(async()=>{
    if(!onlineStateVersion){
      if(!hasPlayerProgress(S))return null;
      const imported=await ONLINE.api.importLegacyState(onlineLegacyStatePayload(S));
      if(!imported?.state)throw new Error('initial_state_import_failed');
      serverState=imported.state;onlineStateVersion=Number(imported.stateVersion)||Number(imported.state.stateVersion)||0;
      if(!onlineStateVersion){window.__RISE_PENDING_SAVE_WARNING__=true;return null;}
      onlineSyncedResources={...(serverState.resources||{})};
      S=hydrateOnlinePlayerState(S,serverState);window.__S=S;R.setState(S);save(S);
    }
    const state={
      buildings:S.buildings,upgrades:S.upgrades,training:S.training,camps:S.camps,
      homePos:S.homePos,profile:S.profile,stats:S.stats,quests:S.quests,
      conquered:S.conquered,factionKills:S.factionKills
    };
    const resourceDelta={};
    for(const key of ['food','wood','stone','iron']){
      const baseline=Number(onlineSyncedResources?.[key]??S.resources[key]??0);
      resourceDelta[key]=(Number(S.resources[key])||0)-baseline;
    }
    const saved=await ONLINE.api.syncPlayerState(state,onlineStateVersion,resourceDelta);
    onlineStateVersion=Number(saved.stateVersion)||onlineStateVersion+1;
    if(saved.state&&Number(saved.state.stateVersion)>0){
      serverState=saved.state;
      S=hydrateOnlinePlayerState(S,saved.state);window.__S=S;R.setState(S);save(S);
    }
    if(saved.resources&&typeof saved.resources==='object'){
      for(const key of ['food','wood','stone','iron'])S.resources[key]=Number(saved.resources[key])||0;
      onlineSyncedResources={...saved.resources};save(S);
    }
    updTop();
    return await ONLINE.api.syncLeaderboard({...onlineLeaderboardPayload(),hospital:{wounded:S.wounded||{},healing:S.healing||[]}});
  })().catch(error=>{
    if(error?.payload?.error==='state_version_conflict'){
      onlineStateSyncBlocked=true;
      console.warn('online_state_sync_conflict: refresh the game to load the newest server state');
      toast('⚠️ اطلاعات بازی هم‌زمان در سرور تغییر کرده؛ برای جلوگیری از بازنویسی، بازی را یک‌بار ببند و دوباره باز کن.');
    }else console.warn('online_state_sync_failed',error?.message||error);
    return null;
  }).finally(()=>{onlineStateSyncPromise=null;});
  return onlineStateSyncPromise;
}
async function syncHospitalOnline(){
  return syncOnlineProgress();
}
setInterval(()=>{if(ONLINE?.api)syncOnlineProgress();},30000);
function reconcileOnlineArmy(serverTroops){
  if(!serverTroops||typeof serverTroops!=='object')return;
  const local=onlineOwnedArmy(),ids=new Set([...Object.keys(local),...Object.keys(serverTroops)]);
  for(const tid of ids){
    const delta=(Number(serverTroops[tid])||0)-(Number(local[tid])||0);
    if(delta>0)S.troops[tid]=(S.troops[tid]||0)+delta;
    else if(delta<0){
      const take=Math.min(-delta,S.troops[tid]||0);
      S.troops[tid]=(S.troops[tid]||0)-take;
    }
  }
  save(S);
}
async function claimServerLoot(){
  try{
    // The server atomically marks every eligible report as claimed; local storage is display-only.
    const result=await ONLINE.api.claimBattleLoot();
    const loot=result.loot&&typeof result.loot==='object'?result.loot:{};
    const total={};let got=0;
    for(const k of ['food','wood','stone','iron']){
      const n=Math.max(0,Math.floor(Number(loot[k])||0));
      if(n){S.resources[k]=(Number(S.resources[k])||0)+n;total[k]=n;got+=n;}
    }
    const ids=Array.isArray(result.claimedReportIds)?result.claimedReportIds:[];
    if(ids.length){
      S.claimedReports=Array.isArray(S.claimedReports)?S.claimedReports:[];
      S.claimedReports=[...new Set([...S.claimedReports,...ids])].slice(-500);
    }
    if(got){
      const txt=Object.entries(total).map(([k,n])=>fmt(n)+ICO[k]).join(' ');
      addLog(S,'win','🎁 غنیمت نبرد آنلاین به انبار رسید: '+txt);
      toast('🎁 غنیمت دریافت شد: '+txt);
    }
    save(S);updTop();
    if(cur==='msgs'&&(msgsTab==='reports'||msgsTab==='report'))renderSheet();
  }catch(e){console.warn('online_loot_claim_failed',e?.message||e);}
}
async function refreshOnlineMap(){
  try{
    try{
      const synced=await syncOnlineProgress();
      if(Number.isFinite(Number(synced?.leaderboard?.kills)))S.kills=Math.max(Number(S.kills)||0,Number(synced.leaderboard.kills));
      reconcileOnlineArmy(synced?.leaderboard?.troops);
    }catch(syncError){console.warn('online_leaderboard_sync_failed',syncError?.message||syncError);}
    await claimServerLoot();
    // Settle arrivals before reading the snapshot so returned troops are visible immediately.
    let liveMarches=null;
    try{liveMarches=await ONLINE.api.marches();}
    catch(marchError){console.warn('online_march_refresh_failed',marchError?.message||marchError);}
    // Snapshot reads settle completed timers on the server; never award online troops or levels locally.
    try{
      const fresh=await ONLINE.api.snapshot('main'),remote=fresh?.snapshot?.state;
      if(remote){
        serverState=remote;
        onlineStateVersion=Number(remote.stateVersion)||onlineStateVersion;
        onlineSyncedResources={...(remote.resources||{})};
        S=hydrateOnlinePlayerState(S,remote);
        S.wounded={...(remote.wounded||{})};
        S.healing=Array.isArray(remote.healing)?remote.healing:[];
        S.resources.gold=Math.max(0,Number(fresh.snapshot.gold)||0);
        if(remote.cmd)S.cmd=remote.cmd;
        window.__S=S;R.setState(S);save(S);updTop();
      }
    }catch(snapshotError){console.warn('online_snapshot_refresh_failed',snapshotError?.message||snapshotError);}
    // Fetch live marches after syncOnlineProgress: state hydration intentionally drops stale server rows.
    try{
      const live=liveMarches||await ONLINE.api.marches();
      const serverRows=(live.marches||[]).filter(m=>m.status==='marching'||m.status==='returning').map(m=>{
        const left=Math.max(0,Number(m.seconds_left)||0),returning=m.status==='returning';
        const distance=Math.hypot(Number(m.target_x)-Number(m.origin_x),Number(m.target_y)-Number(m.origin_y));
        const outboundTotal=Math.max(left,Math.ceil((new Date(m.arrives_at).getTime()-new Date(m.launched_at).getTime())/1000)||left);
        const returnTotal=m.resolved_at?Math.max(left,Math.ceil((new Date(m.arrives_at).getTime()-new Date(m.resolved_at).getTime())/1000)||left):outboundTotal;
        const total=returning?returnTotal:outboundTotal;
        const route=Array.isArray(m.route)?(returning?[...m.route].reverse():m.route):[];
        return{id:m.id,serverManaged:true,cmd:m.command_id||null,army:m.army||{},sentArmy:m.sent_army||m.army||{},target:m.target_player_id||m.target_npc_id,targetName:returning?'بازگشت به قلعه':(m.attacker_player_id===ONLINE.player.id?(m.defender_name||'هدف'):(m.attacker_name||'مهاجم')),
          tx:Number(returning?m.origin_x:m.target_x),ty:Number(returning?m.origin_y:m.target_y),
          hx:Number(returning?m.target_x:m.origin_x),hy:Number(returning?m.target_y:m.origin_y),route,
          travelLeft:left,travelTotal:total,returning,status:m.status,incoming:m.attacker_player_id!==ONLINE.player.id};
      });
      S.marches=[...(S.marches||[]).filter(m=>!m.serverManaged),...serverRows];
      save(S);
      if(cur==='attack')renderSheet();
    }catch(marchError){console.warn('online_march_refresh_failed',marchError?.message||marchError);}
    const map=await ONLINE.api.map('main');
    if(Array.isArray(map.sites))S.sites=map.sites;
    if(Array.isArray(map.camps))S.camps=map.camps;
    if(Date.now()-serverNpcSyncAt>=60000)try{
      let npcData=await ONLINE.api.npcSettlements();
      if(npcData.bootstrapRequired&&Array.isArray(S.tribes)&&S.tribes.length===CASTLE_COUNT){
        npcData=await ONLINE.api.bootstrapNpcSettlements(S.tribes.map(t=>({id:t.id,x:t.x,y:t.y,level:t.level})));
      }
      serverTerritories=Array.isArray(npcData.territories)?npcData.territories:[];
      if(Array.isArray(npcData.settlements)&&npcData.settlements.length){
        const byId=new Map(npcData.settlements.map(t=>[String(t.id),t]));
        for(const tribe of S.tribes||[]){
          const index=Number(String(tribe.id||'').match(/^t(\d+)$/)?.[1]);
          const saved=byId.get(String(tribe.serverId||tribe.id))||npcData.settlements[index];
          if(!saved)continue;tribe.serverId=String(saved.id);
          tribe.x=Number(saved.x);tribe.y=Number(saved.y);tribe.level=Number(saved.level)||tribe.level;
          tribe.wall=Number(saved.wall)||0;tribe.garrison=saved.garrison||tribe.garrison;
          tribe.power=armyPower(tribe.garrison);tribe.loot=saved.loot||{};
          tribe.ownerPlayerId=saved.owner_player_id||null;tribe.ownerDisplayName=saved.owner_display_name||null;
          tribe.protectedUntil=saved.protected_until||null;tribe.serverManaged=true;
        }
        save(S);
      }
      if(cur==='msgs'&&(msgsTab==='reports'||msgsTab==='report'))renderSheet();
      serverNpcSyncAt=Date.now();
    }catch(npcError){console.warn('online_npc_refresh_failed',npcError?.message||npcError);}
    const rows=(map.players||[]).slice();
    const allocated=new Map();
    const validPosition=pos=>pos&&Number.isFinite(Number(pos.x))&&Number.isFinite(Number(pos.y))&&Number(pos.x)>=3&&Number(pos.x)<=WORLD_W-3&&Number(pos.y)>=3&&Number(pos.y)<=WORLD_H-3;
    // Preserve exact server coordinates on every refresh; no client-side reallocation.
    for(const p of rows){
      const pos={x:Number(p.x??p.state?.homePos?.x),y:Number(p.y??p.state?.homePos?.y)};
      if(validPosition(pos))allocated.set(p.player_id,pos);
    }
    const ownPosition=allocated.get(ONLINE.player.id);
    if(ownPosition)S.homePos={x:ownPosition.x,y:ownPosition.y};
    R.otherPlayers=rows.filter(p=>p.player_id!==ONLINE.player.id).map(p=>{
      const pos=allocated.get(p.player_id),st=p.state&&typeof p.state==='object'?p.state:{},lb=st.leaderboard||{};
      return pos?{id:p.player_id,name:p.display_name||'فرمانروا',x:pos.x,y:pos.y,clanId:p.clan_id,clanEmoji:p.clan_emblem||'🏳️',clanColor:p.clan_color||'#d4af37',castleSkinId:p.castle_skin_id||null,power:Number(lb.power)||0,level:Number(lb.level)||1,garrison:lb.troops||st.troops||{}}:null;
    }).filter(Boolean);
    const ownMapRow=rows.find(p=>p.player_id===ONLINE.player.id);
    R.myClanIdentity=ownMapRow?.clan_id?{id:ownMapRow.clan_id,emblem:ownMapRow.clan_emblem||'🏳️',color:ownMapRow.clan_color||'#d4af37'}:null;
    const boardRows=rows.filter(p=>p.player_id!==ONLINE.player.id).map(p=>{
      const st=p.state&&typeof p.state==='object'?p.state:{};
      const troops=st.leaderboard?.troops&&typeof st.leaderboard.troops==='object'?st.leaderboard.troops:(st.troops&&typeof st.troops==='object'?st.troops:{});
      const keep=(Array.isArray(st.buildings)?st.buildings:[]).find(x=>x.type==='keep'),lb=st.leaderboard||{};
      return{id:p.player_id,userId:p.player_id,isRealPlayer:true,name:p.display_name||'فرمانروا',
        displayName:p.display_name||'فرمانروا',color:'#65c9ff',power:Number(lb.power)||armyPower(troops),
        kills:Number(lb.kills)||Number(st.kills)||0,wins:Number(st.stats?.won)||0,conquered:Number(st.conquered)||0,level:Number(lb.level)||Number(keep?.level)||1,avatarId:st.profile?.avatarId||DEFAULT_AVATAR_ID,profile:st.profile||{},
        clanName:p.clan_name||'',clanId:p.clan_id||null,clanEmoji:p.clan_emblem||'🏳️',clanColor:p.clan_color||'#d4af37',castleSkinId:p.castle_skin_id||null,garrison:troops,online:!!p.online,blocked:false,chatBanned:false,season:1};
    });
    S.players=[...(S.players||[]).filter(p=>p.me||!p.isRealPlayer),...boardRows];
    if(cur==='board')renderSheet();
    else if(cur==='msgs'&&msgsTab==='inbox'&&$('privateComposeInput')!==document.activeElement&&$('privatePeerSelect')!==document.activeElement){
      const draft=$('privateComposeInput')?.value||'',selected=$('privatePeerSelect')?.value||'';
      renderSheet();
      const nextInput=$('privateComposeInput'),nextSelect=$('privatePeerSelect');
      if(nextInput)nextInput.value=draft;
      if(nextSelect&&selected)nextSelect.value=selected;
    }
  }catch(error){console.warn('online_map_refresh_failed',error?.message||error);}
}
refreshOnlineMap();
setInterval(refreshOnlineMap,15000);
setInterval(pollOnlineSocialChats,7000);
setInterval(()=>{if(ONLINE?.api?.battleReports)refreshServerWarReports();},15000);

// ================= tick =================
let tickN=0;
setInterval(()=>{
  tickN++;const now=Date.now();
  const dt=Math.max(0,Math.min(2592000,(now-(S.lastTickAt||now))/1000));
  S.lastTickAt=now;
  ensureEnergy(S,now);
  if(!ONLINE?.api)for(const e of ensureSeason(S,now)){
    if(e.type==='end'){const r=e.res;addLog(S,'info','🏁 فصل محلی '+r.season+' تمام شد. تهاجم دریایی و جوایز فقط با اتصال سرور ثبت می‌شوند.');toast('🏁 فصل تمام شد؛ برای ثبت نتایج دزدان دریایی آنلاین شو.');}}
  R.bossOn=ONLINE?.pirateEvent?.event?.phase==='active';
  const tk=ONLINE?.api?[]:grantTokens(S);if(tk.length){addLog(S,'info','🎫 توکن فرمانده گرفتی (قلعه Lv'+tk.join('، ')+')');toast('🎫 <b>توکن فرمانده ارشد</b> گرفتی! از ⚔️ سربازخانه ← 🎖 فرمانده انتخاب کن');}
  if(!ONLINE?.api){
    if(tickN%5===0)npcTick(S,Math.random,25);
    if(tickN%10===0)npcGrow(S,Math.random,40);
    if(tickN%NPC.warEverySec===0)startWar(S,Math.random,R.terr);
  }
  if(!ONLINE?.snapshot?.resourceAuthority)for(const b of S.buildings){const p=buildingProd(b.type,b.level);for(const k in p)S.resources[k]+=p[k]/60*20*dt;}
  for(const u of[...S.upgrades]){u.left=Math.max(0,(Number(u.left)||0)-dt);
    if(u.left<=0&&!ONLINE?.api){const b=S.buildings.find(x=>x.id===u.id);if(b)b.level++;
      S.upgrades=S.upgrades.filter(x=>x.id!==u.id);bump(S,'upgraded');
      addLog(S,'info','✅ '+BUILD_DEFS[u.type].name+' به Lv'+b.level+' رسید');
      toast('✅ '+BUILD_DEFS[u.type].name+' به Lv'+b.level+' رسید');}}
  for(const barId in S.training){const q=S.training[barId]?.[0];
    if(q){q.left=Math.max(0,(Number(q.left)||0)-dt);if(q.left<=0&&!ONLINE?.api){S.troops[q.tid]=(S.troops[q.tid]||0)+q.count;S.training[barId].shift();bump(S,'trained',q.count);
      addLog(S,'info','⚔ '+q.count+'× '+TROOPS[q.tid].name+' آماده شد');
      toast('✅ '+q.count+'× '+TROOPS[q.tid].name+' آماده شد');}}}
  if(!ONLINE?.api){
    const hj=S.healing[0];
    if(hj){hj.left-=dt;if(hj.left<=0){S.troops[hj.tid]=(S.troops[hj.tid]||0)+hj.count;bump(S,'healed',hj.count);S.healing.shift();
      addLog(S,'info','🏥 '+fmt(hj.count)+'× '+TROOPS[hj.tid].name+' درمان شدند');toast('🏥 '+fmt(hj.count)+'× '+TROOPS[hj.tid].name+' درمان شدند');}}
  }
  for(const m of[...S.marches]){if(m.serverManaged){m.travelLeft=Math.max(0,(m.travelLeft||0)-dt);continue;}if(ONLINE?.api)continue;m.travelLeft-=dt;
    if(m.travelLeft<=0){S.marches=S.marches.filter(x=>x!==m);
      if(m.returning){const kc=m.toCamp&&S.camps.find(k=>k.id===m.toCamp),dst=kc?kc.army:S.troops;for(const tid in m.army)dst[tid]=(dst[tid]||0)+m.army[tid];
        addLog(S,'info',kc?'⛺ لشکر به کمپ بازگشت':'🏳️ لشکر به خانه بازگشت');toast(kc?'⛺ لشکر به کمپ بازگشت':'🏳️ لشکر به خانه بازگشت');}
      else resolveMarch(m);}}
  // در حالت آنلاین، جنگ و بازسازی قبایل فقط از موتور سرور اجرا می‌شود.
  if(!ONLINE?.api){
    for(const m of[...S.npcMarches]){m.left-=dt;
      if(m.left<=0){S.npcMarches=S.npcMarches.filter(x=>x!==m);const o=resolveWar(S,m,now,Math.random);
        if(o&&o.type==='fall'&&Math.hypot(o.B.x-S.homePos.x,o.B.y-S.homePos.y)<70)addLog(S,'info','⚔️ '+o.A.name+' قلعه '+o.B.name+' را نابود کرد — به‌زودی قلعه‌ای قوی‌تر جایش می‌آید');}}
    processRespawns(S,now,Math.random);
  }
  if(!ONLINE?.api)for(const a of campAmbush(S)){
    addWounded(S,a.lost,homeFx(S,'heal'));
    if(a.win&&a.kind==='raid'){const t0=S.tribes.find(x=>x.id===a.ref.from);S.kills=(S.kills||0)+armyCount(a.ref.army);bump(S,'defended');
      if(t0)scaleTribe(t0,0.6);
      addLog(S,'win','⛺ کمپ شما لشکر '+a.ref.name+' را کمین کرد و حمله به قلعه‌ات را خنثی کرد!',{type:'ambush',win:true,attacker:a.ref.name,atk:a.r.atk,def:a.r.def,atkMul:a.r.atkMul,defMul:a.r.defMul,ours:{lost:a.lost},enemy:{army:{...a.ref.army},lost:a.r.defLosses}});toast('⛺ <b>کمین موفق!</b> حمله '+a.ref.name+' خنثی شد');}
    else if(a.win)addLog(S,'win','⛺ کمپ شما یک لشکر در حال جنگ NPCها را کمین کرد');
    else if(a.kind==='raid')addLog(S,'lose','⛺ کمین ناموفق: لشکر دشمن از کمپ گذشت و به راهش ادامه می‌دهد',{type:'ambush',win:false,attacker:a.ref.name,atk:a.r.atk,def:a.r.def,atkMul:a.r.atkMul,defMul:a.r.defMul,ours:{lost:a.lost},enemy:{army:{...a.ref.army}}});}
  if(!ONLINE?.api){
    const raid=shieldActive(S,now)?null:maybeRaid(S,now,Math.random,R.terr);
    if(raid){addLog(S,'lose','⚠️ '+raid.name+' با ⚔'+fmt(raid.power)+' به قلعه‌ات لشکر کشید — '+formatDuration(raid.left)+' تا رسیدن!');
      toast('⚠️ <b>حمله دشمن!</b> '+raid.name+' — '+formatDuration(raid.left));}
    if(shieldActive(S,now)&&S.incoming.length){addLog(S,'win','🛡 جادوی محافظت فعال شد و '+S.incoming.length+' حمله‌ی در راه را خنثی کرد');S.incoming=[];}
    for(const r of[...S.incoming]){r.left-=dt;if(r.left<=0){S.incoming=S.incoming.filter(x=>x!==r);handleRaid(r);}}
  }
  if(tickN%30===0)ensureQuests(S,now);
  if(tickN%45===0)ambientRandom(S);
  if(tickN%120===0){const sys=['📢 رویداد: غارت گنج‌ها تا امشب ۲۰٪ سکه‌ی بیشتر دارد 💎','📢 نکته: کمپ‌ها حمله‌ی غافلگیرانه می‌دهند ⛺','📢 فصل به پایان می‌رسد — رتبه‌ات را بالا ببر! 🏁'];
    S.sysMsgs.push({t:Date.now(),text:sys[Math.floor(Math.random()*sys.length)]});if(S.sysMsgs.length>40)S.sysMsgs=S.sysMsgs.slice(-40);}
  save(S);updTop();
  if(cur&&!$('sheet').hidden&&!['detail','search','board','quests','msgs','clan','clanchat'].includes(cur)&&document.activeElement?.tagName!=='INPUT')renderSheet();},1000);
(function loop(){R.draw();requestAnimationFrame(loop);})();
updTop();
// Fade the splash only after initialization and the first synchronous map draw.
requestAnimationFrame(()=>{
  const splash=document.getElementById('onlineGate');
  if(!splash)return;
  splash.classList.add('is-hidden');
  setTimeout(()=>splash.remove(),480);
});
