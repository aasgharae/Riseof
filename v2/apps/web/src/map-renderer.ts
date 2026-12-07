import type {MapTile} from "./api.js";

type Point={x:number;y:number};
const factionColors:Record<string,string>={"siah-jamegan":"#252b31",daylamian:"#397d50",espahbadan:"#397bb7",ziyarid:"#d5ad45",bavandid:"#986044"};
const factionNames:Record<string,string>={"siah-jamegan":"سیاه‌جامگان",daylamian:"دیلمیان",espahbadan:"اسپهبدان",ziyarid:"زیاریان",bavandid:"باوندیان"};
const hash=(x:number,y:number)=>{let n=(Math.floor(x)*374761393+Math.floor(y)*668265263)|0;n=Math.imul(n^(n>>>13),1274126177);return((n^(n>>>16))>>>0)/4294967295};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
export async function renderCanvasMap(host:HTMLElement,tiles:readonly MapTile[],center:Point,selected:MapTile|null,onSelect:(tile:MapTile)=>void,onEmpty:(x:number,y:number)=>void,mode:"world"|"region"|"auto"="auto",onRegion?:(x:number,y:number)=>void,onWorld?:()=>void){
 host.style.position="relative";host.style.overflow="hidden";host.style.touchAction="none";
 let canvas=host.querySelector("canvas");if(!canvas){host.replaceChildren();canvas=document.createElement("canvas");canvas.className="rise-map-canvas";host.appendChild(canvas)}
 const ctx=canvas.getContext("2d");if(!ctx)throw new Error("مرورگر از Canvas 2D پشتیبانی نمی‌کند");
 let zoom=1,offset={x:0,y:0},dragging=false,moved=false,last={x:0,y:0},pinch=0;
 const worldMode=mode==="world"||(mode==="auto"&&tiles.length>30);
 const world={w:800,h:560};
 const tools=document.createElement("div");tools.className="map-tools";tools.innerHTML='<div class="map-mode-actions"><button type="button" data-map-region="true">نمای منطقه</button><button type="button" data-map-world="true">کل جهان</button></div><div class="map-tools-group"><button type="button" data-map-zoom="in">＋</button><button type="button" data-map-zoom="out">−</button></div><button type="button" data-map-center="true">⌖ <span>مرکز قلعه</span></button><span class="map-hint">حرکت: کشیدن نقشه • زوم: دو انگشت یا دکمه‌ها</span>';
 tools.querySelector<HTMLButtonElement>("[data-map-region]")!.hidden=!worldMode;tools.querySelector<HTMLButtonElement>("[data-map-world]")!.hidden=worldMode;
 host.querySelector(".map-tools")?.remove();host.appendChild(tools);
 tools.querySelector("[data-map-region]")!.addEventListener("click",()=>onRegion?.(selected?.x??center.x,selected?.y??center.y));
 tools.querySelector("[data-map-world]")!.addEventListener("click",()=>onWorld?.());
 tools.querySelector('[data-map-zoom="in"]')!.addEventListener("click",()=>{zoom=clamp(zoom*1.22,.55,worldMode?8:3);draw()});
 tools.querySelector('[data-map-zoom="out"]')!.addEventListener("click",()=>{zoom=clamp(zoom/1.22,.55,worldMode?8:3);draw()});
 tools.querySelector("[data-map-center]")!.addEventListener("click",()=>{zoom=1;offset={x:0,y:0};draw()});
 const resize=()=>{const r=host.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2);canvas!.width=Math.max(1,Math.round(r.width*d));canvas!.height=Math.max(1,Math.round(r.height*d));canvas!.style.width="100%";canvas!.style.height="100%";draw()};
 const observer=new ResizeObserver(resize);observer.observe(host);
 function draw(){
  const d=Math.min(devicePixelRatio||1,2),w=canvas!.width/d,h=canvas!.height/d;ctx!.setTransform(d,0,0,d,0,0);ctx!.clearRect(0,0,w,h);
  const bg=ctx!.createLinearGradient(0,0,w,h);bg.addColorStop(0,"#718354");bg.addColorStop(.52,"#8d9660");bg.addColorStop(1,"#485e3e");ctx!.fillStyle=bg;ctx!.fillRect(0,0,w,h);
  ctx!.save();
  if(worldMode){
   const fit=Math.min(w/world.w,h/world.h);const s=fit*zoom;const ox=(w-world.w*s)/2+offset.x,oy=(h-world.h*s)/2+offset.y;
   ctx!.translate(ox,oy);ctx!.scale(s,s);
   ctx!.fillStyle="#8b9660";ctx!.fillRect(0,0,800,560);
   for(let y=0;y<560;y+=8)for(let x=0;x<800;x+=8){const a=hash(x,y),b=hash(x+83,y-31);ctx!.fillStyle=b>.93?"#85836b":a>.74?"#587447":a<.18?"#b69b68":a>.45?"#89945a":"#9ba36a";ctx!.fillRect(x,y,8,8);if(a>.79&&b<.82){ctx!.fillStyle="#3d653c";ctx!.beginPath();ctx!.arc(x+3,y+3,1.4,0,Math.PI*2);ctx!.fill()}}
   ctx!.strokeStyle="#d8c99a55";ctx!.lineWidth=1;for(let x=0;x<=800;x+=100){ctx!.beginPath();ctx!.moveTo(x,0);ctx!.lineTo(x,560);ctx!.stroke()}for(let y=0;y<=560;y+=100){ctx!.beginPath();ctx!.moveTo(0,y);ctx!.lineTo(800,y);ctx!.stroke()}
   ctx!.strokeStyle="#ddc18b88";ctx!.lineWidth=5;ctx!.beginPath();ctx!.moveTo(20,440);ctx!.bezierCurveTo(180,390,220,470,350,380);ctx!.bezierCurveTo(480,290,570,340,780,180);ctx!.stroke();
   for(const t of tiles){const own=t.x===center.x&&t.y===center.y;const col=t.kind==="camp"?"#b68b53":t.kind==="npc"?(factionColors[t.faction??""]??"#66869b"):"#b64e36";const r=t.kind==="npc"?3.2:t.kind==="camp"?5.2:6.5;
    ctx!.save();ctx!.shadowColor="#182016";ctx!.shadowBlur=5;ctx!.fillStyle=col;ctx!.beginPath();ctx!.arc(t.x,t.y,r,0,Math.PI*2);ctx!.fill();ctx!.restore();ctx!.strokeStyle=own?"#fff0ad":"#f1dfbd";ctx!.lineWidth=own?2:1;ctx!.beginPath();ctx!.arc(t.x,t.y,r+1,0,Math.PI*2);ctx!.stroke();if(own){ctx!.strokeStyle="#ffe39b";ctx!.beginPath();ctx!.arc(t.x,t.y,11,0,Math.PI*2);ctx!.stroke()}}
   ctx!.restore();
   ctx!.fillStyle="#fff0cf";ctx!.font="bold 11px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.fillText("جهان RISE • ۸۰۰ × ۵۶۰",w/2,18);
  }else{
   const cell=Math.min(w/27,h/27)*zoom;const ox=w/2+offset.x,oy=h/2+offset.y;
   const project=(gx:number,gy:number)=>({x:ox+(gx-12)*cell*.92-(gy-12)*cell*.92,y:oy+(gx-12)*cell*.48+(gy-12)*cell*.48});
   for(let gy=0;gy<25;gy++)for(let gx=0;gx<25;gx++){const wx=center.x+gx-12,wy=center.y+gy-12,p=project(gx,gy),n=hash(wx,wy),m=hash(wx+31,wy-19);const rw=cell*.9,rh=cell*.52;ctx!.fillStyle=m>.94?"#8b8875":n>.72?"#587448":n<.13?"#a18c61":"#84945a";ctx!.beginPath();ctx!.moveTo(p.x,p.y-rh);ctx!.lineTo(p.x+rw,p.y);ctx!.lineTo(p.x,p.y+rh);ctx!.lineTo(p.x-rw,p.y);ctx!.closePath();ctx!.fill();ctx!.strokeStyle="#e1d3a055";ctx!.lineWidth=1;ctx!.stroke();if(m>.83){ctx!.fillStyle="#355b38";ctx!.beginPath();ctx!.arc(p.x,p.y-2,cell*.12,0,Math.PI*2);ctx!.fill()}}
   for(const t of [...tiles].sort((a,b)=>a.x+a.y-b.x-b.y)){const gx=t.x-center.x+12,gy=t.y-center.y+12;if(gx<0||gx>=25||gy<0||gy>=25)continue;const p=project(gx,gy),own=t.x===center.x&&t.y===center.y,isNpc=t.kind==="npc",isCamp=t.kind==="camp",col=isCamp?"#c18a4d":isNpc?(factionColors[t.faction??""]??"#66869b"):"#c18a4d";
    ctx!.save();ctx!.shadowColor="#172016";ctx!.shadowBlur=6;ctx!.fillStyle=col;ctx!.strokeStyle=selected?.x===t.x&&selected?.y===t.y?"#fff0b0":"#302c22";ctx!.lineWidth=2;ctx!.beginPath();ctx!.arc(p.x,p.y-5, isNpc?13:17,0,Math.PI*2);ctx!.fill();ctx!.stroke();ctx!.restore();ctx!.fillStyle="#f5e8ca";ctx!.font="bold 10px Vazirmatn,Arial";ctx!.textAlign="center";ctx!.fillText(isCamp?"▲":isNpc?"✦":"♜",p.x,p.y-1);if(t.owner_name||isNpc){ctx!.font="9px Vazirmatn,Arial";ctx!.fillText((t.owner_name??factionNames[t.faction??""]??t.name).slice(0,13),p.x,p.y+20)}}
  }
  ctx!.restore();
 }
 const toWorld=(clientX:number,clientY:number)=>{const r=canvas!.getBoundingClientRect(),w=r.width,h=r.height,x=clientX-r.left,y=clientY-r.top;if(worldMode){const fit=Math.min(w/world.w,h/world.h),s=fit*zoom;return{x:(x-(w-world.w*s)/2-offset.x)/s,y:(y-(h-world.h*s)/2-offset.y)/s}}const cell=Math.min(w/27,h/27)*zoom,ox=w/2+offset.x,oy=h/2+offset.y,px=x-ox,py=y-oy;return{x:center.x+12+(px/(cell*.92)+py/(cell*.48))/2-12,y:center.y+12+(py/(cell*.48)-px/(cell*.92))/2-12}};
 const down=(e:PointerEvent)=>{canvas!.setPointerCapture(e.pointerId);dragging=true;moved=false;last={x:e.clientX,y:e.clientY}};
 const move=(e:PointerEvent)=>{if(!dragging)return;const dx=e.clientX-last.x,dy=e.clientY-last.y;if(Math.abs(dx)+Math.abs(dy)>4)moved=true;if(moved){offset.x+=dx;offset.y+=dy;draw()}last={x:e.clientX,y:e.clientY}};
 const up=(e:PointerEvent)=>{if(!dragging)return;dragging=false;if(!moved){const p=toWorld(e.clientX,e.clientY);let best:MapTile|null=null,dist=Infinity;for(const t of tiles){const d=Math.hypot(t.x-p.x,t.y-p.y);if(d<dist){dist=d;best=t}}if(best&&dist<(worldMode?18:2.5))onSelect(best);else if(worldMode)onEmpty(clamp(Math.floor(p.x),0,799),clamp(Math.floor(p.y),0,559));else onEmpty(Math.round(p.x),Math.round(p.y))}else window.setTimeout(()=>{moved=false},80)};
 const wheel=(e:WheelEvent)=>{e.preventDefault();zoom=clamp(zoom*(e.deltaY<0?1.12:.89),.55,worldMode?8:3);draw()};
 canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointermove",move);canvas.addEventListener("pointerup",up);canvas.addEventListener("pointercancel",up);canvas.addEventListener("wheel",wheel,{passive:false});
 resize();
 return ()=>{observer.disconnect();canvas?.removeEventListener("pointerdown",down);canvas?.removeEventListener("pointermove",move);canvas?.removeEventListener("pointerup",up);canvas?.removeEventListener("pointercancel",up);canvas?.removeEventListener("wheel",wheel)};
}
