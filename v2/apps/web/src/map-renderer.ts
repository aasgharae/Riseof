import type {MapTile} from "./api.js";
// @ts-ignore — shared original hand-drawn terrain primitives.
import {makeNoise,fbm,hash2} from "./legacy-render/noise.js";
// @ts-ignore — shared original vector forest, hill and mountain artwork.
import {K,drawPine,drawOak,drawBush,drawHill,drawMountain} from "./legacy-render/scenery.js";
// @ts-ignore — original hand-drawn stone castles and flags.
import {drawCastle} from "./legacy-render/castles.js";
type Point={x:number;y:number};
const WORLD_W=800,WORLD_H=560;
const factionColors:Record<string,string>={"siah-jamegan":"#252b31",daylamian:"#397d50",espahbadan:"#397bb7",ziyarid:"#d5ad45",bavandid:"#986044"};
const factionNames:Record<string,string>={"siah-jamegan":"سیاه‌جامگان",daylamian:"دیلمیان",espahbadan:"اسپهبدان",ziyarid:"زیاریان",bavandid:"باوندیان"};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
type Deco={x:number;y:number;s:number;k:number;v:number};
let cachedTerrain:ReturnType<typeof makeTerrain>|null=null;
function makeTerrain(){
 const canvas=document.createElement("canvas");canvas.width=WORLD_W;canvas.height=WORLD_H;
 const c=canvas.getContext("2d");if(!c)throw new Error("ساخت بافت زمین ناموفق بود");
 const img=c.createImageData(WORLD_W,WORLD_H),d=img.data,n1=makeNoise(1337),n2=makeNoise(9127),n3=makeNoise(77);
 const biome=new Uint8Array(WORLD_W*WORLD_H);
 for(let y=0;y<WORLD_H;y++)for(let x=0;x<WORLD_W;x++){
  const broad=fbm(n1,x*.012,y*.012,4),detail=n2(x*.055,y*.055),ridge=1-Math.abs(n3(x*.018+90,y*.018-40)-.5)*2,moist=fbm(n3,x*.021+140,y*.021+30,3);
  const elev=broad*.65+ridge*.25+detail*.1,idx=y*WORLD_W+x;let col:[number,number,number],kind=0;
  if(elev>.68){kind=4;const snow=elev>.79;col=snow?[205,211,205]:[135,132,111]}
  else if(elev>.59){kind=3;col=[129,132,88]}
  else if(moist>.61&&elev<.59){kind=2;col=[62,105,61]}
  else if(moist>.52){kind=2;col=[82,123,67]}
  else if(detail<.28){kind=1;col=[158,139,94]}
  else{kind=0;col=[139,157,91]}
  const grain=(hash2(x*3+13,y*7-4)-.5)*13,shade=(n1(x*.06,y*.06)-.5)*12;
  d[idx*4]=clamp(col[0]+grain+shade,0,255);d[idx*4+1]=clamp(col[1]+grain+shade,0,255);d[idx*4+2]=clamp(col[2]+grain+shade*.65,0,255);d[idx*4+3]=255;biome[idx]=kind;
 }
 c.putImageData(img,0,0);
 // Broad, soft terrain patches and stony escarpments — intentionally no rivers.
 c.globalAlpha=.12;
 for(let i=0;i<220;i++){const x=hash2(i,41)*WORLD_W,y=hash2(i+17,99)*WORLD_H,r=20+hash2(i,8)*60;c.fillStyle=i%3?"#d8c28c":"#314c34";c.beginPath();c.ellipse(x,y,r,r*.48,hash2(i,4)*3.14,0,Math.PI*2);c.fill()}
 c.globalAlpha=1;
 const deco:Deco[]=[];
 for(let y=3;y<WORLD_H-3;y+=2)for(let x=3;x<WORLD_W-3;x+=2){
  const b=biome[y*WORLD_W+x],h=hash2(x*1.7,y*2.1),v=hash2(x+71,y-33);
  if(b===2){if(h<.62)deco.push({x:x+h*1.4,y:y+v,s:1.0+v*1.25,k:v>.52?K.OAK:K.PINE,v:h})}
  else if(b===0){if(h<.025)deco.push({x:x+h,y:y+v,s:.8+v*.5,k:K.OAK,v});else if(h<.065)deco.push({x,y:y+v,s:.6+v*.5,k:K.BUSH,v})}
  else if(b===1){if(h<.2)deco.push({x,y:y+v,s:.7+v*.5,k:K.HILL,v})}
  else if(b===3){if(h<.36)deco.push({x,y:y+v,s:1.1+v*1.5,k:K.MOUNT,v})}
  else if(b===4){if(h<.55)deco.push({x,y:y+v,s:1.4+v*1.8,k:K.PEAK,v})}
 }
 // Bake small forest canopies into the terrain so the overview remains textured.
 for(let y=2;y<WORLD_H;y+=3)for(let x=2;x<WORLD_W;x+=3){const i=y*WORLD_W+x;if(biome[i]!==2)continue;const h=hash2(x+29,y-51);if(h>.68){c.fillStyle=h>.88?"#315a38":"#477044";c.beginPath();c.arc(x,y,1.1+h*1.6,0,Math.PI*2);c.fill();c.fillStyle="#7fa36a";c.beginPath();c.arc(x-.7,y-.8,.8,0,Math.PI*2);c.fill();}}
 const grid=new Map<string,Deco[]>();
 for(const o of deco){const key=Math.floor(o.x/16)+","+Math.floor(o.y/16);const a=grid.get(key)??[];a.push(o);grid.set(key,a);}
 return{canvas,biome,deco,grid};
}
export async function renderCanvasMap(host:HTMLElement,tiles:readonly MapTile[],center:Point,selected:MapTile|null,onSelect:(tile:MapTile)=>void,onEmpty:(x:number,y:number)=>void,mode:"world"|"region"|"auto"="auto",onRegion?:(x:number,y:number)=>void,onWorld?:()=>void){
 host.style.position="relative";host.style.overflow="hidden";host.style.touchAction="none";
 let canvas=host.querySelector<HTMLCanvasElement>("canvas.rise-map-canvas");if(!canvas){host.replaceChildren();canvas=document.createElement("canvas");canvas.className="rise-map-canvas";host.appendChild(canvas)}
 const ctx=canvas.getContext("2d");if(!ctx)throw new Error("مرورگر از Canvas 2D پشتیبانی نمی‌کند");
 const terrain=cachedTerrain??(cachedTerrain=makeTerrain()),worldMode=mode==="world"||(mode==="auto"&&tiles.length>30);
 let zoom=1,offset={x:0,y:0},dragging=false,moved=false,last={x:0,y:0},disposed=false,raf=0,t=0,currentSelection=selected,pointers=new Map<number,{x:number;y:number}>(),pinchDistance=0;
 const tools=document.createElement("div");tools.className="map-tools";tools.innerHTML='<div class="map-mode-actions"><button type="button" data-map-region="true">نمای منطقه</button><button type="button" data-map-world="true">کل جهان</button></div><div class="map-tools-group"><button type="button" data-map-zoom="in">＋</button><button type="button" data-map-zoom="out">−</button></div><button type="button" data-map-center="true">⌖ <span>مرکز قلعه</span></button><span class="map-hint">حرکت: کشیدن نقشه • بزرگ‌نمایی: دو انگشت یا دکمه‌ها</span>';
 tools.querySelector<HTMLButtonElement>("[data-map-region]")!.hidden=!worldMode;tools.querySelector<HTMLButtonElement>("[data-map-world]")!.hidden=worldMode;host.querySelector(".map-tools")?.remove();host.appendChild(tools);
 tools.querySelector("[data-map-region]")!.addEventListener("click",()=>onRegion?.(selected?.x??center.x,selected?.y??center.y));
 tools.querySelector("[data-map-world]")!.addEventListener("click",()=>onWorld?.());
 tools.querySelector('[data-map-zoom="in"]')!.addEventListener("click",()=>{zoom=clamp(zoom*1.25,.25,12)});
 tools.querySelector('[data-map-zoom="out"]')!.addEventListener("click",()=>{zoom=clamp(zoom/1.25,.25,12)});
 tools.querySelector("[data-map-center]")!.addEventListener("click",()=>{zoom=1;offset={x:0,y:0}});
 const resize=()=>{const r=host.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2);canvas!.width=Math.max(1,Math.round(r.width*d));canvas!.height=Math.max(1,Math.round(r.height*d));canvas!.style.width="100%";canvas!.style.height="100%"};
 const observer=new ResizeObserver(resize);observer.observe(host);resize();
 const worldTransform=(w:number,h:number)=>{const fit=Math.min(w/WORLD_W,h/WORLD_H),s=fit*zoom,ox=(w-WORLD_W*s)/2+offset.x,oy=(h-WORLD_H*s)/2+offset.y;return{s,ox,oy}};
 const regionProject=(gx:number,gy:number,cell:number,w:number,h:number)=>({x:w/2+offset.x+(gx-12)*cell*.92-(gy-12)*cell*.92,y:h/2+offset.y+(gx-12)*cell*.48+(gy-12)*cell*.48});
 const draw=(time:number)=>{if(disposed)return;t=time/1000;const d=Math.min(window.devicePixelRatio||1,2),w=canvas!.width/d,h=canvas!.height/d;ctx!.setTransform(d,0,0,d,0,0);ctx!.clearRect(0,0,w,h);
  const bg=ctx!.createLinearGradient(0,0,w,h);bg.addColorStop(0,"#506d49");bg.addColorStop(.55,"#8a9560");bg.addColorStop(1,"#394f3b");ctx!.fillStyle=bg;ctx!.fillRect(0,0,w,h);
  if(worldMode){
   const tr=worldTransform(w,h),{s,ox,oy}=tr;ctx!.save();ctx!.translate(ox,oy);ctx!.scale(s,s);
   ctx!.imageSmoothingEnabled=true;ctx!.imageSmoothingQuality="high";ctx!.drawImage(terrain.canvas,0,0);
   const vx0=clamp(-ox/s,0,WORLD_W),vy0=clamp(-oy/s,0,WORLD_H),vx1=clamp((w-ox)/s,0,WORLD_W),vy1=clamp((h-oy)/s,0,WORLD_H);
   const vis:Deco[]=[];
   if(s>.62){for(let gy=Math.max(0,Math.floor(vy0/16));gy<=Math.min(34,Math.floor(vy1/16));gy++)for(let gx=Math.max(0,Math.floor(vx0/16));gx<=Math.min(49,Math.floor(vx1/16));gx++){const bucket=terrain.grid.get(gx+","+gy);if(bucket)for(const o of bucket)if(o.x>=vx0-3&&o.x<=vx1+3&&o.y>=vy0-4&&o.y<=vy1+4)vis.push(o)}}
   vis.sort((a,b)=>a.y-b.y);
   for(const o of vis){const px=o.x,py=o.y,sz=o.s;if(o.k===K.PINE)drawPine(ctx!,px,py,sz,o.v);else if(o.k===K.OAK)drawOak(ctx!,px,py,sz,o.v);else if(o.k===K.BUSH)drawBush(ctx!,px,py,sz,o.v);else if(o.k===K.HILL)drawHill(ctx!,px,py,sz,o.v);else drawMountain(ctx!,px,py,sz,o.k===K.PEAK,o.v)}
   // Dirt tracks are subtle paths, not rivers.
   ctx!.strokeStyle="#b99b6d88";ctx!.lineWidth=1.8;ctx!.beginPath();ctx!.moveTo(35,470);ctx!.bezierCurveTo(180,410,250,475,370,350);ctx!.bezierCurveTo(480,260,590,340,760,95);ctx!.stroke();
   for(const tile of tiles){const own=tile.kind==="player"&&tile.x===center.x&&tile.y===center.y,col=tile.kind==="npc"?(factionColors[tile.faction??""]??"#66869b"):tile.kind==="camp"?"#4d9bd0":"#d4a84e",size=tile.kind==="npc"?1.5:2.4;
    ctx!.save();ctx!.globalAlpha=.9;ctx!.fillStyle=col;ctx!.strokeStyle="#171b17";ctx!.lineWidth=.45;ctx!.beginPath();ctx!.arc(tile.x,tile.y,size,0,Math.PI*2);ctx!.fill();ctx!.stroke();ctx!.restore();
    if(s>1.15){const castleSize=Math.max(12,Math.min(26,18*s));drawCastle(ctx!,tile.x,tile.y,castleSize,col,t,0,tile.level??0);if(s>.9){ctx!.font="bold "+Math.max(4.5,9/s)+"px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.fillStyle="#fff0cf";ctx!.fillText((tile.owner_name??tile.name).slice(0,16),tile.x,tile.y+castleSize*.85)}}else{const r=Math.max(2.2,3.8/s);ctx!.save();ctx!.fillStyle=col;ctx!.strokeStyle="#1b211a";ctx!.lineWidth=.8/s;if(tile.kind==="camp"){ctx!.beginPath();ctx!.moveTo(tile.x,tile.y-r*1.35);ctx!.lineTo(tile.x+r*1.25,tile.y+r*.7);ctx!.lineTo(tile.x-r*1.25,tile.y+r*.7);ctx!.closePath();ctx!.fill();ctx!.stroke();ctx!.strokeStyle="#f1dfbd";ctx!.beginPath();ctx!.moveTo(tile.x,tile.y-r*1.25);ctx!.lineTo(tile.x,tile.y+r*.65);ctx!.stroke()}else{ctx!.fillRect(tile.x-r,tile.y-r*.35,r*2,r*1.1);for(const dx of [-.8,0,.8]){ctx!.fillRect(tile.x+dx*r-r*.22,tile.y-r*1.05,r*.44,r*.75);ctx!.beginPath();ctx!.moveTo(tile.x+dx*r-r*.3,tile.y-r*1.05);ctx!.lineTo(tile.x+dx*r,tile.y-r*1.55);ctx!.lineTo(tile.x+dx*r+r*.3,tile.y-r*1.05);ctx!.closePath();ctx!.fill()}ctx!.fillStyle="#e9dfc7";ctx!.fillRect(tile.x-r*.14,tile.y+r*.05,r*.28,r*.7)}ctx!.restore()} 
    if(own){ctx!.strokeStyle="#fff0a8";ctx!.lineWidth=1.1/s;ctx!.beginPath();ctx!.arc(tile.x,tile.y,Math.max(4,6/s),0,Math.PI*2);ctx!.stroke()}
   }
   if(s<.6){for(const [i,key] of ["siah-jamegan","daylamian","espahbadan","ziyarid","bavandid"].entries()){const x=WORLD_W/2+Math.cos(i*Math.PI*2/5-Math.PI/2)*WORLD_W*.31,y=WORLD_H/2+Math.sin(i*Math.PI*2/5-Math.PI/2)*WORLD_H*.31;ctx!.font="bold 12px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.lineWidth=3;ctx!.strokeStyle="#18251c99";ctx!.strokeText(factionNames[key]??key,x,y);ctx!.fillStyle=factionColors[key]??"#8c9b77";ctx!.fillText(factionNames[key]??key,x,y)}}
   ctx!.restore();
  }else{
   const cell=Math.min(w/27,h/27)*zoom,project=(gx:number,gy:number)=>regionProject(gx,gy,cell,w,h);
   for(let gy=0;gy<25;gy++)for(let gx=0;gx<25;gx++){const wx=center.x+gx-12,wy=center.y+gy-12,p=project(gx,gy),n=hash2(wx,wy),m=hash2(wx+83,wy-31),rw=cell*.9,rh=cell*.52;ctx!.fillStyle=m>.94?"#8b8875":n>.72?"#587448":n<.13?"#a18c61":"#84945a";ctx!.beginPath();ctx!.moveTo(p.x,p.y-rh);ctx!.lineTo(p.x+rw,p.y);ctx!.lineTo(p.x,p.y+rh);ctx!.lineTo(p.x-rw,p.y);ctx!.closePath();ctx!.fill();ctx!.strokeStyle="#e1d3a055";ctx!.lineWidth=1;ctx!.stroke();if(m>.83){ctx!.fillStyle="#355b38";ctx!.beginPath();ctx!.arc(p.x,p.y-2,cell*.12,0,Math.PI*2);ctx!.fill()}}
   for(const tile of [...tiles].sort((a,b)=>a.x+a.y-b.x-b.y)){const gx=tile.x-center.x+12,gy=tile.y-center.y+12;if(gx<0||gx>=25||gy<0||gy>=25)continue;const p=project(gx,gy),own=tile.x===center.x&&tile.y===center.y,col=tile.kind==="npc"?(factionColors[tile.faction??""]??"#66869b"):tile.kind==="camp"?"#4d9bd0":"#d4a84e";
    drawCastle(ctx!,p.x,p.y,Math.max(16,cell*.72),col,t,0,tile.level??0);if(tile.owner_name||tile.kind==="npc"){ctx!.fillStyle="#fff0cf";ctx!.font="bold 10px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.fillText((tile.owner_name??factionNames[tile.faction??""]??tile.name).slice(0,14),p.x,p.y+cell*.8)}
    if(own||currentSelection?.x===tile.x&&currentSelection?.y===tile.y){ctx!.strokeStyle="#fff0a8";ctx!.lineWidth=3;ctx!.beginPath();ctx!.arc(p.x,p.y,cell*.8,0,Math.PI*2);ctx!.stroke()}
   }
  }
  const vignette=ctx!.createRadialGradient(w/2,h/2,Math.min(w,h)*.35,w/2,h/2,Math.max(w,h)*.8);vignette.addColorStop(0,"#00000000");vignette.addColorStop(1,"#101a1690");ctx!.fillStyle=vignette;ctx!.fillRect(0,0,w,h);
  raf=requestAnimationFrame(draw);
 };
 const toWorld=(clientX:number,clientY:number)=>{const r=canvas!.getBoundingClientRect(),w=r.width,h=r.height,x=clientX-r.left,y=clientY-r.top;if(worldMode){const d=worldTransform(w,h),wx=(x-d.ox)/d.s,wy=(y-d.oy)/d.s;return{x:wx,y:wy}}const cell=Math.min(w/27,h/27)*zoom,px=x-w/2-offset.x,py=y-h/2-offset.y,a=px/(cell*.92),b=py/(cell*.48);return{x:center.x+(a+b)/2,y:center.y+(b-a)/2}};
 const down=(e:PointerEvent)=>{canvas!.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const p=[...pointers.values()];pinchDistance=Math.hypot(p[0]!.x-p[1]!.x,p[0]!.y-p[1]!.y);dragging=false;moved=true;return}dragging=true;moved=false;last={x:e.clientX,y:e.clientY}};
 const move=(e:PointerEvent)=>{if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size>=2){const p=[...pointers.values()],dist=Math.hypot(p[0]!.x-p[1]!.x,p[0]!.y-p[1]!.y);if(pinchDistance>0)zoom=clamp(zoom*dist/pinchDistance,.25,12);pinchDistance=dist;moved=true;return}if(!dragging)return;const dx=e.clientX-last.x,dy=e.clientY-last.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;if(moved){offset.x+=dx;offset.y+=dy}last={x:e.clientX,y:e.clientY}};
 const up=(e:PointerEvent)=>{const wasPinching=pointers.size>=2;pointers.delete(e.pointerId);if(pointers.size<2)pinchDistance=0;if(wasPinching){dragging=false;moved=true;return}if(!dragging)return;dragging=false;if(!moved){const p=toWorld(e.clientX,e.clientY);let best:MapTile|null=null,dist=Infinity;for(const tile of tiles){const dd=Math.hypot(tile.x-p.x,tile.y-p.y);if(dd<dist){dist=dd;best=tile}}const threshold=worldMode?Math.max(5,14/(Math.min(canvas!.clientWidth/WORLD_W,canvas!.clientHeight/WORLD_H)*zoom)):1.8;if(best&&dist<threshold){currentSelection=best;onSelect(best)}else if(worldMode)onEmpty(clamp(Math.floor(p.x),0,WORLD_W-1),clamp(Math.floor(p.y),0,WORLD_H-1));else onEmpty(Math.round(p.x),Math.round(p.y))}};
 const wheel=(e:WheelEvent)=>{e.preventDefault();zoom=clamp(zoom*(e.deltaY<0?1.12:.89),.25,12)};
 canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointermove",move);canvas.addEventListener("pointerup",up);canvas.addEventListener("pointercancel",up);canvas.addEventListener("wheel",wheel,{passive:false});
 const animate=(time:number)=>{draw(time)};raf=requestAnimationFrame(animate);
 return()=>{disposed=true;cancelAnimationFrame(raf);observer.disconnect();canvas?.removeEventListener("pointerdown",down);canvas?.removeEventListener("pointermove",move);canvas?.removeEventListener("pointerup",up);canvas?.removeEventListener("pointercancel",up);canvas?.removeEventListener("wheel",wheel);tools.remove()};
}
