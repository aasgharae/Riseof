import { Application, Container, Graphics, Text } from "pixi.js";
import type { MapTile } from "./api.js";

let app:Application|null=null;
let appInit:Promise<Application>|null=null;
let camera={x:0,y:0};
let hostNow:HTMLElement|null=null;
let observer:ResizeObserver|null=null;
let wheel:((e:WheelEvent)=>void)|null=null;
let down:((e:PointerEvent)=>void)|null=null;
let move:((e:PointerEvent)=>void)|null=null;
let up:((e:PointerEvent)=>void)|null=null;
let worldLayer:Container|null=null;
let zoom=1,drag=false,dragged=false,last={x:0,y:0},overviewMode=false;
const factionColors:Record<string,number>={"siah-jamegan":0x252b31,daylamian:0x397d50,espahbadan:0x397bb7,ziyarid:0xd5ad45,bavandid:0x986044};
const factionNames:Record<string,string>={"siah-jamegan":"سیاه‌جامگان",daylamian:"دیلمیان",espahbadan:"اسپهبدان",ziyarid:"زیاریان",bavandid:"باوندیان"};
const terrain=[0x788653,0x82905a,0x6d804e,0x93875a,0x9a8a62,0x60794d,0x74834d,0x68794a];
const hash=(x:number,y:number)=>{let n=(x*374761393+y*668265263)|0;n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967295};
const poly=(g:Graphics,pts:number[],color:number,stroke=0)=>{g.poly(pts).fill(color);if(stroke)g.poly(pts).stroke({color:stroke,alpha:.65,width:1})};
function text(parent:Container,s:string,x:number,y:number,size:number,color=0xf4e7c8){const t=new Text({text:s,style:{fontFamily:"Vazirmatn,Arial,sans-serif",fontSize:size,fill:color,fontWeight:"bold",align:"center",dropShadow:{color:0x111811,alpha:.9,blur:3,distance:1}}});t.anchor.set(.5);t.position.set(x,y);parent.addChild(t);return t}
function diamond(g:Graphics,x:number,y:number,w:number,h:number,color:number){poly(g,[x,y-h/2,x+w/2,y,x,y+h/2,x-w/2,y],color)}
function drawTree(parent:Container,x:number,y:number,s:number,variant:number){const g=new Graphics();g.ellipse(x+2*s,y+9*s,9*s,3*s).fill({color:0x17251a,alpha:.42});g.rect(x-1.6*s,y-1*s,3.2*s,10*s).fill(0x725037);const palettes=[[0x294e32,0x3c693d,0x588047],[0x31543a,0x496e40,0x66834b],[0x3d5534,0x587444,0x789052]][variant%3]!;g.circle(x,y-5*s,9*s).fill(palettes[0]!);g.circle(x-5*s,y-1*s,6.5*s).fill(palettes[1]!);g.circle(x+5*s,y-1*s,6.5*s).fill(palettes[0]!);g.circle(x,y-9*s,5.5*s).fill(palettes[2]!);g.circle(x-2*s,y-10*s,2*s).fill({color:0xa8ad69,alpha:.32});parent.addChild(g)}
function drawRock(parent:Container,x:number,y:number,s:number){const g=new Graphics();g.ellipse(x+2*s,y+7*s,12*s,3*s).fill({color:0x1e2b26,alpha:.35});g.poly([x-12*s,y+6*s,x-5*s,y-7*s,x+1*s,y-2*s,x+7*s,y-13*s,x+14*s,y+6*s]).fill(0x74786c).stroke({color:0x424b42,width:1});g.poly([x-5*s,y-7*s,x+1*s,y-2*s,x+7*s,y-13*s,x+5*s,y-3*s,x,y+1*s]).fill(0xd5d0b8);parent.addChild(g)}
function drawRuin(parent:Container,x:number,y:number,s:number){const g=new Graphics();g.ellipse(x,y+7*s,10*s,2.5*s).fill({color:0x18251e,alpha:.35});g.rect(x-8*s,y-7*s,5*s,14*s).fill(0x9a9276).stroke({color:0x5a5748,width:1});g.rect(x+3*s,y-3*s,5*s,10*s).fill(0x817d69).stroke({color:0x5a5748,width:1});g.moveTo(x-8*s,y-7*s).lineTo(x-5*s,y-12*s).lineTo(x-3*s,y-7*s).stroke({color:0xaaa083,width:2});parent.addChild(g)}
function drawCastle(parent:Container,x:number,y:number,color:number,selected:boolean){const g=new Graphics();g.ellipse(x,y+13,19,5).fill({color:0x101a17,alpha:.55});g.poly([x-16,y-3,x,y-13,x+16,y-3,x+13,y+10,x-13,y+10]).fill(0x80613d).stroke({color:0x29291f,width:1.5});g.rect(x-13,y-15,7,22).fill(0xc9b98f).stroke({color:0x504936,width:1});g.rect(x+6,y-15,7,22).fill(0xb9aa82).stroke({color:0x504936,width:1});g.rect(x-4,y-20,8,26).fill(0xe0d0a5).stroke({color:0x504936,width:1});for(const xx of [x-13,x-6,x+6,x+10])g.rect(xx,y-17,3,4).fill(0xe6d5a9);g.rect(x-3,y+1,6,9).fill(0x30271c);g.moveTo(x,y-22).lineTo(x,y-37).stroke({color:0x3a3020,width:1.5});g.poly([x,y-36,x+13,y-32,x,y-27]).fill(color);g.circle(x,y-5,22).stroke({color:selected?0xfff1b5:color,alpha:selected?1:.7,width:selected?3:1.5});if(selected)g.circle(x,y-5,27).stroke({color:0xffdf83,alpha:.6,width:1});parent.addChild(g)}
function drawTribe(parent:Container,x:number,y:number,color:number,selected:boolean,faction:string){const g=new Graphics();g.ellipse(x,y+10,15,4).fill({color:0x17221d,alpha:.45});g.circle(x,y-4,15).fill({color:0x252d2d}).stroke({color:selected?0xffedb2:color,width:selected?3:2});g.poly([x,y-15,x+10,y-5,x+7,y+8,x,y+13,x-7,y+8,x-10,y-5]).fill(color).stroke({color:0xe6d8b8,width:1});if(faction==="ziyarid"){g.circle(x-1,y-5,6).fill(0xffedbd);g.circle(x+3,y-8,6).fill(color)}else if(faction==="bavandid"){g.circle(x,y-5,4).fill(0xffe4a0).stroke({color:0x4a3427,width:1});for(let a=0;a<8;a++){const t=a*Math.PI/4,ax=x+Math.cos(t)*7,ay=y-5+Math.sin(t)*7,bx=x+Math.cos(t)*10,by=y-5+Math.sin(t)*10;g.moveTo(ax,ay).lineTo(bx,by).stroke({color:0xffe4a0,width:1.5})}}else{g.moveTo(x,y-10).lineTo(x,y+8).stroke({color:0xf5e8c8,width:1.6});g.moveTo(x-5,y-3).lineTo(x+5,y-3).stroke({color:0xf5e8c8,width:1.3})}parent.addChild(g)}
function drawCamp(parent:Container,x:number,y:number,selected:boolean){const g=new Graphics();g.ellipse(x,y+9,14,4).fill({color:0x17221d,alpha:.4});g.poly([x-13,y+7,x,y-11,x+13,y+7]).fill(0x94653d).stroke({color:0xe5c58a,width:1.3});g.poly([x-6,y+6,x,y-3,x+6,y+6]).fill(0x302a22);g.moveTo(x,y-10).lineTo(x,y-23).stroke({color:0xe7d5a7,width:1.2});g.poly([x,y-23,x+10,y-19,x,y-15]).fill(0xc9a24e);if(selected)g.circle(x,y,22).stroke({color:0xffedb2,width:2});parent.addChild(g)}
function addTerrain(parent:Container,x:number,y:number,wx:number,wy:number,w:number,h:number){const n=hash(wx,wy),m=hash(wx+61,wy-37);let color=terrain[Math.floor(n*terrain.length)]!;if(m>.94)color=0x777866;else if(m>.69&&n>.25)color=0x526d45;else if(n<.12)color=0x8c8058;const base=new Graphics();diamond(base,x,y,w,h,color);base.poly([x,y-h/2,x+w/2,y,x,y+h/2,x-w/2,y]).stroke({color:0xe4d6a6,alpha:.19,width:.8});parent.addChild(base);
 const detail=hash(wx+17,wy+29);if(m>.94&&detail>.32)drawRock(parent,x,y-3,.82);else if(m>.69&&n>.25){drawTree(parent,x-7,y-2,.78,Math.floor(n*3));drawTree(parent,x+8,y+3,.62,1);if(detail>.72)drawTree(parent,x+1,y-7,.48,2)}else if(detail>.45&&detail<.51)drawRuin(parent,x,y-2,.78);else{const fleck=new Graphics();for(let i=0;i<3;i++){const ox=(hash(wx+i*7,wy-i*5)-.5)*w*.55,oy=(hash(wx-i*3,wy+i*11)-.5)*h*.45;fleck.circle(x+ox,y+oy,1).fill({color:0xe1d29b,alpha:.24})}parent.addChild(fleck)}}
export async function renderPixiMap(host:HTMLElement,tiles:readonly MapTile[],center:{x:number;y:number},selected:MapTile|null,onSelect:(tile:MapTile)=>void,onEmpty:(x:number,y:number)=>void,mode:"world"|"region"|"auto"="auto",onRegion?:(x:number,y:number)=>void,onWorld?:()=>void):Promise<void>{
 host.style.position="relative";host.style.overflow="hidden";host.style.touchAction="none";
 if(!appInit){const instance=new Application();appInit=instance.init({background:0x354a39,antialias:true,autoDensity:true,resolution:Math.min(window.devicePixelRatio||1,2),width:Math.max(320,host.clientWidth),height:Math.max(430,host.clientHeight),powerPreference:"high-performance"}).then(()=>{app=instance;instance.canvas.style.display="block";instance.canvas.style.width="100%";instance.canvas.style.height="100%";instance.canvas.style.touchAction="none";return instance}).catch(error=>{appInit=null;throw error})}const pixi=await appInit!;app=pixi;
 if(hostNow!==host){hostNow=host;host.replaceChildren(pixi.canvas);observer?.disconnect();observer=new ResizeObserver(()=>{const current=app;if(!current||!hostNow)return;current.renderer.resize(Math.max(320,hostNow.clientWidth),Math.max(430,hostNow.clientHeight));if(worldLayer){if(overviewMode){zoom=Math.min((current.screen.width-24)/800,(current.screen.height-100)/560);worldLayer.scale.set(zoom);worldLayer.position.set((current.screen.width-800*zoom)/2,Math.max(58,(current.screen.height-560*zoom)/2))}else worldLayer.position.set(current.screen.width/2+camera.x,current.screen.height*.49+camera.y)}});observer.observe(host)}
 pixi.renderer.resize(Math.max(320,host.clientWidth),Math.max(430,host.clientHeight));
 let tools=host.querySelector<HTMLElement>(".map-tools");
 if(!tools){tools=document.createElement("div");tools.className="map-tools";tools.innerHTML='<div class="map-mode-actions"><button type="button" data-map-region="true">نمای منطقه</button><button type="button" data-map-world="true">کل جهان</button></div><div class="map-tools-group"><button type="button" data-map-zoom="in" aria-label="بزرگ‌نمایی">＋</button><button type="button" data-map-zoom="out" aria-label="کوچک‌نمایی">−</button></div><button type="button" data-map-center="true" aria-label="بازگشت به مرکز قلعه">⌖ <span>مرکز قلعه</span></button><span class="map-hint">حرکت: کشیدن نقشه • زوم: دو انگشت یا دکمه‌ها</span>';host.appendChild(tools);

 }
 if(wheel)pixi.canvas.removeEventListener("wheel",wheel);if(down)pixi.canvas.removeEventListener("pointerdown",down);if(move)pixi.canvas.removeEventListener("pointermove",move);if(up){pixi.canvas.removeEventListener("pointerup",up);pixi.canvas.removeEventListener("pointercancel",up)}
 pixi.stage.removeChildren().forEach(c=>c.destroy({children:true}));const w=pixi.screen.width,h=pixi.screen.height;
 const backdrop=new Graphics().rect(0,0,w,h).fill(0x344735);pixi.stage.addChild(backdrop);
 const haze=new Graphics().ellipse(w*.48,h*.43,w*.72,h*.54).fill({color:0xc5b77b,alpha:.09});pixi.stage.addChild(haze);
 const cols=25,rows=25,cw=48,ch=28,mid=12;const world=new Container();worldLayer=world;world.position.set(w/2+camera.x,h*.5+camera.y);world.scale.set(zoom);pixi.stage.addChild(world);
 const project=(gx:number,gy:number)=>({x:(gx-gy)*cw/2,y:(gx+gy-24)*ch/2});
 const isWorldOverview=mode==="world"||(mode==="auto"&&tiles.length>30);overviewMode=isWorldOverview;let overviewFit=1;
 tools.querySelector<HTMLButtonElement>("[data-map-region]")!.hidden=!isWorldOverview;tools.querySelector<HTMLButtonElement>("[data-map-world]")!.hidden=isWorldOverview;

 tools.querySelector<HTMLButtonElement>('[data-map-region]')!.onclick=()=>onRegion?.(selected?.x??center.x,selected?.y??center.y);
 tools.querySelector<HTMLButtonElement>('[data-map-world]')!.onclick=()=>onWorld?.();
 tools.querySelector<HTMLButtonElement>('[data-map-zoom="in"]')!.onclick=()=>{zoom=Math.min(isWorldOverview?8:1.65,zoom*1.2);worldLayer?.scale.set(zoom)};
 tools.querySelector<HTMLButtonElement>('[data-map-zoom="out"]')!.onclick=()=>{zoom=Math.max(isWorldOverview?overviewFit*.75:.48,zoom/1.2);worldLayer?.scale.set(zoom)};
 tools.querySelector<HTMLButtonElement>('[data-map-center]')!.onclick=()=>{camera={x:0,y:0};zoom=isWorldOverview?overviewFit:1;worldLayer?.scale.set(zoom);if(worldLayer)worldLayer.position.set(isWorldOverview?(pixi.screen.width-800*zoom)/2:pixi.screen.width/2,isWorldOverview?Math.max(58,(pixi.screen.height-560*zoom)/2):pixi.screen.height*.5)};

 if(isWorldOverview){
  const worldW=800,worldH=560;
  overviewFit=Math.min((w-24)/worldW,(h-100)/worldH);
  zoom=overviewFit;
  camera={x:0,y:0};
  world.position.set((w-worldW*zoom)/2,Math.max(58,(h-worldH*zoom)/2));
  world.scale.set(zoom);
  const ground=new Graphics();
  ground.rect(0,0,worldW,worldH).fill(0xb7a36c);
  for(let gy=0;gy<56;gy++)for(let gx=0;gx<80;gx++){
   const n=hash(gx*10,gy*10),m=hash(gx+91,gy-17);
   const c=m>.92?0x8e8a70:n>.73?0x6e8b50:n<.19?0xc0a16b:0x9ca96a;
   ground.rect(gx*10,gy*10,10.5,10.5).fill(c);
   if(m>.91){ground.circle(gx*10+5,gy*10+5,1.8).fill(0x696d63)}
   else if(n>.73){ground.circle(gx*10+3,gy*10+4,1.7).fill(0x426b3e);ground.circle(gx*10+7,gy*10+7,1.8).fill(0x355d38)}
   else if(n<.19){ground.circle(gx*10+5,gy*10+5,1.4).fill(0xd0b27a)}
  }
  for(let gx=0;gx<=800;gx+=100)ground.moveTo(gx,0).lineTo(gx,560).stroke({color:0xead8a6,alpha:.18,width:1});
  for(let gy=0;gy<=560;gy+=100)ground.moveTo(0,gy).lineTo(800,gy).stroke({color:0xead8a6,alpha:.18,width:1});
  const trail=new Graphics();trail.moveTo(20,440).bezierCurveTo(180,390,220,470,350,380).bezierCurveTo(480,290,570,340,780,180).stroke({color:0xe1c38d,alpha:.34,width:3});world.addChild(ground);world.addChild(trail);
  world.eventMode="static";world.hitArea={contains:(x:number,y:number)=>x>=0&&y>=0&&x<=800&&y<=560};
  world.on("pointertap",(e:any)=>{const p=e.getLocalPosition(world);const tx=Math.max(0,Math.min(799,Math.floor(p.x))),ty=Math.max(0,Math.min(559,Math.floor(p.y)));if(!dragged&&!tiles.some(t=>t.x===tx&&t.y===ty))onEmpty(tx,ty)});
  const markerLayer=new Container();world.addChild(markerLayer);
  for(const tile of tiles){
   const isOwn=tile.x===center.x&&tile.y===center.y;
   const isNpc=tile.kind==="npc",isCamp=tile.kind==="camp";
   const color=isCamp?0x9d7447:isNpc?(factionColors[tile.faction??""]??0x64839b):0x9c3e2e;
   const r=isNpc?2.8/zoom:isCamp?5/zoom:6.5/zoom;
   const marker=new Graphics();
   marker.circle(tile.x,tile.y,r+1.4).fill({color:0x29251d,alpha:.26});
   marker.circle(tile.x,tile.y,r).fill(color).stroke({color:isOwn?0xffefb4:0xf2dfb6,width:isOwn?1.7:.7});
   if(isOwn)marker.circle(tile.x,tile.y,7).stroke({color:0xffe6a1,width:1.2,alpha:.95});
   marker.eventMode="static";marker.cursor="pointer";marker.on("pointertap",(e:any)=>{e.stopPropagation();if(!dragged)onSelect(tile)});
   markerLayer.addChild(marker);
  }
  const ownMark=new Graphics().circle(center.x,center.y,10/zoom).stroke({color:0xffe7a0,width:1.4});
  world.addChild(ownMark);
 }else{
  const occupied=new Set(tiles.map(t=>t.x+":"+t.y));
  for(let gy=0;gy<rows;gy++)for(let gx=0;gx<cols;gx++){const wx=center.x+gx-mid,wy=center.y+gy-mid,p=project(gx,gy);const shadow=new Graphics();diamond(shadow,p.x+1,p.y+4,cw,ch,0x1a2a20);shadow.alpha=.28;world.addChild(shadow);addTerrain(world,p.x,p.y,wx,wy,cw,ch);const hit=new Graphics();diamond(hit,p.x,p.y,cw,ch,0xffffff);hit.alpha=.001;hit.eventMode="static";hit.cursor="pointer";hit.on("pointertap",()=>{if(!dragged&&!occupied.has(wx+":"+wy))onEmpty(wx,wy)});world.addChild(hit)}
  const ordered=[...tiles].sort((a,b)=>(a.x+a.y)-(b.x+b.y));for(const tile of ordered){const gx=tile.x-center.x+mid,gy=tile.y-center.y+mid;if(gx<0||gx>=cols||gy<0||gy>=rows)continue;const p=project(gx,gy),isNpc=tile.kind==="npc",isCamp=tile.kind==="camp",isSelected=selected?.x===tile.x&&selected?.y===tile.y;const color=isCamp?0x9d7447:isNpc?(factionColors[tile.faction??""]??0x64839b):0xd0a653;const halo=new Graphics().circle(p.x,p.y-5,isNpc?22:25).fill({color,alpha:.16}).stroke({color,alpha:.62,width:1.2});world.addChild(halo);if(isCamp)drawCamp(world,p.x,p.y-5,isSelected);else if(isNpc)drawTribe(world,p.x,p.y-5,color,isSelected,tile.faction??"");else drawCastle(world,p.x,p.y-5,color,isSelected);const hit=new Graphics().circle(p.x,p.y-5,25).fill({color:0xffffff,alpha:.001});hit.eventMode="static";hit.cursor="pointer";hit.on("pointertap",()=>{if(!dragged)onSelect(tile)});world.addChild(hit);if(tile.owner_name)text(world,tile.owner_name.slice(0,12),p.x,p.y+22,9,0xfff0cf);else if(isNpc)text(world,factionNames[tile.faction??""]??tile.name.slice(0,12),p.x,p.y+21,8,color);if(tile.level)text(world,"سطح "+tile.level,p.x,p.y+32,8,0xffdfa0)}
 }
 const pointers=new Map<number,{x:number;y:number}>();let pinchDistance=0;
 down=(e:PointerEvent)=>{if(e.button!==0&&e.pointerType==="mouse")return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===1){drag=true;dragged=false;last={x:e.clientX,y:e.clientY}}else if(pointers.size===2){const a=[...pointers.values()];pinchDistance=Math.hypot(a[0]!.x-a[1]!.x,a[0]!.y-a[1]!.y);drag=false}pixi.canvas.setPointerCapture?.(e.pointerId)};
 move=(e:PointerEvent)=>{if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size>=2){const a=[...pointers.values()],d=Math.hypot(a[0]!.x-a[1]!.x,a[0]!.y-a[1]!.y);if(pinchDistance>0&&d>0){zoom=Math.max(isWorldOverview?overviewFit*.75:.48,Math.min(isWorldOverview?8:1.65,zoom*d/pinchDistance));worldLayer?.scale.set(zoom);dragged=true}pinchDistance=d;return}if(!drag)return;const dx=e.clientX-last.x,dy=e.clientY-last.y;if(Math.abs(dx)+Math.abs(dy)>4)dragged=true;if(dragged&&worldLayer){camera.x+=dx;camera.y+=dy;worldLayer.position.x+=dx;worldLayer.position.y+=dy}last={x:e.clientX,y:e.clientY}};
 up=(e:PointerEvent)=>{pointers.delete(e.pointerId);if(pointers.size<2)pinchDistance=0;drag=pointers.size===1;if(!drag&&dragged)window.setTimeout(()=>{dragged=false},120)};
 wheel=(e:WheelEvent)=>{e.preventDefault();zoom=Math.max(isWorldOverview?overviewFit*.75:.48,Math.min(isWorldOverview?8:1.65,zoom*(e.deltaY<0?1.12:.88)));world.scale.set(zoom)};pixi.canvas.addEventListener("pointerdown",down);pixi.canvas.addEventListener("pointermove",move);pixi.canvas.addEventListener("pointerup",up);pixi.canvas.addEventListener("pointercancel",up);pixi.canvas.addEventListener("wheel",wheel,{passive:false});
}