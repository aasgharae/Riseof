// GPU-backed terrain tile renderer for the world map.
// WebGL2 uploads each source tile once and generates a mip chain. The
// browser selects the appropriate mip level as the camera zoom changes.
const VS = `#version 300 es
in vec2 a_position;
in vec2 a_uv;
out vec2 v_uv;
void main(){ gl_Position=vec4(a_position,0.0,1.0); v_uv=a_uv; }`;
const FS = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
in vec2 v_uv;
out vec4 outColor;
void main(){ outColor=texture(u_texture,v_uv); }`;

export class WorldGLRenderer {
  constructor(){
    this.canvas=document.createElement('canvas');
    this.gl=this.canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
    this.ready=false;this.failed=false;this.textures=new Map();this.lastFrame=null;
    if(!this.gl){this.failed=true;return;}
    try{this._init();}catch(error){this.failed=true;this.error=error;console.warn('WebGL world renderer unavailable; using Canvas fallback.',error);}
  }
  _shader(type,source){
    const gl=this.gl,s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s)||'World shader compile failed');
    return s;
  }
  _init(){
    const gl=this.gl,p=gl.createProgram();
    gl.attachShader(p,this._shader(gl.VERTEX_SHADER,VS));
    gl.attachShader(p,this._shader(gl.FRAGMENT_SHADER,FS));
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p)||'World shader link failed');
    this.program=p;gl.useProgram(p);
    this.aPosition=gl.getAttribLocation(p,'a_position');this.aUv=gl.getAttribLocation(p,'a_uv');
    this.uTexture=gl.getUniformLocation(p,'u_texture');
    this.buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    gl.enableVertexAttribArray(this.aPosition);gl.enableVertexAttribArray(this.aUv);
    gl.vertexAttribPointer(this.aPosition,2,gl.FLOAT,false,16,0);
    gl.vertexAttribPointer(this.aUv,2,gl.FLOAT,false,16,8);
    gl.uniform1i(this.uTexture,0);
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    this.anisotropy=gl.getExtension('EXT_texture_filter_anisotropic')||gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    this.ready=true;
  }
  _texture(tile){
    const gl=this.gl,key=tile.row+':'+tile.col;
    let entry=this.textures.get(key);
    if(entry&&entry.source===tile.canvas)return entry;
    if(entry)gl.deleteTexture(entry.texture);
    const texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,tile.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    if(this.anisotropy){
      const max=gl.getParameter(this.anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
      gl.texParameterf(gl.TEXTURE_2D,this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,max||1));
    }
    entry={source:tile.canvas,texture,width:tile.canvas.width,height:tile.canvas.height};
    this.textures.set(key,entry);return entry;
  }
  draw(tiles,{left,top,ppu,width,height,clear='#1d4570'}){
    if(!this.ready||this.failed)return false;
    const gl=this.gl;
    if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}
    gl.viewport(0,0,width,height);
    gl.clearColor(29/255,69/255,112/255,1);gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    gl.activeTexture(gl.TEXTURE0);
    let count=0;
    for(const tile of tiles){
      const x= (tile.x-left)*ppu,y=(tile.y-top)*ppu,w=tile.w*ppu,h=tile.h*ppu;
      if(x+w<=0||y+h<=0||x>=width||y>=height)continue;
      const x0=x/width*2-1,x1=(x+w)/width*2-1;
      const y0=1-y/height*2,y1=1-(y+h)/height*2;
      // UV top-left is (0,1) because UNPACK_FLIP_Y_WEBGL is enabled.
      const v=new Float32Array([
        x0,y0,0,1, x1,y0,1,1,
        x0,y1,0,0, x1,y1,1,0
      ]);
      gl.bufferData(gl.ARRAY_BUFFER,v,gl.DYNAMIC_DRAW);
      gl.bindTexture(gl.TEXTURE_2D,this._texture(tile).texture);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);count++;
    }
    this.lastFrame={tiles:count,width,height,ppu};
    return true;
  }
  dispose(){
    if(!this.gl)return;
    for(const item of this.textures.values())this.gl.deleteTexture(item.texture);
    this.textures.clear();
  }
}
