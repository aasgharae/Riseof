import {Api,type Profile,type Player} from "./api.js";
import "./style.css";
declare global {
 interface ImportMetaEnv { readonly VITE_API_BASE_URL?:string }
 interface ImportMeta { readonly env:ImportMetaEnv }
 interface Window {Telegram?:{WebApp?:{initData:string;ready:()=>void;expand:()=>void;setHeaderColor?:(c:string)=>void;setBackgroundColor?:(c:string)=>void}}}
}
const tg=window.Telegram?.WebApp;tg?.ready();tg?.expand();tg?.setHeaderColor?.("#111827");tg?.setBackgroundColor?.("#111827");
const app=document.querySelector<HTMLElement>("#app")!;
const api=new Api(import.meta.env.VITE_API_BASE_URL??"",tg?.initData??"");
let profile:Profile|null=null;let selected:Player|null=null;let playerQuery="";let playerCursor:string|undefined;let playersCache:Player[]=[];
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const nameOf=(p:Player)=>p.username?"@"+p.username:[p.first_name,p.last_name].filter(Boolean).join(" ");
function shell(){app.innerHTML=`
 <header class="top"><div><div class="brand">RISE <span>OF</span> CLANS</div><small>امپراتوری تو، سرنوشت تو</small></div><div class="wallet">🪙 <b id="gold">—</b></div></header>
 <section class="hero"><div><small>فرمانده</small><h1 id="player-name">در حال بارگذاری…</h1><p>موجودی دائمی سکه‌ها بین فصل‌ها حفظ می‌شود.</p></div><button id="join-season" class="primary">ورود به فصل فعال</button></section>
 <nav class="tabs"><button class="tab active" data-tab="chat">پیام‌رسان</button><button class="tab" data-tab="account">حساب من</button></nav>
 <section id="chat-panel" class="chat-layout"><aside class="people"><div class="section-title">بازیکنان</div><input id="player-search" placeholder="جست‌وجوی بازیکن…"/><div id="player-list" class="player-list"></div><button id="more-players" class="ghost">بازیکنان بیشتر</button></aside>
 <section class="thread"><div id="thread-title" class="section-title">یک بازیکن را انتخاب کن</div><div id="messages" class="messages"><div class="empty">گفت‌وگوها اینجا نمایش داده می‌شوند.</div></div><form id="send-form" class="send-form"><input id="message-text" maxlength="4000" placeholder="پیام جدید…" autocomplete="off" disabled/><button class="primary" type="submit" disabled id="send-button">ارسال</button></form></section></section>
 <section id="account-panel" hidden class="account-panel"><h2>حساب دائمی</h2><p>سکه‌ها و آیتم‌های دائمی با تغییر فصل پاک نمی‌شوند.</p><div class="account-gold">🪙 <strong id="account-gold">—</strong></div><p class="muted">در شروع هر فصل، موجودی کمتر از ۳۰۰۰ سکه تا ۳۰۰۰ تکمیل می‌شود؛ موجودی بیشتر دست‌نخورده می‌ماند.</p></section>
 <div id="notice" role="status" class="notice" hidden></div>`;}
function notice(msg:string){const n=document.querySelector<HTMLElement>("#notice")!;n.textContent=msg;n.hidden=false;setTimeout(()=>n.hidden=true,3500)}
async function loadProfile(){profile=await api.me();document.querySelector("#player-name")!.textContent=profile.username?"@"+profile.username:profile.first_name;document.querySelector("#gold")!.textContent=Number(profile.gold).toLocaleString("fa-IR");document.querySelector("#account-gold")!.textContent=Number(profile.gold).toLocaleString("fa-IR")}
function renderPlayers(){const list=document.querySelector("#player-list")!;list.innerHTML=playersCache.map(p=>`<button class="player ${selected?.id===p.id?"chosen":""}" data-id="${p.id}"><span class="avatar">${esc((p.first_name||"?").slice(0,1))}</span><span>${esc(nameOf(p))}</span></button>`).join("");list.querySelectorAll<HTMLButtonElement>("[data-id]").forEach(b=>b.onclick=()=>{const p=playersCache.find(x=>x.id===b.dataset.id);if(p)void selectPlayer(p)})}
async function loadPlayers(reset=true){if(reset){playerCursor=undefined;playersCache=[]}const page=await api.players(playerQuery,playerCursor);playersCache=reset?(page.players??[]):[...playersCache,...(page.players??[])];renderPlayers();playerCursor=typeof page.nextCursor==="string"?page.nextCursor:undefined;document.querySelector<HTMLButtonElement>("#more-players")!.hidden=!playerCursor}
async function selectPlayer(p:Player){selected=p;document.querySelector("#thread-title")!.textContent=nameOf(p);document.querySelector<HTMLInputElement>("#message-text")!.disabled=false;document.querySelector<HTMLButtonElement>("#send-button")!.disabled=false;renderPlayers();await loadMessages()}
async function loadMessages(){if(!selected)return;const page=await api.messages(selected.id);await api.markRead(selected.id);const messages=page.messages??[];document.querySelector("#messages")!.innerHTML=messages.map(m=>`<article class="message ${m.sender_id===profile?.id?"mine":""}"><p>${esc(m.body)}</p><time>${new Date(m.created_at).toLocaleString("fa-IR")}</time></article>`).join("")||'<div class="empty">هنوز پیامی وجود ندارد.</div>'}
function bind(){
 document.querySelector("#join-season")!.addEventListener("click",async()=>{try{const result=await api.join("main");await loadProfile();notice("وارد فصل شدی؛ موجودی دائمی: "+Number(result.gold_balance).toLocaleString("fa-IR")+" سکه")}catch(e){notice(e instanceof Error?e.message:"خطا در ورود به فصل")}});
 document.querySelector("#player-search")!.addEventListener("input",e=>{playerQuery=(e.target as HTMLInputElement).value;void loadPlayers()});
 document.querySelector("#more-players")!.addEventListener("click",()=>void loadPlayers(false));
 document.querySelector("#send-form")!.addEventListener("submit",async e=>{e.preventDefault();if(!selected)return;const input=document.querySelector<HTMLInputElement>("#message-text")!;const text=input.value.trim();if(!text)return;try{await api.send(selected.id,text);input.value="";await loadMessages()}catch(err){notice(err instanceof Error?err.message:"ارسال پیام ناموفق بود")}});
 document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach(b=>b.onclick=()=>{const chat=b.dataset.tab==="chat";document.querySelector("#chat-panel")!.toggleAttribute("hidden",!chat);document.querySelector("#account-panel")!.toggleAttribute("hidden",chat);document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===b))});
}
async function start(){shell();bind();if(!tg?.initData){notice("این بازی باید از داخل ربات تلگرام باز شود.");return}try{await loadProfile();await loadPlayers()}catch(e){notice(e instanceof Error?e.message:"اتصال به سرور برقرار نشد")}}
void start();
