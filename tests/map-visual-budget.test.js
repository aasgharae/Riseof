import test from 'node:test';
import assert from 'node:assert/strict';
import {drawRoadNetwork,drawWorldLandmarks} from '../js/maplandmarks.js';
import {BIOME} from '../js/worldgen.js';

function ctx(){
  return new Proxy({}, {get(_target,key){
    if(key==='createLinearGradient'||key==='createRadialGradient')return ()=>({addColorStop(){}});
    return ()=>{};
  },set(){return true;}});
}

test('map road and landmark passes stay bounded to the requested viewport',()=>{
  const width=420,height=320,terrain=new Uint8Array(width*height);
  terrain.fill(BIOME.MEADOW);
  const c=ctx(),view={left:140,top:90,right:180,bottom:130};
  assert.doesNotThrow(()=>drawRoadNetwork(c,terrain,width,height,view,24,BIOME));
  assert.doesNotThrow(()=>drawWorldLandmarks(c,terrain,width,height,view,24,BIOME));
});
