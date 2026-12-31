/* ===== 源查找与缓存 ===== */
function srcById(id){for(var i=0;i<S.sources.length;i++)if(S.sources[i].id===id)return S.sources[i];return null;}
function curSrc(){return srcById(S.activeId)||S.sources[0]||null;}

async function loadState(){
  var st=await api('/api/state');
  S.sources=Array.isArray(st.sources)?st.sources:[];
  await loadFolders();
  if(st.readingState){
    var shared=st.readingState;
    if(!shared.initialized){
      shared=await api('/api/reading-state/import',{method:'POST',body:JSON.stringify({read:Array.from(S.read),starred:Array.from(S.starred)})});
      shared=shared.state||{};
    }else{
      var remoteStars=new Set(shared.starred||[]),localOnly=Array.from(S.starred).filter(function(k){return !remoteStars.has(k);});
      if(localOnly.length){await api('/api/reading-state/items',{method:'POST',body:JSON.stringify({kind:'starred',keys:localOnly,enabled:true})});shared.starred=(shared.starred||[]).concat(localOnly);}
    }
    S.read=new Set(shared.read||[]);S.starred=new Set(shared.starred||[]);save();
  }
  var saved=store.getItem('rr_active');
  S.activeId=(saved&&srcById(saved))?saved:(S.sources[0]?S.sources[0].id:null);
  renderNav(); renderChannelPop();
  setHealth(true,S.sources.length?'后端已连接 · '+(st.health&&st.health.hasToken?'token 已配置':'token 未配置'):'后端已连接 · 尚无订阅源');
  if(!S.sources.length){S.items=[];S.globalItems=[];S.itemSource='';S.offline=false;S.warning='';renderAll();}
}
/* Browser-side feed cache: render instantly on a fresh open, then refresh
   silently in the background. IndexedDB avoids the ~5 MB localStorage cap that
   silently dropped sources after ~18 feeds; the active set stays in memory. */
var FEED_CACHE_V=4;
var FEED_DB_NAME='pandora-rss-feeds';
var FEED_STORE='feeds';
var memFeedCache=new Map();
var feedDbPromise=null;
function feedDb(){
  if(feedDbPromise)return feedDbPromise;
  feedDbPromise=new Promise(function(resolve,reject){
    if(typeof indexedDB==='undefined')return reject(new Error('IndexedDB unavailable'));
    var req=indexedDB.open(FEED_DB_NAME,1);
    req.onupgradeneeded=function(){var db=req.result;if(!db.objectStoreNames.contains(FEED_STORE))db.createObjectStore(FEED_STORE,{keyPath:'id'});};
    req.onsuccess=function(){resolve(req.result);};
    req.onerror=function(){reject(req.error||new Error('IndexedDB open failed'));};
  });
  return feedDbPromise;
}
async function initFeedCache(){
  /* One-time migration from localStorage; remove old keys after writing to IndexedDB. */
  var legacy=[];
  try{
    for(var i=0;i<store.length;i++){
      var k=store.key(i);
      if(k&&k.indexOf('rr_feed_')===0){legacy.push({id:k.slice(8),raw:store.getItem(k)});}
    }
  }catch(e){}
  var db=null;
  try{db=await feedDb();}catch(e){}
  if(db){
    try{
      await new Promise(function(resolve){
        var tx=db.transaction(FEED_STORE,'readwrite'),st=tx.objectStore(FEED_STORE);
        legacy.forEach(function(entry){
          try{var j=JSON.parse(entry.raw);if(j&&j.v===3&&j.ts&&j.items&&j.items.length)st.put({id:entry.id,v:FEED_CACHE_V,ts:j.ts,source:j.source,items:j.items,updatedAt:j.updatedAt});}catch(e){}
        });
        tx.oncomplete=resolve;tx.onerror=resolve;tx.onabort=resolve;
      });
      legacy.forEach(function(entry){try{store.removeItem('rr_feed_'+entry.id);}catch(e){}});
      await new Promise(function(resolve){
        var tx=db.transaction(FEED_STORE,'readonly'),req=tx.objectStore(FEED_STORE).getAll();
        req.onsuccess=function(){
          (req.result||[]).forEach(function(j){if(j&&j.v===FEED_CACHE_V&&j.ts&&j.items&&j.items.length)memFeedCache.set(String(j.id),j);});
          resolve();
        };
        req.onerror=function(){resolve();};
      });
    }catch(e){}
  }else{
    legacy.forEach(function(entry){
      try{var j=JSON.parse(entry.raw);if(j&&(j.v===3||j.v===FEED_CACHE_V)&&j.ts&&j.items&&j.items.length)memFeedCache.set(entry.id,j);}catch(e){}
    });
  }
}
function readFeedCache(id){
  var j=memFeedCache.get(String(id));
  return (j&&j.v===FEED_CACHE_V&&j.ts&&j.items&&j.items.length)?j:null;
}
function allFeedItemsForCounts(){
  var items=[],unloaded=0;
  S.sources.forEach(function(source){
    var cached=readFeedCache(source.id);
    var sourceItems=cached?cached.items:(S.globalItems||[]).filter(function(item){return item.sourceId===source.id;});
    if(!sourceItems.length)unloaded+=1;
    sourceItems.forEach(function(item){items.push(Object.assign({},item,{sourceId:source.id,sourceName:source.name}));});
  });
  /* A source that was never opened has no cached items: surface that instead of pretending its
     articles don't exist and letting "全部 N" read as a real total. */
  if(unloaded)$('#cntAll').title=S.sources.length+' 个源中有 '+unloaded+' 个尚未加载，合计数量不含它们';
  var el=$('#cntAll');if(el)el.classList.toggle('partial',unloaded>0);
  return items.length?items:(S.globalItems&&S.globalItems.length?S.globalItems:S.items).slice();
}
function writeFeedCache(id,d){
  try{
    var items=(d.items||[]).map(function(item){return Object.assign({},item,{sourceId:id,itemKey:item.itemKey||'v2:'+JSON.stringify([String(id),String(item.id||item.url||item.title||'')])});});
    var entry={id:String(id),v:FEED_CACHE_V,ts:Date.now(),source:d.source,items:items,updatedAt:d.updatedAt};
    memFeedCache.set(String(id),entry);
    feedDb().then(function(db){
      return new Promise(function(resolve){
        var tx=db.transaction(FEED_STORE,'readwrite');
        tx.objectStore(FEED_STORE).put(entry);
        tx.oncomplete=resolve;tx.onerror=resolve;tx.onabort=resolve;
      });
    }).catch(function(){});
  }catch(e){}
}
function cacheAge(ts){
  var m=Math.floor((Date.now()-ts)/60000);
  if(m<1)return '刚刚';
  if(m<60)return m+' 分钟前';
  var h=Math.floor(m/60);
  return h<24?(h+' 小时前'):(Math.floor(h/24)+' 天前');
}
async function loadFeed(force){
  if(S.feed==='all'&&S.allSources)return loadGlobalView(force);
  var seq=S.viewLoadSeq=(S.viewLoadSeq||0)+1;
  var src=curSrc();
  if(!src){S.items=[];S.globalItems=[];S.itemSource='';S.offline=false;S.warning='';setHealth(true,'后端已连接 · 尚无订阅源');renderAll();return;}
  syncCurrentItem(null);
  var cached=force?null:readFeedCache(src.id);
  if(cached){
    S.items=(cached.items||[]).map(function(item){return Object.assign({},item,{sourceId:src.id,itemKey:item.itemKey||'v2:'+JSON.stringify([String(src.id),String(item.id||item.url||item.title||'')])});}); migrateLegacyKeys(S.items); S.itemSource=(cached.source&&cached.source.name)||src.name;
    S.offline=false; S.warning=''; S.idx=0;  S.query='';
    S.expanded=false; S.expandedItems=[];
    var se0=$('#search'); if(se0)se0.value='';
    setHealth(true,'本地缓存 · '+cacheAge(cached.ts)+' · 后台更新中');
    renderAll();
  }else{
    setHealth(true,'加载中…');
    $('#list').innerHTML='<div class="empty"><b>正在加载…</b>'+esc(src.name)+'</div>';
  }
  try{
    /* 打开面板 / 切源时 S.openFresh 为真：绕过服务端 5 分钟缓存，直接去上游抓。
       抓下来后立即消费掉这个标记，同一次打开里后续的切换不再重复强制刷新。 */
    var fresh=!!force||!!S.openFresh;
    if(fresh)S.openFresh=false;
    var d=await api('/api/feed?id='+encodeURIComponent(src.id)+(fresh?'&refresh=1':''));
    if(seq!==S.viewLoadSeq||!curSrc()||curSrc().id!==src.id)return;
    S.items=(d.items||[]).map(function(item){return Object.assign({},item,{sourceId:src.id,itemKey:item.itemKey||'v2:'+JSON.stringify([String(src.id),String(item.id||item.url||item.title||'')])});}); migrateLegacyKeys(S.items); S.itemSource=(d.source&&d.source.name)||src.name;
    S.offline=false; S.warning=d.warning||'';
    S.idx=0;  S.query=''; S.expanded=false; S.expandedItems=[];
    var se=$('#search'); if(se)se.value='';
    writeFeedCache(src.id,d);
    S.fetchedAt[src.id]={ts:Date.now(),stale:!!(d.stale||d.fallback)};
    await refreshSharedReadingState();
    if(seq!==S.viewLoadSeq||!curSrc()||curSrc().id!==src.id)return;
    setHealth(!(d.stale||d.warning),d.stale
      ? '正在显示旧数据 · 不是最新：'+(d.warning||'上游暂不可用')
      : '已实时更新 · '+stampText(d.updatedAt||Date.now()));
    renderAll();
    if(d.warning)toast('使用旧数据：'+d.warning);
  }catch(e){
    if(seq!==S.viewLoadSeq||!curSrc()||curSrc().id!==src.id)return;
    var c=readFeedCache(src.id);
    if(c&&c.items&&c.items.length){
      S.items=(c.items||[]).map(function(item){return Object.assign({},item,{sourceId:src.id,itemKey:item.itemKey||'v2:'+JSON.stringify([String(src.id),String(item.id||item.url||item.title||'')])});}); migrateLegacyKeys(S.items); S.itemSource=(c.source&&c.source.name)||src.name;
      S.offline=false; S.warning=e.message;
      setHealth(false,'本地缓存 · '+cacheAge(c.ts)+' · 后端不可用');
      renderAll();toast('显示本地缓存：'+e.message);
    }else{
      S.items=[]; S.itemSource=src.name; S.offline=false; S.warning=e.message;
      setHealth(false,'该源加载失败');
      renderAll();toast('加载失败：'+e.message);
    }
  }
}
async function loadGlobalView(force){
  if(S.feed==='archive')return loadArchive();
  var seq=S.viewLoadSeq=(S.viewLoadSeq||0)+1;
  syncCurrentItem(null);
  var sources=S.sources.slice();
  S.expanded=false;S.expandedItems=[];S.idx=0;
  /* 收藏视图：已经从订阅源里滚掉的文章，用服务端保存的快照补上。 */
  var saved=[];
  if(S.feed==='starred'){
    try{saved=(await api('/api/starred')).items||[];S.savedStars=saved;}catch(e){}
    if(seq!==S.viewLoadSeq)return;
  }
  function addSaved(){
    var have={};S.items.forEach(function(x){have[keyOf(x)]=1;});
    saved.forEach(function(x){if(!have[x.itemKey])S.items.push(x);});
  }
  var cacheMinutes=Math.max(1,Number($('#cfgCache')&&$('#cfgCache').value)||5);
  var cacheTtl=cacheMinutes*60000;
  var cachedResults=force?sources.map(function(){return null;}):sources.map(function(src){return readFeedCache(src.id);});
  var hasCached=cachedResults.some(Boolean);
  var allFresh=hasCached&&cachedResults.every(function(cached){return cached&&Date.now()-cached.ts<cacheTtl;});
  var fresh=!!force||!!S.openFresh;
  if(fresh)S.openFresh=false;
  function appendItems(source,data){
    (data.items||[]).forEach(function(item){S.items.push(Object.assign({sourceId:source.id},item,{sourceId:source.id,sourceName:source.name}));});
  }
  if(hasCached){
    S.items=[];
    cachedResults.forEach(function(cached,i){if(cached)appendItems(sources[i],cached);});
    addSaved();
    S.itemSource='全部订阅源';S.globalItems=S.items.slice();S.offline=false;S.warning='';
    setHealth(true,allFresh?'本地缓存 · '+S.items.length+' 条文章':'本地缓存 · 后台更新中');
    renderAll();
    refreshSharedReadingState();
    if(allFresh)return;
  }else{
    setHealth(true,'正在加载全部订阅源…');
    $('#list').innerHTML='<div class="empty"><b>正在汇总订阅</b>正在读取收藏和未读文章…</div>';
  }
  var results=sources.map(function(source,i){
    var cached=cachedResults[i];
    return !fresh&&cached&&Date.now()-cached.ts<cacheTtl?{source:source,data:cached}:null;
  }),next=0;
  async function worker(){
    while(next<sources.length){
      var i=next++,src=sources[i],cached=cachedResults[i];
      if(results[i])continue;
      try{
        var data=await api('/api/feed?id='+encodeURIComponent(src.id)+(fresh?'&refresh=1':''));
        if(seq===S.viewLoadSeq&&curSrc()&&curSrc().id===src.id)S.fetchedAt[src.id]={ts:Date.now(),stale:!!(data.stale||data.fallback)};
        writeFeedCache(src.id,data);results[i]={source:src,data:data};
      }catch(error){results[i]=cached?{source:src,data:cached,error:error}:{source:src,error:error};}
    }
  }
  await Promise.all(Array.from({length:Math.min(4,sources.length)},worker));
  if(seq!==S.viewLoadSeq)return;
  S.items=[];
  var errors=[];
  results.forEach(function(result){
    if(!result)return;
    if(result.error){errors.push(result.source.name+': '+result.error.message);if(result.data)appendItems(result.source,result.data);return;}
    appendItems(result.source,result.data);
    if(result.data.warning)errors.push(result.source.name+': '+result.data.warning);
  });
  addSaved();
  S.itemSource='全部订阅源';S.globalItems=S.items.slice();S.offline=false;S.warning=errors.join('；');
  await refreshSharedReadingState();
  if(seq!==S.viewLoadSeq)return;
  setHealth(errors.length?false:true,errors.length?'部分订阅源暂不可用':'已汇总 '+S.items.length+' 条文章');
  renderAll();
  if(errors.length)toast('部分订阅源加载失败');
}
