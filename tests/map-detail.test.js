import test from 'node:test';
import assert from 'node:assert/strict';
import {drawTerrainDetails} from '../js/mapdetail.js';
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
