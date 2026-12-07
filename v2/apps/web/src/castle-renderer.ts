import {Application,Container,Graphics,Text} from "pixi.js";
type Building={id:string;code:string;level:number;slot:string;x:number;y:number};
let app:Application|null=null,hostNow:HTMLElement|null=null,resize:ResizeObserver|null=null;
const names:Record<string,string>={keep:"ارگ فرمانروایی",farm:"مزرعه",lumber:"جنگل‌بانی",quarry:"معدن سنگ",ironmine:"معدن آهن",barracks:"سربازخانه",muster:"میدان تمرین",wall:"دیوار دژ",hospital:"درمانگاه",hideout:"پناهگاه"};
const colors:Record<string,number>={keep:0xd9bd83,farm:0x9ca85a,lumber:0x557b46,quarry:0x8c9185,ironmine:0x777e85,barracks:0x9a704a,muster:0xb39a69,wall:0x8b8b7b,hospital:0xc9c4a4,hideout:0x625e55};
const hash=(x:number,y:number)=>{let n=(x*374761393+y*668265263)|0;n=Math.imul(n^(n>>>13),1274126177);return((n^(n>>>16))>>>0)/4294967295};
function label(parent:Container,value:string,x:number,y:number,size=11){const t=new Text({text:value,style:{fontFamily:"Vazirmatn,Arial,sans-serif",fontSize:size,fill:0xfff0cf,fontWeight:"bold",dropShadow:{color:0x1b241b,alpha:.9,blur:3,distance:1}}});t.anchor.set(.5);t.position.set(x,y);parent.addChild(t)}
function tree(g:Graphics,x:number,y:number,s:number){g.ellipse(x,y+8*s,9*s,3*s).fill({color:0x1c2a1b,alpha:.35});g.rect(x-1.5*s,y,3*s,9*s).fill(0x76563a);g.circle(x,y-5*s,7*s).fill(0x355d39);g.circle(x-4*s,y-1*s,5*s).fill(0x4c7544);g.circle(x+4*s,y-1*s,5*s).fill(0x294e34)}
function building(g:Graphics,b:Building,x:number,y:number,selected:boolean){
 const c=colors[b.code]??0x9a8764;
 g.ellipse(x,y+16,27,7).fill({color:0x18251d,alpha:.42});
 if(b.code==="keep"){
  g.poly([x-25,y-1,x,y-19,x+25,y-1,x+20,y+17,x-20,y+17]).fill(0x9b754a).stroke({color:0x463c2b,width:2});
  for(const dx of [-20,0,14]){g.rect(x+dx-5,y-30-(dx===0?10:0),10,31+(dx===0?10:0)).fill(dx===0?0xe0d0a6:0xc9b58a).stroke({color:0x5b4b34,width:2});g.rect(x+dx-6,y-33-(dx===0?10:0),12,5).fill(0x6d5940)}
  g.rect(x-5,y+5,10,12).fill(0x342b21);
 }else if(b.code==="farm"){
  g.poly([x-23,y+7,x,y-8,x+24,y+7,x,y+19]).fill(0x8b9b4c).stroke({color:0x4d6537,width:1.5});
  for(let i=0;i<5;i++){g.moveTo(x-15+i*7,y+6).lineTo(x-8+i*7,y+10).stroke({color:0xd5c47b,width:2})}
  g.rect(x-8,y-8,16,13).fill(0xc9a66b).stroke({color:0x604a31,width:1.5});g.poly([x-10,y-8,x,y-16,x+10,y-8]).fill(0x8b5438);
 }else if(b.code==="lumber"){
  g.rect(x-13,y-12,26,25).fill(0x9b754c).stroke({color:0x4d3b2b,width:2});g.poly([x-17,y-12,x,y-23,x+17,y-12]).fill(0x566e3d).stroke({color:0x3e5031,width:1.5});g.rect(x-3,y-3,6,16).fill(0x483a2b);
  g.circle(x+17,y+5,5).fill(0x9a7044).stroke({color:0x4c3928,width:1.5});
 }else if(b.code==="quarry"||b.code==="ironmine"){
  g.poly([x-24,y+9,x-14,y-10,x-3,y-4,x+7,y-20,x+24,y+9]).fill(c).stroke({color:0x4b514c,width:2});
  g.poly([x+7,y-20,x+24,y+9,x+5,y+9]).fill(0xc0c1b4);
  if(b.code==="ironmine")g.circle(x,y+3,5).fill(0x536d78).stroke({color:0xe1c38a,width:1.5});
 }else if(b.code==="wall"){
  g.rect(x-25,y-11,50,21).fill(c).stroke({color:0x4d514c,width:2});for(let i=0;i<5;i++)g.rect(x-24+i*12,y-16,7,7).fill(0xb7b5a4);
 }else{
  g.rect(x-18,y-9,36,25).fill(c).stroke({color:0x4c463b,width:2});g.poly([x-22,y-9,x,y-23,x+22,y-9]).fill(b.code==="hospital"?0xb8b6a3:0x75563b).stroke({color:0x4c463b,width:1.5});g.rect(x-4,y-2,8,18).fill(0x3d3328);
  if(b.code==="hospital"){g.rect(x-2,y-14,4,13).fill(0xb34e3d);g.rect(x-7,y-9,14,4).fill(0xb34e3d)}
  if(b.code==="barracks")g.rect(x-17,y-7,34,4).fill(0x6c4734);
 }
 if(selected)g.ellipse(x,y+3,34,25).stroke({color:0xffe6a1,width:2.5});
 label(g,names[b.code]??b.code,x,y+29,10);
 label(g,"سطح "+b.level,x,y+41,9);
}
export async function renderPixiCastle(host:HTMLElement,buildings:readonly Building[],selectedId:string|null,onSelect:(building:Building)=>void){
 host.style.position="relative";host.style.overflow="hidden";host.style.touchAction="manipulation";
 if(!app){const instance=new Application();await instance.init({background:0x314b36,antialias:true,autoDensity:true,resolution:Math.min(devicePixelRatio||1,2),width:Math.max(320,host.clientWidth),height:Math.max(420,host.clientHeight),powerPreference:"high-performance"});app=instance;instance.canvas.style.width="100%";instance.canvas.style.height="100%"}
 if(hostNow!==host){hostNow=host;host.replaceChildren(app.canvas);resize?.disconnect();resize=new ResizeObserver(()=>{if(app&&hostNow){app.renderer.resize(Math.max(320,hostNow.clientWidth),Math.max(420,hostNow.clientHeight));draw()}});resize.observe(host)}
 function draw(){
  if(!app)return;app.stage.removeChildren().forEach(c=>c.destroy({children:true}));const w=app.screen.width,h=app.screen.height;const root=new Container();app.stage.addChild(root);
  const sceneW=1040,sceneH=650,scale=Math.min((w-18)/sceneW,(h-18)/sceneH);root.scale.set(scale);root.position.set((w-sceneW*scale)/2,(h-sceneH*scale)/2);
  const bg=new Graphics().rect(0,0,sceneW,sceneH).fill(0x526d42);root.addChild(bg);
  for(let y=0;y<650;y+=26)for(let x=0;x<1040;x+=26){const n=hash(x,y);const g=new Graphics();g.rect(x,y,26,26).fill(n>.8?0x607a48:n<.18?0x8c825c:0x71884d);if(n>.9){g.circle(x+9,y+10,1.8).fill(0xc3b27a);g.circle(x+18,y+18,1.3).fill(0x4d6c3e)}root.addChild(g)}
  const path=new Graphics();path.moveTo(500,640).bezierCurveTo(480,530,600,475,520,360).bezierCurveTo(460,250,560,180,520,0).stroke({color:0xc4a875,alpha:.9,width:34});path.moveTo(500,640).bezierCurveTo(480,530,600,475,520,360).bezierCurveTo(460,250,560,180,520,0).stroke({color:0xe0c99a,alpha:.45,width:3});root.addChild(path);
  const trees=new Graphics();for(let i=0;i<95;i++){const x=hash(i,8)*1000+20,y=hash(i+33,91)*620+15;if(Math.abs(x-520)<170&&Math.abs(y-325)<145)continue;tree(trees,x,y,.55+hash(i,4)*.5)}root.addChild(trees);
  const walls=new Graphics();const pts=[[310,205],[730,205],[790,285],[730,445],[310,445],[250,285]];walls.poly(pts.flat()).fill({color:0x827d6a,alpha:.16}).stroke({color:0xb9ad91,width:15});for(const [x,y] of [[310,205],[730,205],[790,285],[730,445],[310,445],[250,285]]){walls.rect(x-15,y-15,30,30).fill(0x9b927c).stroke({color:0x554f42,width:2})}root.addChild(walls);
  for(const b of buildings){const x=330+b.x*24,y=185+b.y*22;const g=new Graphics();building(g,b,x,y,b.id===selectedId);g.eventMode="static";g.cursor="pointer";g.hitArea={contains:(px:number,py:number)=>px>=x-35&&px<=x+35&&py>=y-12&&py<=y+55};g.on("pointertap",()=>onSelect(b));root.addChild(g)}
  label(root,"دژ فرمانروایی",520,65,21);
 }
 draw();
}
