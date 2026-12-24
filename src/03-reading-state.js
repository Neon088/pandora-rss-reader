/* ===== 阅读状态同步（persistSharedItem/s） ===== */
function persistSharedItem(kind,key,enabled){
  if(location.protocol==='file:')return;
  api('/api/reading-state/item',{method:'POST',body:JSON.stringify({kind:kind,key:String(key),enabled:!!enabled})}).then(function(){if(kind==='starred')return loadSavedStars();}).catch(function(e){toast('本机阅读状态保存失败：'+e.message);});
}
/* 收藏数只算能打开的：服务端快照加上当前列表里的收藏文章。 */
function updateStarCount(){
  var have={};
  (S.savedStars||[]).forEach(function(x){if(S.starred.has(x.itemKey))have[x.itemKey]=1;});
  (S.expanded?S.expandedItems:allFeedItemsForCounts()).forEach(function(x){var k=keyOf(x);if(S.starred.has(k))have[k]=1;});
  var el=$('#cntStar');if(el)el.textContent=Object.keys(have).length;
}
async function loadSavedStars(){
  if(location.protocol==='file:')return;
  try{S.savedStars=(await api('/api/starred')).items||[];updateStarCount();}catch(e){}
}
function persistSharedItems(kind,keys,enabled){
  if(location.protocol==='file:'||!keys.length)return;
  /* The backend rejects batches over 5000 keys outright: send in slices so a large "mark all read"
     can never be silently truncated or fail as a whole. */
  var slices=[];
  for(var i=0;i<keys.length;i+=1000)slices.push(keys.slice(i,i+1000));
  slices.forEach(function(slice){
    api('/api/reading-state/items',{method:'POST',body:JSON.stringify({kind:kind,keys:slice,enabled:!!enabled})}).catch(function(e){toast('批量保存本机阅读状态失败：'+e.message);});
  });
}
async function refreshTranslatedState(){
  try{
    var target=($('#cfgTranslationTargetLanguage')&&$('#cfgTranslationTargetLanguage').value)||'zh-CN';
    var state=await api('/api/translation-state?targetLanguage='+encodeURIComponent(target));
    S.translated=new Set((state.articleKeys||[]).map(String));
    updateTranslationStatus(S.tools&&S.tools.it);
    renderList();
  }catch(e){}
}
async function refreshSharedReadingState(){
  if(location.protocol==='file:')return;
  try{
    var shared=await api('/api/reading-state'),nextRead=new Set(shared.read||[]),nextStarred=new Set(shared.starred||[]);
    var changed=nextRead.size!==S.read.size||nextStarred.size!==S.starred.size;
    if(!changed){nextRead.forEach(function(k){if(!S.read.has(k))changed=true;});nextStarred.forEach(function(k){if(!S.starred.has(k))changed=true;});}
    S.read=nextRead;S.starred=nextStarred;save();
    loadSavedStars();
    if(changed){renderNav();renderList();}
  }catch(e){}
}
