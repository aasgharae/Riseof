import type {MapTile} from "./api.js";
// @ts-ignore — legacy procedural noise module is plain JavaScript.
import {makeNoise,fbm,hash2} from "./legacy-render/noise.js";
// @ts-ignore — hand-drawn terrain primitives shared with the legacy world renderer.
import {K,drawPine,drawOak,drawBush,drawHill,drawMountain} from "./legacy-render/scenery.js";
// @ts-ignore — hand-drawn stone castles used for player strongholds.
import {drawCastle} from "./legacy-render/castles.js";

type Point={x:number;y:number};
type Deco={x:number;y:number;s:number;k:number;v:number};
const WORLD_W=800,WORLD_H=560,WORLD_TILE_PX=30;
const factionColors:Record<string,string>={"siah-jamegan":"#25272d",daylamian:"#39804f",espahbadan:"#347da8",ziyarid:"#d5aa28",bavandid:"#8a603d"};
const factionNames:Record<string,string>={"siah-jamegan":"سیاه‌جامگان",daylamian:"دیلمیان",espahbadan:"اسپهبدان",ziyarid:"زیاریان",bavandid:"باوندیان"};
const factionPalettes:Record<string,{cloth:string;light:string;dark:string;trim:string;banner:string}>={
 "siah-jamegan":{cloth:"#292d35",light:"#59616b",dark:"#111820",trim:"#b7a58a",banner:"#25272d"},
 daylamian:{cloth:"#39804f",light:"#80a85e",dark:"#244d32",trim:"#d7c58c",banner:"#39804f"},
 espahbadan:{cloth:"#347da8",light:"#72a5c9",dark:"#1c3e66",trim:"#e0d1a2",banner:"#347da8"},
 ziyarid:{cloth:"#d5aa28",light:"#f0d36e",dark:"#76551d",trim:"#f8e6a5",banner:"#d5aa28"},
 bavandid:{cloth:"#8a603d",light:"#b98760",dark:"#4d3028",trim:"#d8c09a",banner:"#8a603d"}
};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
let cachedTerrain:ReturnType<typeof makeTerrain>|null=null;

function makeTerrain(){
 const canvas=document.createElement("canvas");canvas.width=WORLD_W;canvas.height=WORLD_H;
 const c=canvas.getContext("2d");if(!c)throw new Error("ساخت بافت زمین ناموفق بود");
 const img=c.createImageData(WORLD_W,WORLD_H),d=img.data,n1=makeNoise(1337),n2=makeNoise(9127),n3=makeNoise(77);
 const biome=new Uint8Array(WORLD_W*WORLD_H);
 for(let y=0;y<WORLD_H;y++)for(let x=0;x<WORLD_W;x++){
  const broad=fbm(n1,x*.012,y*.012,5),detail=n2(x*.055,y*.055),ridge=1-Math.abs(n3(x*.018+90,y*.018-40)-.5)*2,moist=fbm(n3,x*.021+140,y*.021+30,3);
  const elev=broad*.65+ridge*.25+detail*.1,idx=y*WORLD_W+x;let col:[number,number,number],kind=0;
  if(elev>.68){kind=4;col=elev>.79?[205,211,205]:[135,132,111]}
  else if(elev>.59){kind=3;col=[129,132,88]}
  else if(moist>.61&&elev<.59){kind=2;col=[62,105,61]}
  else if(moist>.52){kind=2;col=[82,123,67]}
  else if(detail<.28){kind=1;col=[158,139,94]}
  else{kind=0;col=[139,157,91]}
  const grain=(hash2(x*3+13,y*7-4)-.5)*13,shade=(n1(x*.06,y*.06)-.5)*12;
  d[idx*4]=clamp(col[0]+grain+shade,0,255);d[idx*4+1]=clamp(col[1]+grain+shade,0,255);d[idx*4+2]=clamp(col[2]+grain+shade*.65,0,255);d[idx*4+3]=255;biome[idx]=kind;
 }
 c.putImageData(img,0,0);
 // Natural terrain transitions, dry gullies and clearings; no rivers or lakes.
 c.globalAlpha=.13;
 for(let i=0;i<260;i++){const x=hash2(i,41)*WORLD_W,y=hash2(i+17,99)*WORLD_H,rx=18+hash2(i,8)*62;c.fillStyle=i%3?"#d8c28c":"#314c34";c.beginPath();c.ellipse(x,y,rx,rx*.48,hash2(i,4)*3.14,0,Math.PI*2);c.fill()}
 c.globalAlpha=1;
 const deco:Deco[]=[];
 for(let y=3;y<WORLD_H-3;y+=2)for(let x=3;x<WORLD_W-3;x+=2){
  const b=biome[y*WORLD_W+x],h=hash2(x*1.7,y*2.1),v=hash2(x+71,y-33);
  if(b===2){if(h<.66)deco.push({x:x+h*1.4,y:y+v,s:1.0+v*1.25,k:v>.52?K.OAK:K.PINE,v:h})}
  else if(b===0){if(h<.03)deco.push({x:x+h,y:y+v,s:.8+v*.5,k:K.OAK,v});else if(h<.075)deco.push({x,y:y+v,s:.6+v*.5,k:K.BUSH,v})}
  else if(b===1){if(h<.2)deco.push({x,y:y+v,s:.7+v*.5,k:K.HILL,v})}
  else if(b===3){if(h<.36)deco.push({x,y:y+v,s:1.1+v*1.5,k:K.MOUNT,v})}
  else if(b===4){if(h<.55)deco.push({x,y:y+v,s:1.4+v*1.8,k:K.PEAK,v})}
 }
 // Dense, soft forest canopy baked into the overview.
 for(let y=2;y<WORLD_H;y+=3)for(let x=2;x<WORLD_W;x+=3){const i=y*WORLD_W+x;if(biome[i]!==2)continue;const h=hash2(x+29,y-51);if(h>.68){c.fillStyle=h>.88?"#315a38":"#477044";c.beginPath();c.arc(x,y,1.1+h*1.6,0,Math.PI*2);c.fill();c.fillStyle="#7fa36a";c.beginPath();c.arc(x-.7,y-.8,.8,0,Math.PI*2);c.fill()}}
 const grid=new Map<string,Deco[]>();
 for(const o of deco){const key=Math.floor(o.x/16)+","+Math.floor(o.y/16),a=grid.get(key)??[];a.push(o);grid.set(key,a)}
 return{canvas,deco,grid};
}

function drawTribalCamp(c:CanvasRenderingContext2D,x:number,y:number,size:number,faction:string,t:number){
 const p=faction==="player-camp"?{cloth:"#3f8bd6",light:"#8fc9f0",dark:"#1c4f7b",trim:"#dcefff",banner:"#3f8bd6"}:(factionPalettes[faction]??factionPalettes["siah-jamegan"]!);
 const s=Math.max(.75,size);
 c.save();
 c.fillStyle="rgba(22,18,12,.28)";c.beginPath();c.ellipse(x,y+s*.12,s*1.22,s*.35,0,0,Math.PI*2);c.fill();
 // Five individually shaped tents: central command tent plus four distinct outer tents.
 const tent=(tx:number,ty:number,w:number,h:number,style:number,scale:number)=>{
  const ww=w*scale,hh=h*scale;
  c.fillStyle="rgba(0,0,0,.24)";c.beginPath();c.ellipse(tx,ty+1,ww*1.1,Math.max(1,ww*.2),0,0,Math.PI*2);c.fill();
  c.fillStyle=p.cloth;c.beginPath();
  if(style===0){c.moveTo(tx-ww,ty);c.lineTo(tx,ty-hh);c.lineTo(tx+ww,ty);c.closePath()}
  else if(style===1){c.moveTo(tx-ww,ty);c.lineTo(tx-ww*.72,ty-hh*.72);c.lineTo(tx,ty-hh*1.12);c.lineTo(tx+ww*.78,ty-hh*.7);c.lineTo(tx+ww,ty);c.closePath()}
  else if(style===2){c.moveTo(tx-ww,ty);c.lineTo(tx-ww*.55,ty-hh);c.lineTo(tx+ww*.55,ty-hh);c.lineTo(tx+ww,ty);c.closePath()}
  else if(style===3){c.moveTo(tx-ww,ty);c.quadraticCurveTo(tx-ww*.5,ty-hh*1.2,tx,ty-hh);c.quadraticCurveTo(tx+ww*.5,ty-hh*1.2,tx+ww,ty);c.closePath()}
  else{c.moveTo(tx-ww,ty);c.lineTo(tx-ww*.45,ty-hh*.65);c.lineTo(tx,ty-hh*1.18);c.lineTo(tx+ww*.45,ty-hh*.65);c.lineTo(tx+ww,ty);c.closePath()}
  c.fill();c.fillStyle=p.dark;c.beginPath();c.moveTo(tx,ty-hh);c.lineTo(tx+ww,ty);c.lineTo(tx+ww*.18,ty);c.closePath();c.fill();
  c.strokeStyle=p.trim;c.lineWidth=Math.max(.025,s*.035);c.beginPath();c.moveTo(tx,ty-hh*.82);c.lineTo(tx,ty);c.stroke();
  c.fillStyle="#211a13";c.beginPath();c.moveTo(tx-ww*.2,ty);c.lineTo(tx,ty-hh*.42);c.lineTo(tx+ww*.2,ty);c.closePath();c.fill();
  if(style===4){c.fillStyle=p.light;c.beginPath();c.arc(tx,ty-hh*1.15,Math.max(1,s*.045),0,Math.PI*2);c.fill()}
 };
 tent(x,y,s*.35,s*.47,0,1.0);
 tent(x-s*.62,y+s*.03,s*.29,s*.37,1,.92);
 tent(x+s*.62,y+s*.03,s*.29,s*.38,2,.92);
 tent(x-s*.34,y-s*.48,s*.27,s*.34,3,.88);
 tent(x+s*.35,y-s*.48,s*.28,s*.36,4,.88);
 // faction pennant and a small shared fire pit
 c.strokeStyle="#493522";c.lineWidth=Math.max(.025,s*.045);c.beginPath();c.moveTo(x,y-s*.52);c.lineTo(x,y-s*1.05);c.stroke();
 c.fillStyle=p.banner;c.beginPath();c.moveTo(x,y-s*1.04);c.lineTo(x+s*.36,y-s*.94+Math.sin(t*2.8)*s*.025);c.lineTo(x,y-s*.81);c.closePath();c.fill();
 c.fillStyle="#5c4128";c.beginPath();c.ellipse(x,y+s*.19,s*.15,s*.055,0,0,Math.PI*2);c.fill();
 c.fillStyle="rgba(255,154,58,.85)";c.beginPath();c.moveTo(x-s*.06,y+s*.18);c.quadraticCurveTo(x,y-s*.02,x+s*.06,y+s*.18);c.fill();
 c.restore();
}


function drawFactionCrest(c:CanvasRenderingContext2D,x:number,y:number,r:number,faction:string){
 c.save();c.fillStyle="#171b1b";c.strokeStyle="#d9c69a";c.lineWidth=Math.max(1,r*.09);
 c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();c.stroke();
 if(faction==="siah-jamegan"){
  c.fillStyle="#c8c0ad";c.beginPath();c.arc(x,y-r*.05,r*.48,0,Math.PI*2);c.fill();
  c.fillStyle="#171b1b";c.beginPath();c.arc(x-r*.18,y-r*.08,r*.09,0,Math.PI*2);c.arc(x+r*.18,y-r*.08,r*.09,0,Math.PI*2);c.fill();
  c.strokeStyle="#171b1b";c.lineWidth=Math.max(1,r*.09);c.beginPath();c.moveTo(x-r*.2,y+r*.22);c.lineTo(x+r*.2,y+r*.22);c.stroke();
 }else if(faction==="daylamian"){
  c.fillStyle="#39804f";c.beginPath();c.moveTo(x-r*.58,y);for(let i=1;i<12;i++){const a=i*Math.PI/6,rr=i%2?r*.42:r*.58;c.lineTo(x+Math.cos(a)*rr,y+Math.sin(a)*rr)}c.closePath();c.fill();
  c.fillStyle="#f3e5b7";c.beginPath();c.arc(x,y,r*.25,0,Math.PI*2);c.fill();
  c.fillStyle="#284b31";c.beginPath();c.arc(x-r*.09,y-r*.04,r*.035,0,Math.PI*2);c.arc(x+r*.09,y-r*.04,r*.035,0,Math.PI*2);c.fill();
 }else if(faction==="espahbadan"){
  c.fillStyle="#347da8";c.beginPath();c.moveTo(x-r*.55,y-r*.12);c.lineTo(x-r*.12,y-r*.22);c.lineTo(x,y-r*.5);c.lineTo(x+r*.12,y-r*.22);c.lineTo(x+r*.55,y-r*.12);c.lineTo(x+r*.2,y+r*.05);c.lineTo(x,y+r*.43);c.lineTo(x-r*.2,y+r*.05);c.closePath();c.fill();
  c.strokeStyle="#eaf4fb";c.lineWidth=Math.max(1,r*.1);c.beginPath();c.moveTo(x-r*.36,y-r*.25);c.lineTo(x,y+r*.12);c.lineTo(x+r*.36,y-r*.25);c.stroke();
 }else if(faction==="ziyarid"){
  c.fillStyle="#f1cf58";c.beginPath();c.arc(x,y,r*.48,-Math.PI/2,Math.PI/2);c.fill();
  c.fillStyle="#171b1b";c.beginPath();c.arc(x+r*.2,y-r*.12,r*.4,0,Math.PI*2);c.fill();
 }else{
  c.fillStyle="#e4bd58";for(let i=0;i<12;i++){const a=i*Math.PI/6;c.beginPath();c.moveTo(x+Math.cos(a)*r*.28,y+Math.sin(a)*r*.28);c.lineTo(x+Math.cos(a)*r*.68,y+Math.sin(a)*r*.68);c.lineTo(x+Math.cos(a+.12)*r*.28,y+Math.sin(a+.12)*r*.28);c.closePath();c.fill()}
  c.beginPath();c.arc(x,y,r*.29,0,Math.PI*2);c.fill();
 }
 c.restore();
}

function drawFactionTent(c:CanvasRenderingContext2D,x:number,y:number,w:number,faction:string){
 const p=factionPalettes[faction]??factionPalettes["siah-jamegan"]!,h=w*.72;
 c.save();c.fillStyle="rgba(0,0,0,.32)";c.beginPath();c.ellipse(x,y,w*.72,w*.18,0,0,Math.PI*2);c.fill();
 c.fillStyle=p.cloth;c.beginPath();
 if(faction==="siah-jamegan"){
  c.moveTo(x-w*.65,y);c.lineTo(x-w*.32,y-h*.72);c.lineTo(x,y-h);c.lineTo(x+w*.32,y-h*.72);c.lineTo(x+w*.65,y);c.closePath();
 }else if(faction==="daylamian"){
  c.moveTo(x-w*.68,y);c.quadraticCurveTo(x-w*.55,y-h*.9,x,y-h);c.quadraticCurveTo(x+w*.55,y-h*.9,x+w*.68,y);c.closePath();
 }else if(faction==="espahbadan"){
  c.moveTo(x-w*.62,y);c.lineTo(x-w*.48,y-h*.55);c.lineTo(x,y-h*1.18);c.lineTo(x+w*.48,y-h*.55);c.lineTo(x+w*.62,y);c.closePath();
 }else if(faction==="ziyarid"){
  c.moveTo(x-w*.68,y);c.quadraticCurveTo(x-w*.4,y-h*.45,x-w*.28,y-h*.72);c.quadraticCurveTo(x,y-h*1.15,x+w*.28,y-h*.72);c.quadraticCurveTo(x+w*.4,y-h*.45,x+w*.68,y);c.closePath();
 }else{
  c.moveTo(x-w*.68,y);c.lineTo(x-w*.55,y-h*.7);c.lineTo(x+w*.55,y-h*.7);c.lineTo(x+w*.68,y);c.closePath();
 }
 c.fill();c.fillStyle=p.dark;c.beginPath();c.moveTo(x,y-h);c.lineTo(x+w*.65,y);c.lineTo(x+w*.2,y);c.closePath();c.fill();
 c.strokeStyle=p.trim;c.lineWidth=Math.max(.6,w*.045);c.beginPath();c.moveTo(x,y-h*.8);c.lineTo(x,y);c.stroke();
 c.fillStyle="#211a13";c.beginPath();c.moveTo(x-w*.17,y);c.lineTo(x,y-h*.4);c.lineTo(x+w*.17,y);c.closePath();c.fill();
 c.restore();
}

function drawNpcStronghold(c:CanvasRenderingContext2D,x:number,y:number,screenScale:number,faction:string,t:number,level:number|null){
 const p=factionPalettes[faction]??factionPalettes["siah-jamegan"]!;
 const scale=Math.max(.001,screenScale),size=clamp(scale*1.45,8,44),w=size;
 c.save();c.translate(x,y);c.scale(1/scale,1/scale);
 drawCastle(c,0,0,size,p.banner,t,0,Math.max(1,Math.min(30,level??1)),{wall:p.dark,keep:p.light,shade:"rgba(0,0,0,.24)"});
 if(faction==="siah-jamegan"){
  c.fillStyle="#111820";for(const dx of [-.42,0,.42]){c.beginPath();c.moveTo(dx*w-w*.11,-w*.58);c.lineTo(dx*w,-w*1.03);c.lineTo(dx*w+w*.11,-w*.58);c.closePath();c.fill()}
 }else if(faction==="daylamian"){
  c.fillStyle="#3d7548";for(const dx of [-.42,.42]){c.beginPath();c.ellipse(dx*w,-w*.66,w*.13,w*.2,0,Math.PI,0);c.fill()}
  c.fillStyle="#9fbe78";c.beginPath();c.arc(0,-w*.94,w*.13,0,Math.PI*2);c.fill();
 }else if(faction==="espahbadan"){
  c.fillStyle="#2e6d9a";c.beginPath();c.moveTo(-w*.19,-w*.56);c.lineTo(0,-w*1.18);c.lineTo(w*.19,-w*.56);c.closePath();c.fill();
  c.strokeStyle="#a9d2eb";c.lineWidth=Math.max(1,w*.045);c.beginPath();c.moveTo(-w*.62,-w*.52);c.lineTo(-w*.2,-w*.78);c.lineTo(0,-w*.62);c.lineTo(w*.2,-w*.78);c.lineTo(w*.62,-w*.52);c.stroke();
 }else if(faction==="ziyarid"){
  c.fillStyle="#c69b28";c.beginPath();c.ellipse(0,-w*.72,w*.28,w*.24,0,Math.PI,0);c.fill();
  c.strokeStyle="#f5d96c";c.lineWidth=Math.max(1,w*.045);c.beginPath();c.arc(0,-w*1.03,w*.16,Math.PI*.2,Math.PI*1.8);c.stroke();
 }else{
  c.fillStyle="#805432";c.beginPath();c.roundRect(-w*.18,-w*.99,w*.36,w*.42,w*.08);c.fill();
  c.fillStyle="#d7a94b";for(let i=0;i<8;i++){const a=i*Math.PI/4;c.beginPath();c.moveTo(Math.cos(a)*w*.15,-w*.99+Math.sin(a)*w*.15);c.lineTo(Math.cos(a)*w*.29,-w*.99+Math.sin(a)*w*.29);c.lineTo(Math.cos(a+.18)*w*.15,-w*.99+Math.sin(a+.18)*w*.15);c.closePath();c.fill()}
  c.beginPath();c.arc(0,-w*.99,w*.15,0,Math.PI*2);c.fill();
 }
 drawFactionTent(c,-w*.48,w*.03,w*.34,faction);drawFactionCrest(c,0,-w*1.12,w*.2,faction);c.restore();
}

function drawPlayerMarker(c:CanvasRenderingContext2D,x:number,y:number,screenScale:number,color:string,t:number){
 const size=clamp(screenScale*1.35,18,42);
 c.save();c.translate(x,y);c.scale(1/screenScale,1/screenScale);drawCastle(c,0,0,size,color,t,0,0);c.restore();
}

export async function renderCanvasMap(host:HTMLElement,tiles:readonly MapTile[],center:Point,selected:MapTile|null,onSelect:(tile:MapTile)=>void,onEmpty:(x:number,y:number)=>void,_mode:"world"|"region"|"auto"="world",_onRegion?:(x:number,y:number)=>void,_onWorld?:()=>void){
 host.style.position="relative";host.style.overflow="hidden";host.style.touchAction="none";
 let canvas=host.querySelector<HTMLCanvasElement>("canvas.rise-map-canvas");
 if(!canvas){host.replaceChildren();canvas=document.createElement("canvas");canvas.className="rise-map-canvas";host.appendChild(canvas)}
 const ctx=canvas.getContext("2d");if(!ctx)throw new Error("مرورگر از Canvas 2D پشتیبانی نمی‌کند");
 const terrain=cachedTerrain??(cachedTerrain=makeTerrain());
 let zoom=1,cam={x:center.x,y:center.y},dragging=false,moved=false,last={x:0,y:0},disposed=false,raf=0,t=0,currentSelection=selected;
 const pointers=new Map<number,{x:number;y:number}>();let pinchDistance=0,pinchMid={x:0,y:0};
 const tools=document.createElement("div");tools.className="map-tools";
 tools.innerHTML='<div class="map-tools-group"><button type="button" data-map-zoom="in" aria-label="بزرگ‌نمایی">＋</button><button type="button" data-map-zoom="out" aria-label="کوچک‌نمایی">−</button></div><div class="map-tools-group map-tools-world"><button type="button" data-map-world="true">نمای کل جهان</button><button type="button" data-map-center="true">⌖ قلعه من</button></div><span class="map-hint">کشیدن نقشه • زوم پیوسته با دو انگشت</span>';
 host.querySelector(".map-tools")?.remove();host.appendChild(tools);
 const minZoom=(w:number,h:number)=>Math.min(w/WORLD_W,h/WORLD_H)/WORLD_TILE_PX*.96;
 const maxZoom=3;
 const resize=()=>{const r=host.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2);canvas!.width=Math.max(1,Math.round(r.width*d));canvas!.height=Math.max(1,Math.round(r.height*d));canvas!.style.width="100%";canvas!.style.height="100%"};
 const observer=new ResizeObserver(resize);observer.observe(host);resize();
 const scale=()=>WORLD_TILE_PX*zoom;
 const transform=(w:number,h:number)=>{const s=scale();return{s,ox:w/2-cam.x*s,oy:h/2-cam.y*s}};
 const fitWorld=()=>{const w=canvas!.clientWidth,h=canvas!.clientHeight;zoom=minZoom(w,h);cam={x:WORLD_W/2,y:WORLD_H/2}};
 const clampCamera=(w:number,h:number)=>{const s=scale(),hw=w/(2*s),hh=h/(2*s);cam.x=hw>=WORLD_W/2?WORLD_W/2:clamp(cam.x,hw,WORLD_W-hw);cam.y=hh>=WORLD_H/2?WORLD_H/2:clamp(cam.y,hh,WORLD_H-hh)};
 tools.querySelector('[data-map-zoom="in"]')!.addEventListener("click",()=>{zoom=clamp(zoom*1.25,minZoom(canvas!.clientWidth,canvas!.clientHeight),maxZoom)});
 tools.querySelector('[data-map-zoom="out"]')!.addEventListener("click",()=>{zoom=clamp(zoom/1.25,minZoom(canvas!.clientWidth,canvas!.clientHeight),maxZoom)});
 tools.querySelector("[data-map-world]")!.addEventListener("click",fitWorld);
 tools.querySelector("[data-map-center]")!.addEventListener("click",()=>{zoom=1;cam={x:center.x,y:center.y}});
 const draw=(time:number)=>{
  if(disposed)return;t=time/1000;
  const d=Math.min(window.devicePixelRatio||1,2),w=canvas!.width/d,h=canvas!.height/d;
  ctx!.setTransform(d,0,0,d,0,0);ctx!.clearRect(0,0,w,h);
  const bg=ctx!.createLinearGradient(0,0,w,h);bg.addColorStop(0,"#506d49");bg.addColorStop(.55,"#8a9560");bg.addColorStop(1,"#394f3b");ctx!.fillStyle=bg;ctx!.fillRect(0,0,w,h);
  clampCamera(w,h);
  const tr=transform(w,h),{s,ox,oy}=tr;
  const vx0=clamp(-ox/s,0,WORLD_W),vy0=clamp(-oy/s,0,WORLD_H),vx1=clamp((w-ox)/s,0,WORLD_W),vy1=clamp((h-oy)/s,0,WORLD_H);
  ctx!.save();ctx!.translate(ox,oy);ctx!.scale(s,s);
  ctx!.imageSmoothingEnabled=true;ctx!.imageSmoothingQuality="high";ctx!.drawImage(terrain.canvas,0,0);
  // Only draw detailed scenery in the visible area; the cached ground remains crisp when zoomed out.
  if(s>.18){
   const visible:Deco[]=[];
   for(let gy=Math.max(0,Math.floor(vy0/16));gy<=Math.min(34,Math.floor(vy1/16));gy++)
    for(let gx=Math.max(0,Math.floor(vx0/16));gx<=Math.min(49,Math.floor(vx1/16));gx++){
     const bucket=terrain.grid.get(gx+","+gy);if(bucket)for(const o of bucket)if(o.x>=vx0-3&&o.x<=vx1+3&&o.y>=vy0-4&&o.y<=vy1+4)visible.push(o)
    }
   visible.sort((a,b)=>a.y-b.y);
   for(const o of visible){if(o.k===K.PINE)drawPine(ctx!,o.x,o.y,o.s,o.v);else if(o.k===K.OAK)drawOak(ctx!,o.x,o.y,o.s,o.v);else if(o.k===K.BUSH)drawBush(ctx!,o.x,o.y,o.s,o.v);else if(o.k===K.HILL)drawHill(ctx!,o.x,o.y,o.s,o.v);else drawMountain(ctx!,o.x,o.y,o.s,o.k===K.PEAK,o.v)}
  }
  // Old top-down world-map feel: broad paths, territory hints and hand-drawn terrain.
  ctx!.strokeStyle="#b99b6d88";ctx!.lineWidth=1.5;ctx!.beginPath();ctx!.moveTo(35,470);ctx!.bezierCurveTo(180,410,250,475,370,350);ctx!.bezierCurveTo(480,260,590,340,760,95);ctx!.stroke();
  // Region labels are useful only once the player has zoomed in; never cover the world overview.
  if(s>1.35){
   for(const [i,key] of ["siah-jamegan","daylamian","espahbadan","ziyarid","bavandid"].entries()){
    const x=WORLD_W/2+Math.cos(i*Math.PI*2/5-Math.PI/2)*WORLD_W*.31,y=WORLD_H/2+Math.sin(i*Math.PI*2/5-Math.PI/2)*WORLD_H*.31;
    ctx!.font="bold "+(10/s)+"px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.lineWidth=2/s;ctx!.strokeStyle="#18251c99";ctx!.strokeText(factionNames[key]??key,x,y);ctx!.fillStyle=factionColors[key]??"#8c9b77";ctx!.fillText(factionNames[key]??key,x,y)
   }
  }
  for(const tile of tiles){
   const own=tile.kind==="player"&&tile.x===center.x&&tile.y===center.y;
   const col=tile.kind==="npc"?(factionColors[tile.faction??""]??"#66869b"):tile.kind==="camp"?"#4d9bd0":"#d4a84e";
   if(tile.kind==="npc"){
    const faction=tile.faction??"siah-jamegan";
    drawNpcStronghold(ctx!,tile.x,tile.y,s,faction,t,s>1.15?tile.level:null);
    // Keep faction names and level badges out of the overview; reveal them only at close zoom.
    if(s>1.75){ctx!.font="bold "+(10/s)+"px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.fillStyle="#fff0cf";ctx!.strokeStyle="#1d241b";ctx!.lineWidth=.8/s;const label=factionNames[faction]??"قبیله NPC";ctx!.strokeText(label,tile.x,tile.y+14/s);ctx!.fillText(label,tile.x,tile.y+14/s)}
   }else if(tile.kind==="camp"){
    const size=Math.max(4,Math.min(12,2+s*.2));drawTribalCamp(ctx!,tile.x,tile.y,size,"player-camp",t);
   }else{
    drawPlayerMarker(ctx!,tile.x,tile.y,s,col,t);
    if(s>1.55){ctx!.font="bold "+(10/s)+"px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.fillStyle="#fff0cf";ctx!.strokeStyle="#1d241b";ctx!.lineWidth=.8/s;const label=(tile.owner_name??tile.name).slice(0,16);ctx!.strokeText(label,tile.x,tile.y+Math.max(8/s,s*.85));ctx!.fillText(label,tile.x,tile.y+Math.max(8/s,s*.85))}
   }
   if(own){ctx!.strokeStyle="#fff0a8";ctx!.lineWidth=Math.max(.03,1.1/s);ctx!.beginPath();ctx!.arc(tile.x,tile.y,Math.max(.3,8/s),0,Math.PI*2);ctx!.stroke()}
   if(currentSelection?.x===tile.x&&currentSelection?.y===tile.y){ctx!.strokeStyle="#fff0a8";ctx!.lineWidth=Math.max(.04,2/s);ctx!.beginPath();ctx!.arc(tile.x,tile.y,Math.max(.35,10/s),0,Math.PI*2);ctx!.stroke()}
  }
  ctx!.restore();
  const vignette=ctx!.createRadialGradient(w/2,h/2,Math.min(w,h)*.35,w/2,h/2,Math.max(w,h)*.8);vignette.addColorStop(0,"#00000000");vignette.addColorStop(1,"#101a1690");ctx!.fillStyle=vignette;ctx!.fillRect(0,0,w,h);
  raf=requestAnimationFrame(draw);
 };
 const toWorld=(clientX:number,clientY:number)=>{const r=canvas!.getBoundingClientRect(),x=clientX-r.left,y=clientY-r.top,s=scale();return{x:(x-canvas!.clientWidth/2)/s+cam.x,y:(y-canvas!.clientHeight/2)/s+cam.y}};
 const down=(e:PointerEvent)=>{canvas!.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const p=[...pointers.values()];pinchDistance=Math.hypot(p[0]!.x-p[1]!.x,p[0]!.y-p[1]!.y);pinchMid={x:(p[0]!.x+p[1]!.x)/2,y:(p[0]!.y+p[1]!.y)/2};dragging=false;moved=true;return}dragging=true;moved=false;last={x:e.clientX,y:e.clientY}};
 const move=(e:PointerEvent)=>{if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size>=2){const p=[...pointers.values()],dist=Math.hypot(p[0]!.x-p[1]!.x,p[0]!.y-p[1]!.y),mid={x:(p[0]!.x+p[1]!.x)/2,y:(p[0]!.y+p[1]!.y)/2};if(pinchDistance>0){const ratio=dist/pinchDistance,oldScale=scale(),r=canvas!.getBoundingClientRect(),mx=pinchMid.x-r.left,my=pinchMid.y-r.top,anchor={x:(mx-canvas!.clientWidth/2)/oldScale+cam.x,y:(my-canvas!.clientHeight/2)/oldScale+cam.y};zoom=clamp(zoom*ratio,minZoom(canvas!.clientWidth,canvas!.clientHeight),maxZoom);const ns=scale();cam.x=anchor.x-(mx-canvas!.clientWidth/2)/ns;cam.y=anchor.y-(my-canvas!.clientHeight/2)/ns;cam.x-=(mid.x-pinchMid.x)/ns;cam.y-=(mid.y-pinchMid.y)/ns}pinchDistance=dist;pinchMid=mid;moved=true;return}if(!dragging)return;const dx=e.clientX-last.x,dy=e.clientY-last.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;if(moved){cam.x-=dx/scale();cam.y-=dy/scale()}last={x:e.clientX,y:e.clientY}};
 const up=(e:PointerEvent)=>{const wasPinching=pointers.size>=2;pointers.delete(e.pointerId);if(pointers.size<2)pinchDistance=0;if(wasPinching){dragging=false;moved=true;return}if(!dragging)return;dragging=false;if(!moved){const p=toWorld(e.clientX,e.clientY);let best:MapTile|null=null,dist=Infinity;for(const tile of tiles){const dd=Math.hypot(tile.x-p.x,tile.y-p.y);if(dd<dist){dist=dd;best=tile}}const threshold=Math.max(1.2,12/scale());if(best&&dist<threshold){currentSelection=best;onSelect(best)}else onEmpty(clamp(Math.floor(p.x),0,WORLD_W-1),clamp(Math.floor(p.y),0,WORLD_H-1))}};
 const wheel=(e:WheelEvent)=>{e.preventDefault();const r=canvas!.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top,old=scale(),anchor={x:(mx-canvas!.clientWidth/2)/old+cam.x,y:(my-canvas!.clientHeight/2)/old+cam.y};zoom=clamp(zoom*(e.deltaY<0?1.12:.89),minZoom(canvas!.clientWidth,canvas!.clientHeight),maxZoom);const ns=scale();cam.x=anchor.x-(mx-canvas!.clientWidth/2)/ns;cam.y=anchor.y-(my-canvas!.clientHeight/2)/ns};
 canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointermove",move);canvas.addEventListener("pointerup",up);canvas.addEventListener("pointercancel",up);canvas.addEventListener("wheel",wheel,{passive:false});
 raf=requestAnimationFrame(draw);
 return()=>{disposed=true;cancelAnimationFrame(raf);observer.disconnect();canvas?.removeEventListener("pointerdown",down);canvas?.removeEventListener("pointermove",move);canvas?.removeEventListener("pointerup",up);canvas?.removeEventListener("pointercancel",up);canvas?.removeEventListener("wheel",wheel);tools.remove()};
}
