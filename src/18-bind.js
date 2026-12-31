/* ===== 事件绑定与初始化 ===== */
function bind(){
  apInit();
  var autoTr=$('#cfgLibAutoTranslate');
  if(autoTr){
    autoTr.checked=libAutoTranslate();
    autoTr.onchange=function(){try{localStorage.setItem('rr_lib_autotranslate',autoTr.checked?'1':'0');}catch(e){}};
  }
  var aiChatBtn=$('#aiChatBtn');
  if(aiChatBtn){
    if(!HAS_HOST_RUNTIME){aiChatBtn.hidden=true;}
    else{
      aiChatBtn.onclick=function(){try{window.parent.postMessage({type:'pandora-rss-reader:toggle-chat'},window.location.origin);}catch(e){toast('无法打开 AI 对话');}};
      window.addEventListener('message',function(e){
        if(e.source!==window.parent||e.origin!==window.location.origin||!e.data||e.data.type!=='pandora-rss-reader:chat-state')return;
        aiChatBtn.textContent=e.data.open?'关闭对话':'AI 对话';
        aiChatBtn.classList.toggle('on',!!e.data.open);
        aiChatBtn.setAttribute('aria-pressed',String(!!e.data.open));
        aiChatBtn.title=e.data.error|| (e.data.open?'关闭当前 AI 对话':'打开当前 AI 对话；可让 AI 查询、总结和讨论 RSS 文章');
      });
    }
  }
  $$('#sidebar .side-item[data-feed]').forEach(function(el){el.onclick=function(){
    var feed=el.dataset.feed;
    if(feed===S.feed&&(feed!=='all'||S.allSources))return;
    S.allSources=feed==='all';S.keepRead={};
    /* 从文献阅读视图切到订阅视图：收起阅读区。文献树常驻侧边栏，所以这里不需要再恢复
       上一个视图——紧接着就会加载目标视图。 */
    if(S.feed==='library')closeLibraryDoc(false);
    S.feed=feed;S.idx=0;S.recoCache=null;S.recoCacheFor=null;
    renderNav();
    setChannelName(feed==='all'?'全部订阅':(feed==='starred'?'全部订阅 · 收藏':feed==='unread'?'全部订阅 · 未读':feed==='recommended'?'为你推荐':'全部订阅'));
    setHealth(true,'正在加载'+(feed==='starred'?'收藏':feed==='unread'?'未读':feed==='recommended'?'推荐':'当前源')+'…');
    var box=$('#list');if(box)box.innerHTML='<div class="empty"><b>正在加载…</b>请稍候</div>';
    loadGlobalView(false);
  };});
  $$('.sort-seg button').forEach(function(b){b.onclick=function(){
    $$('.sort-seg button').forEach(function(x){x.classList.remove('active');});b.classList.add('active');
    S.sort=b.dataset.sort;S.idx=0;renderList();syncMarkAllReadLabel();renderReader();};});
  $('#search').oninput=function(e){S.query=e.target.value;S.idx=0;renderList();syncMarkAllReadLabel();renderReader();};
  /* Recent search history: show on focus, hide on blur, persist in localStorage. */
  (function(){
    var input=$('#search'),panel=$('#searchHistory');
    if(!input||!panel)return;
    function getHistory(){
      try{return JSON.parse(store.getItem('rr_search_history')||'[]');}catch(e){return [];}
    }
    function setHistory(list){
      try{store.setItem('rr_search_history',JSON.stringify(list.slice(0,10)));}catch(e){}
    }
    function renderHistory(){
      var list=getHistory();
      if(!list.length){panel.classList.remove('show');return;}
      panel.innerHTML=list.map(function(q){
        return '<div class="sh-item" data-q="'+esc(q)+'"><span class="sh-icon">↺</span><span>'+esc(q)+'</span></div>';
      }).join('')+'<div class="sh-clear" id="shClear">清除搜索历史</div>';
      panel.classList.add('show');
      $$('#searchHistory .sh-item').forEach(function(el){
        el.onclick=function(){
          input.value=el.dataset.q;
          S.query=el.dataset.q;S.idx=0;
          renderList();syncMarkAllReadLabel();renderReader();
          panel.classList.remove('show');
          input.focus();
        };
      });
      var clear=$('#shClear');
      if(clear)clear.onclick=function(){setHistory([]);panel.classList.remove('show');};
    }
    input.onfocus=renderHistory;
    input.onblur=function(){setTimeout(function(){panel.classList.remove('show');},150);};
    input.onkeydown=function(e){
      if(e.key==='Enter'){
        var q=input.value.trim();
        if(q){
          var list=getHistory().filter(function(x){return x!==q;});
          list.unshift(q);
          setHistory(list);
        }
        panel.classList.remove('show');
      }
    };
    panel.onclick=function(e){e.stopPropagation();};
  })();
  $('#refreshBtn').onclick=function(){if(S.libraryDocId){toast('正在阅读文献，返回订阅列表后再刷新');return;}if(S.feed==='all')loadFeed(true);else loadGlobalView(true);};
  $('#markAllReadBtn').onclick=function(){if(visible().some(function(it){var k=keyOf(it);return k&&!S.read.has(k);}))markAllVisibleRead();};
  $('#backToListBtn').onclick=function(){S.mobileReading=false;$('#app .body').classList.remove('reading');};
  $('#sideAdd').onclick=openModal;
  if($('#sideNewFolder'))$('#sideNewFolder').onclick=function(e){e.stopPropagation();createFolder();};
  if($('#sideNewFolder'))$('#sideNewFolder').onkeydown=function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();createFolder();}};
  $('#settingsBtn').onclick=function(){openSettings('sources');};
  $('#settingBtn').onclick=function(e){e.stopPropagation();toggleFontPopover();};
  $('#fontClose').onclick=function(){toggleFontPopover(false);};
  $('#settingsClose').onclick=closeModal;
  $('#sCancel').onclick=closeModal;$('#sCancel2').onclick=closeModal;
  $('#sSubmit').onclick=submitSource;
  if($('#cfgSave'))$('#cfgSave').onclick=saveCfg;
  if($('#cfgClearTranslationKey'))$('#cfgClearTranslationKey').onclick=clearTranslationKey;
  if($('#cfgClearSummaryKey'))$('#cfgClearSummaryKey').onclick=clearSummaryKey;
  if($('#cfgClearOcrKey'))$('#cfgClearOcrKey').onclick=clearOcrKey;
  if($('#cfgClearProxy'))$('#cfgClearProxy').onclick=clearUpstreamProxy;
  if($('#cfgTestProxy'))$('#cfgTestProxy').onclick=testUpstreamProxy;
  if($('#opmlExportBtn'))$('#opmlExportBtn').onclick=exportOpmlFile;
  if($('#opmlImportBtn'))$('#opmlImportBtn').onclick=importOpmlFile;
  if($('#opmlFileInput'))$('#opmlFileInput').onchange=function(e){handleOpmlFile(e.target.files&&e.target.files[0]);e.target.value='';};
  if($('#discoverBtn'))$('#discoverBtn').onclick=runDiscover;
  if($('#cmsCardsBtn'))$('#cmsCardsBtn').onclick=runCmsCards;
  if($('#discoverUrl'))$('#discoverUrl').onkeydown=function(e){if(e.key==='Enter')runDiscover();};
  $('#cfgTranslationProvider').onchange=syncTranslationProvider;
  if($('#cfgSummaryProtocol'))$('#cfgSummaryProtocol').onchange=syncSummaryProtocol;
  if($('#cfgOcrProtocol'))$('#cfgOcrProtocol').onchange=syncOcrProtocol;
  if($('#cfgOcrEngine'))$('#cfgOcrEngine').onchange=function(){
    syncOcrEngineUi();
    if($('#cfgOcrLangMsg'))$('#cfgOcrLangMsg').textContent='';
  };
  if($('#cfgOcrLang')){
    var langInput=$('#cfgOcrLang'),langMenu=$('#cfgOcrLangMenu');
    var showLangMenu=function(show){if(langMenu)langMenu.hidden=!show;};
    langInput.addEventListener('focus',function(){showLangMenu(true);});
    langInput.addEventListener('click',function(){showLangMenu(true);});
    langInput.addEventListener('change',function(){validateOcrLanguage();});
    langInput.addEventListener('blur',function(){setTimeout(function(){showLangMenu(false);},160);validateOcrLanguage();});
    if($('#cfgOcrLangArrow'))$('#cfgOcrLangArrow').addEventListener('mousedown',function(e){
      e.preventDefault();
      showLangMenu(langMenu&&langMenu.hidden);
      langInput.focus();
    });
    if(langMenu)langMenu.addEventListener('mousedown',function(e){e.preventDefault();});
    if(langMenu)langMenu.addEventListener('click',function(e){
      var btn=e.target.closest&&e.target.closest('button[data-lang]');
      if(!btn)return;
      langInput.value=btn.getAttribute('data-lang');
      showLangMenu(false);
      validateOcrLanguage();
    });
    document.addEventListener('mousedown',function(e){
      var combo=langInput.closest('.ocr-lang-combo');
      if(combo&&!combo.contains(e.target))showLangMenu(false);
    });
  }
  if($('#cfgOcrOverride'))$('#cfgOcrOverride').onchange=function(){
    var box=$('#cfgOcrOverrideBox');
    if(box)box.hidden=!this.checked;
  };
  $('#cfgTranslationSourceLanguage').onchange=function(){store.setItem('rr_translation_source',this.value);};
  $('#cfgTranslationTargetLanguage').onchange=function(){
    store.setItem('rr_translation_target',this.value);
    refreshTranslatedState();
    var current=S.tools&&S.tools.it;if(!current)return;
    getCurrentTranslationSource(current).then(function(source){if(source&&S.tools&&translationArticleKey(S.tools.it)===translationArticleKey(current))refreshTranslationVariants(current,source,this.value,translationActiveCacheKey);}.bind(this));
  }; 
  $$('.settings-tabs button').forEach(function(b){b.onclick=function(){switchTab(b.dataset.tab);};});
  $$('#themeSeg button').forEach(function(b){b.onclick=function(){
    S.theme=b.dataset.theme;applyTheme();save();
    $$('#themeSeg button').forEach(function(x){x.classList.toggle('active',x===b);});};});
  $('#sType').onchange=syncType;
  $('#settingsModal').onclick=function(e){if(e.target===$('#settingsModal'))closeModal();};
  $('#themeBtn').onclick=function(){S.theme=S.theme==='dark'?'light':'dark';applyTheme();save();};
  $('#focusBtn').onclick=toggleFocus;
  var ex=$('#exitFocusBtn');if(ex)ex.onclick=leaveFocus;
  /* Browser-level Esc exits fullscreen; keep our state in sync. */
  document.addEventListener('fullscreenchange',function(){if(!fsActive()&&S.focus){S.focus=false;applyFocus();}});
  document.addEventListener('webkitfullscreenchange',function(){if(!fsActive()&&S.focus){S.focus=false;applyFocus();}});
  var ob=$('#outlineBtn');if(ob)ob.onclick=function(){$('.outline').classList.toggle('show');setTimeout(fitTools,220);setTimeout(syncReaderScale,240);};
  /* AI 总结面板（独立服务端模式） */
  var sc=$('#summaryClose');if(sc)sc.onclick=closeSummaryPanel;
  var sr=$('#summaryRegenerate');if(sr)sr.onclick=function(){if(summaryState.articleKey)runStandaloneSummary();};
  var sk=$('#summaryCopy');if(sk)sk.onclick=function(){
    if(!summaryState.text){toast('还没有总结内容');return;}
    try{navigator.clipboard.writeText(summaryState.text).then(function(){toast('总结已复制');},function(){toast('复制失败，请手动选择');});}
    catch(e){toast('复制失败：'+e.message);}
  };
  /* Re-fit the toolbar whenever the reader width changes (zoom, window resize,
     or opening/closing the side outline panel). */
  if(typeof ResizeObserver!=='undefined'){
    try{var rd=$('#reader');if(rd)new ResizeObserver(fitTools).observe(rd);}catch(e){}
  }
  if(typeof window!=='undefined'&&window.addEventListener)window.addEventListener('resize',fitTools);
  setTimeout(fitTools,0);
  $('#fs').oninput=function(e){S.fs=+e.target.value;$('#fsv').textContent=S.fs;applyTypo();save();};
  if($('#lfs'))$('#lfs').oninput=function(e){S.lfs=+e.target.value;$('#lfsv').textContent=S.lfs;applyTypo();save();};
  $('#lh').oninput=function(e){S.lh=+e.target.value;$('#lhv').textContent=S.lh.toFixed(2);applyTypo();};
  $('#mw').oninput=function(e){S.mw=+e.target.value;$('#mwv').textContent=S.mw;applyTypo();save();if(typeof requestAnimationFrame!=='undefined')requestAnimationFrame(function(){fitTools();});};
  ['fs','lh','mw'].forEach(function(id){$('#'+id).addEventListener('change',function(){store.setItem('rr_'+id,String(S[id]));});});
  if(window.matchMedia){var colorScheme=window.matchMedia('(prefers-color-scheme: dark)');var onScheme=function(){if(S.theme==='auto')applyTheme();};if(colorScheme.addEventListener)colorScheme.addEventListener('change',onScheme);else if(colorScheme.addListener)colorScheme.addListener(onScheme);}
  document.addEventListener('click',function(e){
    /* The popover now lives outside the top bar, so both it and the button have
       to count as "inside" — otherwise clicking a slider would close the panel. */
    if(!e.target.closest('.font-control')&&!e.target.closest('#fontPopover'))toggleFontPopover(false);
  });
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'){if(S.focus)leaveFocus();toggleFontPopover(false);closeModal();$('.outline').classList.remove('show');return;}
    var tag=e.target&&e.target.tagName;
    if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||(e.target&&e.target.isContentEditable))return;
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    var a=visible();
    if((e.key==='j'||e.key==='ArrowDown')&&S.idx<a.length-1){
      e.preventDefault();S.idx++;markRead();renderList();syncMarkAllReadLabel();renderReader();$('#reader').scrollTop=0;
    }else if((e.key==='k'||e.key==='ArrowUp')&&S.idx>0){
      e.preventDefault();S.idx--;markRead();renderList();syncMarkAllReadLabel();renderReader();$('#reader').scrollTop=0;
    }
  });
}
async function boot(){
  updateTodayDate();
  try{var ub=$('#updated');if(ub)ub.title='Pandora RSS Reader build '+RR_BUILD;}catch(e){}
  applyTheme();applyTypo();
  var savedProvider=store.getItem('rr_translation_provider');
  if(['openai','baidu','deepl','google'].indexOf(savedProvider)>=0){
    /* Optimistic value only; loadCfg() overwrites it with the backend truth before first translate. */
    if($('#toolTranslateProvider'))$('#toolTranslateProvider').value=savedProvider;
    if($('#cfgTranslationProvider'))$('#cfgTranslationProvider').value=savedProvider;
    syncTranslationProvider();
  }
  var savedSource=store.getItem('rr_translation_source'),savedTarget=store.getItem('rr_translation_target');
  if(savedSource&&$('#cfgTranslationSourceLanguage'))$('#cfgTranslationSourceLanguage').value=savedSource;
  if(savedTarget&&$('#cfgTranslationTargetLanguage'))$('#cfgTranslationTargetLanguage').value=savedTarget;
  if(savedSource&&$('#toolTranslateSourceLang'))$('#toolTranslateSourceLang').value=savedSource;
  if(savedTarget&&$('#toolTranslateTargetLang'))$('#toolTranslateTargetLang').value=savedTarget;
  $('#fs').value=S.fs;$('#fsv').textContent=S.fs;
  if($('#lfs')){$('#lfs').value=S.lfs;$('#lfsv').textContent=S.lfs;}
  $('#lh').value=S.lh;$('#lhv').textContent=S.lh.toFixed(2);
  $('#mw').value=S.mw;$('#mwv').textContent=S.mw;
  bind();
  bindLibrary();
  bindTranslationScrollSync();
  makeResizer('sideResizer','sidebar',{min:224,max:2400,varName:'--side-w',key:'rr_side_w',onResize:function(){syncSearchLead();}});
  makeResizer('resizer','listcol',{min:220,max:2400,varName:'--list-w',key:'rr_list_w'});
  makeResizer('libMarksResizer','libMarksPanel',{min:180,max:520,varName:'--marks-w',key:'rr_marks_w',invert:true});
  makeResizer('outlineResizer','outline',{min:170,max:2400,varName:'--outline-w',key:'rr_outline_w',invert:true});
  makeResizer('translationResizer','translationPanel',{min:220,max:2400,varName:'--translation-w',key:'rr_translation_w',invert:true});
  /* Align the top-bar search field with the sidebar's right edge, and keep it aligned
     while the window is resized or the column widths change. */
  syncSearchLead();
  if(typeof ResizeObserver!=='undefined'){
    try{var sb=$('#sidebar');if(sb)new ResizeObserver(syncSearchLead).observe(sb);}catch(e){}
    /* The reader column changes width when the DSH conversation pane opens, when
       the translation pane opens, and when the outline panel is toggled: the
       shared scale factor follows it. */
    try{var rd=$('#reader');if(rd)new ResizeObserver(syncReaderScale).observe(rd);}catch(e){}
  }
  if(typeof window!=='undefined'&&window.addEventListener){
    window.addEventListener('resize',syncSearchLead);
    window.addEventListener('resize',syncReaderScale);
  }
  syncReaderScale();
  try{
    /* 文献库先独立加载：它不依赖订阅源配置，也不能被后面的订阅源抓取拖住。
       以前它排在 await loadFeed() 之后——订阅源抓取慢或失败时，文献树就一直空着，
       要刷新面板才出现（主人报「新打开时导入过的 PDF 不见了」）。 */
    loadLibrary(false).catch(function(){});
    await loadCfg();
    await initFeedCache();
    await loadState();await refreshTranslatedState();var src=curSrc();setChannelName(src?src.name:'订阅源');
    S.openFresh=true;   /* 每次打开面板都绕过缓存，直接抓最新 */
    await loadFeed(false);
    /* 再同步一次文献库（失败不影响 RSS 主视图），确保与后端一致。 */
    loadLibrary(false).catch(function(){});
    if(HAS_HOST_RUNTIME&&!S.sharedPoll)S.sharedPoll=setInterval(function(){if(document.visibilityState==='visible')refreshSharedReadingState();},15000);
  }
  catch(e){
    S.offline=true;S.items=[];S.itemSource='';S.warning=e.message;
    setHealth(false,'后端不可用 · 请检查服务');renderAll();
    toast('后端未连接：' + e.message);
  }
}
/* Register Service Worker for PWA offline support.
   Use runtime.base prefix so it works in both standalone mode (base='') and DSH plugin mode
   (base='/api/pandora-rss-reader'). */
if('serviceWorker' in navigator){
  var swBase=(window.__RSS_READER__&&window.__RSS_READER__.base)||'';
  window.addEventListener('load',function(){
    navigator.serviceWorker.register(swBase+'/sw.js',{scope:swBase+'/'}).then(function(reg){
      console.log('[PWA] Service Worker registered:',reg.scope);
    }).catch(function(err){console.warn('[PWA] SW registration failed:',err);});
  });
}
/* The IIFE opened in 00-entry.js is closed by the LAST module (src/99-tail.js), which also starts
   boot(). Nothing after this file may sit outside the IIFE: a module appended past the closing
   `})();` loses `$`, `S`, `api`, `esc` and every other shared binding, and the first call into it
   throws a ReferenceError that kills boot() — the panel then sits on "正在加载…" forever. */
