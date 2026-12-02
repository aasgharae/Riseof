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
  // Two long, gently diagonal rivers: deliberately avoid branching, loops,
  // overlapping paths and the old downhill pathfinder's tight spirals.
  const riverLanes=[0.31,0.69];
  for(let r=0;r<riverLanes.length;r++){
    const lane=riverLanes[r];
    let source=null,bestSource=Infinity;
    for(let y=24;y<WORLD_H*0.30;y+=2)for(let x=WORLD_W*(lane-0.13);x<WORLD_W*(lane+0.13);x+=2){
      const ix=Math.floor(x),iy=Math.floor(y),i=iy*WORLD_W+ix;
      if(t[i]<BIOME.GRASS||elev[i]<0.40)continue;
      const score=Math.abs(x-WORLD_W*lane)*0.8+y*0.10-elev[i]*28;
      if(score<bestSource){bestSource=score;source={x:ix+0.5,y:iy+0.5};}
    }
    if(!source)continue;
    let mouth=null,bestMouth=Infinity;
    for(let x=8;x<WORLD_W-8;x+=2){
      const i=(WORLD_H-3)*WORLD_W+x;
      if(elev[i]>=0.32)continue;
      const score=Math.abs(x-WORLD_W*(lane+(r===0?0.10:-0.10)));
      if(score<bestMouth){bestMouth=score;mouth={x:x+0.5,y:WORLD_H-3.5};}
    }
    if(!mouth)continue;
    // A cubic Bezier creates one broad, readable diagonal sweep.
    const dx=mouth.x-source.x,dy=mouth.y-source.y;
    const bend=(r===0?1:-1)*Math.min(42,Math.abs(dx)*0.18);
    const p1={x:source.x+dx*0.30+bend,y:source.y+dy*0.34};
    const p2={x:source.x+dx*0.70-bend,y:source.y+dy*0.72};
    const points=[];
    const steps=150;
    for(let k=0;k<=steps;k++){
      const q=k/steps,z=1-q;
      const x=z*z*z*source.x+3*z*z*q*p1.x+3*z*q*q*p2.x+q*q*q*mouth.x;
      const y=z*z*z*source.y+3*z*z*q*p1.y+3*z*q*q*p2.y+q*q*q*mouth.y;
      // Small deterministic lateral variation keeps the river organic without loops.
      const wiggle=Math.sin(q*Math.PI*3+r*1.7)*1.8+Math.sin(q*Math.PI*7+r)*0.65;
      const nx=-(dy/Math.hypot(dx,dy)),ny=dx/Math.hypot(dx,dy);
      points.push({x:x+nx*wiggle,y:y+ny*wiggle});
    }
    rivers.push({id:'river-'+r,source,mouth,width:1.35+r*0.18,points});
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
