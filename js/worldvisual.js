// High-detail, deterministic procedural map surface.
// This is visual-only: gameplay biome cells and every world coordinate stay untouched.
const hash2=(x,y)=>{
  let n=(Math.imul(x|0,374761393)+Math.imul(y|0,668265263))|0;
  n=Math.imul(n^(n>>>13),1274126177);
  return ((n^(n>>>16))>>>0)/4294967295;
};
import {BIOME} from './worldgen.js';

const COLORS=[
  [12,43,73],[28,83,116],[221,196,139],[133,169,82],[158,190,99],
  [64,111,67],[49,91,70],[151,137,96],[128,124,119],[225,232,235]
];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

export function bakeWorldVisual(terrain,ground,width,height,{resolution=4}={}){
  const w=width*resolution,h=height*resolution;
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{alpha:false});
  const image=ctx.createImageData(w,h),data=image.data;
  const sample=(x,y)=>{
    const xx=clamp(Math.round(x),0,width-1),yy=clamp(Math.round(y),0,height-1);
    return ground[yy*width+xx];
  };
  for(let py=0;py<h;py++){
    const wy=(py+0.5)/resolution;
    const gy=clamp(Math.floor(wy),1,height-2);
    for(let px=0;px<w;px++){
      const wx=(px+0.5)/resolution,gx=clamp(Math.floor(wx),1,width-2);
      const i=gy*width+gx,b=terrain[i],e=ground[i];
      const left=sample(gx-1,gy),right=sample(gx+1,gy),up=sample(gx,gy-1),down=sample(gx,gy+1);
      const slope=clamp(((left-right)+(up-down))*5,-0.7,0.7);
      const grain=hash2(px,py)-0.5;
      const patch=hash2(Math.floor(wx*0.72)+37,Math.floor(wy*0.72)-19)-0.5;
      const broad=hash2(Math.floor(wx*0.16)-91,Math.floor(wy*0.16)+53)-0.5;
      let r,g,bl;
      if(e<0.32||b<=BIOME.SEA){
        const depth=clamp((0.32-e)/0.25,0,1);
        r=45-25*depth;g=126-62*depth;bl=157-66*depth;
        const ripple=(hash2(Math.floor(wx*1.8),Math.floor(wy*1.8))-.5)*7;
        r+=ripple;g+=ripple*1.2;bl+=ripple*1.4;
        if(e>0.292&&e<0.34){r+=17;g+=23;bl+=17;}
      }else{
        const c=COLORS[b]||COLORS[BIOME.GRASS];
        r=c[0];g=c[1];bl=c[2];
        const material=b===BIOME.FOREST||b===BIOME.PINE?10:
          b===BIOME.MOUNT||b===BIOME.HILL?12:b===BIOME.SNOW?7:b===BIOME.SAND?8:6;
        const texture=patch*material+broad*material*0.75+grain*4;
        r+=texture;g+=texture;bl+=texture*0.72;
        const light=1+slope*0.42;
        r*=light;g*=light;bl*=light;
        if(b===BIOME.MOUNT||b===BIOME.HILL){
          const contour=Math.abs(((e*83)%1)-0.5);
          if(contour<0.035){r*=0.91;g*=0.91;bl*=0.9;}
          if(slope>0.18){r+=8;g+=7;bl+=5;}
        }
        if(b===BIOME.FOREST||b===BIOME.PINE){
          const canopy=hash2(Math.floor(wx*2.4),Math.floor(wy*2.4));
          if(canopy>0.72){r-=5;g+=3;bl-=3;}
        }
        // Pale wet-sand fringe and fine foam trace at the procedural coast.
        if(e>0.32&&e<0.385){
          const shore=clamp((0.385-e)/0.065,0,1);
          r+=(224-r)*shore*0.58;g+=(202-g)*shore*0.58;bl+=(143-bl)*shore*0.58;
          if(e<0.345&&grain>0.22){r+=8;g+=7;bl+=4;}
        }
      }
      const o=(py*w+px)*4;
      data[o]=clamp(r,0,255);data[o+1]=clamp(g,0,255);data[o+2]=clamp(bl,0,255);data[o+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  return canvas;
}
