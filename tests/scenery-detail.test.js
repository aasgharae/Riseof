import test from 'node:test';
import assert from 'node:assert/strict';
import {drawPine,drawOak,drawHill,drawMountain} from '../js/scenery.js';

function canvasMock(){
  const gradient={addColorStop(){}};
  return new Proxy({},{
    get(target,key){
      if(key==='createLinearGradient'||key==='createRadialGradient')return ()=>gradient;
      if(key==='measureText')return ()=>({width:0});
      if(key==='canvas')return {width:100,height:100};
      return (...args)=>{};
    },
    set(){return true;}
  });
}

test('high-detail classic scenery renderers execute on a Canvas 2D context',()=>{
  const ctx=canvasMock();
  assert.doesNotThrow(()=>drawPine(ctx,40,60,24,.35));
  assert.doesNotThrow(()=>drawOak(ctx,40,60,24,.65));
  assert.doesNotThrow(()=>drawHill(ctx,40,60,24,.25));
  assert.doesNotThrow(()=>drawMountain(ctx,40,60,30,true,.8));
});

test('scenery detail renderers remain valid at small mobile zoom sizes',()=>{
  const ctx=canvasMock();
  assert.doesNotThrow(()=>drawPine(ctx,0,0,2,.1));
  assert.doesNotThrow(()=>drawOak(ctx,0,0,2,.9));
  assert.doesNotThrow(()=>drawHill(ctx,0,0,2,.4));
  assert.doesNotThrow(()=>drawMountain(ctx,0,0,2,false,.5));
});
