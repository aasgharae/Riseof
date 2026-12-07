import { Application, Container, Graphics, Text } from "pixi.js";
import type { MapTile } from "./api.js";

export type MarchMarker = Readonly<{
 id:string;target_x:number;target_y:number;arrives_at:string;created_at:string;commander_code:string|null;
 status:string;result:Record<string,unknown>|null;
}>;

let application:Application|null=null;
let currentHost:HTMLElement|null=null;
let animation:(()=>void)|null=null;
let resizeObserver:ResizeObserver|null=null;
let wheelHandler:((event:WheelEvent)=>void)|null=null;
let pointerDown:((event:PointerEvent)=>void)|null=null;
let pointerMove:((event:PointerEvent)=>void)|null=null;
let pointerUp:((event:PointerEvent)=>void)|null=null;
let mapLayer:Container|null=null;
let zoom=1,dragging=false,lastPointer={x:0,y:0},moved=false;
const commanderMarks:Record<string,string>={lagerta:"⚔",ariana:"🐎",morgana:"✦",freya:"🛡",celine:"➶",rozhan:"♜",arthur:"♛",leon:"♞",dragon:"♨",victor:"♜",elric:"✧",kayan:"⚒"};
const factionColors:Record<string,number>={"siah-jamegan":0x343943,daylamian:0x347b51,espahbadan:0x397dbb,ziyarid:0xd5ad48,bavandid:0x98613e};
const terrainColors=[0x71834b,0x7b8b50,0x667b45,0x8d8750,0x9b895c,0x536f48,0x7c7950];
const hash=(x:number,y:number)=>{let n=(x*374761393+y*668265263)|0;n=(n^(n>>>13))*1274126177;return ((n^(n>>>16))>>>0)/4294967295};
const addText=(parent:Container,value:string,x:number,y:number,size:number,color=0xf5e7c7)=>{
 const t=new Text({text:value,style:{fontFamily:"Vazirmatn, Arial, sans-serif",fontSize:size,fill:color,fontWeight:"bold",align:"center",dropShadow:{color:0x171b16,alpha:.9,blur:3,distance:1}}});
 t.anchor.set(.5);t.position.set(x,y);parent.addChild(t);return t;
};
function diamond(g:Graphics,x:number,y:number,w:number,h:number,color:number,alpha=1){
 return g.poly([x,y-h/2,x+w/2,y,x,y+h/2,x-w/2,y]).fill({color,alpha});
}
function drawPine(parent:Container,x:number,y:number,s:number,shade:number){
 const g=new Graphics();
 g.ellipse(x+2,y+8*s,7*s,2.5*s).fill({color:0x1c291b,alpha:.35});
 g.poly([x,y-13*s,x-6*s,y-3*s,x-3*s,y-3*s,x-8*s,y+5*s,x+8*s,y+5*s,x+3*s,y-3*s,x+6*s,y-3*s]).fill(shade);
 g.moveTo(x,y-10*s).lineTo(x,y+3*s).stroke({color:0x9a9a5e,alpha:.35,width:1.2*s});
 parent.addChild(g);
}
function drawMountain(parent:Container,x:number,y:number,s:number){
 const g=new Graphics();
 g.ellipse(x+2,y+8*s,12*s,3*s).fill({color:0x26302b,alpha:.4});
 g.poly([x-13*s,y+7*s,x-3*s,y-11*s,x+2*s,y-3*s,x+8*s,y-15*s,x+17*s,y+7*s]).fill(0x696e67).stroke({color:0x343d3c,width:1.2});
 g.poly([x-3*s,y-11*s,x+2*s,y-3*s,x+8*s,y-15*s,x+6*s,y-5*s,x+2*s,y-1*s]).fill(0xd7d0b6);
 parent.addChild(g);
}
function drawCastle(parent:Container,x:number,y:number,color:number,isPlayer:boolean){
 const g=new Graphics();
 g.ellipse(x,y+9,13,4).fill({color:0x1b211c,alpha:.55});
 const stone=isPlayer?0xe2c58a:0xc9c2a8;
 g.poly([x-10,y-3,x,y-9,x+10,y-3,x+10,y+7,x-10,y+7]).fill(isPlayer?0x8b6a3e:0x66685d).stroke({color:0x2a2b25,width:1.4});
 g.rect(x-8,y-10,5,13).fill(stone).stroke({color:0x3a382e,width:1});
 g.rect(x+3,y-10,5,13).fill(stone).stroke({color:0x3a382e,width:1});
 g.rect(x-3,y-15,6,20).fill(isPlayer?0xa47c46:0x858477).stroke({color:0x34352f,width:1});
 for(const tx of [x-8,x-3,x+3])g.rect(tx,y-13,3,3).fill(stone);
 g.rect(x-2,y+1,4,6).fill(0x29251e);
 g.moveTo(x+1,y-18).lineTo(x+1,y-28).stroke({color:0x30281e,width:1.3});
 g.moveTo(x+2,y-27).lineTo(x+11,y-24).lineTo(x+2,y-20).fill(color);
 g.circle(x,y-2,15).stroke({color:isPlayer?0xffd56d:color,width:isPlayer?2.5:1.5,alpha:.85});
 parent.addChild(g);
}
function drawTribe(parent:Container,x:number,y:number,color:number){
 const g=new Graphics();
 g.ellipse(x,y+8,12,3.5).fill({color:0x1c241f,alpha:.5});
 g.circle(x,y-2,11).fill({color:0x222a2b,alpha:.95}).stroke({color,width:2});
 g.poly([x,y-9,x+7,y-3,x+5,y+6,x,y+10,x-5,y+6,x-7,y-3]).fill(color).stroke({color:0xe2d4ae,width:1});
 g.moveTo(x,y-6).lineTo(x,y+6).stroke({color:0xf1e7cf,width:1.4});
 g.moveTo(x-4,y-1).lineTo(x+4,y-1).stroke({color:0xf1e7cf,width:1.2});
 parent.addChild(g);
}
function drawCamp(parent:Container,x:number,y:number){
 const g=new Graphics();
 g.ellipse(x,y+8,11,3).fill({color:0x1c241f,alpha:.45});
 g.poly([x-10,y+5,x,y-8,x+10,y+5]).fill(0x9d7447).stroke({color:0xead3a1,width:1.2});
 g.poly([x-6,y+4,x,y-4,x+6,y+4]).fill(0x3b3327);
 g.moveTo(x,y-7).lineTo(x,y-17).stroke({color:0xe1d1a6,width:1});
 g.poly([x,y-17,x+8,y-14,x,y-11]).fill(0xc9a65c);
 parent.addChild(g);
}
function terrainAt(parent:Container,wx:number,wy:number,cx:number,cy:number,w:number,h:number){
 const n=hash(wx,wy),m=hash(wx+93,wy-47);
 let color=terrainColors[Math.floor(n*terrainColors.length)]!;
 const ridge=m>.91,forest=!ridge&&m>.66&&n>.28;
 if(ridge)color=0x777765;
 if(forest)color=0x526b43;
 diamond(new Graphics(),cx,cy,w,h,color);
 const tile=new Graphics();diamond(tile,cx,cy,w,h,color);tile.stroke({color:0xd9d3a3,alpha:.12,width:.7});parent.addChild(tile);
 if(ridge&&n>.94)drawMountain(parent,cx,cy-3,Math.min(w/38,1));
 else if(forest&&n>.75){drawPine(parent,cx-5,cy-2,.72,0x304b32);drawPine(parent,cx+5,cy+1,.58,0x3e5b36)}
 else if(n<.14){const rock=new Graphics();rock.ellipse(cx,cy+1,3,1.7).fill(0xb0a88a);rock.circle(cx-3,cy,1.5).fill(0xd0c7a5);parent.addChild(rock)}
 else if(n>.43&&n<.49){const scrub=new Graphics();scrub.circle(cx,cy,2).fill(0xb1a15e);scrub.circle(cx+3,cy+2,1.5).fill(0xc1aa63);parent.addChild(scrub)}
}
export async function renderPixiMap(host:HTMLElement,tiles:readonly MapTile[],center:{x:number;y:number},marches:readonly MarchMarker[],onSelect:(tile:MapTile)=>void,onEmpty:(x:number,y:number)=>void):Promise<void>{
 host.style.height="min(72vh, 680px)";host.style.minHeight="430px";host.style.width="100%";host.style.position="relative";host.style.overflow="hidden";
 if(!application){
  application=new Application();
  await application.init({background:0x344333,antialias:true,autoDensity:true,resolution:Math.min(window.devicePixelRatio||1,2),width:host.clientWidth||360,height:host.clientHeight||540});
  application.canvas.style.display="block";application.canvas.style.width="100%";application.canvas.style.height="100%";application.canvas.style.touchAction="none";
 }
 if(currentHost!==host){
  currentHost=host;host.replaceChildren(application.canvas);
  resizeObserver?.disconnect();resizeObserver=new ResizeObserver(()=>{if(!application||!currentHost)return;application.renderer.resize(Math.max(320,currentHost.clientWidth),Math.max(430,currentHost.clientHeight));if(mapLayer){mapLayer.position.set(application.screen.width/2,application.screen.height*.48)}});
  resizeObserver.observe(host);
 }
 const app=application;app.renderer.resize(Math.max(320,host.clientWidth),Math.max(430,host.clientHeight));
 if(animation){app.ticker.remove(animation);animation=null}
 if(wheelHandler)app.canvas.removeEventListener("wheel",wheelHandler);
 if(pointerDown)app.canvas.removeEventListener("pointerdown",pointerDown);
 if(pointerMove)app.canvas.removeEventListener("pointermove",pointerMove);
 if(pointerUp){app.canvas.removeEventListener("pointerup",pointerUp);app.canvas.removeEventListener("pointercancel",pointerUp)}
 app.stage.removeChildren().forEach(child=>child.destroy({children:true}));
 const bg=new Graphics().rect(0,0,app.screen.width,app.screen.height).fill(0x344333);app.stage.addChild(bg);
 const glow=new Graphics().ellipse(app.screen.width*.5,app.screen.height*.45,app.screen.width*.8,app.screen.height*.55).fill({color:0x9a9b5c,alpha:.13});app.stage.addChild(glow);
 const world=new Container();mapLayer=world;app.stage.addChild(world);
 const cols=25,rows=25,cw=40,ch=22,midX=12,midY=12;
 world.position.set(app.screen.width/2,app.screen.height*.47);
 world.scale.set(zoom);
 const occupied=new Set(tiles.map(t=>t.x+":"+t.y));
 const project=(gx:number,gy:number)=>({x:(gx-midX-gy+midY)*cw/2,y:(gx-midX+gy-midY)*ch/2});
 for(let gy=0;gy<rows;gy++)for(let gx=0;gx<cols;gx++){
  const wx=center.x+gx-midX,wy=center.y+gy-midY,p=project(gx,gy);
  const n=hash(wx,wy),c=terrainColors[Math.floor(n*terrainColors.length)]!;
  const tileG=new Graphics();
  diamond(tileG,p.x,p.y,cw,ch,c);tileG.stroke({color:0xe5d7a6,alpha:.16,width:.8});
  tileG.eventMode="static";tileG.cursor="pointer";tileG.on("pointertap",()=>{if(!moved&&!occupied.has(wx+":"+wy))onEmpty(wx,wy)});
  world.addChild(tileG);
  const m=hash(wx+21,wy+73);
  if(m>.90&&m<.94){drawMountain(world,p.x,p.y-2,.8)}
  else if(m>.73&&m<.80){drawPine(world,p.x-4,p.y-2,.6,0x385437);drawPine(world,p.x+5,p.y+1,.5,0x45613b)}
  else if(m>.43&&m<.46){const rock=new Graphics();rock.ellipse(p.x,p.y+1,3,2).fill(0xb4ad8d);world.addChild(rock)}
 }
 const tileSorted=[...tiles].sort((a,b)=>(a.x+a.y)-(b.x+b.y));
 for(const tile of tileSorted){
  const gx=tile.x-center.x+midX,gy=tile.y-center.y+midY;if(gx<0||gx>=cols||gy<0||gy>=rows)continue;
  const p=project(gx,gy),isNpc=tile.kind==="npc",isCamp=tile.kind==="camp";
  const color=isCamp?0x9d7447:isNpc?(factionColors[tile.faction??""]??0x54718c):0xd1a34f;
  const halo=new Graphics().circle(p.x,p.y-3,isNpc?13:15).fill({color,alpha:.18}).stroke({color,alpha:.7,width:1.2});world.addChild(halo);
  if(isCamp)drawCamp(world,p.x,p.y-3);else if(isNpc)drawTribe(world,p.x,p.y-3,color);else drawCastle(world,p.x,p.y-3,color,tile.membership_id!==null&&tile.membership_id!==undefined&&tile.owner_name===null);
  const hit=new Graphics().circle(p.x,p.y-4,18).fill({color:0xffffff,alpha:.001});hit.eventMode="static";hit.cursor="pointer";hit.on("pointertap",()=>{if(!moved)onSelect(tile)});world.addChild(hit);
  if(tile.owner_name)addText(world,tile.owner_name.slice(0,12),p.x,p.y+17,9,0xf8edcf);
  if(tile.level)addText(world,"Lv "+tile.level,p.x,p.y+27,8,0xffe0a0);
 }
 const routeLayer=new Container();world.addChild(routeLayer);
 const animated:Array<{dot:Graphics;label:Text;startX:number;startY:number;endX:number;endY:number;start:number;end:number}>=[];
 for(const march of marches.filter(m=>m.status==="marching")){
  const gx=march.target_x-center.x+midX,gy=march.target_y-center.y+midY;if(gx<0||gx>=cols||gy<0||gy>=rows)continue;
  const a=project(midX,midY),b=project(gx,gy),startX=a.x,startY=a.y-4,endX=b.x,endY=b.y-4;
  const line=new Graphics().moveTo(startX,startY).lineTo(endX,endY).stroke({color:0xf4cf78,width:2.5,alpha:.72});routeLayer.addChild(line);
  const dot=new Graphics().circle(0,0,6).fill(0xf4d17b).stroke({color:0x29352b,width:2});routeLayer.addChild(dot);
  const label=addText(routeLayer,commanderMarks[march.commander_code??""]??"⚔",0,0,15,0xffffff);
  animated.push({dot,label,startX,startY,endX,endY,start:new Date(march.created_at).getTime(),end:new Date(march.arrives_at).getTime()});
 }
 const update=()=>{const now=Date.now();for(const item of animated){const t=Math.max(0,Math.min(.98,(now-item.start)/Math.max(1,item.end-item.start)));const x=item.startX+(item.endX-item.startX)*t,y=item.startY+(item.endY-item.startY)*t;item.dot.position.set(x,y);item.label.position.set(x,y-15)}};
 update();animation=update;app.ticker.add(update);
 let pointerCount=0;
 pointerDown=(e:PointerEvent)=>{if(e.button!==0)return;dragging=true;moved=false;lastPointer={x:e.clientX,y:e.clientY};pointerCount++;app.canvas.setPointerCapture?.(e.pointerId)};
 pointerMove=(e:PointerEvent)=>{if(!dragging)return;const dx=e.clientX-lastPointer.x,dy=e.clientY-lastPointer.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;if(moved&&mapLayer){mapLayer.position.x+=dx;mapLayer.position.y+=dy}lastPointer={x:e.clientX,y:e.clientY}};
 pointerUp=()=>{dragging=false;pointerCount=0;window.setTimeout(()=>{moved=false},80)};
 wheelHandler=(e:WheelEvent)=>{e.preventDefault();zoom=Math.max(.48,Math.min(1.65,zoom*(e.deltaY<0?1.1:.9)));world.scale.set(zoom)};
 app.canvas.addEventListener("pointerdown",pointerDown);app.canvas.addEventListener("pointermove",pointerMove);app.canvas.addEventListener("pointerup",pointerUp);app.canvas.addEventListener("pointercancel",pointerUp);app.canvas.addEventListener("wheel",wheelHandler,{passive:false});
}