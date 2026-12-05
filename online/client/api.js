// Client adapter for the RISE online API. Server owns all game calculations.
const TOKEN_KEY = "rise_online_session_v1";
export function createRiseApi(baseUrl) {
  const base = String(baseUrl || "").replace(/\/$/,"");
  if (!base) throw new Error("آدرس API آنلاین RISE تنظیم نشده است.");
  async function request(path, options = {}) {
    const token = sessionStorage.getItem(TOKEN_KEY);
    const headers = new Headers(options.headers || {});
    if (options.body) headers.set("content-type","application/json");
    if (token) headers.set("authorization","Bearer " + token);
    const response = await fetch(base + path,{...options,headers});
    const payload = await response.json().catch(()=>({}));
    if(!response.ok) { const error=new Error(payload.error || "درخواست به سرور ناموفق بود."); error.payload=payload; throw error; }
    return payload;
  }
  return {
    async loginWithTelegram(initData) {
      const result = await request("/api/auth/telegram",{method:"POST",body:JSON.stringify({initData})});
      sessionStorage.setItem(TOKEN_KEY,result.token);
      return result;
    },
    me:()=>request("/api/me"),\n    adminOverview:()=>request("/api/admin/overview"),\n    adminAction:(action,payload={})=>request("/api/admin/action",{method:"POST",body:JSON.stringify({action,...payload})}),
    worlds:()=>request("/api/worlds"),
    snapshot:(world="main")=>request("/api/game/snapshot?world="+encodeURIComponent(world)),
    importLegacyState:(state,world="main")=>request("/api/game/state/import",{method:"POST",body:JSON.stringify({world,state})}),
    syncPlayerState:(state,expectedStateVersion,resourceDelta={},world="main")=>request("/api/game/state/sync",{method:"POST",body:JSON.stringify({world,state,expectedStateVersion,resourceDelta})}),
     buyResourcePack:(resource,amount,world="main")=>request("/api/game/shop/resources/buy",{method:"POST",body:JSON.stringify({resource,amount,world,requestId:crypto.randomUUID()})}),
    map:(world="main")=>request("/api/game/map?world="+encodeURIComponent(world)),
    npcSettlements:()=>request("/api/game/npc/settlements"),
    bootstrapNpcSettlements:(settlements)=>request("/api/game/npc/settlements/bootstrap",{method:"POST",body:JSON.stringify({settlements})}),
    attackNpc:(npcId,troops,commandId=null)=>request("/api/game/npc/attack",{method:"POST",body:JSON.stringify({npcId,troops,commandId,requestId:crypto.randomUUID()})}),
    syncLeaderboard:(payload)=>request("/api/game/leaderboard/sync",{method:"POST",body:JSON.stringify({...payload,world:"main"})}),
    pvpAttack:(targetPlayerId,troops)=>request("/api/game/pvp/attack",{method:"POST",body:JSON.stringify({targetPlayerId,troops,requestId:crypto.randomUUID()})}),
    marches:()=>request("/api/game/marches"),
    battleReports:(limit=20)=>request("/api/game/battle-reports?limit="+encodeURIComponent(limit)),
    seasonWinners:(season=null,world="main")=>request("/api/game/season/winners?world="+encodeURIComponent(world)+(season?"&season="+encodeURIComponent(season):"")),
    seasonAchievements:()=>request("/api/game/achievements"),
    claimBattleLoot:()=>request("/api/game/battle-reports/claim",{method:"POST",body:"{}"}),
    createMarch:(targetPlayerId,troops,origin,destination,commandId=null)=>request("/api/game/marches",{method:"POST",body:JSON.stringify({targetPlayerId,troops,origin,destination,commandId,requestId:crypto.randomUUID()})}),
    recallMarch:(marchId)=>request("/api/game/marches/"+encodeURIComponent(marchId)+"/recall",{method:"POST",body:"{}"}),
    setCastleSkin:(castleSkinId)=>request("/api/game/profile/castle-skin",{method:"POST",body:JSON.stringify({castleSkinId})}),
    setCastlePosition:(x,y)=>request("/api/game/profile/castle-position",{method:"POST",body:JSON.stringify({x,y})}),
    spendGold:(amount,reason,world="main")=>request("/api/game/gold/spend",{method:"POST",body:JSON.stringify({amount,reason,world,requestId:crypto.randomUUID()})}),
    command:(command)=>request("/api/game/command",{method:"POST",body:JSON.stringify({
      ...command,
      requestId:command?.requestId || crypto.randomUUID()
    })}),
    collect:(world="main")=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"collect",world,requestId:crypto.randomUUID()})}),
    upgrade:(buildingId,world="main")=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"upgrade",world,requestId:crypto.randomUUID(),payload:{buildingId}})}),
    train:(troopId,count,barracksId="bar-1",world="main",instant=false)=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"train",world,requestId:crypto.randomUUID(),payload:{troopId,count,barracksId,instant}})}),
    speedUpgrade:(buildingId,world="main")=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"speed_upgrade",world,requestId:crypto.randomUUID(),payload:{buildingId}})}),
    speedAll:(world="main")=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"speed_all",world,requestId:crypto.randomUUID(),payload:{}})}),
    speedTraining:(barracksId,world="main")=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"speed_training",world,requestId:crypto.randomUUID(),payload:{barracksId}})}),
    cancelTraining:(barracksId,index,world="main")=>request("/api/game/command",{method:"POST",body:JSON.stringify({action:"cancel_training",world,requestId:crypto.randomUUID(),payload:{barracksId,index}})}),
    clans:(world="main")=>request("/api/social/clans?world="+encodeURIComponent(world)),
    createClan:(name)=>request("/api/social/clans",{method:"POST",body:JSON.stringify({name})}),
    clanAction:(clanId,action,payload={})=>request("/api/social/clans/"+encodeURIComponent(clanId)+"/"+action,{method:"POST",body:JSON.stringify(payload)}),
    chatHistory:({peerId,clanId}={})=>request("/api/social/chat?"+(clanId?"clan="+encodeURIComponent(clanId):"peer="+encodeURIComponent(peerId||""))),
    sendChat:(payload)=>request("/api/social/chat",{method:"POST",body:JSON.stringify(payload)}),
    logout:()=>sessionStorage.removeItem(TOKEN_KEY)
  };
}
