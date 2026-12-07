// Deterministic decorative roads and landmarks for the classic Canvas map.
// This module is visual-only: it never changes terrain, coordinates or gameplay state.
const hash=(x,y,salt=0)=>{
  let n=(Math.imul(x|0,374761393)+Math.imul(y|0,668265263)+Math.imul(salt|0,1442695041))|0;
  n=Math.imul(n^(n>>>13),1274126177);
  return ((n^(n>>>16))>>>0)/4294967295;
};
const walkable=(b,biome)=>b!==biome.DEEP&&b!==biome.SEA&&b!==biome.MOUNT&&b!==biome.SNOW;

export function drawRoadNetwork(ctx,terrain,width,height,view,ppu,biome){
  if(!ctx||!terrain||ppu<5)return 0;
  const step=22, x0=Math.max(0,Math.floor(view.left/step)-1),x1=Math.min(Math.ceil(width/step),Math.ceil(view.right/step)+1);
  const y0=Math.max(0,Math.floor(view.top/step)-1),y1=Math.min(Math.ceil(height/step),Math.ceil(view.bottom/step)+1);
  const sx=x=>(x-view.left)*ppu,sy=y=>(y-view.top)*ppu;
  const pass=(ax,ay,bx,by)=>{
    for(let i=0;i<=12;i++){const t=i/12,x=Math.max(0,Math.min(width-1,Math.round(ax+(bx-ax)*t))),y=Math.max(0,Math.min(height-1,Math.round(ay+(by-ay)*t)));
      if(!walkable(terrain[y*width+x],biome))return false;}
    return true;
  };
  let roads=0;ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  for(let gy=y0;gy<=y1;gy++)for(let gx=x0;gx<=x1;gx++){
    const ax=gx*step+2+hash(gx,gy,31)*4,ay=gy*step+2+hash(gx,gy,37)*4;
    const a=terrain[Math.min(height-1,Math.floor(ay))*width+Math.min(width-1,Math.floor(ax))];
    if(!walkable(a,biome))continue;
    for(const [dx,dy,salt] of [[1,0,71],[0,1,89]]){
      const nx=gx+dx,ny=gy+dy;
      if(nx>x1+1||ny>y1+1||hash(gx,gy,salt)>.72)continue;
      const bx=nx*step+2+hash(nx,ny,31)*4,by=ny*step+2+hash(nx,ny,37)*4;
      if(bx>=width||by>=height||!pass(ax,ay,bx,by))continue;
      const bend=(hash(gx,gy,salt+13)-.5)*Math.min(5,step*.2);
      const mx=(ax+bx)/2-dy*bend,my=(ay+by)/2+dx*bend;
      const xA=sx(ax),yA=sy(ay),xB=sx(bx),yB=sy(by),xM=sx(mx),yM=sy(my);
      ctx.globalAlpha=.22;ctx.strokeStyle='#342b20';ctx.lineWidth=Math.max(2.2,ppu*.34);
      ctx.beginPath();ctx.moveTo(xA,yA);ctx.quadraticCurveTo(xM,yM,xB,yB);ctx.stroke();
      ctx.globalAlpha=.42;ctx.strokeStyle='#b89a68';ctx.lineWidth=Math.max(1.2,ppu*.17);
      ctx.beginPath();ctx.moveTo(xA,yA);ctx.quadraticCurveTo(xM,yM,xB,yB);ctx.stroke();
      ctx.globalAlpha=.18;ctx.strokeStyle='#ead4a6';ctx.lineWidth=Math.max(.7,ppu*.035);
      ctx.beginPath();ctx.moveTo(xA,yA-ppu*.035);ctx.quadraticCurveTo(xM,yM-ppu*.035,xB,yB-ppu*.035);ctx.stroke();
      roads++;
    }
  }
  ctx.restore();return roads;
}

function drawHamlet(ctx,x,y,s,v){
  ctx.save();ctx.translate(x,y);
  ctx.fillStyle='rgba(20,25,18,.28)';ctx.beginPath();ctx.ellipse(0,s*.12,s*1.35,s*.34,0,0,Math.PI*2);ctx.fill();
  const house=(ox,oy,k,roof)=>{
    const w=s*k,h=s*k*.55;
    ctx.fillStyle='#b8a17b';ctx.fillRect(ox-w/2,oy-h,w,h);
    ctx.fillStyle='#e0cba5';ctx.fillRect(ox-w/2,oy-h,w*.48,h);
    ctx.fillStyle=roof;ctx.beginPath();ctx.moveTo(ox-w*.62,oy-h);ctx.lineTo(ox,oy-h-s*.42*k);ctx.lineTo(ox+w*.62,oy-h);ctx.closePath();ctx.fill();
    ctx.fillStyle='#49372a';ctx.fillRect(ox-w*.1,oy-h*.55,w*.2,h*.55);
  };
  house(-s*.48,0,.78,'#744a35');house(s*.45,-s*.08,.66,'#8a5439');
  ctx.strokeStyle='#6b583c';ctx.lineWidth=Math.max(.8,s*.045);ctx.beginPath();ctx.moveTo(-s*1.1,s*.02);ctx.lineTo(s*1.1,s*.02);ctx.stroke();
  ctx.restore();
}
function drawWatchtower(ctx,x,y,s){
  ctx.save();ctx.fillStyle='rgba(0,0,0,.3)';ctx.beginPath();ctx.ellipse(x+s*.12,y+s*.12,s*.72,s*.2,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#8c8778';ctx.fillRect(x-s*.32,y-s*1.12,s*.64,s*1.18);
  ctx.fillStyle='#c2b9a4';ctx.fillRect(x-s*.32,y-s*1.12,s*.2,s*1.18);
  ctx.fillStyle='#655d50';ctx.fillRect(x-s*.43,y-s*1.32,s*.86,s*.28);
  ctx.fillStyle='#a89d88';ctx.fillRect(x-s*.36,y-s*1.48,s*.72,s*.18);
  ctx.fillStyle='#302a23';ctx.fillRect(x-s*.09,y-s*.48,s*.18,s*.32);
  ctx.strokeStyle='rgba(245,224,184,.5)';ctx.lineWidth=Math.max(.8,s*.035);ctx.strokeRect(x-s*.32,y-s*1.12,s*.64,s*1.18);
  ctx.restore();
}
function drawRuin(ctx,x,y,s){
  ctx.save();ctx.fillStyle='rgba(0,0,0,.24)';ctx.beginPath();ctx.ellipse(x,y+s*.08,s*1.05,s*.24,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#a69d89';ctx.fillRect(x-s*.78,y-s*.42,s*.2,s*.48);ctx.fillRect(x-s*.15,y-s*.72,s*.2,s*.78);ctx.fillRect(x+s*.48,y-s*.3,s*.2,s*.36);
  ctx.fillStyle='#d2c8b3';ctx.fillRect(x-s*.85,y-s*.48,s*.34,s*.08);ctx.fillRect(x-s*.22,y-s*.78,s*.34,s*.08);ctx.fillRect(x+s*.4,y-s*.36,s*.34,s*.08);
  ctx.strokeStyle='rgba(61,53,43,.5)';ctx.lineWidth=Math.max(.8,s*.04);ctx.beginPath();ctx.moveTo(x-s*.15,y-s*.15);ctx.lineTo(x+s*.1,y-s*.02);ctx.lineTo(x+s*.42,y-s*.14);ctx.stroke();
  ctx.restore();
}

export function drawWorldLandmarks(ctx,terrain,width,height,view,ppu,biome){
  if(!ctx||!terrain||ppu<8)return 0;
  const step=37,x0=Math.max(0,Math.floor(view.left/step)-1),x1=Math.min(Math.ceil(width/step),Math.ceil(view.right/step)+1);
  const y0=Math.max(0,Math.floor(view.top/step)-1),y1=Math.min(Math.ceil(height/step),Math.ceil(view.bottom/step)+1);
  let count=0;
  for(let gy=y0;gy<=y1;gy++)for(let gx=x0;gx<=x1;gx++){
    const h=hash(gx,gy,211);if(h>.18)continue;
    const x=gx*step+5+hash(gx,gy,223)*27,y=gy*step+5+hash(gx,gy,227)*27;
    if(x>=width||y>=height)continue;
    const b=terrain[Math.floor(y)*width+Math.floor(x)];
    if(b!==biome.MEADOW&&b!==biome.GRASS&&b!==biome.HILL)continue;
    const px=(x-view.left)*ppu,py=(y-view.top)*ppu,s=Math.max(5,Math.min(15,ppu*(.42+hash(gx,gy,229)*.16)));
    if(px<-s*3||px>width*0+((view.right-view.left)*ppu)+s*3||py<-s*3||py>((view.bottom-view.top)*ppu)+s*3)continue;
    const type=Math.floor(hash(gx,gy,233)*3);
    if(type===0)drawHamlet(ctx,px,py,s,hash(gx,gy,239));
    else if(type===1)drawWatchtower(ctx,px,py,s);
    else drawRuin(ctx,px,py,s);
    count++;
  }
  return count;
}
