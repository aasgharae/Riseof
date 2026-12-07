import test from 'node:test';
import assert from 'node:assert/strict';
import {drawRoadNetwork,drawWorldLandmarks} from '../js/maplandmarks.js';
import {BIOME} from '../js/worldgen.js';

function context(){
  const calls=[];
  return new Proxy({calls},{get(target,key){
    if(key==='calls')return calls;
    if(key in target)return target[key];
    return (...args)=>{calls.push([String(key),...args]);};
  },set(target,key,value){target[key]=value;return true;}});
}

test('connected road network is deterministic and leaves terrain untouched',()=>{
  const width=100,height=100,terrain=new Uint8Array(width*height);
  terrain.fill(BIOME.MEADOW);
  const before=terrain.slice(),view={left:0,top:0,right:99,bottom:99};
  const a=context(),b=context();
  const first=drawRoadNetwork(a,terrain,width,height,view,30,BIOME);
  const second=drawRoadNetwork(b,terrain,width,height,view,30,BIOME);
  assert.ok(first>0);
  assert.equal(first,second);
  assert.deepEqual(a.calls,b.calls);
  assert.deepEqual(terrain,before);
});

test('road network refuses to draw on deep water and sea',()=>{
  const width=100,height=100,terrain=new Uint8Array(width*height);
  terrain.fill(BIOME.SEA);
  const ctx=context();
  assert.equal(drawRoadNetwork(ctx,terrain,width,height,{left:0,top:0,right:99,bottom:99},30,BIOME),0);
  assert.equal(ctx.calls.some(call=>call[0]==='stroke'),false);
  terrain.fill(BIOME.DEEP);
  assert.equal(drawRoadNetwork(ctx,terrain,width,height,{left:0,top:0,right:99,bottom:99},30,BIOME),0);
  assert.equal(ctx.calls.some(call=>call[0]==='stroke'),false);
});

test('decorative landmarks are deterministic, sparse and visual-only',()=>{
  const width=160,height=140,terrain=new Uint8Array(width*height);
  terrain.fill(BIOME.MEADOW);
  const before=terrain.slice(),view={left:0,top:0,right:159,bottom:139};
  const a=context(),b=context();
  const first=drawWorldLandmarks(a,terrain,width,height,view,30,BIOME);
  const second=drawWorldLandmarks(b,terrain,width,height,view,30,BIOME);
  assert.ok(first>0);
  assert.equal(first,second);
  assert.deepEqual(a.calls,b.calls);
  assert.deepEqual(terrain,before);
});

test('roads and landmarks skip tiny zoom levels',()=>{
  const terrain=new Uint8Array(100*100);terrain.fill(BIOME.MEADOW);
  const ctx=context(),view={left:0,top:0,right:99,bottom:99};
  assert.equal(drawRoadNetwork(ctx,terrain,100,100,view,3,BIOME),0);
  assert.equal(drawWorldLandmarks(ctx,terrain,100,100,view,3,BIOME),0);
  assert.equal(ctx.calls.length,0);
});
