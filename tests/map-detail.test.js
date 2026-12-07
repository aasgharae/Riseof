import test from 'node:test';
import assert from 'node:assert/strict';
import {drawTerrainDetails,drawNaturalAccents} from '../js/mapdetail.js';
import {BIOME} from '../js/worldgen.js';

function context(){
  const calls=[];
  const ctx={calls,save(){},restore(){},beginPath(){},moveTo(...v){calls.push(['move',...v]);},
    lineTo(...v){calls.push(['line',...v]);},stroke(){calls.push(['stroke']);},
    arc(...v){calls.push(['arc',...v]);},fill(){calls.push(['fill']);}};
  return ctx;
}

test('classic Canvas terrain detail pass is deterministic and visual-only',()=>{
  const width=12,height=10;
  const terrain=new Uint8Array(width*height);
  terrain.fill(BIOME.MEADOW);
  const view={left:0,top:0,right:10,bottom:8};
  const a=context(),b=context();
  const first=drawTerrainDetails(a,terrain,width,height,view,30,BIOME);
  const second=drawTerrainDetails(b,terrain,width,height,view,30,BIOME);
  assert.ok(first>0);
  assert.equal(first,second);
  assert.deepEqual(a.calls,b.calls);
  assert.equal(terrain.length,width*height);
});

test('classic Canvas terrain detail pass skips low zoom for performance',()=>{
  const ctx=context();
  const marks=drawTerrainDetails(ctx,new Uint8Array(100),10,10,{left:0,top:0,right:9,bottom:9},6,BIOME);
  assert.equal(marks,0);
  assert.equal(ctx.calls.length,0);
});


function richContext(){
  const calls=[];
  const ctx=new Proxy({calls},{get(target,key){
    if(key==='calls')return calls;
    if(key in target)return target[key];
    return (...args)=>{calls.push([String(key),...args]);};
  },set(target,key,value){target[key]=value;return true;}});
  return ctx;
}

test('natural map accents are deterministic and do not mutate terrain',()=>{
  const width=42,height=36,terrain=new Uint8Array(width*height);
  terrain.fill(BIOME.MEADOW);
  const before=terrain.slice(),view={left:0,top:0,right:40,bottom:34};
  const a=richContext(),b=richContext();
  const first=drawNaturalAccents(a,terrain,width,height,view,30,BIOME);
  const second=drawNaturalAccents(b,terrain,width,height,view,30,BIOME);
  assert.ok(first>0);
  assert.equal(first,second);
  assert.deepEqual(a.calls,b.calls);
  assert.deepEqual(terrain,before);
});

test('natural map accents skip low zoom and expensive distant scans',()=>{
  const terrain=new Uint8Array(120*100);terrain.fill(BIOME.FOREST);
  const low=richContext();
  assert.equal(drawNaturalAccents(low,terrain,120,100,{left:0,top:0,right:119,bottom:99},8,BIOME),0);
  assert.equal(low.calls.length,0);
  const distant=richContext();
  assert.equal(drawNaturalAccents(distant,terrain,120,100,{left:0,top:0,right:119,bottom:99},11,BIOME),0);
  assert.equal(distant.calls.length,0);
});
