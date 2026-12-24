/* ===== 源切换 ===== */
function switchSource(id){
  if(!srcById(id))return;
  if(S.libraryDocId)closeLibraryDoc(false); /* 正在读文献时切源：先退出阅读区 */
  S.mobileReading=false;$('#app .body').classList.remove('reading');
  S.activeId=id;S.feed='all';S.allSources=false;S.keepRead={};S.idx=0;S.query='';S.expanded=false;S.expandedItems=[];
  var se=$('#search');if(se)se.value='';
  save();renderNav();renderChannelPop();
  var src=curSrc();setChannelName(src?src.name:'订阅源');
  /* Immediate feedback: a click must always look acknowledged, even before the fetch lands. */
  setHealth(true,'正在切换到 '+(src?src.name:'订阅源')+'…');
  var box=$('#list');if(box&&!(S.items&&S.items.length))box.innerHTML='<div class="empty"><b>正在加载…</b>'+esc(src?src.name:'')+'</div>';
  S.openFresh=true;   /* 切源也算「打开」，同样直接抓最新 */
  loadFeed(false);
}
async function delSource(id){
  var s=srcById(id);if(!s)return;
  try{
    await api('/api/sources/'+encodeURIComponent(id),{method:'DELETE'});
    S.sources=S.sources.filter(function(x){return x.id!==id;});
    await loadFolders();
    if(S.activeId===id)S.activeId=S.sources[0]?S.sources[0].id:null;
    S.feed='all';S.allSources=false;S.keepRead={};S.idx=0;
    var activeSource=curSrc();setChannelName(activeSource?activeSource.name:'订阅源');
    save();renderNav();renderChannelPop();renderCfgSources();toast('已删除：'+s.name);
    if(!S.sources.length){S.items=[];S.globalItems=[];S.itemSource='';S.offline=false;S.warning='';setHealth(true,'后端已连接 · 尚无订阅源');renderAll();}
    else await loadFeed(false);
  }catch(e){toast('删除失败：'+e.message);}
}

/* ---- add-source modal ---- */
