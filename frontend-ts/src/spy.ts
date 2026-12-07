export interface SpyConfig { intelTtl:number; hash2:(x:number,y:number)=>number; }
export function createSpyRules(config:SpyConfig){
 const idNum=(id:unknown):number=>{let hash=0;for(const ch of String(id))hash=(hash*31+ch.charCodeAt(0))%100003;return hash;};
 const enemySpies=(target:any):number=>target.spies??Math.floor((target.level||1)*6);
 const enemySpyStrength=(target:any):number=>enemySpies(target)*(1+(target.level||1)*0.03);
 const mySpyStrength=(count:number,bonus=0):number=>count*(1+bonus);
 const estPower=(target:any):number=>{const factor=0.7+0.6*config.hash2(idNum(target.id),7),value=target.power*factor,round=Math.pow(10,Math.max(1,String(Math.floor(value)).length-2));return Math.round(value/round)*round;};
 function getIntel(state:any,id:string,now=Date.now(),bonus=0):any|null{
  const intel=state.intel&&state.intel[id];if(!intel)return null;
  const ttl=config.intelTtl*(bonus>=0.9?2:1)*1000;
  return now-intel.t<=ttl?intel:null;
 }
 function runSpy(state:any,target:any,count:number,bonus:number,rng:()=>number,now=Date.now()):any{
  state.intel=state.intel||{};
  const mine=mySpyStrength(count,bonus),theirs=enemySpyStrength(target);
  if(mine>theirs){
   let aura=null;
   if(target.kind){const accuracy=bonus>=0.9?1:0.6,real=!!target.item;aura=rng()<accuracy?real:!real;}
   const intel={t:now,level:target.level,power:target.power,wall:target.wall||0,garrison:{...target.garrison},loot:{...target.loot},spies:enemySpies(target),aura};
   state.intel[target.id]=intel;
   return{ok:true,lost:Math.floor(count*0.1+0.5),intel,mine,theirs};
  }
  return{ok:false,lost:Math.max(1,Math.floor(count*0.6)),mine,theirs};
 }
 return{enemySpies,enemySpyStrength,mySpyStrength,estPower,getIntel,runSpy};
}
