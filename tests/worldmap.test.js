import test from 'node:test';
import assert from 'node:assert/strict';
import {WorldTileLayer} from '../js/worldtiles.js';

test('castle correction preserves legal slots and relocates only invalid slots',()=>{
  const layer=Object.create(WorldTileLayer.prototype);
  layer.ready=true;layer.maskReady=true;layer.worldWidth=100;layer.worldHeight=100;
  layer.biomeAt=(x,y)=>{
    if(x<2||y<2||x>=98||y>=98||y<20)return 'ocean';
    if(x>42&&x<58&&y>25&&y<75)return 'forest';
    return 'plains';
  };
  const input=[
    {id:'home',x:50,y:50},
    {id:'valid-a',x:62,y:50},
    {id:'bad-water',x:65,y:10}
  ];
  const result=layer.correctPoints(input,{castleSpacing:6,homeSpacing:11,maxRadius:30});
  assert.equal(result.checked,3);
  assert.equal(result.moved,1);
  assert.deepEqual(result.points[0],input[0]);
  assert.deepEqual(result.points[1],input[1]);
  assert.equal(layer.biomeAt(result.points[2].x,result.points[2].y)==='ocean',false);
  assert.ok(Math.hypot(result.points[2].x-50,result.points[2].y-50)>=11);
  assert.ok(Math.hypot(result.points[2].x-62,result.points[2].y-50)>=6);
  assert.equal(result.unresolved.length,0);
});

test('master-map gameplay terrain makes ocean impassable and rivers slow-passable',()=>{
  const layer=Object.create(WorldTileLayer.prototype);
  layer.ready=true;layer.maskReady=true;layer.maskWidth=4;layer.maskHeight=1;
  layer.biomeMask=new Uint8Array([0,1,4,5]);
  const BIOME={DEEP:0,SEA:1,SAND:2,GRASS:3,FOREST:5,MOUNT:8,SNOW:9};
  const terrain=layer.toGameplayTerrain(BIOME);
  assert.deepEqual(Array.from(terrain),[BIOME.DEEP,BIOME.SEA,BIOME.FOREST,BIOME.GRASS]);
  assert.ok(Math.abs(terrain.ground[0]-0.12)<1e-6);
  assert.ok(Math.abs(terrain.ground[2]-0.48)<1e-6);
});

import {generateWorld,BIOME,WORLD_W,WORLD_H} from '../js/worldgen.js';

test('seeded rivers are smooth vector routes and carve connected water channels',()=>{
  const world=generateWorld(1337);
  assert.ok(Array.isArray(world.rivers));
  assert.ok(world.rivers.length>=1);
  for(const river of world.rivers){
    assert.ok(river.points.length>=20);
    assert.ok(river.width>=1&&river.width<=2);
    for(const p of river.points){
      assert.ok(p.x>=0&&p.x<WORLD_W);
      assert.ok(p.y>=0&&p.y<WORLD_H);
    }
    const mouth=river.points[river.points.length-1];
    let reachesWater=false;
    for(let dy=-5;dy<=5;dy++)for(let dx=-5;dx<=5;dx++){
      const x=Math.floor(mouth.x)+dx,y=Math.floor(mouth.y)+dy;
      if(x>=0&&y>=0&&x<WORLD_W&&y<WORLD_H&&world[y*WORLD_W+x]<=BIOME.SEA)reachesWater=true;
    }
    assert.equal(reachesWater,true);
  }
});
