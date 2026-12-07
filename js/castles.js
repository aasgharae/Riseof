// Custom castle drawing used both on the world map and inside the castle view.
// All shapes are hand-drawn with canvas paths — no emoji, no stock images.

export function drawFlag(c, x, y, w, h, color, t){
  // wavy banner on a pole
  c.strokeStyle='#3b2b20'; c.lineWidth=Math.max(1.5,w*0.12);
  c.beginPath(); c.moveTo(x,y-h); c.lineTo(x,y); c.stroke();
  c.fillStyle=color;
  c.beginPath();
  const ph=h*0.62, pw=w*1.05;
  c.moveTo(x, y-h);
  for(let i=0;i<=6;i++){
    const u=i/6;
    c.lineTo(x+u*pw, y-h+Math.sin(t*3+u*4)*h*0.06 + u*ph*0.12);
  }
  for(let i=6;i>=0;i--){
    const u=i/6;
    c.lineTo(x+u*pw, y-h+ph+Math.sin(t*3+u*4+1)*h*0.06);
  }
  c.closePath(); c.fill();
  // darker edge
  c.fillStyle='rgba(0,0,0,.18)';
  c.beginPath();
  c.moveTo(x+pw*0.55, y-h);
  c.lineTo(x+pw, y-h+ph);
  c.lineTo(x+pw*0.55, y-h+ph);
  c.closePath(); c.fill();
}

export function drawTower(c, x, y, s, opts={}){
  const bodyW=s, bodyH=s*1.5, roof=s*0.9;
  c.fillStyle='rgba(0,0,0,.25)';
  c.beginPath(); c.ellipse(x, y+2, s*0.55, s*0.2, 0, 0, 7); c.fill();
  const body=opts.body||'#8d8578';
  const stone=c.createLinearGradient(x-s*.5,y-bodyH,x+s*.5,y);
  stone.addColorStop(0,'#d0c5ae');stone.addColorStop(.28,body);stone.addColorStop(.72,body);stone.addColorStop(1,'#655f56');
  c.fillStyle=stone;c.fillRect(x-s/2,y-bodyH,s,bodyH);
  c.fillStyle=opts.shade||'rgba(0,0,0,.2)';
  c.fillRect(x+s*.15,y-bodyH,s*.35,bodyH);
  // masonry courses and irregular individual stone joints
  c.strokeStyle='rgba(35,29,23,.22)';c.lineWidth=Math.max(.65,s*.018);
  for(let row=1;row<5;row++){
    const yy=y-bodyH*row/5;c.beginPath();c.moveTo(x-s*.48,yy);c.lineTo(x+s*.48,yy);c.stroke();
    const offset=row%2?s*.18:-s*.12;
    for(let col=-1;col<2;col++){const xx=x+col*s*.34+offset;
      c.beginPath();c.moveTo(xx,yy-bodyH*.1);c.lineTo(xx,yy);c.stroke();}
  }
  c.strokeStyle='rgba(255,244,218,.22)';c.lineWidth=Math.max(.7,s*.025);
  c.beginPath();c.moveTo(x-s*.46,y-bodyH+s*.04);c.lineTo(x-s*.46,y-s*.08);c.stroke();
  const cw=s/4.5;
  for(let i=0;i<4;i++){c.fillStyle=opts.body||'#8d8578';c.fillRect(x-s/2+i*cw*1.35, y-bodyH-cw, cw, cw);}
  if(opts.roof!==false){
    c.fillStyle=opts.roofColor||'#a03a3a';
    c.beginPath(); c.moveTo(x-s*0.62, y-bodyH);
    c.lineTo(x, y-bodyH-roof); c.lineTo(x+s*0.62, y-bodyH); c.closePath(); c.fill();
    c.fillStyle='rgba(0,0,0,.15)';
    c.beginPath(); c.moveTo(x, y-bodyH-roof); c.lineTo(x+s*0.62, y-bodyH); c.lineTo(x+s*0.1, y-bodyH); c.closePath(); c.fill();
  }
  c.fillStyle='#2a2118';
  c.beginPath(); c.roundRect(x-s*0.12, y-bodyH*0.6, s*0.24, s*0.34, s*0.12); c.fill();
}

// level shield badge above the castle (سطح قلعه)
function drawLevelBadge(c, x, y, s, level){
  if(!level)return;
  const w=s*0.9, h=s*0.42;
  c.fillStyle='rgba(15,20,30,.85)';
  c.beginPath(); c.roundRect(x-w/2, y-h, w, h, h*0.3); c.fill();
  c.strokeStyle='#ffd166'; c.lineWidth=Math.max(1,s*0.03); c.stroke();
  c.fillStyle='#ffd166';
  c.font=`bold ${Math.max(9,s*0.26)}px Vazirmatn, sans-serif`;
  c.textAlign='center'; c.textBaseline='middle';
  c.fillText('Lv '+level, x, y-h/2+1);
  c.textBaseline='alphabetic';
}

function drawSkinCrest(c,x,y,s,skin,t,color){
  const style=skin?.style||'';
  c.save();
  const metal=style==='castle-gold'||style==='castle-royal'?'#f7d875':style==='castle-ice'?'#e7fbff':'#c7b28a';
  c.strokeStyle='rgba(20,18,24,.75)';c.lineWidth=Math.max(1,s*.035);
  if(style==='castle-dragon'){
    for(const side of[-1,1]){c.fillStyle='#54251f';c.beginPath();c.moveTo(x+side*s*.2,y);c.lineTo(x+side*s*.46,y-s*.48);c.lineTo(x+side*s*.34,y-s*.18);c.lineTo(x+side*s*.12,y-s*.28);c.closePath();c.fill();
      c.strokeStyle='#d28a55';c.stroke();}
    c.fillStyle='#d18a52';c.beginPath();c.arc(x,y-s*.12,s*.09,0,Math.PI*2);c.fill();
  }else if(style==='castle-phoenix'){
    c.fillStyle='#f6a33b';c.beginPath();c.moveTo(x,y-s*.62);c.bezierCurveTo(x-s*.5,y-s*.4,x-s*.3,y-s*.08,x,y-s*.22);c.bezierCurveTo(x+s*.3,y-s*.08,x+s*.5,y-s*.4,x,y-s*.62);c.fill();
    c.strokeStyle='#ffe18b';c.lineWidth=Math.max(1,s*.045);c.beginPath();c.moveTo(x,y-s*.52);c.lineTo(x-s*.22,y-s*.15);c.moveTo(x,y-s*.52);c.lineTo(x+s*.22,y-s*.15);c.stroke();
  }else if(style==='castle-shadow'){
    c.fillStyle='#211d2b';for(let i=-2;i<=2;i++){c.beginPath();c.moveTo(x+i*s*.13,y);c.lineTo(x+i*s*.13-s*.07,y-s*(.34+(.5-Math.abs(i)*.08)));c.lineTo(x+i*s*.13+s*.08,y);c.fill();}
    c.strokeStyle='#8c82b4';c.beginPath();c.arc(x,y-s*.22,s*.16,Math.PI,0);c.stroke();
  }else if(style==='castle-ice'){
    c.fillStyle='#dffaff';c.beginPath();c.moveTo(x,y-s*.68);c.lineTo(x-s*.13,y-s*.25);c.lineTo(x,y-s*.34);c.lineTo(x+s*.13,y-s*.25);c.closePath();c.fill();
    c.strokeStyle='#75c9e8';c.stroke();
  }else if(style==='castle-gold'||style==='castle-royal'){
    c.fillStyle=metal;c.beginPath();c.moveTo(x-s*.3,y-s*.08);c.lineTo(x-s*.26,y-s*.42);c.lineTo(x-s*.08,y-s*.24);c.lineTo(x,y-s*.5);c.lineTo(x+s*.08,y-s*.24);c.lineTo(x+s*.26,y-s*.42);c.lineTo(x+s*.3,y-s*.08);c.closePath();c.fill();c.stroke();
    c.fillStyle=style==='castle-gold'?'#fff0a0':'#b8e4ff';c.beginPath();c.arc(x,y-s*.22,s*.055,0,Math.PI*2);c.fill();
  }else if(style==='castle-lion'){
    c.fillStyle='#b98136';c.beginPath();c.arc(x,y-s*.22,s*.22,0,Math.PI*2);c.fill();
    c.fillStyle='#f2d18a';c.beginPath();c.arc(x,y-s*.22,s*.13,0,Math.PI*2);c.fill();
    c.fillStyle='#6b4425';c.beginPath();c.arc(x-s*.045,y-s*.23,s*.018,0,7);c.arc(x+s*.045,y-s*.23,s*.018,0,7);c.fill();
  }else if(style==='castle-storm'){
    c.fillStyle='#dbeaff';c.beginPath();c.moveTo(x+s*.05,y-s*.62);c.lineTo(x-s*.16,y-s*.27);c.lineTo(x-s*.01,y-s*.27);c.lineTo(x-s*.08,y-s*.02);c.lineTo(x+s*.18,y-s*.38);c.lineTo(x+s*.04,y-s*.38);c.closePath();c.fill();
  }else if(style==='castle-streak-365'){
    c.strokeStyle='rgba(151,218,255,.9)';c.lineWidth=Math.max(1.2,s*.035);
    c.beginPath();c.arc(x,y-s*.23,s*.27,0,Math.PI*2);c.stroke();
    c.fillStyle='#d9f4ff';c.beginPath();
    for(let i=0;i<8;i++){const a=-Math.PI/2+i*Math.PI/4,r=i%2?s*.13:s*.31;
      const px=x+Math.cos(a)*r,py=y-s*.23+Math.sin(a)*r;
      if(i===0)c.moveTo(px,py);else c.lineTo(px,py);}
    c.closePath();c.fill();
    c.fillStyle='#6fc7f0';c.beginPath();c.arc(x,y-s*.23,s*.075,0,Math.PI*2);c.fill();
  }
  c.restore();
}

export function drawCastle(c, x, y, s, color, t, power=0, level=0, skin=null){
  skin=skin?.colors?{...skin.colors,style:skin.id}:skin;
  const w=s, h=s*0.62;
  c.fillStyle='rgba(0,0,0,.3)';
  c.beginPath(); c.ellipse(x, y+h*0.12, s*0.72, s*0.2, 0, 0, 7); c.fill();

  // curtain wall
  const wallH=h*0.55;
  const wall=skin?.wall||'#9a9284';
  const wallGrad=c.createLinearGradient(x-w*.55,y-wallH,x+w*.55,y);
  wallGrad.addColorStop(0,'#d2c8b4');wallGrad.addColorStop(.34,wall);wallGrad.addColorStop(.76,wall);wallGrad.addColorStop(1,'#625d55');
  c.fillStyle=wallGrad;c.fillRect(x-w*.55,y-wallH,w*1.1,wallH);
  c.fillStyle='rgba(0,0,0,.16)';c.fillRect(x+w*.1,y-wallH,w*.45,wallH);
  // stone courses on the curtain wall
  c.strokeStyle='rgba(38,31,24,.22)';c.lineWidth=Math.max(.65,s*.018);
  for(let row=1;row<4;row++){
    const yy=y-wallH*row/4;c.beginPath();c.moveTo(x-w*.53,yy);c.lineTo(x+w*.53,yy);c.stroke();
    for(let col=0;col<5;col++){const xx=x-w*.46+col*w*.22+(row%2?w*.1:0);
      c.beginPath();c.moveTo(xx,yy-wallH*.12);c.lineTo(xx,yy);c.stroke();}
  }
  c.strokeStyle='rgba(255,245,220,.2)';c.lineWidth=Math.max(.8,s*.025);
  c.beginPath();c.moveTo(x-w*.52,y-wallH+s*.04);c.lineTo(x-w*.52,y-s*.04);c.stroke();
  const cw=w*.09;
  for(let i=0;i<6;i++){c.fillStyle=wallGrad;c.fillRect(x-w*.55+i*cw*1.5,y-wallH-cw*.8,cw,cw*.8);
    c.fillStyle='rgba(255,245,220,.18)';c.fillRect(x-w*.55+i*cw*1.5,y-wallH-cw*.8,cw*.7,cw*.08);}
  // gate
  c.fillStyle='#4a3524';
  c.beginPath();
  c.moveTo(x-w*0.16, y); c.lineTo(x-w*0.16, y-wallH*0.55);
  c.arc(x, y-wallH*0.55, w*0.16, Math.PI, 0);
  c.lineTo(x+w*0.16, y); c.closePath(); c.fill();
  c.strokeStyle='#2b1f14'; c.lineWidth=1;
  for(let i=1;i<4;i++){c.beginPath();c.moveTo(x-w*0.16+i*w*0.08, y);c.lineTo(x-w*0.16+i*w*0.08, y-wallH*0.55);c.stroke();}

  // main keep
  const kw=s*0.5, kh=h*1.15;
  const keepY=y-kh-wallH*.35,keep=skin?.keep||'#a89f90';
  const keepGrad=c.createLinearGradient(x-kw*.5,keepY,x+kw*.5,y);
  keepGrad.addColorStop(0,'#d8cdb8');keepGrad.addColorStop(.42,keep);keepGrad.addColorStop(1,'#69635a');
  c.fillStyle=keepGrad;c.fillRect(x-kw/2,keepY,kw,kh);
  c.fillStyle='rgba(0,0,0,.14)';c.fillRect(x+kw*.12,keepY,kw*.38,kh);
  c.strokeStyle='rgba(37,30,23,.2)';c.lineWidth=Math.max(.6,s*.016);
  for(let row=1;row<5;row++){const yy=keepY+kh*row/5;c.beginPath();c.moveTo(x-kw*.46,yy);c.lineTo(x+kw*.46,yy);c.stroke();}
  c.strokeStyle='rgba(255,246,225,.2)';c.lineWidth=Math.max(.8,s*.02);
  c.beginPath();c.moveTo(x-kw*.43,keepY+s*.04);c.lineTo(x-kw*.43,y-s*.04);c.stroke();
  for(let i=0;i<3;i++){c.fillStyle=skin?.keep||'#a89f90';c.fillRect(x-kw/2+i*kw*0.4, y-kh-wallH*0.35-kw*0.16, kw*0.22, kw*0.16);}

  // corner towers with faction-colored roofs
  drawTower(c, x-w*0.55, y-wallH*0.55, s*0.28, {body:skin?.wall,shade:skin?.shade,roofColor:color});
  drawTower(c, x+w*0.55, y-wallH*0.55, s*0.28, {body:skin?.wall,shade:skin?.shade,roofColor:color});

  // Distinct silhouette ornaments make each cosmetic skin recognizable at map zoom.
  drawSkinCrest(c,x,y-kh-wallH*.35-kw*.16,s,skin,t,color);
  if(skin?.style==='castle-dragon'||skin?.style==='castle-shadow'||skin?.style==='castle-storm'){
    for(const side of[-1,1]){const tx=x+side*s*.55,ty=y-wallH*.55;
      c.fillStyle=skin.style==='castle-dragon'?'#5c3027':skin.style==='castle-shadow'?'#292536':'#53648f';
      c.beginPath();c.moveTo(tx-s*.1,ty-s*.1);c.lineTo(tx,ty-s*.68);c.lineTo(tx+s*.12,ty-s*.1);c.closePath();c.fill();}
  }
  if(skin?.style==='castle-ice'){
    c.strokeStyle='rgba(218,250,255,.9)';c.lineWidth=Math.max(1,s*.025);
    for(const side of[-1,1]){c.beginPath();c.moveTo(x+side*s*.55,y-wallH*.55);c.lineTo(x+side*s*.55,y-wallH*.55-s*.42);c.lineTo(x+side*s*.7,y-wallH*.55-s*.22);c.stroke();}
  }
  if(skin?.style==='castle-streak-365'){
    c.strokeStyle='rgba(151,218,255,.95)';c.lineWidth=Math.max(1.2,s*.035);
    for(const side of[-1,1]){const tx=x+side*s*.55,ty=y-wallH*.55;
      c.beginPath();c.moveTo(tx,ty);c.lineTo(tx,ty-s*.58);c.lineTo(tx+side*s*.13,ty-s*.4);c.stroke();}
  }
  // flag on keep
  drawFlag(c, x, y-kh-wallH*0.35-kw*0.16, s*0.5, s*0.55, color, t);

  // level badge above the flag area
  drawLevelBadge(c, x, y-kh-wallH*0.35-kw*0.16-s*0.6, s, level);

  // power badge below
  if(power>0){
    c.fillStyle='rgba(0,0,0,.65)';
    c.beginPath(); c.roundRect(x-s*0.75, y+s*0.16, s*1.5, s*0.34, s*0.15); c.fill();
    c.fillStyle='#ffd166'; c.font=`bold ${Math.max(10,s*0.26)}px Vazirmatn, sans-serif`;
    c.textAlign='center'; c.textBaseline='middle';
    c.fillText('⚔'+power, x, y+s*0.33);
    c.textBaseline='alphabetic';
  }
}

export function drawTree(c, x, y, s, kind, t){
  if(kind===0){
    c.fillStyle='#5d4037'; c.fillRect(x-s*0.08, y-s*0.3, s*0.16, s*0.3);
    c.fillStyle='#2e5d34';
    for(let i=0;i<3;i++){
      const yy=y-s*0.3-i*s*0.22, ww=s*(0.5-i*0.11);
      c.beginPath(); c.moveTo(x-ww, yy); c.lineTo(x, yy-s*0.34); c.lineTo(x+ww, yy); c.closePath(); c.fill();
    }
  }else{
    c.fillStyle='#5d4037'; c.fillRect(x-s*0.07, y-s*0.25, s*0.14, s*0.25);
    c.fillStyle='#3b6e3f';
    c.beginPath(); c.arc(x, y-s*0.42, s*0.34, 0, 7); c.fill();
    c.fillStyle='#4f8a50';
    c.beginPath(); c.arc(x-s*0.12, y-s*0.5, s*0.2, 0, 7); c.fill();
  }
}
