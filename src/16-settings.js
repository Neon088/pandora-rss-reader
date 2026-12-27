/* ===== 设置面板 ===== */
function openSettings(tab){
  var m=$('#settingsModal'); if(!m)return;
  m.classList.add('show');
  switchTab(tab||'sources');
  $('#sErr').textContent='';
  $('#sName').value='';$('#sType').value='rss';$('#sPath').value='';
  syncType();
  renderCfgSources();
  loadCfg();
}
function openModal(){openSettings('sources');setTimeout(function(){$('#sName').focus();},30);}
function closeModal(){var m=$('#settingsModal');if(m)m.classList.remove('show');S.cfgRenamingId=null;renderCfgSources();}
function switchTab(tab){
  $$('.settings-tabs button').forEach(function(b){b.classList.toggle('active',b.dataset.tab===tab);});
  $$('.tab-pane').forEach(function(p){p.classList.toggle('active',p.dataset.pane===tab);});
  if(tab==='recommended'&&typeof initCatalog==='function')initCatalog();
}
function renderCfgSources(){
  var box=$('#cfgSrcList'); if(!box)return;
  box.innerHTML=S.sources.map(function(s){
    /* While renaming, the name in THIS row becomes an editable input. The input lives INSIDE the
       .nm span so that span keeps its flex:1 slot: the path text and the buttons stay at exactly
       the same position, and the input itself is only as wide as the name needs. */
    var renaming=S.cfgRenamingId===s.id;
    var nameCell=renaming
      ? '<span class="nm"><input class="cfg-rename-input" id="cfgRename_'+esc(s.id)+'" type="text" value="'+esc(s.name)+'" size="'+Math.max(8,String(s.name||'').length+4)+'" maxlength="60" aria-label="订阅源名称"></span>'
      : '<span class="nm">'+esc(s.name)+'</span>';
    return '<div class="cfg-src"><span class="src-ic" style="background:'+esc(sourceColor(s.color))+'">'+esc(s.icon||'S')+'</span>'+
      nameCell+'<span class="ty">'+esc(s.type)+' · '+esc(s.path||s.url||'')+'</span>'+
      '<button class="btn" data-use="'+esc(s.id)+'">切换</button>'+
      '<button class="btn'+(renaming?' primary':'')+'" data-ren="'+esc(s.id)+'">'+(renaming?'保存':'重命名')+'</button>'+
      '<button class="btn" data-rm="'+esc(s.id)+'">删除</button></div>';
  }).join('')||'<div class="cfg-src"><span class="nm">暂无订阅源</span></div>';
  $$('#cfgSrcList [data-use]').forEach(function(b){b.onclick=function(){switchSource(b.dataset.use);closeModal();};});
  $$('#cfgSrcList [data-ren]').forEach(function(b){b.onclick=function(){renameSource(b.dataset.ren);};});
  /* Enter saves the inline rename in this row; Escape cancels it. */
  $$('#cfgSrcList .cfg-rename-input').forEach(function(inp){
    inp.addEventListener('keydown',function(e){
      var id=String(inp.id||'').replace(/^cfgRename_/,'');
      if(e.key==='Enter'){e.preventDefault();commitCfgRename(id);}
      else if(e.key==='Escape'){e.preventDefault();S.cfgRenamingId=null;renderCfgSources();}
    });
    inp.addEventListener('click',function(e){e.stopPropagation();});
  });
  $$('#cfgSrcList [data-rm]').forEach(function(b){b.onclick=function(){delSource(b.dataset.rm);};});
}
/* ---- scene presets (one-click themed subscription bundles) ---- */
async function loadPresets(){
  var box=$('#presetGrid');if(!box)return;
  try{
    var r=await api('/api/presets');
    var list=r.presets||[];
    box.innerHTML=list.map(function(p){
      return '<button type="button" class="cat-chip" data-preset="'+esc(p.id)+'" title="'+esc(p.desc)+'">'+esc(p.name)+'</button>';
    }).join('');
    $$('#presetGrid [data-preset]').forEach(function(b){
      b.onclick=function(){
        /* 再点一次已选的场景：取消，回到目录浏览。 */
        if(presetState.id===b.dataset.preset){catState.page=0;runCatalogSearch();}
        else showPresetFeeds(b.dataset.preset);
      };
    });
  }catch(e){box.innerHTML='<div class="cfg-note">场景加载失败：'+esc(e.message)+'</div>';}
}
/* ---- 展开列表分页：每页 10 条 ---- */
var LIST_PAGE_SIZE=10;
/* 渲染一个分页条；page 从 0 开始。只有一页时隐藏。 */
function renderPager(el,page,totalPages,onPage){
  if(!el)return;
  if(totalPages<=1){el.innerHTML='';el.hidden=true;return;}
  el.hidden=false;
  el.innerHTML='<button class="btn" type="button" data-pg="prev"'+(page<=0?' disabled':'')+'>‹ 上一页</button>'+
    '<span class="cfg-pager-info">第 '+(page+1)+' / '+totalPages+' 页</span>'+
    '<button class="btn" type="button" data-pg="next"'+(page>=totalPages-1?' disabled':'')+'>下一页 ›</button>';
  el.onclick=function(e){
    var b=e.target&&e.target.closest?e.target.closest('[data-pg]'):null;
    if(!b||b.disabled)return;
    var next=b.getAttribute('data-pg')==='prev'?page-1:page+1;
    if(next<0||next>=totalPages)return;
    onPage(next);
  };
}
/* 场景和搜索共用一个结果列表；listSeq 保证后发出的请求不会被先前的覆盖。 */
var presetState={id:'',feeds:[],page:0,name:''};
var listSeq=0;
function markPreset(id){
  $$('#presetGrid [data-preset]').forEach(function(x){x.classList.toggle('on',x.dataset.preset===id);});
}
async function showPresetFeeds(presetId){
  var status=$('#catStatus'),list=$('#catResultList'),pager=$('#catPager');if(!list)return;
  var seq=++listSeq;
  presetState={id:presetId,feeds:[],page:0,name:presetId};
  markPreset(presetId);
  catState.q='';catState.category='';catState.page=0;
  var input=$('#catQuery');if(input)input.value='';
  $$('#catCats [data-cat]').forEach(function(x){x.classList.remove('on');});
  list.innerHTML='';
  if(pager){pager.hidden=true;pager.innerHTML='';}
  if(status)status.textContent='正在读取场景…';
  try{
    var r=await api('/api/presets/feeds?id='+encodeURIComponent(presetId)+'&perCategory=5');
    if(seq!==listSeq)return;
    presetState.feeds=r.feeds||[];
    presetState.name=r.name||presetId;
    renderPresetPage();
  }catch(e){if(seq===listSeq&&status)status.textContent='读取场景失败：'+e.message;}
}
/* 只渲染当前页的 10 条；订阅后重渲染本页，按钮会变成「已订阅」。 */
function renderPresetPage(){
  var status=$('#catStatus'),list=$('#catResultList'),pager=$('#catPager');
  if(!list)return;
  var feeds=presetState.feeds;
  var totalPages=Math.max(1,Math.ceil(feeds.length/LIST_PAGE_SIZE));
  if(presetState.page>totalPages-1)presetState.page=totalPages-1;
  if(presetState.page<0)presetState.page=0;
  var start=presetState.page*LIST_PAGE_SIZE;
  var slice=feeds.slice(start,start+LIST_PAGE_SIZE);
  if(status)status.textContent='场景「'+presetState.name+'」精选 '+feeds.length+' 个源，可一键订阅：';
  var byUrl={};S.sources.forEach(function(s){if(s.url&&!byUrl[s.url])byUrl[s.url]=s;});
  list.innerHTML=slice.map(function(f,i){
    var idx=start+i;
    var src=byUrl[f.url];
    var act=src?'<button class="btn" data-preset-un="'+esc(src.id)+'">取消订阅</button>':'<button class="btn primary" data-preset-sub="'+idx+'">订阅</button>';
    return '<div class="rec-item"><div class="rec-main"><div class="rec-name">'+esc(f.name)+'<span class="rec-cat">'+esc(f.category||'')+'</span></div>'+
      '<div class="rec-url">'+esc(f.url)+'</div></div><div class="rec-act">'+act+'</div></div>';
  }).join('');
  $$('#catResultList [data-preset-un]').forEach(function(b){b.onclick=function(){unsubscribeCatalogFeed(b.dataset.presetUn).then(function(){if(presetState.id)renderPresetPage();});};});
  $$('#catResultList [data-preset-sub]').forEach(function(b){
    b.onclick=async function(){
      var f=feeds[Number(b.dataset.presetSub)];if(!f)return;
      b.disabled=true;b.textContent='订阅中…';
      try{
        await api('/api/sources',{method:'POST',body:JSON.stringify({name:String(f.name||f.url).slice(0,60),type:'rss',url:f.url})});
        await loadSourcesList();
        toast('已订阅：'+f.name);
        if(presetState.id)renderPresetPage();
      }catch(e){b.disabled=false;b.textContent='订阅';toast('订阅失败：'+e.message);}
    };
  });
  renderPager(pager,presetState.page,totalPages,function(p){presetState.page=p;renderPresetPage();});
}
/* ---- feed catalog (search the ~39k bundled feed directory on demand) ---- */
/* 目录搜索改为分页（每页 10 条）：page 从 0 开始，offset 由 page 推出。 */
var catState={q:'',language:'',category:'',page:0,offset:0,limit:LIST_PAGE_SIZE,total:0,inited:false};
async function initCatalog(){
  if(catState.inited)return;
  catState.inited=true;
  bindCatalogUI();
  loadPresets();
  try{
    var r=await api('/api/catalog/categories');
    var box=$('#catCats');if(!box)return;
    var cats=(r.categories||[]).slice(0,16);
    box.innerHTML=cats.map(function(c){
      return '<button class="cat-chip" data-cat="'+esc(c.name)+'">'+esc(c.name)+' ('+c.count+')</button>';
    }).join('');
    $$('#catCats [data-cat]').forEach(function(b){
      b.onclick=function(){
        var name=b.dataset.cat;
        catState.category=(catState.category===name?'':name);
        $$('#catCats [data-cat]').forEach(function(x){x.classList.toggle('on',x.dataset.cat===catState.category);});
        catState.page=0;runCatalogSearch();
      };
    });
  }catch(e){/* categories are optional; search still works */}
}
function bindCatalogUI(){
  var btn=$('#catSearchBtn'),input=$('#catQuery'),lang=$('#catLang');
  if(btn)btn.onclick=function(){catState.q=(input&&input.value||'').trim();catState.language=(lang&&lang.value)||'';catState.page=0;runCatalogSearch();};
  if(input)input.onkeydown=function(e){if(e.key==='Enter'&&btn)btn.click();};
  if(lang)lang.onchange=function(){catState.language=lang.value;catState.page=0;runCatalogSearch();};
}
async function runCatalogSearch(){
  var status=$('#catStatus'),list=$('#catResultList'),pager=$('#catPager');
  if(!list)return;
  var seq=++listSeq;
  presetState.id='';markPreset('');
  catState.offset=catState.page*catState.limit;
  list.innerHTML='';
  if(status)status.textContent='搜索中…';
  try{
    var qs='q='+encodeURIComponent(catState.q)+'&language='+encodeURIComponent(catState.language)+'&category='+encodeURIComponent(catState.category)+'&limit='+catState.limit+'&offset='+catState.offset;
    var r=await api('/api/catalog/search?'+qs);
    if(seq!==listSeq)return;
    if(r.error){if(status)status.textContent=r.error;return;}
    catState.total=r.total||0;
    var totalPages=Math.max(1,Math.ceil(catState.total/catState.limit));
    /* 取消订阅后总数可能变小，导致当前页越界：回退到最后一页重新取一次。 */
    if(catState.page>totalPages-1){
      catState.page=Math.max(0,totalPages-1);
      /* 只重试一次；仍然越界就按当前结果渲染，避免空列表卡住界面。 */
      if(!catState._retried){
        catState._retried=true;
        try{return await runCatalogSearch();}finally{catState._retried=false;}
      }
    }
    var byUrl={};S.sources.forEach(function(s){if(s.url&&!byUrl[s.url])byUrl[s.url]=s;});
    var rows=(r.items||[]).map(function(f){
      var src=byUrl[f.url];
      var act=src
        ? '<button class="btn" data-cat-un="'+esc(src.id)+'">取消订阅</button>'
        : '<button class="btn primary" data-cat-sub="'+esc(f.id)+'">订阅</button>';
      return '<div class="rec-item"><div class="rec-main"><div class="rec-name">'+esc(f.name)+'<span class="rec-cat">'+esc(f.category||'')+(f.language?' · '+esc(f.language):'')+'</span></div>'+
        '<div class="rec-url">'+esc(f.url)+'</div></div><div class="rec-act">'+act+'</div></div>';
    }).join('');
    list.innerHTML=rows||'<div class="cat-empty">没有匹配的订阅源，换个关键词试试。</div>';
    if(status)status.textContent='共 '+catState.total+' 条'+(catState.q?'（"'+catState.q+'"）':'')+(catState.total?'，第 '+(catState.page+1)+' / '+totalPages+' 页':'');
    renderPager(pager,catState.page,totalPages,function(p){catState.page=p;runCatalogSearch();});
    $$('#catResultList [data-cat-sub]').forEach(function(b){
      b.onclick=function(){var f=(r.items||[]).filter(function(x){return x.id===b.dataset.catSub;})[0];if(f)subscribeCatalogFeed(f,b);};
    });
    $$('#catResultList [data-cat-un]').forEach(function(b){b.onclick=function(){unsubscribeCatalogFeed(b.dataset.catUn).then(function(){runCatalogSearch();});};});
  }catch(e){if(seq===listSeq&&status)status.textContent='搜索失败：'+e.message;}
}
async function subscribeCatalogFeed(f,btn){
  if(btn){btn.disabled=true;btn.textContent='订阅中…';}
  try{
    var res=await api('/api/sources',{method:'POST',body:JSON.stringify({name:f.name,type:f.type||'rss',url:f.url})});
    S.sources.push(res.source);save();renderNav();renderChannelPop();renderCfgSources();
    toast('已订阅：'+f.name);
    if(!presetState.id)runCatalogSearch();
  }catch(e){toast('订阅失败：'+e.message);if(btn){btn.disabled=false;btn.textContent='订阅';}}
}
async function unsubscribeCatalogFeed(sourceId){
  var src=srcById(sourceId);if(!src)return;
  try{
    await api('/api/sources/'+encodeURIComponent(sourceId),{method:'DELETE'});
    S.sources=S.sources.filter(function(x){return x.id!==sourceId;});
    if(S.activeId===sourceId)S.activeId=S.sources[0]?S.sources[0].id:null;
    S.feed='all';
    save();renderNav();renderChannelPop();renderCfgSources();
    toast('已取消订阅：'+src.name);
    if(!S.sources.length){S.items=[];S.globalItems=[];S.itemSource='';S.offline=false;S.warning='';setHealth(true,'后端已连接 · 尚无订阅源');renderAll();}
  }catch(e){toast('取消订阅失败：'+e.message);}
}
/* ---- OPML import/export + feed discovery ---- */
async function exportOpmlFile(){
  try{
    var r=await api('/api/opml/export');
    var blob=new Blob([r.opml],{type:'application/xml;charset=utf-8'});
    var url=URL.createObjectURL(blob);
    var a=document.createElement('a');a.href=url;a.download='pandora-rss-subscriptions.opml';
    document.body.appendChild(a);a.click();document.body.removeChild(a);
    setTimeout(function(){URL.revokeObjectURL(url);},1000);
    toast('已导出 OPML');
  }catch(e){toast('导出失败：'+e.message);}
}
function importOpmlFile(){
  var input=$('#opmlFileInput');if(input)input.click();
}
async function handleOpmlFile(file){
  if(!file)return;
  try{
    var text=await file.text();
    var r=await api('/api/opml/import',{method:'POST',body:JSON.stringify({opml:text})});
    await loadSourcesList();
    toast('OPML 导入：新增 '+(r.added||0)+' 个，跳过 '+((r.skipped||[]).length)+' 个');
    if((r.skipped||[]).length&&console.warn)console.warn('OPML skipped',r.skipped);
  }catch(e){toast('导入失败：'+e.message);}
}
async function loadSourcesList(){
  try{
    var r=await api('/api/sources');
    S.sources=r.sources||[];
    if(S.activeId&&!srcById(S.activeId))S.activeId=S.sources[0]?S.sources[0].id:null;
    if(!S.activeId&&S.sources.length)S.activeId=S.sources[0].id;
    renderNav();renderCfgSources();
  }catch(e){toast('刷新源列表失败：'+e.message);}
}
async function runDiscover(){
  var input=$('#discoverUrl'),box=$('#discoverResult');
  if(!input||!box)return;
  var site=input.value.trim();
  if(!site){box.textContent='请输入网站地址';return;}
  if(!/^https?:\/\//i.test(site))site='https://'+site;
  box.textContent='正在探测 '+site+' 的 RSS…';
  try{
    var r=await api('/api/discover?url='+encodeURIComponent(site));
    var feeds=(r.feeds||[]);
    if(!feeds.length){box.textContent='未在该网址发现 RSS 源，可直接手动添加 feed 地址。';return;}
    var byUrl={};S.sources.forEach(function(s){if(s.url&&!byUrl[s.url])byUrl[s.url]=s;});
    box.innerHTML='发现 '+feeds.length+' 个源：'+feeds.map(function(f,i){
      var src=byUrl[f.url];
      var act=src?'<span class="rec-cat">已订阅</span>':'<button class="btn primary" data-discover-sub="'+i+'">订阅</button>';
      return '<div class="rec-item"><div class="rec-main"><div class="rec-name">'+esc(f.title||f.url)+'</div><div class="rec-url">'+esc(f.url)+'</div></div><div class="rec-act">'+act+'</div></div>';
    }).join('');
    $$('#discoverResult [data-discover-sub]').forEach(function(b){
      b.onclick=async function(){
        var f=feeds[Number(b.dataset.discoverSub)];if(!f)return;
        b.disabled=true;b.textContent='订阅中…';
        try{
          await api('/api/sources',{method:'POST',body:JSON.stringify({name:String(f.title||f.url).slice(0,60),type:'rss',url:f.url})});
          await loadSourcesList();b.textContent='已订阅';b.disabled=true;toast('已订阅：'+f.title);
        }catch(e){b.disabled=false;b.textContent='订阅';toast('订阅失败：'+e.message);}
      };
    });
  }catch(e){box.textContent='探测失败：'+e.message;}
}
async function runCmsCards(){
  var input=$('#discoverUrl'),box=$('#discoverResult');
  if(!input||!box)return;
  var site=input.value.trim();
  if(!site){box.textContent='请输入网站地址';return;}
  if(!/^https?:\/\//i.test(site))site='https://'+site;
  box.textContent='正在读取 '+site+' 的结构化数据…';
  try{
    var r=await api('/api/cms/cards?url='+encodeURIComponent(site));
    var cards=r.cards||[];
    if(!cards.length){box.textContent='该网页没有可提取的 JSON-LD 信息流（找到 '+r.lists+' 个列表结构但无条目）。';return;}
    box.innerHTML='从网页结构化数据提取 '+cards.length+' 条（点标题打开原文）：'+cards.map(function(c){
      var date=c.datePublished?String(c.datePublished).slice(0,10):'';
      return '<div class="rec-item"><div class="rec-main"><div class="rec-name"><a href="'+esc(c.url)+'" target="_blank" rel="noopener">'+esc(c.title)+'</a>'+(date?'<span class="rec-cat">'+esc(date)+'</span>':'')+'</div>'+
        (c.description?'<div class="rec-desc">'+esc(c.description.slice(0,120))+'</div>':'')+'</div></div>';
    }).join('');
  }catch(e){box.textContent='抓卡片失败：'+esc(e.message);}
}
/* Settings-dialog rename: the name inside THIS dialog row becomes an editable input.
   "重命名" starts editing, the button turns into "保存" and commits it.
   This is the ONLY place a source can be renamed — the sidebar is switch/drag only. */
function renameSource(id){
  if(S.cfgRenamingId===id){commitCfgRename(id);return;}
  S.cfgRenamingId=id;
  renderCfgSources();
  var input=document.getElementById('cfgRename_'+id);
  if(input){input.focus();input.select();}
}
async function commitCfgRename(id){
  var input=document.getElementById('cfgRename_'+id);
  var source=srcById(id);
  var name=((input&&input.value)||(source&&source.name)||'').trim();
  S.cfgRenamingId=null;
  if(!source)return;
  if(!name){toast('名称不能为空');renderCfgSources();return;}
  if(name!==source.name){
    try{
      var r=await api('/api/sources',{method:'PUT',body:JSON.stringify({id:id,name:name})});
      var idx=S.sources.findIndex(function(x){return x.id===id;});
      if(idx>=0)S.sources[idx]=Object.assign({},S.sources[idx],r.source);
      save();renderNav();renderChannelPop();renderCfgSources();
      if(S.activeId===id)setChannelName(name);
      toast('已重命名：'+name);
      return;
    }catch(e){toast('重命名失败：'+e.message);}
  }
  renderCfgSources();
}
function syncTranslationProvider(){
  var provider=$('#cfgTranslationProvider')?$('#cfgTranslationProvider').value:'openai';
  /* Every engine has its own field group: 'generic' describes a private
     translation API by hand, 'anthropic' speaks the Messages protocol. */
  var fields={openai:'openaiTranslationFields',anthropic:'anthropicTranslationFields',generic:'genericTranslationFields',baidu:'baiduTranslationFields',deepl:'deeplTranslationFields',google:'googleTranslationFields'};
  Object.keys(fields).forEach(function(key){var el=$('#'+fields[key]);if(el)el.hidden=provider!==key;});
  var clear=$('#cfgClearTranslationKey');
  var labels={openai:'清除 OpenAI API Key',anthropic:'清除 Anthropic API Key',generic:'清除其他引擎的 API Key',baidu:'清除百度 API Key / Secret Key',deepl:'清除 DeepL API Key',google:'清除 Google Cloud API Key'};
  if(clear)clear.textContent=labels[provider]||'清除当前服务凭证';
}
/* The AI summary section can talk to either protocol; the note and the sign-up
   links follow the selected one. */
function syncSummaryProtocol(){
  var proto=$('#cfgSummaryProtocol')?$('#cfgSummaryProtocol').value:'openai';
  var note=$('#cfgSummaryProtocolNote'),links=$('#cfgSummaryLinks');
  var base=$('#cfgSummaryBase'),model=$('#cfgSummaryModel');
  if(note){
    note.innerHTML=proto==='anthropic'
      ?'<b>接口格式：</b>Anthropic Messages（后端请求 <code>/v1/messages</code>，<code>x-api-key</code> 请求头）。地址可填到 <code>/v1</code> 为止，后端会自动补全路径。Key 保存在本机后端配置中；文章正文会发送给该服务商。'
      :'<b>接口格式：</b>OpenAI Chat Completions（后端请求 <code>/chat/completions</code>，Bearer Key）。任何 OpenAI 兼容端点都可以，包括本机的 Ollama / vLLM。Key 保存在本机后端配置中；文章正文会发送给该服务商。';
  }
  if(links){
    links.innerHTML=proto==='anthropic'
      ?'<a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">申请 Anthropic API Key↗</a> · <a href="https://docs.anthropic.com/en/api/messages" target="_blank" rel="noopener">Messages API 文档↗</a>'
      :'<a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">申请 OpenAI API Key↗</a> · <a href="https://api.openai.com/v1" target="_blank" rel="noopener">OpenAI 兼容端点示例地址↗</a> · <a href="https://ollama.com/library" target="_blank" rel="noopener">本地模型（Ollama）↗</a>';
  }
  if(base)base.placeholder=proto==='anthropic'?'https://api.anthropic.com':'https://api.example.com/v1';
  if(model)model.placeholder=proto==='anthropic'?'例如：claude-sonnet-4-5':'例如：gpt-4o-mini';
}
/* OCR 的协议说明跟随所选协议切换（图片传入方式不同）。协议留空=跟随 AI 模型。 */
function syncOcrProtocol(){
  var proto=$('#cfgOcrProtocol')?$('#cfgOcrProtocol').value:'';
  var note=$('#cfgOcrNote');
  if(!note)return;
  var effective=proto||( $('#cfgSummaryProtocol')?$('#cfgSummaryProtocol').value:'openai');
  note.innerHTML=effective==='anthropic'
    ?'<b>接口格式：</b>Anthropic Messages（图片以 base64 <code>source</code> block 传入，<code>x-api-key</code> 请求头）。地址可填到 <code>/v1</code> 为止。识别结果按段落切块写回文献，清除「待 OCR」标记。'
    :'<b>接口格式：</b>OpenAI Chat Completions（图片以 <code>image_url</code> data URL 传入，Bearer Key）。任何支持看图的 OpenAI 兼容端点都可以。识别结果按段落切块写回文献，清除「待 OCR」标记。';
}
/* 按识别引擎显示/隐藏 AI 模型配置：只有明确选择「AI 视觉模型」时才展示，本地下方不显示 AI 字段。 */
function syncOcrEngineUi(){
  var engine=$('#cfgOcrEngine')?$('#cfgOcrEngine').value:'auto';
  var aiBox=$('#cfgOcrAiBox');
  if(aiBox)aiBox.hidden=engine!=='ai';
  var langRow=$('#cfgOcrLang')?$('#cfgOcrLang').closest('.cfg-row'):null;
  if(langRow)langRow.hidden=engine==='ai';
  var engineNote=$('#cfgOcrNote');
  if(engine==='ai'&&engineNote){
    syncOcrProtocol();
  }
}
/* 校验离线识别语言是否可用（支持自动/中文/英文/日文/语言代码）；不可用时提示安装系统语言包。 */
async function validateOcrLanguage(){
  var msg=$('#cfgOcrLangMsg');
  if(msg)msg.textContent='';
  var engine=$('#cfgOcrEngine')?$('#cfgOcrEngine').value:'auto';
  if(engine==='ai')return true;
  var raw=($('#cfgOcrLang')?$('#cfgOcrLang').value:'').trim()||'auto';
  if(/^(auto|自动|自动检测)$/i.test(raw))return true;
  var info=null;
  try{info=await api('/api/ocr/languages');}catch(e){return true;}
  if(!info||info.available===false)return true;
  var key=raw.toLowerCase().replace(/_/g,'-');
  var aliases={'中文':'zh-hans-cn','简体中文':'zh-hans-cn','简体':'zh-hans-cn','chinese':'zh-hans-cn','zh':'zh-hans-cn','zh-cn':'zh-hans-cn','英文':'en-us','英语':'en-us','english':'en-us','en':'en-us','日文':'ja-jp','日语':'ja-jp','日本語':'ja-jp','japanese':'ja-jp','ja':'ja-jp','繁体中文':'zh-hant-tw','繁體中文':'zh-hant-tw'};
  var want=aliases[key]||key;
  var supported=Array.isArray(info.supported)?info.supported:[];
  var ok=supported.some(function(l){var lw=l.toLowerCase();return lw===want||lw.split('-')[0]===want.split('-')[0];});
  if(!ok){
    var text='系统没有安装离线识别语言「'+raw+'」。请打开 Windows「设置 → 时间和语言 → 语言和区域 → 添加语言」安装对应语言包，装好后重试。当前系统可用：'+(supported.join('、')||'无');
    if(msg)msg.textContent='⚠ '+text;
    toast(text);
    return false;
  }
  if(msg)msg.textContent='✓ 该语言已安装，可用于离线识别。';
  return true;
}

async function loadCfg(){
  try{
    var c=await api('/api/config');
    $('#cfgRsshub').value=c.rsshubBase||'';
    $('#cfgUpstreamProxy').value='';
    $('#cfgUpstreamProxy').placeholder=c.hasUpstreamProxy?('已配置 '+(c.upstreamProxyHint||'代理')+'，留空表示不修改'):'留空表示不使用代理';
    $('#cfgCache').value=c.cacheMinutes||5;
    if($('#cfgDirectDomestic'))$('#cfgDirectDomestic').checked=c.directDomestic!==false;
    if($('#cfgFallbackDirect'))$('#cfgFallbackDirect').checked=c.fallbackDirect!==false;
    var translationBase=String(c.translationApiBase||'').toLowerCase();
    /* The backend is the single source of truth for the engine; localStorage only mirrors it. */
    var provider=['openai','anthropic','baidu','deepl','google','generic'].indexOf(c.translationProvider)>=0?c.translationProvider:(translationBase.indexOf('baidubce.com')>=0?'baidu':'openai');
    $('#cfgTranslationBase').value=provider==='baidu'&&translationBase.indexOf('baidubce.com')>=0?'':(c.translationApiBase||'');
    $('#cfgTranslationModel').value=c.translationModel||'';
    $('#cfgTranslationKey').value='';
    $('#cfgTranslationKey').placeholder=c.hasTranslationApiKey?('已配置 '+c.translationKeyHint+'，留空表示不修改'):'填写 OpenAI 兼容 API Key';
    $('#cfgBaiduApiKey').value='';$('#cfgBaiduSecretKey').value='';
    $('#cfgBaiduApiKey').placeholder=c.hasBaiduApiKey?('已配置 '+(c.baiduApiKeyHint||'')+'，留空表示不修改'):'填写百度 API Key';
    $('#cfgBaiduSecretKey').placeholder=c.hasBaiduCredentials?'已配置，留空表示不修改':'填写百度 Secret Key';
    $('#cfgDeepLApiKey').value='';$('#cfgDeepLApiKey').placeholder=c.hasDeepLApiKey?'已配置，留空表示不修改':'填写 DeepL API Key';
    $('#cfgDeepLApiType').value=c.deeplApiType||'free';
    $('#cfgGoogleTranslateApiKey').value='';$('#cfgGoogleTranslateApiKey').placeholder=c.hasGoogleTranslateApiKey?'已配置，留空表示不修改':'填写 Google Cloud Translation API Key';
    $('#cfgAnthropicBase').value=c.anthropicApiBase||'';
    $('#cfgAnthropicModel').value=c.anthropicModel||'';
    $('#cfgAnthropicKey').value='';
    $('#cfgAnthropicKey').placeholder=c.hasAnthropicApiKey?('已配置 '+c.anthropicKeyHint+'，留空表示不修改'):'填写 Anthropic API Key';
    $('#cfgGenericBase').value=c.genericApiBase||'';
    $('#cfgGenericKey').value='';
    $('#cfgGenericKey').placeholder=c.hasGenericApiKey?'已配置，留空表示不修改':'留空表示该引擎不需要鉴权';
    $('#cfgGenericKeyField').value=c.genericApiKeyField||'bearer';
    $('#cfgGenericRequest').value=c.genericRequestTemplate||'';
    $('#cfgGenericResponsePath').value=c.genericResponsePath||'';
    $('#cfgTranslationProvider').value=provider;
    if($('#toolTranslateProvider'))$('#toolTranslateProvider').value=provider;
    store.setItem('rr_translation_provider',provider);
    $('#cfgTranslationSourceLanguage').value=c.translationSourceLanguage||store.getItem('rr_translation_source')||'auto';
    $('#cfgTranslationTargetLanguage').value=c.translationTargetLanguage||store.getItem('rr_translation_target')||'zh-CN';
    if($('#toolTranslateSourceLang'))$('#toolTranslateSourceLang').value=$('#cfgTranslationSourceLanguage').value;
    if($('#toolTranslateTargetLang'))$('#toolTranslateTargetLang').value=$('#cfgTranslationTargetLanguage').value;
    syncTranslationProvider();
    /* AI 总结配置（独立服务端模式使用） */
    if($('#cfgSummaryProtocol'))$('#cfgSummaryProtocol').value=c.summaryProtocol||'openai';
    if($('#cfgSummaryBase'))$('#cfgSummaryBase').value=c.summaryApiBase||'';
    if($('#cfgSummaryModel'))$('#cfgSummaryModel').value=c.summaryModel||'';
    if($('#cfgSummaryPrompt'))$('#cfgSummaryPrompt').value=c.summaryPrompt||'';
    syncSummaryProtocol();
    /* OCR 配置：默认系统自带离线识别（auto）；只有单独配置 AI 时才勾 override。 */
    if($('#cfgOcrEngine'))$('#cfgOcrEngine').value=c.ocrEngine||'auto';
    if($('#cfgOcrLang'))$('#cfgOcrLang').value=c.ocrLang||'auto';
    var ocrOverride=!c.ocrFollowsAiModel;
    if($('#cfgOcrOverride'))$('#cfgOcrOverride').checked=ocrOverride;
    if($('#cfgOcrOverrideBox'))$('#cfgOcrOverrideBox').hidden=!ocrOverride;
    if($('#cfgOcrProtocol'))$('#cfgOcrProtocol').value=c.ocrProtocol||'';
    if($('#cfgOcrBase'))$('#cfgOcrBase').value=c.ocrApiBase||'';
    if($('#cfgOcrModel'))$('#cfgOcrModel').value=c.ocrModel||'';
    if($('#cfgOcrKey'))$('#cfgOcrKey').value='';
    if($('#cfgOcrKey'))$('#cfgOcrKey').placeholder=c.hasOcrApiKey?('已配置 '+c.ocrKeyHint+'，留空表示不修改'):'留空表示不修改';
    if($('#cfgOcrMaxPages'))$('#cfgOcrMaxPages').value=c.ocrMaxPages||60;
    syncOcrProtocol();
    syncOcrEngineUi();
    if($('#cfgOcrLangMsg'))$('#cfgOcrLangMsg').textContent='';
    var runMode=HAS_HOST_RUNTIME?'由 DSH 宿主提供':'本机端口 '+(c.port||'');
    var translationReady=provider==='baidu'?c.hasBaiduCredentials:provider==='deepl'?c.hasDeepLApiKey:provider==='google'?c.hasGoogleTranslateApiKey:provider==='anthropic'?(c.hasAnthropicApiKey&&c.anthropicModel&&c.anthropicApiBase):provider==='generic'?!!c.genericApiBase:(c.hasTranslationApiKey&&c.translationModel&&c.translationApiBase);
    var translationState=translationReady?'已配置（未测试）':(provider==='baidu'&&c.hasBaiduApiKey?'缺 Secret Key':'未配置');
    $('#cfgStatus').innerHTML='<b>服务状态：</b>'+runMode+' · '+S.sources.length+' 个源 · 翻译 API '+translationState+'<br>配置文件：'+esc(c.configPath||'');
    $$('#themeSeg button').forEach(function(b){b.classList.toggle('active',b.dataset.theme===S.theme);});
  }catch(e){
    $('#cfgStatus').textContent='读取后端配置失败：'+e.message;
  }
}
async function saveCfg(){
  var body={rsshubBase:$('#cfgRsshub').value.trim(),cacheMinutes:Number($('#cfgCache').value)||5};
  body.directDomestic=!$('#cfgDirectDomestic')||$('#cfgDirectDomestic').checked;
  body.fallbackDirect=!$('#cfgFallbackDirect')||$('#cfgFallbackDirect').checked;
  var upstreamProxy=$('#cfgUpstreamProxy').value.trim();
  if(upstreamProxy)body.upstreamProxy=upstreamProxy;
  body.translationProvider=$('#cfgTranslationProvider').value;
  body.translationSourceLanguage=$('#cfgTranslationSourceLanguage').value;
  body.translationTargetLanguage=$('#cfgTranslationTargetLanguage').value;
  store.setItem('rr_translation_source',body.translationSourceLanguage);
  store.setItem('rr_translation_target',body.translationTargetLanguage);
  body.translationApiBase=$('#cfgTranslationBase').value.trim();
  body.translationModel=$('#cfgTranslationModel').value.trim();
  var translationKey=$('#cfgTranslationKey').value.trim();
  var baiduKey=$('#cfgBaiduApiKey').value.trim(),baiduSecret=$('#cfgBaiduSecretKey').value.trim();
  var deeplKey=$('#cfgDeepLApiKey').value.trim(),googleKey=$('#cfgGoogleTranslateApiKey').value.trim();
  body.deeplApiType=$('#cfgDeepLApiType').value;
  if(translationKey)body.translationApiKey=translationKey;
  if(baiduKey)body.baiduApiKey=baiduKey;
  if(baiduSecret)body.baiduSecretKey=baiduSecret;
  if(deeplKey)body.deeplApiKey=deeplKey;
  if(googleKey)body.googleTranslateApiKey=googleKey;
  /* AI 总结（独立服务端模式） */
  var summaryKey=$('#cfgSummaryKey')?$('#cfgSummaryKey').value.trim():'';
  if($('#cfgSummaryBase'))body.summaryApiBase=$('#cfgSummaryBase').value.trim();
  if($('#cfgSummaryModel'))body.summaryModel=$('#cfgSummaryModel').value.trim();
  if($('#cfgSummaryPrompt'))body.summaryPrompt=$('#cfgSummaryPrompt').value;
  if(summaryKey)body.summaryApiKey=summaryKey;
  if($('#cfgSummaryProtocol'))body.summaryProtocol=$('#cfgSummaryProtocol').value;
  /* OCR：未勾「单独配置」时清空独立字段（回退到复用 AI 模型）；勾了才保存。 */
  if($('#cfgOcrEngine'))body.ocrEngine=$('#cfgOcrEngine').value||'auto';
  if($('#cfgOcrLang'))body.ocrLang=$('#cfgOcrLang').value.trim()||'auto';
  var ocrOverrideOn=$('#cfgOcrOverride')?$('#cfgOcrOverride').checked:false;
  var ocrKey=$('#cfgOcrKey')?$('#cfgOcrKey').value.trim():'';
  if(ocrOverrideOn){
    if($('#cfgOcrBase'))body.ocrApiBase=$('#cfgOcrBase').value.trim();
    if($('#cfgOcrModel'))body.ocrModel=$('#cfgOcrModel').value.trim();
    if(ocrKey)body.ocrApiKey=ocrKey;
    if($('#cfgOcrProtocol'))body.ocrProtocol=$('#cfgOcrProtocol').value;
  }else{
    body.ocrApiBase='';body.ocrModel='';body.ocrProtocol='';
  }
  if($('#cfgOcrMaxPages'))body.ocrMaxPages=Number($('#cfgOcrMaxPages').value)||60;
  if(!(await validateOcrLanguage()))return;
  /* Anthropic 兼容翻译（有自己的一组地址/模型/Key，与 OpenAI 那组并存） */
  var anthropicKey=$('#cfgAnthropicKey')?$('#cfgAnthropicKey').value.trim():'';
  if($('#cfgAnthropicBase'))body.anthropicApiBase=$('#cfgAnthropicBase').value.trim();
  if($('#cfgAnthropicModel'))body.anthropicModel=$('#cfgAnthropicModel').value.trim();
  if(anthropicKey)body.anthropicApiKey=anthropicKey;
  /* 其他翻译引擎（通用 HTTP 接口） */
  var genericKey=$('#cfgGenericKey')?$('#cfgGenericKey').value.trim():'';
  if($('#cfgGenericBase'))body.genericApiBase=$('#cfgGenericBase').value.trim();
  if($('#cfgGenericKeyField'))body.genericApiKeyField=$('#cfgGenericKeyField').value;
  if($('#cfgGenericRequest'))body.genericRequestTemplate=$('#cfgGenericRequest').value;
  if($('#cfgGenericResponsePath'))body.genericResponsePath=$('#cfgGenericResponsePath').value.trim();
  if(genericKey)body.genericApiKey=genericKey;
  try{
    var r=await api('/api/config',{method:'POST',body:JSON.stringify(body)});
    translationCacheClient.clear();
    var saved=r&&r.config;
    if(saved&&saved.keysCleared)toast('接口地址换了主机，请重新填写 API Key：'+saved.keysCleared.join('、'));
    await loadCfg();
    if(upstreamProxy)$('#cfgUpstreamProxy').value=upstreamProxy;
    var preferredProvider=saved&&saved.translationProvider?saved.translationProvider:body.translationProvider;
    store.setItem('rr_translation_provider',preferredProvider);
    if($('#toolTranslateProvider'))$('#toolTranslateProvider').value=preferredProvider;
        if(translationKey)$('#cfgTranslationKey').value=translationKey;
    if(baiduKey)$('#cfgBaiduApiKey').value=baiduKey;
    if(baiduSecret)$('#cfgBaiduSecretKey').value=baiduSecret;
    if(deeplKey)$('#cfgDeepLApiKey').value=deeplKey;
    if(googleKey)$('#cfgGoogleTranslateApiKey').value=googleKey;
    if(summaryKey&&$('#cfgSummaryKey'))$('#cfgSummaryKey').value=summaryKey;
    if(anthropicKey&&$('#cfgAnthropicKey'))$('#cfgAnthropicKey').value=anthropicKey;
    if(genericKey&&$('#cfgGenericKey'))$('#cfgGenericKey').value=genericKey;
    if(ocrKey&&$('#cfgOcrKey'))$('#cfgOcrKey').value=ocrKey;
    if(saved){
      $('#cfgTranslationProvider').value=saved.translationProvider||body.translationProvider;
      $('#cfgTranslationSourceLanguage').value=saved.translationSourceLanguage||body.translationSourceLanguage;
      $('#cfgTranslationTargetLanguage').value=saved.translationTargetLanguage||body.translationTargetLanguage;
      store.setItem('rr_translation_source',$('#cfgTranslationSourceLanguage').value);
      store.setItem('rr_translation_target',$('#cfgTranslationTargetLanguage').value);
      if($('#toolTranslateSourceLang'))$('#toolTranslateSourceLang').value=$('#cfgTranslationSourceLanguage').value;
      if($('#toolTranslateTargetLang'))$('#toolTranslateTargetLang').value=$('#cfgTranslationTargetLanguage').value;
      syncTranslationProvider();
      if((saved.translationProvider||body.translationProvider)==='openai'&&(!saved.hasTranslationApiKey||!saved.translationModel||!saved.translationApiBase)){ 
        var missing=[];
        if(!saved.translationApiBase)missing.push('API 地址');
        if(!saved.translationModel)missing.push('模型');
        if(!saved.hasTranslationApiKey)missing.push('API Key');
        toast('已保存，但 OpenAI 翻译配置缺少：'+missing.join('、'));
        return;
      }
    }
    toast(upstreamProxy?'后端配置已保存，代理地址已保留；抓取时将使用该代理':'后端配置已保存，缓存已清空；已输入的密钥仍保留在密码框中');
  }catch(e){toast('保存失败：'+e.message);}
}
async function testUpstreamProxy(){
  var button=$('#cfgTestProxy'),result=$('#cfgProxyResult'),proxy=$('#cfgUpstreamProxy').value.trim();
  if(button)button.disabled=true;
  if(result)result.textContent='正在通过代理查询出口地址…';
  try{
    var data=await api('/api/proxy-test',{method:'POST',body:JSON.stringify({proxy:proxy})});
    if(result)result.textContent='代理可用 · '+(data.location||'连通性已验证')+(data.ip?' · '+data.ip:'');
  }catch(e){if(result)result.textContent='代理测试失败 · '+e.message;}
  finally{if(button)button.disabled=false;}
}
async function clearUpstreamProxy(){
  try{await api('/api/config',{method:'POST',body:JSON.stringify({clearUpstreamProxy:true})});await loadCfg();toast('上游代理已清除');}
  catch(e){toast('清除代理失败：'+e.message);}
}
async function clearTranslationKey(){
  var provider=$('#cfgTranslationProvider').value;
  var clear={openai:{clearTranslationApiKey:true},anthropic:{clearAnthropicApiKey:true},generic:{clearGenericApiKey:true},baidu:{clearBaiduCredentials:true},deepl:{clearDeepLApiKey:true},google:{clearGoogleTranslateApiKey:true}}[provider]||{clearTranslationApiKey:true};
  var label={openai:'OpenAI API Key',anthropic:'Anthropic API Key',generic:'其他引擎的 API Key',baidu:'百度 API Key 和 Secret Key',deepl:'DeepL API Key',google:'Google Cloud API Key'}[provider]||'当前服务凭证';
  try{await api('/api/config',{method:'POST',body:JSON.stringify(clear)});loadCfg();toast(label+'已清除');}
  catch(e){toast('清除失败：'+e.message);}
}
async function clearSummaryKey(){
  try{await api('/api/config',{method:'POST',body:JSON.stringify({clearSummaryApiKey:true})});loadCfg();toast('AI 总结 API Key 已清除');}
  catch(e){toast('清除失败：'+e.message);}
}
async function clearOcrKey(){
  try{await api('/api/config',{method:'POST',body:JSON.stringify({clearOcrApiKey:true})});loadCfg();toast('OCR API Key 已清除');}
  catch(e){toast('清除失败：'+e.message);}
}
function syncType(){
  var t=$('#sType').value;
  var map={
    rss:['RSS / Atom 完整地址','https://example.com/feed.xml'],
    rsshub:['RSSHub 路由路径','/hckrnews/10']
  };
  var m=map[t]||map.rsshub;
  $('#sPathLabel').textContent=m[0];
  $('#sPath').placeholder=m[1];
}
async function submitSource(){
  var name=$('#sName').value.trim(), type=$('#sType').value, path=$('#sPath').value.trim();
  var err=$('#sErr');err.textContent='';
  if(!name){err.textContent='请填写名称';return;}
  if((type==='rss'&&!path)||(type==='rsshub'&&!path)){err.textContent='请填写有效的地址或路由';return;}
  var body={name:name,type:type,icon:name[0].toUpperCase()};
  if(type==='rss')body.url=path;
  else if(path)body.path=path;
  try{
    var r=await api('/api/sources',{method:'POST',body:JSON.stringify(body)});
    S.sources.push(r.source);save();renderNav();renderChannelPop();renderCfgSources();closeModal();
    toast('已添加：'+name);switchSource(r.source.id);
    return;
  }catch(e){err.textContent='添加失败：'+e.message;}
}

/* ---- resizers (inline width beats every CSS rule) ---- */
