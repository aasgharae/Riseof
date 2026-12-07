// Deterministic high-detail surface marks for the classic Canvas world map.
// Visual-only: never changes terrain, coordinates, hit-testing, or game state.
const hash=(x,y,salt=0)=>{
  let n=(Math.imul(x|0,374761393)+Math.imul(y|0,668265263)+Math.imul(salt|0,1442695041))|0;
  n=Math.imul(n^(n>>>13),1274126177);
  return ((n^(n>>>16))>>>0)/4294967295;
};

export function drawTerrainDetails(ctx,terrain,width,height,view,ppu,biome){
  if(!ctx||!terrain||ppu<7)return 0;
  const left=Math.max(1,Math.floor(view.left)-1);
  const right=Math.min(width-1,Math.ceil(view.right)+1);
  const top=Math.max(1,Math.floor(view.top)-1);
  const bottom=Math.min(height-1,Math.ceil(view.bottom)+1);
  const stride=ppu<11?2:1;
  let marks=0;
  ctx.save();
  ctx.lineCap='round';
  for(let y=top;y<bottom;y+=stride){
    for(let x=left;x<right;x+=stride){
      const i=y*width+x,b=terrain[i],h=hash(x,y,17),h2=hash(x,y,43);
      const sx=(x-view.left)*ppu,sy=(y-view.top)*ppu;
      const s=Math.max(.65,Math.min(2.4,ppu*.035));
      if(b===biome.DEEP||b===biome.SEA)continue;
      if(h>.34)continue;
      ctx.globalAlpha=.18+h2*.2;
      ctx.beginPath();
      if(b===biome.SAND){
        ctx.strokeStyle='#f7e5b7';ctx.lineWidth=Math.max(.6,s*.55);
        const dx=(h2-.5)*ppu*.42;
        ctx.moveTo(sx+ppu*.18+dx,sy+ppu*(.28+h*.3));
        ctx.lineTo(sx+ppu*.48+dx,sy+ppu*(.3+h*.3));
      }else if(b===biome.HILL||b===biome.MOUNT){
        ctx.strokeStyle=h2>.5?'#e4d7bd':'#3c4639';ctx.lineWidth=Math.max(.65,s*.7);
        ctx.moveTo(sx+ppu*.16,sy+ppu*(.62+h2*.12));
        ctx.lineTo(sx+ppu*(.38+h*.2),sy+ppu*(.48+h2*.1));
        ctx.lineTo(sx+ppu*(.64+h2*.12),sy+ppu*(.58+h*.08));
      }else if(b===biome.SNOW){
        ctx.fillStyle='rgba(255,255,255,.9)';
        ctx.arc(sx+ppu*(.2+h2*.6),sy+ppu*(.2+h*.6),s*.75,0,Math.PI*2);
        ctx.fill();marks++;continue;
      }else if(b===biome.FOREST||b===biome.PINE){
        ctx.fillStyle=h2>.5?'#b4a16b':'#243f2b';
        ctx.arc(sx+ppu*(.2+h2*.6),sy+ppu*(.2+h*.6),s*.8,0,Math.PI*2);
        ctx.fill();marks++;continue;
      }else{
        // Fine grass blades and occasional tiny meadow flowers.
        ctx.strokeStyle=h2>.5?'#d4d99a':'#315b37';
        ctx.lineWidth=Math.max(.7,s*.65);
        const bx=sx+ppu*(.22+h2*.55),by=sy+ppu*(.45+h*.35);
        ctx.moveTo(bx,by);ctx.lineTo(bx-ppu*.035,by-ppu*.12);
        ctx.moveTo(bx+ppu*.06,by);ctx.lineTo(bx+ppu*.08,by-ppu*.1);
      }
      ctx.stroke();marks++;
      if((b===biome.MEADOW||b===biome.GRASS)&&h2>.91){
        ctx.globalAlpha=.55;ctx.fillStyle=h>.16?'#e7d18a':'#d99a9b';
        ctx.beginPath();ctx.arc(sx+ppu*.72,sy+ppu*.68,Math.max(.7,s*.75),0,Math.PI*2);ctx.fill();marks++;
      }
    }
  }
  ctx.restore();
  return marks;
}


// Natural world accents: sparse, deterministic and strictly visual-only.
// They are clipped to the current viewport and decimated at small zoom levels.
export function drawNaturalAccents(ctx,terrain,width,height,view,ppu,biome){
  if(!ctx||!terrain||ppu<10)return 0;
  const left=Math.max(1,Math.floor(view.left)-2),right=Math.min(width-1,Math.ceil(view.right)+2);
  const top=Math.max(1,Math.floor(view.top)-2),bottom=Math.min(height-1,Math.ceil(view.bottom)+2);
  const area=Math.max(0,right-left)*Math.max(0,bottom-top);
  if(area>0&&ppu<15&&area>5200)return 0;
  const stride=Math.max(1,Math.ceil(Math.sqrt(area/5200)));
  let drawn=0;
  const sx=(x)=>((x-view.left)*ppu),sy=(y)=>((y-view.top)*ppu);
  const land=b=>b!==biome.DEEP&&b!==biome.SEA;
  const trailGround=b=>b===biome.MEADOW||b===biome.GRASS||b===biome.SAND;
  ctx.save();
  ctx.lineCap='round';ctx.lineJoin='round';
  for(let y=top;y<bottom;y+=stride){
    for(let x=left;x<right;x+=stride){
      const b=terrain[y*width+x];if(!land(b))continue;
      const h=hash(x,y,701),h2=hash(x,y,947),h3=hash(x,y,1201);
      const px=sx(x+.5),py=sy(y+.5);
      const unit=Math.max(1.2,Math.min(4.5,ppu*.095));

      // Small worn footpaths: short curved, layered earth strokes, never on water.
      if(ppu>=14&&stride===1&&trailGround(b)&&h<.009){
        const angle=h2*Math.PI*2,len=ppu*(1.9+h3*1.7);
        const dx=Math.cos(angle)*len*.5,dy=Math.sin(angle)*len*.5;
        const mx=px+(h2-.5)*ppu*.35,my=py+(h3-.5)*ppu*.35;
        const ex=px+dx,ey=py+dy;
        const sample=(t)=>{
          const tx=Math.max(0,Math.min(width-1,Math.round(x+Math.cos(angle)*t)));
          const ty=Math.max(0,Math.min(height-1,Math.round(y+Math.sin(angle)*t)));
          return terrain[ty*width+tx];
        };
        if([-.9,0,.9].every(t=>trailGround(sample(t)))){
          ctx.globalAlpha=.22;ctx.strokeStyle='#59442b';ctx.lineWidth=Math.max(2,ppu*.19);
          ctx.beginPath();ctx.moveTo(px-dx,py-dy);ctx.quadraticCurveTo(mx+Math.sin(angle)*ppu*.12,my-Math.cos(angle)*ppu*.12,ex,ey);ctx.stroke();
          ctx.globalAlpha=.19;ctx.strokeStyle='#d2b681';ctx.lineWidth=Math.max(1,ppu*.055);
          ctx.beginPath();ctx.moveTo(px-dx*.82,py-dy*.82);ctx.quadraticCurveTo(mx+Math.sin(angle)*ppu*.12,my-Math.cos(angle)*ppu*.12,ex*.96+px*.04,ey*.96+py*.04);ctx.stroke();
          drawn++;
        }
      }

      // Pebble clusters with contact shadow and a tiny sunlit edge.
      const stoneChance=(b===biome.HILL||b===biome.MOUNT)?0.19:
        (b===biome.SAND?0.075:0.105);
      if(h2<stoneChance){
        const ox=(h3-.5)*ppu*.48,oy=(h-.5)*ppu*.34,r=unit*(.45+h3*.38);
        ctx.globalAlpha=.2;ctx.fillStyle='#25291f';
        ctx.beginPath();ctx.ellipse(px+ox+r*.22,py+oy+r*.58,r*.95,r*.34,-.12,0,Math.PI*2);ctx.fill();
        ctx.globalAlpha=.62;ctx.fillStyle=(h3>.5?'#8b887b':'#6d756e');
        ctx.beginPath();ctx.ellipse(px+ox,py+oy,r,r*.62,(h-.5)*.8,0,Math.PI*2);ctx.fill();
        ctx.globalAlpha=.35;ctx.strokeStyle='#e2d9c2';ctx.lineWidth=Math.max(.65,unit*.18);
        ctx.beginPath();ctx.arc(px+ox-r*.12,py+oy-r*.08,r*.55,Math.PI*1.05,Math.PI*1.8);ctx.stroke();
        if(h>.72){
          ctx.globalAlpha=.55;ctx.fillStyle='#a5a18e';
          ctx.beginPath();ctx.ellipse(px+ox+r*1.3,py+oy+r*.18,r*.42,r*.28,.2,0,Math.PI*2);ctx.fill();
        }
        drawn++;
      }

      // Fallen timber only in wooded biomes; very sparse to preserve readable ground.
      if((b===biome.FOREST||b===biome.PINE)&&h<.032){
        const angle=(h2-.5)*.9, length=ppu*(.42+h3*.42),thick=Math.max(1.2,ppu*.075);
        ctx.save();ctx.translate(px+(h3-.5)*ppu*.55,py+(h-.5)*ppu*.45);ctx.rotate(angle);
        ctx.globalAlpha=.25;ctx.fillStyle='#171d14';
        ctx.beginPath();ctx.ellipse(1,thick*1.7,length*.62,thick*1.05,0,0,Math.PI*2);ctx.fill();
        ctx.globalAlpha=.95;ctx.fillStyle='#68482d';ctx.fillRect(-length*.5,-thick*.5,length,thick);
        ctx.fillStyle='#986b42';ctx.fillRect(-length*.5,-thick*.5,length,thick*.3);
        ctx.strokeStyle='#3d2c20';ctx.lineWidth=Math.max(.8,thick*.2);
        ctx.beginPath();ctx.moveTo(-length*.38,thick*.48);ctx.lineTo(length*.34,thick*.48);ctx.stroke();
        ctx.fillStyle='#b38a5b';ctx.beginPath();ctx.ellipse(length*.5,0,thick*.52,thick*.5,0,0,Math.PI*2);ctx.fill();
        ctx.strokeStyle='#60452e';ctx.lineWidth=Math.max(.7,thick*.14);
        ctx.beginPath();ctx.arc(length*.5,0,thick*.28,0,Math.PI*2);ctx.stroke();
        ctx.restore();drawn++;
      }

      // Low undergrowth / flowering clumps in open ground, not on roads or water.
      if((b===biome.MEADOW||b===biome.GRASS)&&h3>.88&&h<.19){
        const r=unit*(.5+h2*.25);
        ctx.globalAlpha=.22;ctx.fillStyle='#1b2b18';
        ctx.beginPath();ctx.ellipse(px,py+r*.5,r*1.25,r*.35,0,0,Math.PI*2);ctx.fill();
        ctx.globalAlpha=.76;ctx.fillStyle=h2>.55?'#477b3c':'#527f43';
        for(let k=0;k<3;k++){
          const ox=(k-1)*r*.58,oy=(k%2)*-r*.22;
          ctx.beginPath();ctx.arc(px+ox,py+oy,r*(.42+(k===1?.12:0)),0,Math.PI*2);ctx.fill();
        }
        if(h2>.78){ctx.globalAlpha=.8;ctx.fillStyle='#e8d18c';ctx.beginPath();ctx.arc(px+r*.35,py-r*.28,Math.max(.7,r*.22),0,Math.PI*2);ctx.fill();}
        drawn++;
      }
    }
  }
  ctx.restore();
  return drawn;
}
