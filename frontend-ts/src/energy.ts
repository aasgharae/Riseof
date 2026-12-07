export interface DailyEnergy { v: number; day: string; }
export interface EnergyState { energy?: DailyEnergy; }
export function ensureEnergy<T extends EnergyState>(state:T,now=Date.now(),max=100):DailyEnergy{
 const date=new Date(now),key=date.getFullYear()+"-"+(date.getMonth()+1)+"-"+date.getDate();
 if(!state.energy||state.energy.day!==key)state.energy={v:max,day:key};
 return state.energy;
}
export function spendEnergy<T extends EnergyState>(state:T,amount:number,now=Date.now(),max=100):boolean{
 const energy=ensureEnergy(state,now,max);if(energy.v<amount)return false;energy.v-=amount;return true;
}
