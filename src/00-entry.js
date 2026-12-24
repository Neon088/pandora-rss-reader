/* ===== 入口：IIFE、全局命名空间、runtime config ===== */
(function(){
'use strict';
/* Runtime config comes from <body data-rss-runtime='...'> (set by the host /ui route in plugin
   mode, empty in standalone mode). Reading it from a data attribute instead of an inline
   <script> lets CSP drop 'unsafe-inline' from script-src. */
var runtime=(function(){
  var el=document.body&&document.body.getAttribute('data-rss-runtime');
  if(!el)return {};
  try{return JSON.parse(el)||{};}catch(e){return {};}
})();
window.__RSS_READER__=runtime;
/* Host mode = the DSH plugin injected a runtime config (base URL + token). In
   standalone mode <body data-rss-runtime> is empty, so the object is {} — and an
   empty object is still truthy in JavaScript, which made every `if(!runtime)`
   check useless. Test the field that actually distinguishes the two. */
var HAS_HOST_RUNTIME=!!(runtime&&runtime.base);
var $ = s=>document.querySelector(s);
var $$ = s=>Array.prototype.slice.call(document.querySelectorAll(s));
var store = (function(){
  try{var t='__probe__';localStorage.setItem(t,'1');localStorage.removeItem(t);return localStorage;}
  catch(e){var d={};return{getItem:function(k){return (k in d)?d[k]:null;},setItem:function(k,v){d[k]=String(v);},removeItem:function(k){delete d[k];}};}
})();
var esc = s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* Build stamp + visible error surface: a broken script must say so, never look like dead buttons. */
var RR_BUILD='20261215-48';
try{window.RR_BUILD=RR_BUILD;console.log('[rss-reader] build '+RR_BUILD);}catch(e){}
window.addEventListener('error',function(e){
  try{
    /* 浏览器的布局提示（尺寸回调推迟到下一帧），不是脚本故障，不弹给用户。 */
    if(/^ResizeObserver loop/.test((e&&e.message)||''))return;
    var msg='脚本出错：'+((e&&e.message)||'未知错误')+(e&&e.lineno?(' @'+e.lineno):'');
    var t=$('#toast');if(t){t.textContent=msg;t.classList.add('show');}
    var b=$('#list');if(b&&!String(b.textContent||'').trim())b.innerHTML='<div class="empty"><b>页面脚本异常</b>'+esc(msg)+'</div>';
  }catch(_){}
});
var fmt = n=>n>=1000?(n/1000).toFixed(1).replace('.0','')+'k':''+n;

var S = {
  sources:[], folders:[], cfgRenamingId:null, activeId:null, itemSource:'', items:[], globalItems:[], idx:0,
  feed:'all', sort:'hot', query:'',
  starred:new Set(JSON.parse(store.getItem('rr_star')||'[]')),
  read:new Set(JSON.parse(store.getItem('rr_read')||'[]')),
  translated:new Set(),
  focus:false, outline:false, fs:15, lfs:13, lh:1.75, mw:1000,
  theme:store.getItem('rr_theme')||'auto', offline:false, warning:'',
  expanded:false, expandedItems:[], parentTitle:'', parentSections:[], tools:null, flowItems:[], mobileReading:false,
  fetchedAt:{}, openFresh:false,
  /* 文献库（Library）视图状态：docs 列表、当前打开的文献、译本缓存、划线/笔记、问答历史。 */
  libraryDocs:[], libraryFolders:[], libraryDocId:'', libraryDoc:null, libraryLoading:false, libraryPrevFeed:'',
  libraryTranslations:{}, libraryHighlights:[], libraryNotes:[], libraryQaHistory:[]
};
S.fs=Number(store.getItem('rr_fs'))||S.fs;
S.lfs=Number(store.getItem('rr_lfs'))||S.lfs;
S.lh=Number(store.getItem('rr_lh'))||S.lh;
S.mw=Number(store.getItem('rr_mw'))||S.mw;
