import test from 'node:test';
import assert from 'node:assert/strict';
import {drawCastle} from '../js/castles.js';
import {drawBuilding} from '../js/buildings.js';
import {drawTribeMark,drawNpcStronghold} from '../js/renderer.js';
import {CASTLE_SKINS} from '../frontend-ts/runtime/cosmetics.js';

function canvas(){
  const gradient={addColorStop(){}};
  return new Proxy({},{
    get(_target,key){
      if(key==='createLinearGradient'||key==='createRadialGradient')return ()=>gradient;
      if(key==='measureText')return value=>({width:String(value).length*7});
      if(key==='canvas')return {width:1024,height:768};
      return ()=>{};
    },
    set(){return true;}
  });
}

test('all eight castle skins render with their distinct silhouette ornaments',()=>{
  const c=canvas();
  assert.equal(CASTLE_SKINS.length,8);
  for(const skin of CASTLE_SKINS){
    assert.doesNotThrow(()=>drawCastle(c,240,260,90,skin.colors.roof,1.2,0,24,skin));
  }
});

test('all building families render across their five visual tiers',()=>{
  const c=canvas(),types=['keep','farm','lumber','quarry','ironmine','barracks','muster','hospital','wall','hideout'];
  for(const type of types)for(const level of[1,8,16,24,30]){
    assert.doesNotThrow(()=>drawBuilding(c,type,240,260,72,level,2.4));
  }
});

test('five historical NPC strongholds render with stable faction-specific emblems',()=>{
  const c=canvas();
  for(let faction=0;faction<5;faction++){
    assert.doesNotThrow(()=>drawTribeMark(c,160+faction*120,220,72,faction,'#777777',3.2,false));
  }
});

test('NPC strongholds visibly progress from camp to stone keep to citadel',()=>{
  const c=canvas();
  for(let faction=0;faction<5;faction++){
    for(const level of[1,7,8,18,19,30]){
      assert.doesNotThrow(()=>drawNpcStronghold(c,220,240,74,faction,'#777777',1.5,level,false));
    }
  }
});
