type Building={id:string;code:string;level:number;slot:string;x:number;y:number};
// @ts-ignore — the original hand-drawn art engine is intentionally shared as runtime JS.
import {CastleScene} from "./legacy-render/castleview.js";
type LegacyBuilding=Building&{type:string};
const buildingType:Record<string,string>={keep:"keep",farm:"farm",lumber:"lumber",quarry:"quarry",ironmine:"ironmine",barracks:"barracks",muster:"muster",wall:"wall",hospital:"hospital",hideout:"hideout"};
export async function renderCanvasCastle(host:HTMLElement,buildings:readonly Building[],selectedId:string|null,onSelect:(building:Building)=>void){
 host.style.position="relative";host.style.overflow="hidden";host.style.touchAction="none";
 let canvas=host.querySelector<HTMLCanvasElement>("canvas.rise-castle-canvas");
 if(!canvas){host.replaceChildren();canvas=document.createElement("canvas");canvas.className="rise-castle-canvas";host.appendChild(canvas)}
 const ctx=canvas.getContext("2d");if(!ctx)throw new Error("Canvas 2D در دسترس نیست");
 const scene=new CastleScene();
 const legacy:LegacyBuilding[]=buildings.map(b=>({...b,type:buildingType[b.code]??b.code}));
 if(!legacy.some(b=>b.type==="keep"))legacy.unshift({id:"__fallback_keep",code:"keep",level:1,slot:"keep",x:13,y:9.8,type:"keep"});
 const state={buildings:legacy,upgrades:[] as Array<{id:string}>};
 let camera={x:13,y:9.8},zoom=1.15,t=0,drag=false,moved=false,last={x:0,y:0},raf=0,disposed=false,activeSelection=selectedId,pointers=new Map<number,{x:number;y:number}>(),pinchDistance=0;
 const ppu=()=>{const r=host.getBoundingClientRect();return Math.min(2*r.width/21,2*r.height/15)/1.15};
 const draw=()=>{if(disposed)return;const r=host.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2),w=Math.max(1,r.width),h=Math.max(1,r.height);
  if(canvas!.width!==Math.round(w*d)||canvas!.height!==Math.round(h*d)){canvas!.width=Math.max(1,Math.round(w*d));canvas!.height=Math.max(1,Math.round(h*d))}
  ctx!.setTransform(d,0,0,d,0,0);ctx!.clearRect(0,0,w,h);const u=ppu()*zoom;
  ctx!.fillStyle="#6b8150";ctx!.fillRect(0,0,w,h);scene.draw(ctx!,w,h,u,state,t,camera);const chosen=legacy.find(b=>b.id===activeSelection);if(chosen){const px=w/2+(chosen.x-camera.x)*u,py=h/2+(chosen.y-camera.y)*u+u*.35,s=u*2.25;ctx!.strokeStyle="#ffe6a1";ctx!.lineWidth=3;ctx!.beginPath();ctx!.ellipse(px,py-s*.42,s*.95,s*.5,0,0,Math.PI*2);ctx!.stroke()}t+=0.016;raf=requestAnimationFrame(draw)};
 const down=(e:PointerEvent)=>{canvas!.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const p=[...pointers.values()];pinchDistance=Math.hypot(p[0]!.x-p[1]!.x,p[0]!.y-p[1]!.y);drag=false;moved=true;return}drag=true;moved=false;last={x:e.clientX,y:e.clientY}};
 const move=(e:PointerEvent)=>{if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size>=2){const p=[...pointers.values()],dist=Math.hypot(p[0]!.x-p[1]!.x,p[0]!.y-p[1]!.y);if(pinchDistance>0)zoom=Math.max(.78,Math.min(2.6,zoom*dist/pinchDistance));pinchDistance=dist;moved=true;return}if(!drag)return;const dx=e.clientX-last.x,dy=e.clientY-last.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;if(moved){const u=ppu()*zoom;camera.x-=dx/u;camera.y-=dy/u}last={x:e.clientX,y:e.clientY}};
 const up=(e:PointerEvent)=>{const wasPinching=pointers.size>=2;pointers.delete(e.pointerId);if(pointers.size<2)pinchDistance=0;if(wasPinching){drag=false;moved=true;return}if(!drag)return;drag=false;if(!moved){const r=canvas!.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2),u=ppu()*zoom;const hit=scene.hit(state,(e.clientX-r.left)*d,(e.clientY-r.top)*d,r.width*d,r.height*d,u,camera);if(hit?.b){const b=buildings.find(x=>x.id===hit.b.id);if(b){activeSelection=b.id;onSelect(b)}}}};
 const wheel=(e:WheelEvent)=>{e.preventDefault();zoom=Math.max(.78,Math.min(2.6,zoom*(e.deltaY<0?1.12:.9)))};
 canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointermove",move);canvas.addEventListener("pointerup",up);canvas.addEventListener("pointercancel",up);canvas.addEventListener("wheel",wheel,{passive:false});
 draw();
 return()=>{disposed=true;cancelAnimationFrame(raf);canvas?.removeEventListener("pointerdown",down);canvas?.removeEventListener("pointermove",move);canvas?.removeEventListener("pointerup",up);canvas?.removeEventListener("pointercancel",up);canvas?.removeEventListener("wheel",wheel)};
}
