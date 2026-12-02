import {makeRng, makeNoise, fbm, hash2} from './noise.js';
import {WORLD_W, WORLD_H} from '../config.js';

export {WORLD_W, WORLD_H};
export const BIOME={DEEP:0, SEA:1, SAND:2, GRASS:3, MEADOW:4, FOREST:5, PINE:6, HILL:7, MOUNT:8, SNOW:9};

// جهان بزرگ: خشکی وسیع، رودهای پیچ‌درپیچ، دریاچه، جنگل‌های کاج، رشته‌کوه‌های برفی
// علاوه بر نوع زمین (t)، ارتفاع پیوسته‌ی «ground» هم برمی‌گرداند تا رندر ساحل‌های نرم بکشد
export function generateWorld(seed=1337){
  const n1=makeNoise(seed), n2=makeNoise(seed+77), n3=makeNoise(seed+191), n4=makeNoise(seed+301);
  const t=new Uint8Array(WORLD_W*WORLD_H);
  const elev=new Float32Array(WORLD_W*WORLD_H);
  const cx=WORLD_W*0.5, cy=WORLD_H*0.5, F=14;
  for(let y=0;y<WORLD_H;y++)for(let x=0;x<WORLD_W;x++){
    const i=y*WORLD_W+x;
    const u=x/WORLD_W*F, v=y/WORLD_H*F;
    let e=fbm(n1,u,v,6); e=e*0.75+0.25;
    const d=Math.hypot((x-cx)/(WORLD_W*0.55),(y-cy)/(WORLD_H*0.52));
    e=e*0.56+(1-d)*0.5-0.13;
    const edge=Math.min(x,y,WORLD_W-1-x,WORLD_H-1-y)/(WORLD_W*0.08);
    if(edge<1)e*=(0.3+0.7*Math.min(1,edge));
    elev[i]=e;
    if(e<0.20)t[i]=BIOME.DEEP;
    else if(e<0.32)t[i]=BIOME.SEA;
    else if(e<0.38)t[i]=BIOME.SAND;
    else{
      const m=fbm(n2,u*1.5,v*1.5,4);
      const f=fbm(n3,u*2.4,v*2.4,3);
      const p=fbm(n4,u*3.0,v*3.0,2);
      if(m>0.62&&e>0.52)t[i]=BIOME.SNOW;
      else if(m>0.55&&e>0.45)t[i]=BIOME.MOUNT;
      else if(m>0.52&&e>0.42)t[i]=BIOME.HILL;
      else if(p>0.50)t[i]=BIOME.PINE;
      else if(f>0.50)t[i]=BIOME.FOREST;
      else if(f<0.34)t[i]=BIOME.MEADOW;
      else t[i]=BIOME.GRASS;
    }
  }
  const ground=Float32Array.from(elev);
  const rng=makeRng(seed+999);
  const rivers=[];
  const usedSources=[];
  const edgeTarget=(sx,sy)=>{
    const dx=sx-WORLD_W/2,dy=sy-WORLD_H/2,len=Math.hypot(dx,dy)||1;
    const ux=dx/len,uy=dy/len;
    let last={x:sx,y:sy};
    for(let d=2;d<Math.max(WORLD_W,WORLD_H);d+=2){
      const x=Math.round(sx+ux*d),y=Math.round(sy+uy*d);
      if(x<1||y<1||x>=WORLD_W-1||y>=WORLD_H-1)break;
      last={x,y};
      if(elev[y*WORLD_W+x]<0.32)return last;
    }
    // If the radial ray hits a peninsula, find the nearest sea cell around its end.
    for(let radius=1;radius<90;radius++){
      for(let a=0;a<Math.PI*2;a+=Math.PI/24){
        const x=Math.round(last.x+Math.cos(a)*radius),y=Math.round(last.y+Math.sin(a)*radius);
        if(x>0&&y>0&&x<WORLD_W-1&&y<WORLD_H-1&&elev[y*WORLD_W+x]<0.32)return{x,y};
      }
    }
    return null;
  };
  const candidates=[];
  for(let y=8;y<WORLD_H-8;y+=3)for(let x=8;x<WORLD_W-8;x+=3){
    const i=y*WORLD_W+x;
    if(t[i]>=BIOME.HILL&&elev[i]>0.49)candidates.push({x,y,h:elev[i]});
  }
  candidates.sort((a,b)=>b.h-a.h);
  const dirs=[[-1,-1], [0,-1], [1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]];
  for(const src of candidates){
    if(rivers.length>=14)break;
    if(usedSources.some(p=>Math.hypot(p.x-src.x,p.y-src.y)<28))continue;
    const target=edgeTarget(src.x,src.y);
    if(!target)continue;
    const path=[{x:src.x+0.5,y:src.y+0.5}],seen=new Set([src.y*WORLD_W+src.x]);
    let x=src.x,y=src.y,prevX=0,prevY=0,stalls=0;
    for(let step=0;step<1800;step++){
      if(Math.hypot(x-target.x,y-target.y)<3)break;
      let best=null,bestScore=Infinity;
      for(const [dx,dy] of dirs){
        const nx=x+dx,ny=y+dy;
        if(nx<1||ny<1||nx>=WORLD_W-1||ny>=WORLD_H-1)continue;
        const ni=ny*WORLD_W+nx;
        if(seen.has(ni))continue;
        const dh=elev[ni]-elev[y*WORLD_W+x];
        const dot=(dx*prevX+dy*prevY)/(Math.hypot(dx,dy)*Math.max(1,Math.hypot(prevX,prevY)));
        const targetDot=((target.x-nx)*((target.x-x)||1)+(target.y-ny)*((target.y-y)||1));
        const score=elev[ni]*2.6+Math.max(0,dh)*15+Math.max(0,-dh)*0.12
          -dot*0.12-Math.max(0,targetDot)*0.000002+(hash2(nx+seed,ny-seed)-0.5)*0.018;
        if(score<bestScore){bestScore=score;best={x:nx,y:ny,dx,dy};}
      }
      if(!best)break;
      const current=elev[y*WORLD_W+x],next=elev[best.y*WORLD_W+best.x];
      if(next>current+0.065&&stalls>4)break;
      if(next>=current-0.001)stalls++;else stalls=0;
      x=best.x;y=best.y;prevX=best.dx;prevY=best.dy;
      seen.add(y*WORLD_W+x);
      path.push({x:x+0.5,y:y+0.5});
      if(elev[y*WORLD_W+x]<0.32)break;
    }
    if(path.length<24||Math.hypot(path[path.length-1].x-target.x,path[path.length-1].y-target.y)>90)continue;
    usedSources.push(src);
    const riverIndex=rivers.length;
    const baseWidth=1.05+rng()*0.75;
    const river={id:'river-'+riverIndex,source:{x:path[0].x,y:path[0].y},mouth:{...path[path.length-1]},width:baseWidth,points:path};
    rivers.push(river);
  }
  // Carve smooth variable-width channels from the centreline. The vector river
  // path remains available to the renderer for anti-aliased, rounded banks.
  for(const river of rivers){
    const pts=river.points;
    for(let k=1;k<pts.length;k++){
      const a=pts[k-1],b=pts[k],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
      const nx=-dy/len,ny=dx/len;
      const width=river.width*(0.82+0.18*Math.sin(k/pts.length*Math.PI));
      const steps=Math.ceil(len*1.5);
      for(let s=0;s<=steps;s++){
        const q=s/steps,px=a.x+dx*q,py=a.y+dy*q;
        for(let off=-Math.ceil(width*2);off<=Math.ceil(width*2);off++){
          const x=Math.round(px+nx*off),y=Math.round(py+ny*off);
          if(x<1||y<1||x>=WORLD_W-1||y>=WORLD_H-1)continue;
          const dist=Math.abs(off);
          if(dist<=width+0.35&&t[y*WORLD_W+x]>=BIOME.SAND){
            t[y*WORLD_W+x]=BIOME.SEA;
            ground[y*WORLD_W+x]=Math.min(ground[y*WORLD_W+x],0.12);
          }else if(dist<=width+1.5&&t[y*WORLD_W+x]>=BIOME.GRASS&&t[y*WORLD_W+x]!==BIOME.SEA){
            ground[y*WORLD_W+x]=Math.min(ground[y*WORLD_W+x],0.34+(dist-width)*0.018);
          }
        }
      }
    }
  }
  // دریاچه‌ها: شکل نامنظم و گرد
  for(let k=0;k<200;k++){
    const x=(rng()*WORLD_W)|0, y=(rng()*WORLD_H)|0, r=2+(rng()*3|0);
    if(t[y*WORLD_W+x]<BIOME.GRASS)continue;
    for(let dy=-r-1;dy<=r+1;dy++)for(let dx=-r-1;dx<=r+1;dx++){
      const nx=x+dx,ny=y+dy,lim=r*r+(hash2(nx*3,ny*5)-0.5)*r*2.2;
      if(dx*dx+dy*dy<=lim&&nx>0&&ny>0&&nx<WORLD_W-1&&ny<WORLD_H-1&&t[ny*WORLD_W+nx]>=BIOME.GRASS){
        t[ny*WORLD_W+nx]=BIOME.SEA;ground[ny*WORLD_W+nx]=Math.min(ground[ny*WORLD_W+nx],0.12);}}
  }
  t.ground=ground;t.elev=elev;t.rivers=rivers;
  return t;
}

// place up to N castles on good land spots, deterministically, spread apart
export function placeCastles(t, count, seed=555){
  const rng=makeRng(seed);
  const spots=[];
  let tries=0;
  while(spots.length<count&&tries<count*80){
    tries++;
    const x=6+(rng()*(WORLD_W-12)), y=6+(rng()*(WORLD_H-12));
    const b=t[Math.floor(y)*WORLD_W+Math.floor(x)];
    if(b<BIOME.GRASS||b>BIOME.HILL)continue;
    let ok=true;
    for(const s of spots){const d=Math.hypot(s.x-x,s.y-y);if(d<6){ok=false;break;}}
    if(!ok)continue;
    const rx=Math.round(x*10)/10, ry=Math.round(y*10)/10;
    const b2=t[Math.floor(ry)*WORLD_W+Math.floor(rx)];
    if(b2<BIOME.GRASS||b2>BIOME.HILL)continue;
    spots.push({x:rx,y:ry});
  }
  return spots;
}

// player home: good spot near the centre-west
export function findHome(t){
  const rng=makeRng(4242);
  for(let k=0;k<900;k++){
    const x=WORLD_W*0.15+(rng()*(WORLD_W*0.4)), y=20+(rng()*(WORLD_H-40));
    const b=t[Math.floor(y)*WORLD_W+Math.floor(x)];
    if(b<BIOME.GRASS||b>BIOME.FOREST)continue;
    return {x:Math.round(x*10)/10,y:Math.round(y*10)/10};
  }
  return {x:WORLD_W*0.3,y:WORLD_H*0.5};
}
