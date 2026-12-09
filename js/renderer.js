import {WORLD_W, WORLD_H, BIOME, generateWorld} from './worldgen.js';
import {makeRng, hash2} from './noise.js';
import {drawCastle, drawTree, drawFlag, drawTower} from './castles.js';
import {K,drawPine,drawOak,drawBush,drawHill,drawMountain,drawCave,drawChest,drawRuins,drawSquad,drawCamp} from './scenery.js';
import {SITE_KINDS,siteReady} from '../sites.js';
import {CastleScene} from './castleview.js';
import {BOSS_POS} from '../config.js';
export {drawBuilding} from './buildings.js';
import {FACTIONS} from '../config.js';
import {armyPower} from '../combat.js';
import {pointOnRoute} from './pathfinding.js';
import {castleSkinById} from '../cosmetics.js';
import {bakeWorldVisual} from './worldvisual.js?v=terrain-detail-20261202a';
import {worldToCell,cellToWorld} from './worldgrid.js?v=grid-20261202a';
import {WorldTileLayer} from './worldtiles.js?v=worldmap-20261202c';
import {drawTerrainDetails,drawNaturalAccents} from './mapdetail.js?v=classic-high-detail-20261207b';
import {drawRoadNetwork,drawWorldLandmarks} from './maplandmarks.js?v=roads-landmarks-20261207a';

const COL=['#3d6a8f','#4a7fa5','#e5d5a0','#a8b06e','#9aa763','#7d8f4e','#5f7a42','#a39a63','#8f8a70','#dfe7ee'];

const WORLD_TILE_PX=30; // پیکسل کنواس برای هر تایل در زوم ۱

export function drawTribeMark(c,x,y,size,type=0,color='#25272d',time=0,owned=false,level=1){
  const lv=Math.max(1,Math.min(30,Math.floor(Number(level)||1)));
  const s=Math.max(18,size)*(1+Math.min(.10,Math.max(0,lv-1)*.003)),r=s*.5;
  const tribes=[
    {cloth:'#17191d',edge:'#8b8b91',ink:'#f5ead4',mark:'☠',roof:'#24262b',wood:'#3c3028',accent:'#b8b3a5'},
    {cloth:'#277448',edge:'#8acb87',ink:'#f4e8c9',mark:'♌',roof:'#397f4c',wood:'#65452b',accent:'#d7b76b'},
    {cloth:'#246a9d',edge:'#8dc9ef',ink:'#eef6ff',mark:'🦅',roof:'#347da8',wood:'#5c4936',accent:'#c8dff0'},
    {cloth:'#d5aa28',edge:'#ffe38a',ink:'#34250d',mark:'☾',roof:'#c49a28',wood:'#71512b',accent:'#fff0a8'},
    {cloth:'#815638',edge:'#d0a578',ink:'#f7e6c5',mark:'☀',roof:'#93633e',wood:'#4d3427',accent:'#e5bd75'}
  ];
  const f=tribes[((Number(type)||0)%5+5)%5];
  c.save();c.translate(x,y);
  c.fillStyle='rgba(0,0,0,.36)';c.beginPath();c.ellipse(0,r*.68,r*1.35,r*.34,0,0,Math.PI*2);c.fill();
  // A low camp perimeter: rope and timber stakes, never castle walls or battlements.
  c.strokeStyle=f.wood;c.lineWidth=Math.max(1,s*.035);c.setLineDash([s*.12,s*.075]);
  c.beginPath();c.ellipse(0,r*.34,r*1.12,r*.30,0,0,Math.PI*2);c.stroke();c.setLineDash([]);
  for(let i=0;i<10;i++){
    const a=i*Math.PI*2/10,px=Math.cos(a)*r*1.08,py=r*.34+Math.sin(a)*r*.29;
    c.strokeStyle=f.accent;c.lineWidth=Math.max(1,s*.045);c.beginPath();
    c.moveTo(px,py-s*.07);c.lineTo(px,py+s*.06);c.stroke();
  }
  // Main war tent / command pavilion.
  const g=c.createLinearGradient(-r,-r,r,r);g.addColorStop(0,f.edge);g.addColorStop(.24,f.roof);g.addColorStop(1,f.cloth);
  c.fillStyle=g;c.beginPath();c.moveTo(-r*.98,r*.43);c.lineTo(-r*.78,-r*.22);c.lineTo(-r*.12,-r*1.04);c.lineTo(r*.76,-r*.24);c.lineTo(r*.98,r*.43);c.closePath();c.fill();
  c.strokeStyle='rgba(12,12,12,.9)';c.lineWidth=Math.max(1.2,s*.06);c.stroke();
  c.fillStyle='rgba(0,0,0,.22)';c.beginPath();c.moveTo(-r*.12,-r*1.04);c.lineTo(r*.76,-r*.24);c.lineTo(r*.98,r*.43);c.lineTo(r*.12,r*.43);c.closePath();c.fill();
  c.strokeStyle='rgba(255,235,195,.4)';c.lineWidth=Math.max(1,s*.025);c.beginPath();c.moveTo(-r*.12,-r*1.0);c.lineTo(-r*.12,r*.4);c.stroke();
  c.fillStyle='#17120e';c.beginPath();c.moveTo(-r*.25,r*.43);c.lineTo(-r*.25,-r*.02);c.quadraticCurveTo(0,-r*.48,r*.25,-r*.02);c.lineTo(r*.25,r*.43);c.closePath();c.fill();
  c.fillStyle='rgba(255,190,85,.28)';c.beginPath();c.ellipse(0,r*.25,r*.2,r*.12,0,0,7);c.fill();
  c.fillStyle=f.edge;c.beginPath();c.arc(0,-r*.36,r*.23,0,Math.PI*2);c.fill();
  c.strokeStyle=f.wood;c.lineWidth=Math.max(1,s*.035);c.stroke();
  c.fillStyle=f.ink;c.font=`bold ${Math.max(10,r*.36)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  c.textAlign='center';c.textBaseline='middle';c.fillText(f.mark,0,-r*.35);
  // Twin standards.
  for(const side of[-1,1]){
    const px=side*r*.88,top=-r*1.18;
    c.strokeStyle='#d8c49c';c.lineWidth=Math.max(1.3,s*.045);c.beginPath();c.moveTo(px,r*.18);c.lineTo(px,top);c.stroke();
    c.fillStyle=f.cloth;c.beginPath();c.moveTo(px,top);c.lineTo(px+side*r*.5,top+r*.16+Math.sin(time*3+side)*r*.04);c.lineTo(px,top+r*.48);c.closePath();c.fill();
    c.strokeStyle=f.edge;c.lineWidth=Math.max(.7,s*.018);c.stroke();
  }
  // Higher levels expand the camp with more tents, stores and a fire — not fortifications.
  if(lv>=10){
    for(const side of[-1,1]){
      const tx=side*r*.83,ty=r*.27,tw=r*.30,th=r*.34;
      c.fillStyle=f.roof;c.beginPath();c.moveTo(tx-tw,ty+th*.45);c.lineTo(tx,ty-th);c.lineTo(tx+tw,ty+th*.45);c.closePath();c.fill();
      c.strokeStyle=f.edge;c.lineWidth=Math.max(1,s*.025);c.stroke();
      c.fillStyle='rgba(20,14,9,.8)';c.beginPath();c.ellipse(tx,ty+th*.3,tw*.16,th*.18,0,0,Math.PI*2);c.fill();
    }
  }
  if(lv>=19){
    c.fillStyle='rgba(255,137,48,.85)';c.beginPath();c.arc(-r*.58,r*.48,r*.09,0,Math.PI*2);c.fill();
    c.fillStyle='rgba(255,205,104,.8)';c.beginPath();c.arc(-r*.58,r*.48,r*.045,0,Math.PI*2);c.fill();
    c.fillStyle=f.wood;c.fillRect(r*.48,r*.34,r*.24,r*.16);
    c.strokeStyle=f.accent;c.lineWidth=Math.max(1,s*.02);c.strokeRect(r*.48,r*.34,r*.24,r*.16);
  }
  if(owned){c.fillStyle='#f2d16d';c.beginPath();c.arc(-r*.72,-r*.65,r*.22,0,7);c.fill();c.fillStyle='#3a2915';c.font='bold '+Math.max(8,r*.25)+'px sans-serif';c.fillText('♛',-r*.72,-r*.65);}
  c.restore();
}

// NPC factions always remain camps at every level. Upgrades add tents and camp detail, never castles.
export function drawNpcStronghold(c,x,y,size,type=0,color='#777777',time=0,level=1,owned=false){
  const lv=Math.max(1,Math.min(30,Math.floor(Number(level)||1)));
  drawTribeMark(c,x,y,size,type,color,time,owned,lv);
}
// مختصات رویداد pointer برحسب CSS pixel هستند، اما Canvas با DPR=2 رسم می‌شود.
export function isWithinHitRadius(pointerX,pointerY,targetX,targetY,radius){
  const dx=pointerX-targetX,dy=pointerY-targetY;
  return dx*dx+dy*dy<radius*radius;
}
export const WORLD_ENTRY_ZOOM=1; // زوم موقع ورود به نقشه جهان (روی قلعه خودت)

export class Renderer{
  constructor(cv){
    this.cv=cv; this.ctx=cv.getContext('2d');
    this.view='world'; this.S=null; this.t=0;
    this.zoom=1; this.minZoom=0.04; this.maxZoom=3;
    this.camX=WORLD_W*0.34; this.camY=WORLD_H*0.46;
    this.vx=0; this.vy=0; this._pd=null; this._moved=0;
    this.hl=null; // search highlight {x,y,until}
    this.hoverCell=null;
    this.scene=new CastleScene();this.ccx=13;this.ccy=9.8;
    this.terr=generateWorld(1337);
    this.ground=this.terr.ground;
    this._res=4; this._vis=[];
    this._buildScenery();
    this._bakeTerrain();
    this.worldMapPreview=false;
    // Compatibility-only mask: never drawn or used as gameplay terrain.
    // It keeps legacy server map_slot coordinates stable while visuals are procedural.
    this.worldTiles=new WorldTileLayer({url:new URL('../assets/world/rise-world-master.webp',import.meta.url).href,worldWidth:WORLD_W,worldHeight:WORLD_H,columns:6,rows:4});
    if(typeof window!=='undefined')window.__RISE_MAP_RENDERER__={backend:'procedural-canvas',resolution:this._res,source:'seeded-terrain',rivers:'disabled',grid:'1x1-world-cells',legacySlotMask:'compatibility-only'};

    this._bindInput();
  }
  _bindInput(){
    const cv=this.cv;
    let lastX=0,lastY=0,lastT=0;
    cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);this._pin=1;this._moved=0;this.vx=0;this.vy=0;lastX=e.clientX;lastY=e.clientY;lastT=performance.now();});
    cv.addEventListener('pointermove',e=>{
      if(!this._pin&&this.view==='world'){
        const rect=cv.getBoundingClientRect(),ppu=this._ppu()*this.zoom;
        const wx=this.camX+(e.clientX-rect.left-rect.width/2)*2/ppu;
        const wy=this.camY+(e.clientY-rect.top-rect.height/2)*2/ppu;
        this.hoverCell=worldToCell(wx,wy);
        return;
      }
      if(!this._pin)return;
      const dx=e.clientX-lastX,dy=e.clientY-lastY;
      if(Math.abs(dx)+Math.abs(dy)>3)this._moved++;
      const now=performance.now(),dt=Math.max(8,now-lastT);
      const k=cv.width/cv.clientWidth,ppu=this._ppu()*this.zoom;
      if(this.view==='world'){this.camX-=dx*k/ppu;this.camY-=dy*k/ppu;
        this.vx=-dx*k/ppu/(dt/1000)*0.9;this.vy=-dy*k/ppu/(dt/1000)*0.9;}
      else{this.ccx-=dx*k/ppu;this.ccy-=dy*k/ppu;}
      lastX=e.clientX;lastY=e.clientY;lastT=now;
    });
    const up=()=>{this._pin=0;
      if(Math.hypot(this.vx,this.vy)>0.4){this._inertia=true;}
    };
    cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
    cv.addEventListener('wheel',e=>{e.preventDefault();
      this.zoom=Math.min(this.maxZoom,Math.max(this.minZoom,this.zoom*(e.deltaY<0?1.12:0.89)));},{passive:false});
    cv.addEventListener('touchmove',e=>{
      if(e.touches.length===2){e.preventDefault();
        const d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
        if(this._pd)this.zoom=Math.min(this.maxZoom,Math.max(this.minZoom,this.zoom*(d/this._pd)));
        this._pd=d;}
    },{passive:false});
    cv.addEventListener('touchend',()=>{this._pd=null;});
    cv.addEventListener('click',e=>{
      if(this._moved>3)return;
      const r=cv.getBoundingClientRect();
      if(this.view==='world'){
        const ppu=this._ppu()*this.zoom;
        const wx=this.camX+(e.clientX-r.left-r.width/2)*2/ppu;
        const wy=this.camY+(e.clientY-r.top-r.height/2)*2/ppu;
        this.hoverCell=worldToCell(wx,wy);
      }
      const hit=this.hitTest(e.clientX-r.left,e.clientY-r.top);
      if(hit&&this.onTap)this.onTap(hit);
    });
  }
  _ppu(){const r=this.cv.getBoundingClientRect();
    // دنیا: اندازه ثابت هر تایل (پیکسل کنواس) — دیگه به اندازه کل نقشه وابسته نیست، پس بزرگ و خوانا می‌مونه
    return this.view==='world'?WORLD_TILE_PX:Math.min(2*r.width/21,2*r.height/15)/1.15;}
  setView(v){this.view=v;this.zoom=v==='world'?WORLD_ENTRY_ZOOM:1.15;if(v!=='world'){this.ccx=13;this.ccy=9.8;}
    if(v==='world'&&this.S?.homePos){this.camX=this.S.homePos.x;this.camY=this.S.homePos.y;}}
  setState(s){this.S=s;this.alignmentReport=null;}
  centerOn(x,y){this.view='world';this.camX=x;this.camY=y;this.vx=0;this.vy=0;this._inertia=false;
    this.hl={x,y,until:performance.now()+4500};}
  zoomBy(f){this.zoom=Math.min(this.maxZoom,Math.max(this.minZoom,this.zoom*f));}
  hitTest(cx,cy){
    if(!this.S)return null;
    const px2=cx*2,py2=cy*2;
    if(this.view!=='world'){const W=this.cv.width,H=this.cv.height,u=this._ppu()*this.zoom;
      return this.scene.hit(this.S,cx*2,cy*2,W,H,u,{x:this.ccx,y:this.ccy});}
    const W=this.cv.width;
    const ppu=this._ppu()*this.zoom;
    const scr=(wx,wy)=>[(wx-this.camX)*ppu+W/2,(wy-this.camY)*ppu+this.cv.height/2];
    const test=(x,y,s)=>{const[px,py]=scr(x,y);s=Math.max(s,26);return isWithinHitRadius(cx*2,cy*2,px,py,s);};
    for(const player of this.otherPlayers||[]){if(test(player.x,player.y,ppu*1.5))return{kind:'onlinePlayer',player};}
    if(this.S.homePos&&test(this.S.homePos.x,this.S.homePos.y,ppu*1.6))return{kind:'home'};
    const landing=this.S?.pirateEvent?.event?.landing,bossPos=landing&&Number.isFinite(Number(landing.x))&&Number.isFinite(Number(landing.y))?landing:BOSS_POS;
    if(this.bossOn&&test(bossPos.x,bossPos.y-ppu*1.5,ppu*3))return{kind:'boss'};
    for(const k of this.S.camps||[]){if(test(k.x,k.y,ppu*1.2))return{kind:'camp',camp:k};}
    for(const st of this.S.sites||[]){if(test(st.x,st.y,ppu*1.2))return{kind:'site',site:st};}
    for(const tr of this.S.tribes){if(test(tr.x,tr.y,ppu*1.5))return{kind:'tribe',tribe:tr};}
    const wx=this.camX+(px2-W/2)/ppu,wy=this.camY+(py2-this.cv.height/2)/ppu;
    const cell=worldToCell(wx,wy);
    if(cell){const point=cellToWorld(cell.col,cell.row);return{kind:'empty',wx:point.x,wy:point.y,cell};}
    return null;}
  _clampCam(){
    const hw=this.cv.width/2/this._ppu()/this.zoom, hh=this.cv.height/2/this._ppu()/this.zoom;
    this.camX=hw>=WORLD_W/2?WORLD_W/2:Math.max(hw,Math.min(WORLD_W-hw,this.camX));
    this.camY=hh>=WORLD_H/2?WORLD_H/2:Math.max(hh,Math.min(WORLD_H-hh,this.camY));}

  draw(){
    const c=this.ctx,W=this.cv.width=this.cv.clientWidth*2,H=this.cv.height=this.cv.clientHeight*2;
    this.t+=0.016;
    if(this._inertia&&!this._pin){
      this.camX+=this.vx*0.016;this.camY+=this.vy*0.016;
      this.vx*=0.94;this.vy*=0.94;
      if(Math.hypot(this.vx,this.vy)<0.3)this._inertia=false;}
    const ppu=this._ppu()*this.zoom;
    if(this.view==='world')this.drawWorld(c,W,H,ppu);
    else this.drawCastleView(c,W,H,ppu);}

  // ---------- صحنه: درخت، کوه، تپه ----------
  _buildScenery(){
    this.decoGrid=new Map();
    const T=this.terr,G=this.ground;
    const add=d=>{const key=(d.x>>3)+','+(d.y>>3);let a=this.decoGrid.get(key);if(!a){a=[];this.decoGrid.set(key,a);}a.push(d);};
    for(let y=0;y<WORLD_H;y++)for(let x=0;x<WORLD_W;x++){
      const b=T[y*WORLD_W+x];
      if(b<BIOME.GRASS)continue;
      const h=hash2(x,y),h2=hash2(x+17,y+31),h3=hash2(x*3+5,y*7+1);
      const px=x+0.12+h2*0.76,py=y+0.3+h3*0.6;
      if(b===BIOME.PINE){
        if(h<0.93)add({x:px,y:py,s:0.78+h2*0.5,k:K.PINE,v:h3});
        if(h3<0.5)add({x:x+0.1+h*0.8,y:y+0.2+h2*0.7,s:0.55+h*0.4,k:K.PINE,v:h2});
      }else if(b===BIOME.FOREST){
        if(h<0.82)add({x:px,y:py,s:0.7+h2*0.45,k:h2<0.4?K.PINE:K.OAK,v:h3});
        if(h3<0.32)add({x:x+0.1+h*0.8,y:y+0.2+h2*0.7,s:0.5+h*0.4,k:K.OAK,v:h2});
      }else if(b===BIOME.GRASS||b===BIOME.MEADOW){
        if(h<0.04)add({x:px,y:py,s:0.7+h2*0.45,k:K.OAK,v:h3});
        else if(h<(b===BIOME.MEADOW?0.15:0.10))add({x:px,y:py,s:0.5+h2*0.35,k:K.BUSH,v:h3});
      }else if(b===BIOME.HILL){
        if(h<0.55)add({x:px,y:py,s:0.8+h2*0.55,k:K.HILL,v:h3});
      }else if(b===BIOME.MOUNT){
        if(h<0.85)add({x:px,y:py+0.2,s:1.0+h2*0.8,k:G[y*WORLD_W+x]>0.76?K.PEAK:K.MOUNT,v:h3});
      }else if(b===BIOME.SNOW){
        if(h<0.92)add({x:px,y:py+0.2,s:1.3+h2*0.7,k:K.PEAK,v:h3});
      }
    }
  }

  // ---------- نقاشی زمین: ارتفاع پیوسته → ساحل و سایه‌روشن تپه‌ها ----------
  _bakeTerrain(){
    this._bake=bakeWorldVisual(this.terr,this.ground,WORLD_W,WORLD_H,{resolution:this._res});

  }


  _drawWorldGrid(c,view,scr,ppu,W,H){
    if(this.zoom<0.82)return;
    const x0=Math.max(0,Math.floor(view.left)),x1=Math.min(WORLD_W,Math.ceil(view.right));
    const y0=Math.max(0,Math.floor(view.top)),y1=Math.min(WORLD_H,Math.ceil(view.bottom));
    if((x1-x0)*(y1-y0)>18000)return;
    c.save();c.beginPath();c.rect(0,0,W,H);c.clip();
    const alpha=Math.max(0.12,Math.min(0.34,(this.zoom-0.72)*0.22));
    c.strokeStyle='rgba(15,39,48,'+alpha+')';c.lineWidth=Math.max(0.65,Math.min(1.1,ppu*0.018));
    c.beginPath();
    for(let x=x0;x<=x1;x++){const[sx]=scr(x,0);c.moveTo(sx,Math.max(0,(y0-view.top)*ppu));c.lineTo(sx,Math.min(H,(y1-view.top)*ppu));}
    for(let y=y0;y<=y1;y++){const[,sy]=scr(0,y);c.moveTo(Math.max(0,(x0-view.left)*ppu),sy);c.lineTo(Math.min(W,(x1-view.left)*ppu),sy);}
    c.stroke();
    if(ppu>=34){
      c.font='10px monospace';c.textAlign='left';c.textBaseline='top';c.fillStyle='rgba(24,43,45,.52)';
      for(let y=Math.ceil(y0/5)*5;y<y1;y+=5)for(let x=Math.ceil(x0/5)*5;x<x1;x+=5){
        const[sx,sy]=scr(x+0.06,y+0.06);if(sx>=0&&sx<W&&sy>=0&&sy<H)c.fillText(x+','+y,sx+2,sy+2);
      }
    }
    if(this.hoverCell){
      const cell=this.hoverCell,topLeft=scr(cell.col,cell.row);
      c.fillStyle='rgba(255,209,102,.14)';c.fillRect(topLeft[0],topLeft[1],ppu,ppu);
      c.strokeStyle='rgba(255,221,130,.9)';c.lineWidth=2;c.strokeRect(topLeft[0]+1,topLeft[1]+1,ppu-2,ppu-2);
      const label='خانه '+cell.col+','+cell.row+'  •  #'+cell.id;
      c.font='bold 12px Vazirmatn, sans-serif';const tw=c.measureText(label).width+18;
      const bx=Math.max(8,Math.min(W-tw-8,topLeft[0])),by=Math.max(8,Math.min(H-30,topLeft[1]-34));
      c.fillStyle='rgba(12,22,30,.88)';c.beginPath();c.roundRect(bx,by,tw,25,7);c.fill();
      c.fillStyle='#ffe3a0';c.textAlign='left';c.textBaseline='middle';c.fillText(label,bx+9,by+13);
    }
    c.restore();
  }

  drawWorld(c,W,H,ppu){
    this._clampCam();
    const vx0=this.camX-W/2/ppu,vy0=this.camY-H/2/ppu,vx1=this.camX+W/2/ppu,vy1=this.camY+H/2/ppu;
    const scr=(wx,wy)=>[(wx-vx0)*ppu,(wy-vy0)*ppu];
    c.fillStyle='#1d4570';c.fillRect(0,0,W,H);
    // Pure procedural surface: no master bitmap, tile slicing or GPU mipmap dependency.
    const rasterPreview=false;
    const RES=this._res;
    const sx0=Math.max(0,vx0),sy0=Math.max(0,vy0),sx1=Math.min(WORLD_W,vx1),sy1=Math.min(WORLD_H,vy1);
    if(sx1>sx0&&sy1>sy0){
      c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
      c.drawImage(this._bake,sx0*RES,sy0*RES,(sx1-sx0)*RES,(sy1-sy0)*RES,(sx0-vx0)*ppu,(sy0-vy0)*ppu,(sx1-sx0)*ppu,(sy1-sy0)*ppu);
    }
    const x0=Math.max(0,Math.floor(vx0)-2),x1=Math.min(WORLD_W,Math.ceil(vx1)+2);
    const y0=Math.max(0,Math.floor(vy0)-2),y1=Math.min(WORLD_H,Math.ceil(vy1)+4);
    // مرزهای قلمرو: خط پایه تیره + لبه روشن و نشانگرهای سنگی کم‌تراکم
    {c.save();c.beginPath();c.rect(0,0,W,H);c.clip();
     const[cx,cy]=scr(WORLD_W/2,WORLD_H/2);
     for(let i=0;i<FACTIONS.length;i++){
       const a=i*Math.PI*2/FACTIONS.length,dx=Math.cos(a),dy=Math.sin(a);
       c.setLineDash([ppu*1.8,ppu*.95]);c.lineCap='round';
       c.lineWidth=Math.max(2.2,ppu*.15);c.strokeStyle='rgba(25,29,25,.38)';
       c.beginPath();c.moveTo(cx,cy);c.lineTo(cx+dx*WORLD_W*ppu,cy+dy*WORLD_H*ppu);c.stroke();
       c.lineWidth=Math.max(.9,ppu*.045);c.strokeStyle='rgba(255,226,155,.48)';
       c.beginPath();c.moveTo(cx,cy);c.lineTo(cx+dx*WORLD_W*ppu,cy+dy*WORLD_H*ppu);c.stroke();
       c.setLineDash([]);
       for(let d=18;d<Math.max(WORLD_W,WORLD_H)*.55;d+=24){
         const wx=WORLD_W/2+dx*d,wy=WORLD_H/2+dy*d;
         if(wx<0||wy<0||wx>=WORLD_W||wy>=WORLD_H)continue;
         const[px,py]=scr(wx,wy),r=Math.max(1.5,ppu*.075);
         if(px<-r*3||px>W+r*3||py<-r*3||py>H+r*3)continue;
         c.fillStyle='rgba(229,207,157,.42)';c.beginPath();c.moveTo(px,py-r*1.8);c.lineTo(px+r,py);c.lineTo(px,py+r*1.8);c.lineTo(px-r,py);c.closePath();c.fill();
       }
     }
     c.restore();}
    // Connected, deterministic dirt roads are painted beneath terrain texture and the grid.
    drawRoadNetwork(c,this.terr,WORLD_W,WORLD_H,{left:vx0,top:vy0,right:vx1,bottom:vy1},ppu,BIOME);
    // Deterministic micro-detail pass: visual only; preserves all world coordinates.
    drawTerrainDetails(c,this.terr,WORLD_W,WORLD_H,{left:vx0,top:vy0,right:vx1,bottom:vy1},ppu,BIOME);
    // Sparse natural props and worn trails: viewport-only, deterministic and zoom-aware.
    drawNaturalAccents(c,this.terr,WORLD_W,WORLD_H,{left:vx0,top:vy0,right:vx1,bottom:vy1},ppu,BIOME);
    // مختصات خانه‌ها: هر خانه یک سلول ۱×۱ با شناسهٔ ثابت است.
    this._drawWorldGrid(c,{left:vx0,top:vy0,right:vx1,bottom:vy1},scr,ppu,W,H);
    // درخشش آب
    if(!rasterPreview&&this.zoom>=0.5){
      c.fillStyle='rgba(255,255,255,.2)';
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        if(this.terr[y*WORLD_W+x]<=BIOME.SEA&&hash2(x*1.3,y*0.7)<0.07){
          const[sx,sy]=scr(x,y);c.fillRect(sx+ppu*0.2,sy+ppu*0.5+Math.sin(this.t*2+x)*ppu*0.1,ppu*0.45,Math.max(1.5,ppu*0.06));}}}
    // کوه، تپه، جنگل — به ترتیب y برای هم‌پوشانی درست
    const trees=!rasterPreview&&this.zoom>=0.4,mtn=!rasterPreview&&this.zoom>=0.16,thin=this.zoom<0.35;
    const vis=this._vis;vis.length=0;
    for(let gy=Math.max(0,(y0>>3)-1);gy<=(y1>>3)+1;gy++)
      for(let gx=Math.max(0,(x0>>3)-1);gx<=(x1>>3)+1;gx++){
        const cell=this.decoGrid.get(gx+','+gy);if(!cell)continue;
        for(const d of cell){
          if(d.y<y0-3||d.y>y1+1||d.x<x0-3||d.x>x1+3)continue;
          if(d.k<=K.BUSH){if(!trees)continue;}else{if(!mtn||(thin&&d.v>0.5))continue;}
          vis.push(d);}}
    vis.sort((a,b)=>a.y-b.y);
    for(const d of vis){
      const[sx,sy]=scr(d.x,d.y),sz=d.s*ppu;
      switch(d.k){
        case K.PINE:drawPine(c,sx,sy,sz,d.v);break;
        case K.OAK:drawOak(c,sx,sy,sz,d.v);break;
        case K.BUSH:drawBush(c,sx,sy,sz,d.v);break;
        case K.HILL:drawHill(c,sx,sy,sz,d.v);break;
        case K.MOUNT:drawMountain(c,sx,sy,sz,false,d.v);break;
        default:drawMountain(c,sx,sy,sz,true,d.v);}}
    // Decorative hamlets, watchtowers and ruins; never enter gameplay hit-testing.
    drawWorldLandmarks(c,this.terr,WORLD_W,WORLD_H,{left:vx0,top:vy0,right:vx1,bottom:vy1},ppu,BIOME);
    // سایه ابرها
    c.fillStyle='rgba(10,25,40,.08)';
    for(let i=0;i<6;i++){const ex=((i*733+this.t*14*(1+i%3*0.4))%(W+900))-450,ey=(i*421)%H;
      c.beginPath();c.ellipse(ex,ey,260+i*40,110+i*18,0,0,7);c.fill();}
    // خط‌چین مسیر لشکرها: مال من (طلایی/سبز)، حمله دشمن به من (قرمز)، جنگ NPCها (کم‌رنگ)
    const S0=this.S,dash=(x0,y0,x1,y1,col,w,al,on,off,doff,route=null)=>{
      c.save();c.globalAlpha=al;c.strokeStyle=col;c.lineWidth=w;c.setLineDash([on,off]);c.lineDashOffset=doff;c.lineCap='round';c.lineJoin='round';
      c.beginPath();if(route?.length){const[a,b]=scr(route[0].x,route[0].y);c.moveTo(a,b);for(let i=1;i<route.length;i++){const[e,f]=scr(route[i].x,route[i].y);c.lineTo(e,f);}}
      else{const[a,b]=scr(x0,y0),[e,f]=scr(x1,y1);c.moveTo(a,b);c.lineTo(e,f);}c.stroke();c.restore();};
    if(S0){
      // حرکت و جنگ NPCها روی نقشه عمومی نمایش داده نمی‌شود؛ فقط دفاع شخصی در incoming دیده می‌شود.
      for(const m of S0.marches||[])dash(m.hx,m.hy,m.tx,m.ty,m.returning?'#6fd47a':'#ffd166',Math.max(3,ppu*0.1),0.9,13,9,-this.t*60*(m.returning?-1:1),m.route);
      for(const r of S0.incoming||[])dash(r.fx,r.fy,S0.homePos.x,S0.homePos.y,'#ff4d4d',Math.max(4,ppu*0.13),0.6+0.35*Math.sin(this.t*7),13,9,-this.t*70,r.route);
      // گنج‌ها و غارها
      const now=Date.now();
      for(const st of S0.sites||[]){
        const[px,py]=scr(st.x,st.y);if(px<-100||px>W+100||py<-100||py>H+100)continue;
        const ready=siteReady(st,now),sz=ppu*1.25;
        c.save();if(!ready)c.globalAlpha=0.45;
        if(sz>=18){
          if(st.kind==='cave')drawCave(c,px,py,sz,this.t);else if(st.kind==='treasure')drawChest(c,px,py,sz,this.t);else drawRuins(c,px,py,sz,this.t);
        }else{const r=Math.max(5,ppu*0.7);c.fillStyle='#7ee7ff';c.strokeStyle='#0b2b3a';c.lineWidth=2;
          c.beginPath();c.moveTo(px,py-r);c.lineTo(px+r,py);c.lineTo(px,py+r);c.lineTo(px-r,py);c.closePath();c.fill();c.stroke();}
        c.restore();
        if(sz>=18&&this.zoom>=0.45)this._label2(c,SITE_KINDS[st.kind].icon+' '+st.name,ready?'⚔'+this._fmt(st.power)+' • Lv'+st.level:'💤 در حال بازسازی',px,py+sz*0.45,'#9be8ff',ppu);}
    }
    // کمپ‌ها و جبهه دریایی دزدان
    if(S0){
      for(const k of S0.camps||[]){const[px,py]=scr(k.x,k.y);if(px<-120||px>W+120||py<-120||py>H+120)continue;
        const sz=Math.max(14,ppu*1.3);
        if(ppu*1.3>=14){drawCamp(c,px,py,sz,this.t,'#3f8bd6');
          if(this.zoom>=0.4){const campState=k.status==='deploying'?'⏳ در راه استقرار':k.status==='returning'?'↩ در حال بازگشت':'👥'+this._fmt(Object.values(k.army).reduce((a,b)=>a+b,0));this._label2(c,(k.field?'🚩 موضع ':'⛺ کمپ ')+(k.cmdIcon||''),campState,px,py+sz*0.4,'#9bd0ff',ppu);}}
        else{c.fillStyle='#3f8bd6';c.strokeStyle='#000';c.lineWidth=1.5;c.beginPath();c.moveTo(px,py-7);c.lineTo(px+7,py+5);c.lineTo(px-7,py+5);c.closePath();c.fill();c.stroke();}}
      if(this.bossOn){const landing=this.S?.pirateEvent?.event?.landing,bossPos=landing&&Number.isFinite(Number(landing.x))&&Number.isFinite(Number(landing.y))?landing:BOSS_POS;const[px,py]=scr(bossPos.x,bossPos.y);
        if(px>-300&&px<W+300&&py>-300&&py<H+300){
          c.textAlign='center';c.textBaseline='middle';
          if(ppu>=5){c.font='bold '+Math.max(28,Math.min(64,ppu*2.1))+'px sans-serif';c.fillText('🚢',px,py);
            if(this.zoom>=0.3)this._label2(c,'🚢 ناوگان دزدان دریایی','جبهه ساحلی • برای حمله لمس کن',px,py+Math.max(22,ppu*1.1),'#ffbd70',ppu);}
          else{c.fillStyle='#173b58';c.strokeStyle='#f0c27b';c.lineWidth=2;c.beginPath();c.moveTo(px-13,py-3);c.lineTo(px+13,py-3);c.lineTo(px+7,py+8);c.lineTo(px-8,py+8);c.closePath();c.fill();c.stroke();c.font='bold 12px sans-serif';c.fillStyle='#fff';c.fillText('⚓',px,py-13);}}}
    }
    // نام قلمروها وقتی دور هستیم
    if(this.zoom<0.55){
      c.textAlign='center';
      for(let i=0;i<FACTIONS.length;i++){
        const a=(i+0.5)/FACTIONS.length*Math.PI*2-Math.PI/2;
        const fx=WORLD_W/2+Math.cos(a)*WORLD_W*0.30,fy=WORLD_H/2+Math.sin(a)*WORLD_H*0.30;
        const[px,py]=scr(fx,fy);
        c.font=`bold ${Math.min(64,Math.max(16,ppu*3.2))}px Vazirmatn, sans-serif`;
        c.lineWidth=4;c.strokeStyle='rgba(0,0,0,.35)';c.strokeText(FACTIONS[i].icon+' '+FACTIONS[i].name,px,py);
        c.fillStyle=FACTIONS[i].color+'dd';
        c.fillText(FACTIONS[i].icon+' '+FACTIONS[i].name,px,py);}
    }
    if(!this.S){this._vignette(c,W,H);return;}
    // Adaptive settlement LOD: keep 1,100+ entities legible at world scale.
    const farZoom=this.zoom<0.22;
    const near=this.zoom>=0.45&&ppu*1.35>=16;
    const npcList=this.S.tribes||[],playerList=this.otherPlayers||[];
    if(farZoom){
      // Aggregate by screen cell and faction; no castle sprites, labels, shadows or emoji per entity.
      const cellSize=34,clusters=new Map();
      const addCluster=(x,y,kind,type,color)=>{
        const[px,py]=scr(x,y);
        if(px<-cellSize||px>W+cellSize||py<-cellSize||py>H+cellSize)return;
        const gx=Math.floor(px/cellSize),gy=Math.floor(py/cellSize),key=kind+':'+type+':'+gx+':'+gy;
        let item=clusters.get(key);
        if(!item){item={px:(gx+.5)*cellSize,py:(gy+.5)*cellSize,count:0,kind,color};clusters.set(key,item);}
        item.count++;
      };
      for(const tr of npcList)addCluster(tr.x,tr.y,'npc',((Number(tr.tribeType)||0)%5+5)%5,tr.color||'#a03a3a');
      for(const player of playerList)addCluster(player.x,player.y,'player',player.clanId||'solo',player.clanColor||'#65c9ff');
      for(const item of clusters.values()){
        const radius=Math.min(13,6+Math.log2(item.count)*1.8);
        c.fillStyle=item.kind==='player'?'rgba(47,157,220,.9)':item.color;
        c.strokeStyle=item.kind==='player'?'#d9f4ff':'rgba(24,22,18,.9)';c.lineWidth=1.5;
        c.beginPath();c.arc(item.px,item.py,radius,0,Math.PI*2);c.fill();c.stroke();
        if(item.count>1){
          c.fillStyle='#fff';c.font='bold 10px sans-serif';c.textAlign='center';c.textBaseline='middle';
          c.fillText(String(item.count),item.px,item.py);
        }else if(item.kind==='player'){
          c.fillStyle='#fff';c.font='bold 9px sans-serif';c.textAlign='center';c.textBaseline='middle';c.fillText('P',item.px,item.py);
        }
      }
    }else{
      // NPCs: detailed camp/keep/citadel only when there is enough screen space.
      for(const tr of npcList){
        const[px,py]=scr(tr.x,tr.y);
        if(px<-120||px>W+120||py<-120||py>H+120)continue;
        if(near){
          const npcLevel=tr.level??Math.max(1,(tr.wall||0)*4);
          if(npcLevel<=7)drawTribeMark(c,px,py,ppu*1.45,tr.tribeType??0,tr.color||'#a03a3a',this.t,Boolean(tr.ownerPlayerId));
          else drawNpcStronghold(c,px,py,ppu*1.45,tr.tribeType??0,tr.color||'#a03a3a',this.t,npcLevel,Boolean(tr.ownerPlayerId));
          if(this.zoom>=0.72){
            const owner=tr.ownerPlayerId?' • 👑 در تصرف: '+String(tr.ownerDisplayName||'بازیکن').slice(0,12):'';
            const protectedLeft=tr.protectedUntil?Math.max(0,new Date(tr.protectedUntil).getTime()-Date.now()):0;
            const protectedMinutes=Math.ceil(protectedLeft/60000);
            const shield=protectedLeft>0?' • 🛡 '+(protectedMinutes>=60?Math.ceil(protectedMinutes/60)+'س':protectedMinutes+'د'):'';
            this._label2(c,tr.name,'⚔'+this._fmt(tr.power)+' • 🛡Lv'+(tr.level||tr.wall||0)+owner+shield,px,py+ppu*1.35*0.72,'#ffd166',ppu);
          }
        }else{
          c.fillStyle=tr.color||'#a03a3a';c.strokeStyle='rgba(0,0,0,.65)';c.lineWidth=1;
          c.beginPath();c.arc(px,py,Math.max(3,Math.min(6,ppu*.45)),0,Math.PI*2);c.fill();c.stroke();
        }
      }
      // Real players: castle skins only at close zoom; compact dots at mid zoom.
      for(const player of playerList){
        const[px,py]=scr(player.x,player.y);
        if(px<-120||px>W+120||py<-120||py>H+120)continue;
        const color='#65c9ff';
        if(near){
          const skin=castleSkinById(player.castleSkinId);
          drawCastle(c,px,py,ppu*1.58,skin?.colors?.roof||color,this.t,0,Math.max(1,player.level||1),skin||null);
          if(player.clanId&&this.zoom>=0.65){
            const fy=py-ppu*1.72,bw=Math.max(24,Math.min(34,ppu*1.05)),bh=Math.max(20,Math.min(26,ppu*.78));
            c.fillStyle=player.clanColor||'#d4af37';c.beginPath();c.roundRect(px-bw/2,fy-bh/2,bw,bh,5);c.fill();
            c.strokeStyle='rgba(20,15,8,.8)';c.lineWidth=1.5;c.stroke();
            c.font='bold '+Math.max(12,Math.min(20,ppu*.68))+'px Vazirmatn';c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff';c.fillText(player.clanEmoji||'🏳️',px,fy);
          }
          if(this.zoom>=0.72)this._label2(c,'👤 '+player.name,'بازیکن واقعی',px,py+ppu*1.5*0.72,'#9fe5ff',ppu);
        }else{
          c.fillStyle=color;c.strokeStyle='#062a42';c.lineWidth=1.5;
          c.beginPath();c.arc(px,py,Math.max(4,Math.min(7,ppu*.62)),0,Math.PI*2);c.fill();c.stroke();
        }
      }
    }
    // حلقه هایلایت جستجو
    if(this.hl&&performance.now()<this.hl.until){
      const[px,py]=scr(this.hl.x,this.hl.y);
      const r=Math.max(26,ppu*1.6)*(1+Math.sin(this.t*6)*0.2);
      c.strokeStyle='#ffd166';c.lineWidth=4;
      c.beginPath();c.arc(px,py-ppu*0.4,r,0,7);c.stroke();
      c.strokeStyle='rgba(255,209,102,.35)';c.lineWidth=10;
      c.beginPath();c.arc(px,py-ppu*0.4,r,0,7);c.stroke();
    }
    // قلعه‌های بازیکنان واقعی جهان مشترک
    for(const player of this.otherPlayers||[]){
      const[px,py]=scr(player.x,player.y);
      if(px<-120||px>W+120||py<-120||py>H+120)continue;
      const color='#65c9ff';
      if(near){
        const skin=castleSkinById(player.castleSkinId);drawCastle(c,px,py,ppu*1.58,skin?.colors?.roof||color,this.t,0,Math.max(1,player.level||1),skin||null);
        if(player.clanId){
          const fy=py-ppu*1.72,bw=Math.max(24,Math.min(34,ppu*1.05)),bh=Math.max(20,Math.min(26,ppu*.78));
          c.fillStyle=player.clanColor||'#d4af37';c.beginPath();c.roundRect(px-bw/2,fy-bh/2,bw,bh,5);c.fill();
          c.strokeStyle='rgba(20,15,8,.8)';c.lineWidth=1.5;c.stroke();
          c.font='bold '+Math.max(12,Math.min(20,ppu*.68))+'px Vazirmatn';c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff';c.fillText(player.clanEmoji||'🏳️',px,fy);
        }
        if(this.zoom>=0.35)this._label2(c,'👤 '+player.name,'بازیکن واقعی',px,py+ppu*1.5*0.72,'#9fe5ff',ppu);
      }else{
        c.fillStyle=color;c.strokeStyle='#062a42';c.lineWidth=3;
        c.beginPath();c.arc(px,py,Math.max(8,ppu*1.35),0,7);c.fill();c.stroke();
        if(player.clanId){c.fillStyle=player.clanColor||'#d4af37';c.beginPath();c.arc(px,py-Math.max(13,ppu*1.7),Math.max(8,ppu*.75),0,7);c.fill();c.fillStyle='#fff';c.font='bold '+Math.max(10,Math.min(15,ppu*.6))+'px Vazirmatn';c.textAlign='center';c.textBaseline='middle';c.fillText(player.clanEmoji||'🏳️',px,py-Math.max(13,ppu*1.7));}
        c.fillStyle='#062a42';c.font='bold 13px Vazirmatn';c.textAlign='center';c.fillText('P',px,py+4);
      }
    }
    // قلعه خودت
    if(this.S.homePos){
      const[hx,hy]=scr(this.S.homePos.x,this.S.homePos.y);
      const keepLv=this.S.buildings.find(b=>b.type==='keep')?.level||1;
      if(near){
        drawCastle(c,hx,hy,ppu*1.5,(castleSkinById(this.S.profile?.castleSkinId)?.colors?.roof)||'#ffd166',this.t,0,keepLv,castleSkinById(this.S.profile?.castleSkinId)||null);
        if(this.myClanIdentity){
          const fy=hy-ppu*1.72,bw=Math.max(24,Math.min(34,ppu*1.05)),bh=Math.max(20,Math.min(26,ppu*.78));
          c.fillStyle=this.myClanIdentity.color||'#d4af37';c.beginPath();c.roundRect(hx-bw/2,fy-bh/2,bw,bh,5);c.fill();
          c.strokeStyle='rgba(20,15,8,.8)';c.lineWidth=1.5;c.stroke();
          c.font='bold '+Math.max(12,Math.min(20,ppu*.68))+'px Vazirmatn';c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff';c.fillText(this.myClanIdentity.emblem||'🏳️',hx,fy);
        }
        this._label2(c,'⭐ قلعه شما','⚔'+this._fmt(armyPower(this.S.troops))+' • 👥'+this._fmt((Object.values(this.S.troops).reduce((a,b)=>a+b,0))),hx,hy+ppu*1.5*0.72,'#ffe9a8',ppu);
      }else{
        c.fillStyle='#ffd166';c.strokeStyle='#2a1c05';c.lineWidth=3;
        c.beginPath();c.arc(hx,hy,Math.max(8,ppu*1.4),0,7);c.fill();c.stroke();
        c.fillStyle='#2a1c05';c.font='bold 14px Vazirmatn';c.textAlign='center';c.fillText('★',hx,hy+5);}}
    // لشکرهای در حرکت
    for(const m of this.S.marches||[]){
      const total=Math.max(1,Number(m.travelTotal)||Number(m.travelLeft)||1),left=Math.max(0,Number(m.travelLeft)||0),prog=Math.max(0,Math.min(1,1-left/total));
      const pos=Array.isArray(m.route)&&m.route.length>1?pointOnRoute(m.route,prog):{x:m.hx+(m.tx-m.hx)*prog,y:m.hy+(m.ty-m.hy)*prog};
      const mx=pos.x,my=pos.y;
      const[px,py]=scr(mx,my),r=Math.max(7,ppu*0.3);
      c.fillStyle='rgba(0,0,0,.3)';c.beginPath();c.ellipse(px,py+4,r*1.3,r*0.45,0,0,7);c.fill();
      c.fillStyle=m.returning?'#46a758':'#e5484d';c.beginPath();c.arc(px,py,r,0,7);c.fill();
      c.fillStyle='#fff';c.font=`bold ${Math.max(10,r*1.2)}px Vazirmatn`;c.textAlign='center';c.fillText(m.returning?'🏳':'⚔',px,py+r*0.4);}
    // دسته‌های سرباز در حال حرکت
    const squad=(x0,y0,x1,y1,prog,color,label,labelBg,route=null)=>{
      const pos=Array.isArray(route)&&route.length>1?pointOnRoute(route,prog):{x:x0+(x1-x0)*prog,y:y0+(y1-y0)*prog};
      const mx=pos.x,my=pos.y,[px,py]=scr(mx,my);
      if(px<-80||px>W+80||py<-80||py>H+80)return;
      if(ppu<6){c.fillStyle=color;c.strokeStyle='#000';c.lineWidth=1.5;c.beginPath();c.arc(px,py,6,0,7);c.fill();c.stroke();return;}
      const sz=Math.max(26,ppu*1.15);
      drawSquad(c,px,py,sz,color,x1-x0,this.t);
      if(label&&this.zoom>=0.3){c.font='bold 12px Vazirmatn';const w=c.measureText(label).width+12;
        c.fillStyle=labelBg;c.beginPath();c.roundRect(px-w/2,py+sz*0.3,w,18,9);c.fill();
        c.fillStyle='#fff';c.textAlign='center';c.fillText(label,px,py+sz*0.3+13);}};
    // لشکرهای NPC بین خودشان روی نقشه عمومی رندر نمی‌شوند.
    for(const m of this.S.marches||[]){const lab=(m.returning?'🏳 ':'⚔ ')+this._fmt(Object.values(m.army).reduce((a,b)=>a+b,0));
      squad(m.hx,m.hy,m.tx,m.ty,Math.max(0,Math.min(1,1-Math.max(0,Number(m.travelLeft)||0)/Math.max(1,Number(m.travelTotal)||Number(m.travelLeft)||1))),m.returning?'#46a758':'#f2b84b',lab,m.returning?'rgba(30,110,50,.85)':'rgba(120,80,10,.85)',m.route);}
    for(const r of this.S.incoming||[]){
      squad(r.fx,r.fy,this.S.homePos.x,this.S.homePos.y,1-r.left/r.total,'#e5484d','⚠ '+this._fmt(Object.values(r.army).reduce((a,b)=>a+b,0))+' • '+Math.ceil(r.left)+'ث','rgba(150,20,20,.9)',r.route);}
    if((this.S.incoming||[]).length&&this.S.homePos){
      const[hx,hy]=scr(this.S.homePos.x,this.S.homePos.y),rr=Math.max(34,ppu*2.2)*(1+0.12*Math.sin(this.t*6));
      c.strokeStyle='rgba(255,70,70,.8)';c.lineWidth=4;c.beginPath();c.arc(hx,hy-ppu*0.3,rr,0,7);c.stroke();}
    this._vignette(c,W,H);
    c.fillStyle='rgba(255,245,220,.75)';c.font='12px Vazirmatn';c.textAlign='center';
    c.fillText('برای جابه‌جایی بکشید • زوم با دو انگشت یا اسکرول • ضربه روی مینی‌مپ = پرش',W/2,H-14);}
  _vignette(c,W,H){
    const g=c.createRadialGradient(W/2,H/2,Math.min(W,H)*0.45,W/2,H/2,Math.max(W,H)*0.78);
    g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(10,15,25,.36)');
    c.fillStyle=g;c.fillRect(0,0,W,H);}
  _fmt(n){n=Math.floor(n);if(n>=1e9)return(n/1e9).toFixed(1)+'B';if(n>=1e6)return(n/1e6).toFixed(1)+'M';if(n>=1e3)return(n/1e3).toFixed(1)+'K';return n;}
  _label2(c,l1,l2,px,py,color,ppu){
    c.font=`bold ${Math.max(11,ppu*0.36)}px Vazirmatn, sans-serif`;c.textAlign='center';
    const w=Math.max(c.measureText(l1).width,c.measureText(l2).width)+16;
    const lh=Math.max(15,ppu*0.42), h=lh*2+8;
    c.fillStyle='rgba(30,25,12,.80)';c.beginPath();c.roundRect(px-w/2,py,w,h,7);c.fill();
    c.strokeStyle='rgba(255,209,102,.4)';c.lineWidth=1;c.stroke();
    c.fillStyle=color;c.fillText(l1,px,py+lh);
    c.fillStyle='#ffd166';c.fillText(l2,px,py+lh*2+2);}
  drawCastleView(c,W,H,ppu){
    if(!this.S)return;
    this.zoom=Math.max(0.85,Math.min(2.8,this.zoom));
    const u=this._ppu()*this.zoom,hw=W/2/u,hh=H/2/u,px=Math.max(0,10.5-hw)+1.5,py=Math.max(0,8.2-hh)+1.2;
    this.ccx=Math.max(13-px,Math.min(13+px,this.ccx));this.ccy=Math.max(9.8-py,Math.min(9.8+py,this.ccy));
    this.scene.draw(c,W,H,u,this.S,this.t,{x:this.ccx,y:this.ccy});}
}
