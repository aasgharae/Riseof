// Hybrid world-map raster layer.
// The master image is split into independent 3x3 runtime tiles. Only tiles
// intersecting the current camera viewport are drawn. The original procedural
// terrain remains the fallback and remains the source of gameplay coordinates.
export class WorldTileLayer {
  constructor({url,worldWidth,worldHeight,columns=3,rows=3}){
    this.url=url;this.worldWidth=worldWidth;this.worldHeight=worldHeight;
    this.columns=columns;this.rows=rows;this.tiles=[];this.ready=false;this.error=null;
    this.image=new Image();
    this.image.decoding='async';
    this.image.onload=()=>this._slice();
    this.image.onerror=()=>{this.error=new Error('World master image could not be loaded: '+this.url);};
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
      this.ready=true;
    }catch(error){this.error=error;}
  }
  draw(ctx,{left,top,right,bottom,ppu}){
    if(!this.ready)return false;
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
