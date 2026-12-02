// Hybrid world-map raster layer.
// The master image is split into independent runtime tiles. A lightweight
// biome/land mask is sampled from the same image for castle alignment audits.
export class WorldTileLayer {
  constructor({url,worldWidth,worldHeight,columns=3,rows=3}){
    this.url=url;this.worldWidth=worldWidth;this.worldHeight=worldHeight;
    this.columns=columns;this.rows=rows;this.tiles=[];this.ready=false;this.imageReady=false;this.maskReady=false;this.error=null;this.maskError=null;
    this.readyPromise=new Promise(resolve=>{this._resolveReady=resolve;});
    this.image=new Image();
    this.image.decoding='async';
    this.image.onload=()=>{this._slice();this._resolveReady(this.ready);};
    this.image.onerror=()=>{this.error=new Error('World master image could not be loaded: '+this.url);this._resolveReady(false);};
    this.image.src=url;
  }
  _slice(){
    try{
      const iw=this.image.naturalWidth,ih=this.image.naturalHeight;
      if(!iw||!ih)throw new Error('World master image has invalid dimensions');
      const aspect=iw/ih,worldAspect=this.worldWidth/this.worldHeight;
      // Contain the source image so its geography is never stretched or cropped.
      const drawW=aspect>worldAspect?this.worldWidth:this.worldHeight*aspect;
      const drawH=aspect>worldAspect?this.worldWidth/aspect:this.worldHeight;
      this.mapRect={x:(this.worldWidth-drawW)/2,y:(this.worldHeight-drawH)/2,w:drawW,h:drawH};
      const tileW=iw/this.columns,tileH=ih/this.rows;
      this.tiles=[];
      for(let row=0;row<this.rows;row++)for(let col=0;col<this.columns;col++){
        const canvas=document.createElement('canvas');
        canvas.width=Math.ceil(tileW);canvas.height=Math.ceil(tileH);
        const ctx=canvas.getContext('2d');
        ctx.drawImage(this.image,col*tileW,row*tileH,tileW,tileH,0,0,canvas.width,canvas.height);
        this.tiles.push({row,col,canvas,
          x:this.mapRect.x+col/this.columns*this.mapRect.w,
          y:this.mapRect.y+row/this.rows*this.mapRect.h,
          w:this.mapRect.w/this.columns,h:this.mapRect.h/this.rows});
      }
      // The raster image is independently usable even if pixel readback is
      // blocked by a WebView/canvas security limitation.
      this.imageReady=true;
      try{
        this._buildBiomeMask();
        this.maskReady=true;
      }catch(maskError){
        this.maskError=maskError;
        console.warn('World image loaded; biome mask unavailable. Keeping raster map active.',maskError);
      }
      this.ready=true;
      if(typeof this.onReady==='function')this.onReady(this);
    }catch(error){this.error=error;}
  }
  _buildBiomeMask(){
    const w=Math.round(this.worldWidth),h=Math.round(this.worldHeight);
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='rgb(16,50,85)';ctx.fillRect(0,0,w,h);
    ctx.drawImage(this.image,this.mapRect.x,this.mapRect.y,this.mapRect.w,this.mapRect.h);
    const data=ctx.getImageData(0,0,w,h).data,n=w*h;
    const water=new Uint8Array(n),ocean=new Uint8Array(n),queue=new Int32Array(n);
    const biome=new Uint8Array(n);
    // Candidate water is blue/cyan. Flood-fill only water connected to the
    // outer border, keeping inland lakes/rivers distinct from the ocean.
    for(let i=0,p=0;i<n;i++,p+=4){
      const r=data[p],g=data[p+1],b=data[p+2];
      if(b>r*1.15&&b>g*1.025&&b>70)water[i]=1;
    }
    let head=0,tail=0;
    const push=i=>{if(i>=0&&i<n&&water[i]&&!ocean[i]){ocean[i]=1;queue[tail++]=i;}};
    for(let x=0;x<w;x++){push(x);push((h-1)*w+x);}
    for(let y=0;y<h;y++){push(y*w);push(y*w+w-1);}
    while(head<tail){
      const i=queue[head++],x=i%w;
      if(x>0)push(i-1);if(x<w-1)push(i+1);
      if(i>=w)push(i-w);if(i<n-w)push(i+w);
    }
    for(let i=0,p=0;i<n;i++,p+=4){
      const r=data[p],g=data[p+1],b=data[p+2],max=Math.max(r,g,b),min=Math.min(r,g,b);
      if(ocean[i])biome[i]=0;                 // ocean
      else if(water[i])biome[i]=1;            // river / lake
      else if(max>185&&max-min<58)biome[i]=2;// snow / ice
      else if(r>g*1.06&&g>b*1.08&&r>105)biome[i]=3; // desert / dry earth
      else if(g>r*1.06&&g>b*.98&&g<175)biome[i]=4; // forest
      else if(max-min<45&&max<170)biome[i]=6; // rocky mountain
      else biome[i]=5;                        // grass / plains
    }
    this.maskWidth=w;this.maskHeight=h;this.biomeMask=biome;this.landMask=new Uint8Array(n);
    for(let i=0;i<n;i++)this.landMask[i]=ocean[i]?0:1;
    this.biomeCounts={ocean:0,water:0,snow:0,desert:0,forest:0,plains:0,mountain:0};
    const names=['ocean','water','snow','desert','forest','plains','mountain'];
    for(let i=0;i<n;i++)this.biomeCounts[names[biome[i]]]++;
  }
  biomeAt(x,y){
    if(!this.maskReady||!this.biomeMask||x<0||y<0||x>=this.worldWidth||y>=this.worldHeight)return 'outside';
    const b=this.biomeMask[Math.floor(y)*this.maskWidth+Math.floor(x)];
    return ['ocean','water','snow','desert','forest','plains','mountain'][b]||'unknown';
  }
  toGameplayTerrain(BIOME){
    if(!this.maskReady||!this.biomeMask)throw new Error('World map biome mask is not ready');
    const terrain=new Uint8Array(this.maskWidth*this.maskHeight);
    const lookup=[BIOME.DEEP,BIOME.SEA,BIOME.SNOW,BIOME.SAND,BIOME.FOREST,BIOME.GRASS,BIOME.MOUNT];
    for(let i=0;i<terrain.length;i++)terrain[i]=lookup[this.biomeMask[i]]??BIOME.SEA;
    const ground=new Float32Array(terrain.length),elev=new Float32Array(terrain.length);
    for(let i=0;i<terrain.length;i++){
      const b=terrain[i],water=b===BIOME.DEEP||b===BIOME.SEA;
      ground[i]=water?0.12:(b===BIOME.SNOW||b===BIOME.MOUNT?0.78:0.48);
      elev[i]=ground[i];
    }
    terrain.ground=ground;terrain.elev=elev;
    return terrain;
  }
  correctPoints(points=[],{castleSpacing=6,homeSpacing=11,maxRadius=180}={}){
    if(!this.maskReady)throw new Error('World map biome mask is not ready');
    const cell=castleSpacing,buckets=new Map(),placed=[],moves=[],unresolved=[];
    const key=(x,y)=>Math.floor(x/cell)+','+Math.floor(y/cell);
    const add=(point,index)=>{const k=key(point.x,point.y);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push({x:point.x,y:point.y,index});placed.push({...point,index});};
    const legal=(x,y)=>{const b=this.biomeAt(x,y);return b==='forest'||b==='plains';};
    const canPlace=(x,y)=>{
      const gx=Math.floor(x/cell),gy=Math.floor(y/cell);
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        const group=buckets.get((gx+dx)+','+(gy+dy));if(!group)continue;
        for(const q of group){
          const min=q.index===0?homeSpacing:castleSpacing;
          if(Math.hypot(q.x-x,q.y-y)<min)return false;
        }
      }
      return true;
    };
    const nearest=(origin,index)=>{
      const phase=(index*2.399963229728653)%(Math.PI*2);
      for(let radius=.5;radius<=maxRadius;radius+=.5){
        const steps=Math.max(20,Math.ceil(2*Math.PI*radius/1.5));
        for(let k=0;k<steps;k++){
          const a=phase+k/steps*Math.PI*2,x=origin.x+Math.cos(a)*radius,y=origin.y+Math.sin(a)*radius;
          if(x<1||y<1||x>=this.worldWidth-1||y>=this.worldHeight-1)continue;
          if(legal(x,y)&&canPlace(x,y))return{x:Math.round(x*10)/10,y:Math.round(y*10)/10};
        }
      }
      // Deterministic full-map fallback: choose the closest free legal pixel
      // if no candidate was found in the local search radius.
      let best=null,bestD=Infinity;
      for(let y=2;y<this.worldHeight-2;y+=1)for(let x=2;x<this.worldWidth-2;x+=1){
        const d=(x-origin.x)**2+(y-origin.y)**2;
        if(d>=bestD||!legal(x,y)||!canPlace(x,y))continue;
        best={x,y};bestD=d;
      }
      return best;
    };
    const corrected=[];
    for(let i=0;i<points.length;i++){
      const p=points[i],origin={x:Number(p.x),y:Number(p.y)};
      const isHome=i===0;
      const keep=legal(origin.x,origin.y)&&canPlace(origin.x,origin.y);
      let next=keep?origin:nearest(origin,i);
      if(!next){next=origin;unresolved.push({index:i,id:p.id??null,x:origin.x,y:origin.y,biome:this.biomeAt(origin.x,origin.y)});}
      const item={...p,x:Math.round(next.x*10)/10,y:Math.round(next.y*10)/10};
      corrected.push(item);add(item,i);
      if(!keep&&next!==origin)moves.push({index:i,id:p.id??null,from:origin,to:{x:item.x,y:item.y},biome:this.biomeAt(item.x,item.y),kind:isHome?'home':'castle'});
    }
    return{points:corrected,moved:moves.length,moves,unresolved,checked:points.length};
  }
  analyzePoints(points=[],{minSpacing=6,maxRelocation=18}={}){
    const items=points.filter(p=>p&&Number.isFinite(Number(p.x))&&Number.isFinite(Number(p.y)));
    const details=items.map(p=>({id:p.id??p.player_id??null,type:p.type||'unknown',name:p.name??p.display_name??null,x:Number(p.x),y:Number(p.y),biome:this.biomeAt(Number(p.x),Number(p.y))}));
    const isWater=p=>p.biome==='ocean'||p.biome==='water'||p.biome==='outside';
    const water=details.filter(isWater),land=details.length-water.length;
    const occupied=details.filter(p=>!isWater(p)).map(p=>({x:p.x,y:p.y}));
    const suggestions=[];
    for(const point of water){
      let best=null;
      // Search outward in half-world-unit increments. Never overwrite a live
      // coordinate; this is a proposal list only.
      for(let radius=.5;radius<=maxRelocation&&!best;radius+=.5){
        const steps=Math.max(12,Math.ceil(2*Math.PI*radius/.5));
        for(let k=0;k<steps;k++){
          const a=k/steps*Math.PI*2,x=point.x+Math.cos(a)*radius,y=point.y+Math.sin(a)*radius;
          if(this.biomeAt(x,y)==='water'||this.biomeAt(x,y)==='ocean'||this.biomeAt(x,y)==='outside')continue;
          if(occupied.some(p=>Math.hypot(p.x-x,p.y-y)<minSpacing))continue;
          if(suggestions.some(p=>p.suggested&&Math.hypot(p.suggested.x-x,p.suggested.y-y)<minSpacing))continue;
          best={x:Math.round(x*10)/10,y:Math.round(y*10)/10,biome:this.biomeAt(x,y)};
          break;
        }
      }
      suggestions.push({id:point.id,type:point.type,name:point.name,from:{x:point.x,y:point.y},biome:point.biome,suggested:best,distance:best?Math.round(Math.hypot(best.x-point.x,best.y-point.y)*10)/10:null});
    }
    const byType={};
    for(const p of details){const k=p.type||'unknown';byType[k]??={total:0,water:0};byType[k].total++;if(isWater(p))byType[k].water++;}
    return {total:details.length,land,water:water.length,landPercent:details.length?Math.round(land/details.length*1000)/10:0,byType,biomeCounts:{...this.biomeCounts},waterPoints:water,suggestions};
  }
  draw(ctx,{left,top,right,bottom,ppu}){
    if(!this.imageReady)return false;
    const r=this.mapRect;
    const x0=Math.max(left,r.x),y0=Math.max(top,r.y);
    const x1=Math.min(right,r.x+r.w),y1=Math.min(bottom,r.y+r.h);
    if(x1<=x0||y1<=y0)return true;
    ctx.save();
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='high';
    for(const tile of this.tiles){
      if(tile.x+tile.w<=x0||tile.x>=x1||tile.y+tile.h<=y0||tile.y>=y1)continue;
      const sx=Math.max(0,(x0-tile.x)/tile.w*tile.canvas.width);
      const sy=Math.max(0,(y0-tile.y)/tile.h*tile.canvas.height);
      const ex=Math.min(tile.canvas.width,(x1-tile.x)/tile.w*tile.canvas.width);
      const ey=Math.min(tile.canvas.height,(y1-tile.y)/tile.h*tile.canvas.height);
      const dx=(Math.max(x0,tile.x)-left)*ppu,dy=(Math.max(y0,tile.y)-top)*ppu;
      const dw=(Math.min(x1,tile.x+tile.w)-Math.max(x0,tile.x))*ppu;
      const dh=(Math.min(y1,tile.y+tile.h)-Math.max(y0,tile.y))*ppu;
      if(dw>0&&dh>0)ctx.drawImage(tile.canvas,sx,sy,ex-sx,ey-sy,dx,dy,dw+0.35,dh+0.35);
    }
    ctx.restore();
    return true;
  }
}
