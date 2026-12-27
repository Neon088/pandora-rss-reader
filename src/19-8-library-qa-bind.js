/* ---------- AI 问答 ---------- */
function libShowTab(name){
  var panel=$('#libMarksPanel');if(!panel)return;
  var qa=name==='qa',all=name==='all';
  panel.classList.toggle('qa',qa);
  panel.classList.toggle('all',all);
  $('#libHighlightList').hidden=qa||all;
  $('#libQaPane').hidden=!qa;
  var allPane=$('#libAllPane');if(allPane)allPane.hidden=!all;
  $$('#libMarksPanel .lib-tab').forEach(function(b){
    var on=b.getAttribute('data-lib-tab')===name;
    b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));
  });
  if(qa){var box=$('#libQaHistory');if(box)box.scrollTop=box.scrollHeight;}
  if(all&&typeof window.loadLibNotesCenter==='function')window.loadLibNotesCenter();
}
function openLibQa(){
  libShowTab('qa');
  $('#libQaErr').textContent='';
  var panel=$('#libMarksPanel');
  /* 窄屏时划线栏排在正文下方，滚过去。 */
  if(panel&&window.innerWidth<=600)panel.scrollIntoView({block:'nearest'});
  var input=$('#libQaInput');if(input)input.focus({preventScroll:true});
}
function renderLibQaHistory(){
  var box=$('#libQaHistory');if(!box)return;
  var count=$('#libQaCount');if(count)count.textContent=String(S.libraryQaHistory.length);
  if(!S.libraryQaHistory.length){
    box.innerHTML='<div class="lib-empty" style="padding:14px 0">还没有提问。可以问当前文献，或勾选「跨整个文献库提问」。</div>';
    return;
  }
  box.innerHTML=S.libraryQaHistory.map(function(turn){
    var sources=Array.isArray(turn.sources)?turn.sources:[];
    var srcHtml=sources.length?'<div class="lib-qa-src">'+sources.map(function(s,i){
      /* 单篇问答的出处是段落编号（b3 / p3-b2），全库问答才是 [S1] 这种序号。 */
      var isBlock=/^((?:p\d+-)?b\d+)$/.test(s.blockId||'');
      var label=isBlock?('['+s.blockId+']'):('[S'+(i+1)+']');
      return '<a data-lib-jump="'+esc(s.docId||'')+'|'+esc(s.blockId||'')+'">'+esc(label)+' '+esc((s.title||'').slice(0,18))+(s.blockId?' · '+esc(s.blockId):'')+'</a>';    }).join('')+'</div>':'';
    return '<div class="lib-qa-msg"><div class="lib-qa-q">问：'+esc(turn.question)+
      (turn.id?'<button type="button" class="lib-highlight-delete" data-qa-del="'+esc(turn.id)+'" title="删除这条提问">×</button>':'')+'</div>'+
      '<div class="lib-qa-a">'+(turn.pending?'思考中…':libRenderAnswer(turn.answer,sources))+'</div>'+srcHtml+'</div>';
  }).join('');
  box.scrollTop=box.scrollHeight;
}
/* 回答里的 [S1] / [b3] 标记变成可点击的跳转链接。
   单篇问答的 [b3] 指向当前文献的 b3 段落；全库问答的 [S1] 指向该轮的出处列表。 */
function libRenderAnswer(text,sources){
  var html=esc(String(text||'')).replace(/\n/g,'<br>');
  html=html.replace(/\[S(\d+)\]/g,function(m,n){
    var s=(sources||[])[Number(n)-1];
    if(!s||!s.docId||!s.blockId)return m;
    var jump=esc(s.docId)+'|'+esc(s.blockId);
    return '<span class="lib-cite" data-lib-jump="'+jump+'">'+m+'</span>';
  });
  html=html.replace(/\[((?:p\d+-)?b\d+)\]/g,function(m,id){
    var source=(sources||[]).find(function(s){return s.blockId===id&&s.docId===S.libraryDocId;});
    if(!source)return m;
    var docId=source.docId;
    var jump=docId?(esc(docId)+'|'+esc(id)):'';
    return '<span class="lib-cite" data-lib-jump="'+jump+'">'+m+'</span>';
  });
  return html;
}
async function sendLibQa(){
  var input=$('#libQaInput');
  var question=String((input&&input.value)||'').trim();
  if(!question||($('#libQaSend')&&$('#libQaSend').disabled))return;
  var err=$('#libQaErr');if(err)err.textContent='';
  var inLibrary=$('#libQaLibrary')&&$('#libQaLibrary').checked;
  var send=$('#libQaSend');
  if(send){send.disabled=true;send.textContent='思考中…';}
  var docId=S.libraryDocId,turns=S.libraryQaHistory;
  var scope=inLibrary?'*':docId;
  var history=[];
  turns.filter(function(t){return t.answer&&t.scope===scope;}).slice(-6).forEach(function(t){history.push({role:'user',content:t.question},{role:'assistant',content:t.answer});});
  var turn={question:question,answer:'',sources:[],pending:true,scope:scope};
  turns.push(turn);
  if(input)input.value='';
  renderLibQaHistory();
  try{
    var body=inLibrary?{question:question,history:history}:{docId:docId,question:question,history:history};
    var r=await api(inLibrary?'/api/library/ask':'/api/library/chat-doc',{method:'POST',body:JSON.stringify(body),timeout:120000});
    turn.answer=String(r.text||'');
    turn.sources=Array.isArray(r.sources)?r.sources:[];
    turn.pending=false;
    if(S.libraryDocId===docId)renderLibQaHistory();
    try{
      var saved=await api('/api/library/qa',{method:'POST',body:JSON.stringify({docId:docId,turn:turn})});
      turn.id=saved.turn.id;
      if(S.libraryDocId===docId)renderLibQaHistory();
    }catch(e){toast('回答已生成，但没能保存：'+e.message);}
  }catch(e){
    var at=turns.indexOf(turn);if(at>=0)turns.splice(at,1);
    if(S.libraryDocId===docId){
      renderLibQaHistory();
      if(input&&!input.value)input.value=question;
      if(err)err.textContent=e.message;
    }
    toast('AI 问答失败：'+e.message);
  }finally{
    if(send){send.disabled=false;send.textContent='提问';}
  }
}
async function removeLibQa(qaId){
  var docId=S.libraryDocId;
  if(!await libConfirm('删除这条提问和回答？'))return;
  try{
    await api('/api/library/qa',{method:'POST',body:JSON.stringify({docId:docId,remove:qaId})});
    if(S.libraryDocId!==docId)return;
    S.libraryQaHistory=S.libraryQaHistory.filter(function(t){return t.id!==qaId;});
    renderLibQaHistory();
  }catch(e){toast('删除失败：'+e.message);}
}
/* 从问答出处跳到文献里的对应段落。 */
async function libJumpTo(docId,blockId){
  function jump(){
    if(!S.libraryDoc||S.libraryDoc.id!==docId)return;
    if(libViewMode(S.libraryDoc)==='pages'){S.libViewMode='text';renderLibraryReader();}
    var el=$('#libBlocks [data-block="'+blockId+'"]');
    if(!el)return;
    if(typeof libFindReveal==='function')libFindReveal((function(){var r=document.createRange();r.selectNodeContents(el);return r;})());
    else el.scrollIntoView({behavior:'smooth',block:'center'});
    el.classList.add('hl-active');
    setTimeout(function(){el.classList.remove('hl-active');},2200);
  }
  if(S.libraryDoc&&S.libraryDoc.id===docId){jump();return;}
  await openLibraryDoc(docId);
  if(S.libraryDocId!==docId)return;
  jump();
}

/* ---------- 译文栏跟随正文滚动（左右同步滚动） ----------
   正文列（.reader）滚动时，按比例把译文栏（#translationContent）滚到对应位置。
   两边内容长度不同，单纯按比例会在段落到段落的错位上漂；所以再加一层段落锚定：
   记录正文当前可见的顶层段落，按比例映射到译文的对应段落，再对齐到它的顶部。
   两个开关都存在 localStorage（rr_translation_scroll_sync），默认开启。 */
var libScrollSyncState={bound:false,rafId:0,suppress:false};
function translationScrollSyncEnabled(){
  var box=$('#translationScrollSync');
  if(box&&typeof box.checked==='boolean')return box.checked;
  try{return store.getItem('rr_translation_scroll_sync')!=='0';}catch(e){return true;}
}
function bindTranslationScrollSync(){
  if(libScrollSyncState.bound)return;
  libScrollSyncState.bound=true;
  var box=$('#translationScrollSync');
  if(box){
    try{var saved=store.getItem('rr_translation_scroll_sync');if(saved!==null)box.checked=saved!=='0';}catch(e){}
    box.onchange=function(){
      try{store.setItem('rr_translation_scroll_sync',box.checked?'1':'0');}catch(e){}
      toast(box.checked?'译文栏已跟随正文滚动':'译文栏已取消跟随滚动');
    };
  }
  var reader=$('#reader'),content=$('#translationContent');
  if(!reader||!content)return;
  function sync(){
    libScrollSyncState.rafId=0;
    if(libScrollSyncState.suppress)return;
    if(!translationScrollSyncEnabled())return;
    var panel=$('#translationPanel');
    if(!panel||panel.hidden)return;
    var readerMax=reader.scrollHeight-reader.clientHeight;
    var contentMax=content.scrollHeight-content.clientHeight;
    if(readerMax<=0||contentMax<=0)return;
    /* 段落锚定：正文按滚动比例找到当前段，译文找到对应段并对齐。 */
    var ratio=reader.scrollTop/readerMax;
    var srcBlocks=reader.querySelectorAll('.article-body > *, .reader-inner > *');
    var tgtBlocks=content.querySelectorAll(':scope > *');
    if(srcBlocks.length&&tgtBlocks.length){
      var srcIndex=Math.min(srcBlocks.length-1,Math.floor(ratio*srcBlocks.length));
      var tgtIndex=Math.min(tgtBlocks.length-1,Math.round(ratio*(tgtBlocks.length-1)));
      var target=tgtBlocks[tgtIndex];
      if(target){
        var top=target.offsetTop;
        /* 让目标段落出现在译文栏顶部稍上方，和正文的可视位置对应。 */
        var desired=Math.max(0,Math.min(contentMax,top-content.clientHeight*0.15));
        if(Math.abs(content.scrollTop-desired)>2){
          libScrollSyncState.suppress=true;
          content.scrollTop=desired;
          requestAnimationFrame(function(){libScrollSyncState.suppress=false;});
        }
        return;
      }
    }
    var desiredRatio=Math.max(0,Math.min(contentMax,contentMax*ratio));
    if(Math.abs(content.scrollTop-desiredRatio)>2){
      libScrollSyncState.suppress=true;
      content.scrollTop=desiredRatio;
      requestAnimationFrame(function(){libScrollSyncState.suppress=false;});
    }
  }
  reader.addEventListener('scroll',function(){
    if(libScrollSyncState.rafId)return;
    libScrollSyncState.rafId=requestAnimationFrame(sync);
  },{passive:true});
  /* 译文栏自己滚动时不要反向带动正文（避免来回拉锯）。 */
  content.addEventListener('scroll',function(){},{passive:true});
}

/* ---------- 事件绑定 ---------- */
var libFindState={query:'',ranges:[],index:-1,docId:''};
function libFindOffsets(text,query,limit){
  if(!query)return [];
  var escaped=String(query).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  var re=new RegExp(escaped,'giu'),out=[],match;
  while(out.length<limit&&(match=re.exec(text)))out.push([match.index,match.index+match[0].length]);
  return out;
}
function libFindPaint(){
  var bar=$('#libFindBar'),count=$('#libFindCount');
  if(!bar||bar.hidden)return;
  var state=libFindState,previous=state.index;
  state.ranges=[];
  if(state.query&&S.libraryDocId){
    var fields=document.querySelectorAll('#libBlocks [data-role="src"], #libBlocks [data-role="zh"]');
    for(var field of fields){
      var walker=document.createTreeWalker(field,NodeFilter.SHOW_TEXT,null),nodes=[],text='',node;
      while((node=walker.nextNode())){
        if(node.parentElement&&node.parentElement.closest('.page-tag'))continue;
        nodes.push({node:node,start:text.length});text+=node.data;
      }
      var offsets=libFindOffsets(text,state.query,5000-state.ranges.length);
      offsets.forEach(function(pair){
        var start=null,end=null;
        for(var rec of nodes){
          if(!start&&pair[0]>=rec.start&&pair[0]<rec.start+rec.node.length)start=[rec.node,pair[0]-rec.start];
          if(pair[1]>rec.start&&pair[1]<=rec.start+rec.node.length){end=[rec.node,pair[1]-rec.start];break;}
        }
        if(start&&end){var range=document.createRange();range.setStart(...start);range.setEnd(...end);state.ranges.push(range);}
      });
      if(state.ranges.length>=5000)break;
    }
  }
  state.index=state.ranges.length?Math.min(Math.max(previous,0),state.ranges.length-1):-1;
  if(window.CSS&&CSS.highlights&&window.Highlight){
    CSS.highlights.set('lib-find-match',new Highlight(...state.ranges));
    if(state.index>=0)CSS.highlights.set('lib-find-current',new Highlight(state.ranges[state.index]));
    else CSS.highlights.delete('lib-find-current');
  }
  document.querySelectorAll('#libBlocks .lib-find-fallback').forEach(function(el){el.classList.remove('lib-find-fallback');});
  if(state.index>=0&&!(window.CSS&&CSS.highlights&&window.Highlight)){
    var parent=state.ranges[state.index].startContainer.parentElement;
    if(parent)parent.classList.add('lib-find-fallback');
  }
  if(count)count.textContent=state.index<0?'0 个匹配':(state.index+1)+' / '+state.ranges.length+(state.ranges.length===5000?'+':'');
}
function libFindMove(delta){
  var s=libFindState;if(!s.ranges.length)return;
  s.index=(s.index+delta+s.ranges.length)%s.ranges.length;
  libFindPaint();
  libFindReveal(s.ranges[s.index]);
}
function libFindReveal(range){
  if(!range)return;
  var sc=libScroller(),rect=range.getBoundingClientRect();
  if(sc&&rect.height){
    var viewport=sc.getBoundingClientRect();
    sc.scrollBy({top:rect.top-viewport.top-(sc.clientHeight-rect.height)/2,behavior:'smooth'});
  }else if(range.startContainer.parentElement){
    range.startContainer.parentElement.scrollIntoView({block:'center',behavior:'smooth'});
  }
}
function bindLibFind(){
  var btn=$('#libFindBtn'),bar=$('#libFindBar'),input=$('#libFindInput');
  if(!btn||!bar||!input)return;
  function close(){
    bar.hidden=true;btn.setAttribute('aria-expanded','false');input.value='';
    libFindState={query:'',ranges:[],index:-1,docId:''};
    if(window.CSS&&CSS.highlights){CSS.highlights.delete('lib-find-match');CSS.highlights.delete('lib-find-current');}
    document.querySelectorAll('#libBlocks .lib-find-fallback').forEach(function(el){el.classList.remove('lib-find-fallback');});
  }
  btn.onclick=function(){
    if(!bar.hidden){close();return;}
    if(!S.libraryDoc)return;
    bar.hidden=false;btn.setAttribute('aria-expanded','true');
    if(libViewMode(S.libraryDoc)==='pages'){S.libViewMode='text';renderLibraryReader();}
    input.focus();libFindPaint();
  };
  input.oninput=function(){
    libFindState.query=input.value.trim();libFindState.index=-1;libFindPaint();
    libFindReveal(libFindState.ranges[0]);
  };
  input.onkeydown=function(e){
    if(e.key==='Escape'){e.preventDefault();close();btn.focus();}
    if(e.key==='Enter'){e.preventDefault();libFindMove(e.shiftKey?-1:1);}
  };
  $('#libFindPrev').onclick=function(){libFindMove(-1);};
  $('#libFindNext').onclick=function(){libFindMove(1);};
  $('#libFindClose').onclick=close;
}
function bindLibNotesCenter(){
  var btn=$('#libNotesCenterBtn'),query=$('#libNotesCenterQuery');
  var select=$('#libNotesCenterDoc'),list=$('#libNotesCenterList'),count=$('#libNotesCenterCount');
  if(!query||!select||!list)return;
  var items=[];
  window.loadLibNotesCenter=loadLibNotesCenter;
  function render(){
    var q=query.value.trim().toLocaleLowerCase(),id=select.value;
    var matches=items.filter(function(item){
      return (!id||item.docId===id)&&(!q||[item.title,item.body,item.quote,item.excerpt,item.note].join(' ').toLocaleLowerCase().includes(q));
    });
    if(count)count.textContent=String(items.length);
    list.innerHTML=matches.length?matches.map(function(item){
      return '<button type="button" class="lib-center-item" data-center-doc="'+esc(item.docId)+'" data-center-block="'+esc(item.blockId||'')+'" data-center-id="'+esc(item.id)+'">'+
        '<small>'+esc(item.title||'未命名')+' · '+(item.kind==='note'?'笔记':'划线')+(item.page?' · 第 '+item.page+' 页':'')+'</small>'+
        esc([item.quote||item.excerpt,item.body||item.note].filter(Boolean).join(' · '))+'</button>';
    }).join(''):'<div class="lib-marks-empty">没有匹配的笔记或划线</div>';
  }
  var loading=null;
  async function loadLibNotesCenter(){
    if(loading)return loading;
    query.value='';select.value='';list.textContent='加载中…';
    loading=(async function(){
    try{
      var r=await api('/api/library/annotations');
      items=Array.isArray(r.items)?r.items:[];
      var docs=new Map(items.map(function(item){return [item.docId,item.title];}));
      select.innerHTML='<option value="">全部文献</option>'+Array.from(docs).map(function(pair){
        return '<option value="'+esc(pair[0])+'">'+esc(pair[1]||'未命名')+'</option>';
      }).join('');
      render();query.focus();
    }catch(e){list.textContent='加载失败：'+e.message;}
    finally{loading=null;}
    })();
    return loading;
  }
  if(btn)btn.onclick=function(){
    document.body.classList.remove('lib-marks-closed');
    var tg=$('#libMarksToggle');if(tg)tg.setAttribute('aria-expanded','true');
    try{localStorage.setItem('rr_lib_marks_closed','0');}catch(e){}
    libShowTab('all');
    loadLibNotesCenter();
  };
  query.oninput=render;select.onchange=render;
  list.onclick=async function(e){
    var item=e.target.closest('[data-center-doc]');if(!item)return;
    var annotation=items.find(function(x){return x.id===item.getAttribute('data-center-id');});
    await libJumpTo(item.getAttribute('data-center-doc'),item.getAttribute('data-center-block'));
    if(annotation&&annotation.role==='translation'&&S.libraryDocId===annotation.docId){
      var restored=await restoreLibTranslationItem(annotation);
      if(!restored){toast('这条译文标注对应的译本已不存在，请重新翻译后再定位');return;}
      renderLibMarks();
      var mark=Array.from(document.querySelectorAll('#libBlocks mark.lib-hl')).find(function(el){return el.getAttribute('data-hl')===annotation.id;});
      if(mark)libFindReveal((function(){var r=document.createRange();r.selectNodeContents(mark);return r;})());
    }
  };
}
function bindLibBackup(){
  var exp=$('#libBackupExport'),file=$('#libBackupFile'),restore=$('#libBackupRestore'),info=$('#libBackupInfo');
  if(!exp||!file||!restore||!info)return;
  var selected=null;
  /* 备份是二进制流，不能走只收发 JSON 的 api()。 */
  async function backupRequest(path,options){
    var runtime=window.__RSS_READER__||{},headers={};
    if(runtime.token)headers['x-pandora-rss-reader-token']=runtime.token;
    var r=await fetch((runtime.base||'')+path,Object.assign({headers:headers},options||{}));
    if(!r.ok){var j=await r.json().catch(function(){return {};});throw new Error(j.error||('HTTP '+r.status));}
    return r;
  }
  exp.onclick=async function(){
    exp.disabled=true;info.textContent='正在准备备份…';
    try{
      var url=URL.createObjectURL(await (await backupRequest('/api/backup/export')).blob());
      var a=document.createElement('a');a.href=url;a.download='pandora-backup-'+new Date().toISOString().slice(0,10)+'.pandora-backup';a.click();
      setTimeout(function(){URL.revokeObjectURL(url);},60000);
      info.textContent='备份下载已触发，请检查下载位置。';
    }catch(e){info.textContent='备份失败：'+e.message;}
    finally{exp.disabled=false;}
  };
  file.onchange=async function(){
    selected=null;restore.disabled=true;
    if(!file.files[0])return;
    info.textContent='正在检查备份…';
    try{
      var r=await (await backupRequest('/api/backup/inspect',{method:'POST',body:file.files[0]})).json();
      selected=file.files[0];restore.disabled=false;
      info.textContent='备份时间 '+(r.info.createdAt||'未知')+' · '+r.info.files+' 个文件 · '+Math.round(r.info.bytes/1024)+' KB';
    }catch(e){info.textContent='备份检查失败：'+e.message;}
  };
  restore.onclick=async function(){
    if(!selected||!await libConfirm('恢复将在重启后替换当前数据。现有数据会另存副本。继续？','准备恢复'))return;
    restore.disabled=true;
    try{
      await backupRequest('/api/backup/stage',{method:'POST',body:selected});
      info.textContent='恢复已准备完成。请关闭并重启 Pandora，使恢复生效。';
      selected=null;file.disabled=true;
    }catch(e){info.textContent='恢复准备失败：'+e.message;restore.disabled=false;}
  };
}
function bindLibrary(){
  bindLibFind();
  bindLibNotesCenter();
  bindLibBackup();
  var readingStatus=$('#libReadingStatus');
  if(readingStatus)readingStatus.onchange=function(){
    if(S.libraryDocId)updateLibReadingStatus(S.libraryDocId,readingStatus.value,false);
  };
  var libAdd=$('#libAdd');if(libAdd)libAdd.onclick=openLibImport;
  var importGo=$('#libImportGo');if(importGo)importGo.onclick=submitLibImport;
  var importCancel=$('#libImportCancel');if(importCancel)importCancel.onclick=closeLibImport;
  var fileInput=$('#libImportFile');if(fileInput)fileInput.onchange=syncLibImportKindHint;
  var folderSel=$('#libImportFolder');
  /* 「＋ 新建分组…」不用浏览器 prompt（DSH 面板的沙箱会直接拦掉，表现为点了没反应）：
     改为在弹窗里就地显示一个输入框，回车或点「创建」都行。 */
  var newBox=$('#libImportNewFolderBox'),newInput=$('#libImportNewFolder'),newGo=$('#libImportNewFolderGo');
  async function createFolderFromImport(){
    var name=String((newInput&&newInput.value)||'').trim();
    if(!name){toast('请输入分组名称');if(newInput)newInput.focus();return;}
    if(newGo)newGo.disabled=true;
    try{
      var r=await api('/api/library/folders',{method:'POST',body:JSON.stringify({name:name})});
      S.libraryFolders.push(r.folder);
      setFolderOpen(r.folder.id,true);
      renderLibraryList();
      syncLibImportFolderOptions();
      if(newBox)newBox.hidden=true;
      if(newInput)newInput.value='';
      if(folderSel)folderSel.value=r.folder.id;
      toast('已新建分组「'+r.folder.name+'」');
    }catch(e){
      toast('新建分组失败：'+e.message);
    }finally{
      if(newGo)newGo.disabled=false;
    }
  }
  if(folderSel)folderSel.onchange=function(){
    var creating=folderSel.value==='__new__';
    if(newBox)newBox.hidden=!creating;
    if(creating&&newInput){newInput.value='';setTimeout(function(){newInput.focus();},0);}
  };
  if(newGo)newGo.onclick=createFolderFromImport;
  if(newInput)newInput.onkeydown=function(e){
    if(e.key==='Enter'){e.preventDefault();createFolderFromImport();}
    else if(e.key==='Escape'){e.preventDefault();if(newBox)newBox.hidden=true;if(folderSel)folderSel.value='';}
  };
  var qaSend=$('#libQaSend');if(qaSend)qaSend.onclick=sendLibQa;
  $$('#libMarksPanel .lib-tab').forEach(function(b){b.onclick=function(){libShowTab(b.getAttribute('data-lib-tab'));};});
  var qaInput=$('#libQaInput');
  if(qaInput)qaInput.onkeydown=function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendLibQa();}};
  var lr=$('#libReader');
  if(lr)lr.addEventListener('scroll',libQueueSavePosition,true);
  var backBtn=$('#libBackBtn');if(backBtn)backBtn.onclick=closeLibraryDoc;
  var translateAll=$('#libTranslateAll');if(translateAll)translateAll.onclick=function(){translateLibraryDoc(true);};
  var exportBtn=$('#libExportBtn');if(exportBtn)exportBtn.onclick=exportLibNotes;
  var tocBox=$('#list');
  if(tocBox&&!tocBox._libTocBound){
    tocBox._libTocBound=true;
    tocBox.addEventListener('click',function(e){
      var item=e.target.closest&&e.target.closest('[data-lib-toc]');
      if(!item)return;
      var id=item.getAttribute('data-lib-toc');
      var target=$('#libBlocks [data-block="'+id.replace(/["\\]/g,'\\$&')+'"]');
      if(target)target.scrollIntoView({behavior:'smooth',block:'start'});
    });
  }
  var marksToggle=$('#libMarksToggle');
  function syncMarksToggle(){
    var closed=document.body.classList.contains('lib-marks-closed');
    if(marksToggle)marksToggle.setAttribute('aria-expanded',String(!closed));
  }
  if(marksToggle)marksToggle.onclick=function(){
    document.body.classList.toggle('lib-marks-closed');
    syncMarksToggle();
    try{localStorage.setItem('rr_lib_marks_closed',document.body.classList.contains('lib-marks-closed')?'1':'0');}catch(e){}
    setTimeout(function(){if(S.libraryDocId)libUpdateReadingPosition();},50);
  };
  try{if(localStorage.getItem('rr_lib_marks_closed')==='1')document.body.classList.add('lib-marks-closed');}catch(e){}
  syncMarksToggle();
  var vm=$('#libViewMode');
  if(vm)vm.onclick=function(){
    S.libViewMode=(libViewMode(S.libraryDoc)==='pages')?'text':'pages';
    if(S.libViewMode==='pages'){libMarkerOn=true;libMarkerErase=false;}
    renderLibraryReader();
  };
  bindLibMarkerEvents();
  bindLibPageNavEvents();
  bindLibHlNoteTip();
  /* 「新建分组」按钮：鼠标点或键盘 Enter / 空格都可以。 */
  var newFolder=$('#libNewFolder');
  if(newFolder){
    newFolder.onclick=function(e){e.stopPropagation();createLibFolder();};
    newFolder.onkeydown=function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();createLibFolder();}};
  }

  /* 文献行的点击、拖拽统一委托在侧边栏文献树 #libraryNav 上（见 bindLibNavEvents）。 */

  /* 选词浮动条。 */
  var libSelectionTimer=0;
  document.addEventListener('selectionchange',function(){
    if(!S.libraryDocId)return;
    if(bar&&bar.querySelector('.lib-note-editor'))return;
    clearTimeout(libSelectionTimer);
    libSelectionTimer=setTimeout(libOnSelection,180);
  });
  var bar=$('#libSelectBar');
  if(bar){
    bar.addEventListener('mousedown',function(e){
      if(e.target.closest&&e.target.closest('button'))e.preventDefault();
    });
    bar.addEventListener('click',function(e){
      var sw=e.target.closest&&e.target.closest('.swatch');
      if(sw){saveLibHighlight(sw.getAttribute('data-color'),'');return;}
      if(e.target.id==='libSelectNote'){
        openLibNoteEditor();
        return;
      }
      if(e.target.id==='libSelectAsk'){
        var sel=libSelection;
        if(!sel)return;
        openLibQa();
        var input=$('#libQaInput');
        if(input)input.value='解释这段原文：「'+sel.quote.slice(0,200)+'」';
      }
    });
    document.addEventListener('mousedown',function(e){
      if(bar.classList.contains('show')&&!bar.contains(e.target))libHideSelectBar();
    });
  }

  /* 批注卡片的删除按钮 + 问答出处跳转（委托到文献区）。 */
  var blocksBox=$('#libBlocks');
  if(blocksBox){
    blocksBox.addEventListener('click',function(e){
      var hlDel=e.target.closest&&e.target.closest('[data-hl-del]');
      if(hlDel){deleteLibHighlight(hlDel.getAttribute('data-hl-del'));return;}
      var noteDel=e.target.closest&&e.target.closest('[data-note-del]');
      if(noteDel){deleteLibNote(noteDel.getAttribute('data-note-del'));return;}
      var mark=e.target.closest&&e.target.closest('mark.lib-hl');
      if(mark){
        var id=mark.getAttribute('data-hl');
        var h=S.libraryHighlights.find(function(x){return x.id===id;});
        if(h&&h.note)toast(h.note);
      }
    });
  }
  var highlightList=$('#libHighlightList');
  if(highlightList&&!highlightList._libHighlightBound){
    highlightList._libHighlightBound=true;
    highlightList.addEventListener('click',async function(e){
      var quoteSave=e.target.closest&&e.target.closest('[data-hl-quote-save]');
      if(quoteSave){e.stopPropagation();saveLibHighlightQuote(quoteSave.getAttribute('data-hl-quote-save'));return;}
      var quoteCancel=e.target.closest&&e.target.closest('[data-hl-quote-cancel]');
      if(quoteCancel){e.stopPropagation();closeLibHighlightQuoteEditor();return;}
      var quoteEdit=e.target.closest&&e.target.closest('[data-hl-quote-edit]');
      if(quoteEdit){e.stopPropagation();openLibHighlightQuoteEditor(quoteEdit.getAttribute('data-hl-quote-edit'));return;}
      var noteSave=e.target.closest&&e.target.closest('[data-hl-note-save]');
      if(noteSave){e.stopPropagation();saveLibHighlightNote(noteSave.getAttribute('data-hl-note-save'));return;}
      var noteCancel=e.target.closest&&e.target.closest('[data-hl-note-cancel]');
      if(noteCancel){e.stopPropagation();closeLibHighlightNoteEditor();return;}
      var noteEdit=e.target.closest&&e.target.closest('[data-hl-note-edit]');
      if(noteEdit){e.stopPropagation();openLibHighlightNoteEditor(noteEdit.getAttribute('data-hl-note-edit'));return;}
      if(e.target.closest&&e.target.closest('.lib-hl-editor')){e.stopPropagation();return;}
      var delHl=e.target.closest&&e.target.closest('[data-panel-hl-del]');
      if(delHl){deleteLibHighlight(delHl.getAttribute('data-panel-hl-del'));return;}
      var delNote=e.target.closest&&e.target.closest('[data-panel-note-del]');
      if(delNote){deleteLibNote(delNote.getAttribute('data-panel-note-del'));return;}
      var jump=e.target.closest&&e.target.closest('[data-lib-mark-jump]');
      if(!jump)return;
      var id=jump.getAttribute('data-mark-id'),kind=jump.getAttribute('data-lib-mark-jump');
      var item=(kind==='note'?S.libraryNotes:S.libraryHighlights).find(function(x){return x.id===id;});
      if(!item)return;
      if(item.role==='translation'&&item.translationText){
        S.libraryTranslations[item.blockId]=item.translationText;
        libTranslationLanguages[item.blockId]=item.language||'';
        libTranslationProviders[item.blockId]=item.provider||'';
        renderLibMarks();
      }
      if(item.role==='translation'&&!item.translationText){
        var translated=await restoreLibTranslationItem(item);
        if(!translated){toast('这条译文划线对应的译本已不存在，请重新翻译后再定位');return;}
        renderLibMarks();
      }
      if(item.kind==='pdf-marker'&&item.page){
        if(S.libViewMode!=='pages'&&libCanShowPages(S.libraryDoc)){S.libViewMode='pages';renderLibraryReader();}
        libScrollToMarkerHighlight(item);
        return;
      }
      var block=Array.from(document.querySelectorAll('#libBlocks .lib-block')).find(function(el){return el.getAttribute('data-block')===item.blockId;});
      var mark=kind==='note'?null:Array.from(document.querySelectorAll('#libBlocks mark.lib-hl')).find(function(el){return el.getAttribute('data-hl')===id;});
      var target=mark||block;
      if(!target)return;
      if(typeof libFindReveal==='function')libFindReveal((function(){var r=document.createRange();r.selectNodeContents(target);return r;})());
      else target.scrollIntoView({behavior:'smooth',block:'center'});
      if(block){block.classList.add('lib-jump-active');setTimeout(function(){block.classList.remove('lib-jump-active');},1400);}
    });
    highlightList.addEventListener('keydown',async function(e){
      var qta=e.target.closest&&e.target.closest('textarea[data-hl-quote-textarea]');
      if(qta){
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeLibHighlightQuoteEditor();}
        else if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.stopPropagation();await saveLibHighlightQuote(qta.getAttribute('data-hl-quote-textarea'));}
        return;
      }
      var ta=e.target.closest&&e.target.closest('textarea[data-hl-note-textarea]');
      if(!ta)return;
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeLibHighlightNoteEditor();}
      else if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){
        e.preventDefault();e.stopPropagation();
        await saveLibHighlightNote(ta.getAttribute('data-hl-note-textarea'));
      }
    });
  }
  var qaHistory=$('#libQaHistory');
  if(qaHistory){
    qaHistory.addEventListener('click',function(e){
      var del=e.target.closest&&e.target.closest('[data-qa-del]');
      if(del){removeLibQa(del.getAttribute('data-qa-del'));return;}
      var cite=e.target.closest&&e.target.closest('[data-blockjump]');
      if(cite){libJumpTo(S.libraryDocId,cite.getAttribute('data-blockjump'));return;}
      var jump=e.target.closest&&e.target.closest('[data-lib-jump]');
      if(!jump)return;
      var parts=String(jump.getAttribute('data-lib-jump')||'').split('|');
      if(parts.length===2&&parts[0])libJumpTo(parts[0],parts[1]);
    });
  }
}
