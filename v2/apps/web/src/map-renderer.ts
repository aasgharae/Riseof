import { Application, Container, Graphics, Text } from "pixi.js";
import type { MapTile } from "./api.js";

export type MarchMarker = Readonly<{
 id:string;target_x:number;target_y:number;arrives_at:string;created_at:string;commander_code:string|null;
 status:string;result:Record<string,unknown>|null;
}>;

let application:Application|null=null;
let currentHost:HTMLElement|null=null;
let animation:(()=>void)|null=null;
const commanderMarks:Record<string,string>={
 lagerta:"⚔",ariana:"🐎",morgana:"🔮",freya:"🛡",celine:"🏹",rozhan:"💰",
 arthur:"🦁",leon:"🐎",dragon:"🐉",victor:"👑",elric:"🛡",kayan:"🗡"
};
const factionColors:Record<string,number>={
 "siah-jamegan":0x30343b,daylamian:0x347a50,espahbadan:0x397bb5,ziyarid:0xd6b64b,bavandid:0x96623e
};
const addText=(parent:Container,value:string,x:number,y:number,size:number,color=0xf5e7c7)=>{
 const t=new Text({text:value,style:{fontFamily:"Arial, sans-serif",fontSize:size,fill:color,fontWeight:"bold",align:"center"}});
 t.anchor.set(.5);t.position.set(x,y);parent.addChild(t);return t;
};
export async function renderPixiMap(host:HTMLElement,tiles:readonly MapTile[],center:{x:number;y:number},marches:readonly MarchMarker[],onSelect:(tile:MapTile)=>void,onEmpty:(x:number,y:number)=>void):Promise<void>{
 host.style.height="540px";host.style.minWidth="0";
 if(!application){
  application=new Application();
  await application.init({background:0x142331,antialias:true,autoDensity:true,resolution:Math.min(window.devicePixelRatio||1,2),width:550,height:540});
  application.canvas.style.display="block";application.canvas.style.width="550px";application.canvas.style.height="540px";
 }
 if(currentHost!==host){currentHost=host;host.replaceChildren(application.canvas)}
 const app=application;
 if(animation){app.ticker.remove(animation);animation=null}
 app.stage.removeChildren().forEach(child=>child.destroy({children:true}));
 const layer=new Container();app.stage.addChild(layer);
 const cell=21,cols=25,rows=25,originX=12,originY=12,offset=12;
 const width=cols*cell,height=rows*cell;
 const background=new Graphics().roundRect(0,0,width,height,12).fill(0x142b35);layer.addChild(background);
 const grid=new Graphics();
 for(let i=0;i<=cols;i++)grid.moveTo(i*cell,0).lineTo(i*cell,height);
 for(let i=0;i<=rows;i++)grid.moveTo(0,i*cell).lineTo(width,i*cell);
 grid.stroke({color:0x78909c,alpha:.16,width:1});layer.addChild(grid);
 const occupied=new Set(tiles.map(tile=>tile.x+":"+tile.y));
 for(let gy=0;gy<rows;gy++)for(let gx=0;gx<cols;gx++){
  const worldX=center.x+gx-offset,worldY=center.y+gy-offset;
  if(worldX<0||worldX>799||worldY<0||worldY>559||occupied.has(worldX+":"+worldY))continue;
  const hit=new Graphics().rect(gx*cell,gy*cell,cell,cell).fill({color:0xffffff,alpha:.001});
  hit.eventMode="static";hit.cursor="pointer";hit.on("pointertap",()=>onEmpty(worldX,worldY));layer.addChild(hit);
 }
 for(const tile of tiles){
  const gx=tile.x-center.x+offset,gy=tile.y-center.y+offset;
  if(gx<0||gx>=cols||gy<0||gy>=rows)continue;
  const x=gx*cell,y=gy*cell,cx=x+cell/2,cy=y+cell/2;
  const isNpc=tile.kind==="npc",isCamp=tile.kind==="camp";
  const fill=isCamp?0x397a66:isNpc?(factionColors[tile.faction??""]??0x54718c):0xb28b4d;
  const node=new Graphics().roundRect(x+3,y+3,cell-6,cell-6,5).fill({color:fill,alpha:.9}).stroke({color:isNpc?0xa9c8dc:isCamp?0x9fe2bd:0xf1d18a,width:1,alpha:.8});
  node.eventMode="static";node.cursor="pointer";node.on("pointertap",()=>onSelect(tile));layer.addChild(node);
  const glyph=new Graphics();
  if(isCamp){
   glyph.moveTo(x+4,y+15).lineTo(cx,y+5).lineTo(x+17,y+15).stroke({color:0xf0e3c5,width:2.2,lineJoin:"round"});
   glyph.moveTo(x+7,y+14).lineTo(x+7,y+18).lineTo(x+15,y+18).lineTo(x+15,y+14).stroke({color:0xf0e3c5,width:1.8});
   glyph.moveTo(cx,y+7).lineTo(cx,y+17).stroke({color:0xc6a56d,width:1.5});
  }else{
   const stone=isNpc?0xd5e0e7:0xf0d79d;
   glyph.rect(x+7,y+9,7,9).fill(stone);
   glyph.rect(x+4,y+11,4,7).fill(stone);
   glyph.rect(x+13,y+11,4,7).fill(stone);
   glyph.rect(x+4,y+8,4,3).fill(stone);
   glyph.rect(x+7,y+6,7,3).fill(stone);
   glyph.rect(x+13,y+8,4,3).fill(stone);
   glyph.rect(x+9,y+13,3,5).fill(isNpc?0x54718c:0x76532f);
   glyph.moveTo(cx,y+6).lineTo(cx+3,y+3).lineTo(cx+6,y+5).stroke({color:isNpc?0xc5d5df:0xf1d18a,width:1.4});
  }
  layer.addChild(glyph);
  if(tile.owner_name)addText(layer,"●",x+cell-5,y+5,6,0x71d69b);
 }
 const routeLayer=new Container();layer.addChild(routeLayer);
 const animated:Array<{marker:MarchMarker;dot:Graphics;label:Text;startX:number;startY:number;endX:number;endY:number;start:number;end:number}>=[];
 for(const march of marches.filter(m=>m.status==="marching")){
  const gx=march.target_x-center.x+offset,gy=march.target_y-center.y+offset;
  if(gx<0||gx>=cols||gy<0||gy>=rows)continue;
  const startX=originX*cell+cell/2,startY=originY*cell+cell/2,endX=gx*cell+cell/2,endY=gy*cell+cell/2;
  const path=new Graphics().moveTo(startX,startY).lineTo(endX,endY).stroke({color:0xf0c66f,width:2,alpha:.62});
  routeLayer.addChild(path);
  const dot=new Graphics().circle(0,0,6).fill(0xf7d27d).stroke({color:0x1b2634,width:2});
  routeLayer.addChild(dot);
  const label=addText(routeLayer,commanderMarks[march.commander_code??""]??"⚔",0,0,13,0xffffff);
  animated.push({marker:march,dot,label,startX,startY,endX,endY,start:new Date(march.created_at).getTime(),end:new Date(march.arrives_at).getTime()});
 }
 const update=()=>{
  const now=Date.now();
  for(const item of animated){
   const progress=Math.max(0,Math.min(.98,(now-item.start)/Math.max(1,item.end-item.start)));
   const x=item.startX+(item.endX-item.startX)*progress;
   const y=item.startY+(item.endY-item.startY)*progress;
   item.dot.position.set(x,y);item.label.position.set(x,y-13);
  }
 };
 update();animation=update;app.ticker.add(update);
}
