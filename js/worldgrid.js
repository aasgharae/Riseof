import {WORLD_W,WORLD_H} from '../config.js';

export const WORLD_CELL_SIZE=1;
export function worldToCell(x,y){
  if(!Number.isFinite(x)||!Number.isFinite(y))return null;
  const col=Math.floor(x/WORLD_CELL_SIZE),row=Math.floor(y/WORLD_CELL_SIZE);
  if(col<0||row<0||col>=WORLD_W||row>=WORLD_H)return null;
  return{col,row,id:row*WORLD_W+col,key:col+':'+row};
}
export function cellToWorld(col,row){
  if(!Number.isInteger(col)||!Number.isInteger(row)||col<0||row<0||col>=WORLD_W||row>=WORLD_H)return null;
  return{x:col+0.5,y:row+0.5};
}
export function cellKey(col,row){return Number.isInteger(col)&&Number.isInteger(row)?col+':'+row:null;}
export function worldCellBounds(col,row){
  if(!cellToWorld(col,row))return null;
  return{left:col,top:row,right:col+1,bottom:row+1};
}
