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
