/* ===== 状态持久化：save/load/store ===== */
function save(){try{
  store.setItem('rr_fs',String(S.fs));store.setItem('rr_lfs',String(S.lfs));store.setItem('rr_lh',String(S.lh));store.setItem('rr_mw',String(S.mw));
  store.setItem('rr_star',JSON.stringify([].slice.call(S.starred)));
  store.setItem('rr_read',JSON.stringify([].slice.call(S.read)));
  store.setItem('rr_theme',S.theme);
  if(S.activeId)store.setItem('rr_active',S.activeId);
}catch(e){}}
function toast(msg){var t=$('#toast');if(!t)return;t.textContent=msg;t.classList.add('show');clearTimeout(t._t);t._t=setTimeout(function(){t.classList.remove('show');},1800);}
function setHealth(ok,txt){var b=$('#updated');if(!b)return;b.title=txt;b.classList.toggle('off',!ok);var s=b.querySelector('span');if(s)s.textContent=txt;}
/* The top-bar source pill was removed (the sidebar lists the sources instead), so
   #channelName no longer exists in the DOM. Writing to it threw
   "Cannot set properties of null (setting 'textContent')" and aborted boot(),
   which then fell back to the offline snapshot. Keep the call sites harmless. */
function setChannelName(text){var el=$('#channelName');if(el)el.textContent=text;}
var todayDateTimer=null;
