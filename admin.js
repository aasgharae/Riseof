// پنل مدیریت V2؛ تمام مجوزها و عملیات فقط از API امن سرور انجام می‌شوند.
let admTab='players', adminData=null, busy=false;
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function initAdmin(){
  window.__admin={open:openAdmin};
  const close=$('adminClose');
  if(close)close.onclick=()=>{$('admin').hidden=true;};
}
async function openAdmin(){
  const body=$('admBody');if(!body)return;
  $('admin').hidden=false;
  body.innerHTML='<p class="q">در حال بررسی دسترسی و دریافت اطلاعات از سرور…</p>';
  try{
    const data=await window.__RISE_ONLINE_API__?.adminOverview?.();
    if(!data?.owner)throw new Error('admin_required');
    adminData=data;admTab='players';render();
  }catch(error){
    body.innerHTML='<p class="q">⛔ ورود به پنل مدیریت تأیید نشد: '+esc(error?.message||'خطای ارتباط با سرور')+'</p>';
  }
}
function render(){
  const B=$('admBody');if(!B)return;
  if(!adminData){B.innerHTML='<p class="q">اطلاعات مدیریت دریافت نشده است.</p>';return;}
  const players=Array.isArray(adminData.players)?adminData.players:[];
  const audit=Array.isArray(adminData.audit)?adminData.audit:[];
  let h='<div class="seg"><button class="'+(admTab==='players'?'on':'')+'" onclick="__admTab(\'players\')">👥 بازیکنان</button><button class="'+(admTab==='stats'?'on':'')+'" onclick="__admTab(\'stats\')">📊 آمار</button><button class="'+(admTab==='audit'?'on':'')+'" onclick="__admTab(\'audit\')">📜 گزارش عملیات</button></div>';
  if(admTab==='stats'){
    const banned=players.filter(p=>p.is_banned).length;
    h+='<div class="statgrid"><div class="stat">👥 بازیکنان این فصل<b>'+players.length+'</b></div><div class="stat">⛔ مسدودشده<b>'+banned+'</b></div><div class="stat">🪙 مجموع سکه نمایش‌داده‌شده<b>'+players.reduce((n,p)=>n+(Number(p.gold)||0),0).toLocaleString('en-US')+'</b></div></div>';
  }else if(admTab==='audit'){
    h+=audit.length?audit.map(a=>'<div class="admrow"><b>'+esc(a.action)+'</b><div class="q">'+esc(a.display_name||a.actor||'مدیر')+' · '+esc(a.created_at||'')+'</div><small>'+esc(JSON.stringify(a.details||{}))+'</small></div>').join(''):'<p class="q">هنوز عملیاتی ثبت نشده است.</p>';
  }else{
    h+=players.map(p=>{
      const id=esc(p.player_id),name=esc(p.display_name||'بازیکن'),gold=Number(p.gold)||0;
      const res=p.resources||{};
      return '<div class="admrow"><div class="trow"><b>'+name+'</b>'+(p.is_banned?'<span class="chip">⛔ مسدود</span>':'')+'<span class="tpow">🪙 '+gold.toLocaleString('en-US')+'</span></div><div class="q">شناسه تلگرام: '+esc(p.telegram_id||'—')+(p.username?' · @'+esc(p.username):'')+'</div><div class="q">🌾 '+(Number(res.food)||0).toLocaleString('en-US')+' · 🪵 '+(Number(res.wood)||0).toLocaleString('en-US')+' · 🪨 '+(Number(res.stone)||0).toLocaleString('en-US')+' · ⛓ '+(Number(res.iron)||0).toLocaleString('en-US')+'</div><div class="row"><input id="adm-amount-'+id+'" class="qin" type="number" min="1" value="1000" aria-label="مقدار هدیه"><button class="btn sm ghost" onclick="__admBan(\''+id+'\','+(p.is_banned?'false':'true')+')">'+(p.is_banned?'✅ رفع مسدودی':'⛔ مسدودکردن')+'</button><button class="btn sm gold" onclick="__admGift(\''+id+'\',\'gold\')">🎁 سکه</button><button class="btn sm ghost" onclick="__admGift(\''+id+'\',\'food\')">🌾 غذا</button><button class="btn sm ghost" onclick="__admGift(\''+id+'\',\'wood\')">🪵 چوب</button><button class="btn sm ghost" onclick="__admGift(\''+id+'\',\'stone\')">🪨 سنگ</button><button class="btn sm ghost" onclick="__admGift(\''+id+'\',\'iron\')">⛓ آهن</button></div></div>';
    }).join('')||'<p class="q">بازیکنی برای نمایش وجود ندارد.</p>';
  }
  B.innerHTML=h;
}
window.__admTab=tab=>{admTab=tab;render();};
async function runAction(action,payload){
  if(busy)return;
  busy=true;
  const B=$('admBody');if(B)B.insertAdjacentHTML('afterbegin','<p class="q">در حال ثبت عملیات…</p>');
  try{
    await window.__RISE_ONLINE_API__.adminAction(action,payload);
    adminData=await window.__RISE_ONLINE_API__.adminOverview();
    render();
  }catch(error){if(B)B.insertAdjacentHTML('afterbegin','<p class="q">❌ عملیات انجام نشد: '+esc(error?.message||'خطای سرور')+'</p>');}
  finally{busy=false;}
}
window.__admBan=(playerId,ban)=>runAction(ban==='true'?'ban_player':'unban_player',{playerId});
window.__admGift=(playerId,resource)=>{
  const amount=Number($('adm-amount-'+playerId)?.value||0);
  if(!Number.isSafeInteger(amount)||amount<1){$('adm-amount-'+playerId)?.focus();return;}
  runAction(resource==='gold'?'grant_gold':'grant_resource',{playerId,resource,amount});
};
