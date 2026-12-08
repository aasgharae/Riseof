import test from 'node:test';
import assert from 'node:assert/strict';
class MemoryStorage{#m=new Map();getItem(k){return this.#m.has(k)?this.#m.get(k):null;}setItem(k,v){this.#m.set(k,String(v));}removeItem(k){this.#m.delete(k);}}
globalThis.localStorage=new MemoryStorage();
const {requestClan,approveClanRequest,rejectClanRequest,leaveClan,joinClan,kickClan,shieldLeft,shieldActive,breakShield,buyItem,buyShield,SHOP,CLAN_MAX_CASTLES}=await import('../clans.js');
const base=()=>({resources:{gold:10000},clans:[{id:'c1',name:'Test',owner:'me',members:['me']}],myClan:'c1',players:[{id:'me',name:'Me',clanId:'c1',clanRole:'owner'},{id:'p1',name:'Player'}],sysMsgs:[],clanRequests:[],shield:null});
test('clan request waits for owner approval',()=>{const s=base();const req=requestClan(s,'c1','p1');assert.equal(req.ok,true);assert.equal(s.clans[0].members.includes('p1'),false);const id=s.clanRequests[0].id;assert.equal(approveClanRequest(s,id,'me').ok,true);assert.equal(s.clans[0].members.includes('p1'),true);});
test('only clan owner can approve and rejection records status',()=>{const s=base();requestClan(s,'c1','p1');const id=s.clanRequests[0].id;assert.equal(approveClanRequest(s,id,'p1').ok,false);assert.equal(rejectClanRequest(s,id,'me').ok,true);assert.equal(s.clanRequests[0].status,'rejected');});
test('gold cannot buy protection or non-resource items',()=>{const s=base();const before=s.resources.gold;assert.equal(buyItem(s,'protection12').ok,false);assert.equal(buyShield(s,24).ok,false);assert.equal(s.resources.gold,before);});

test('attacking removes the free starter shield',()=>{const s=base();assert.equal(shieldActive(s),true);assert.equal(breakShield(s),true);assert.equal(shieldActive(s),false);assert.equal(breakShield(s),false);});

test('gold can only buy primary resource packs',()=>{const s=base();const before=s.resources.gold;assert.equal(buyItem(s,'wood').ok,true);assert.equal(s.resources.gold,before-SHOP.wood.cost);assert.equal(s.resources.wood,SHOP.wood.amount);});

test('owner leaving transfers ownership to a remaining member',()=>{
  const s=base();s.clans[0].members=['me','p1'];s.players[1].clanId='c1';
  leaveClan(s,'me');
  assert.equal(s.clans[0].owner,'p1');
  assert.equal(s.players.find(p=>p.id==='p1').clanRole,'owner');
  assert.equal(s.myClan,null);
});
test('a player already in a clan cannot join a second clan',()=>{
  const s=base();s.clans.push({id:'c2',name:'Other',owner:'p1',members:['p1']});
  globalThis.alert=()=>{};
  assert.equal(joinClan(s,'c2','me'),false);
  assert.equal(s.clans[1].members.includes('me'),false);
});
test('shieldLeft safely initializes a missing shield',()=>{
  const s=base();s.shield=null;
  assert.ok(shieldLeft(s)>0);
});

test('kick notice uses a safe fallback when a member profile is missing',()=>{
  const s=base();s.clans[0].members.push('ghost');
  kickClan(s,'ghost');
  const messages=JSON.stringify(s.sysMsgs);
  assert.match(messages,/ghost/);
  assert.doesNotMatch(messages,/undefined/);
});

test('syndicates are capped at seven members including the founder',()=>{
  const s=base();s.clans[0].members=['me','p1','p2','p3','p4','p5','p6'];
  s.players.push({id:'p2',name:'P2'},{id:'p3',name:'P3'},{id:'p4',name:'P4'},{id:'p5',name:'P5'},{id:'p6',name:'P6'},{id:'p7',name:'P7'});
  globalThis.alert=()=>{};
  assert.equal(CLAN_MAX_CASTLES,7);
  assert.equal(requestClan(s,'c1','p7').ok,false);
  assert.equal(joinClan(s,'c1','p7'),false);
  assert.equal(s.clans[0].members.length,7);
});
