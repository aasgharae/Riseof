import test from 'node:test';
import assert from 'node:assert/strict';
import {worldToCell,cellToWorld,cellKey,worldCellBounds} from '../js/worldgrid.js';

test('world coordinates map deterministically to unique 1x1 cells',()=>{
  assert.deepEqual(worldToCell(0.01,0.99),{col:0,row:0,id:0,key:'0:0'});
  assert.deepEqual(worldToCell(14.8,22.2),{col:14,row:22,id:22*800+14,key:'14:22'});
  assert.deepEqual(cellToWorld(14,22),{x:14.5,y:22.5});
  assert.equal(cellKey(14,22),'14:22');
  assert.deepEqual(worldCellBounds(14,22),{left:14,top:22,right:15,bottom:23});
});
test('cell conversion rejects invalid and out-of-world coordinates',()=>{
  assert.equal(worldToCell(-0.01,1),null);
  assert.equal(worldToCell(800,1),null);
  assert.equal(worldToCell(1,560),null);
  assert.equal(worldToCell(NaN,1),null);
  assert.equal(cellToWorld(800,0),null);
  assert.equal(cellToWorld(1.5,2),null);
});
