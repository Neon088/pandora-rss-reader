/* ---------- 翻译（逐段，走现有翻译引擎） ---------- */
var libTranslateToken=0;
var libTranslationLanguages={};
var libTranslationProviders={};
async function restoreLibTranslationMarks(doc){
  var marks=S.libraryHighlights.filter(function(h){return h.role==='translation';});
  var seen=new Set();
  for(var h of marks){
    var key=[h.blockId,h.language,h.provider].join(':');
    if(seen.has(key))continue;
    seen.add(key);
    if(!await restoreLibTranslationItem(h,doc))return;
  }
  if(S.libraryDocId===doc.id&&marks.length)renderLibMarks();
}
async function restoreLibTranslationItem(h,doc){
  doc=doc||S.libraryDoc;
  var block=(doc&&doc.blocks||[]).find(function(b){return b.id===h.blockId;});
  if(!block||!doc||S.libraryDocId!==doc.id)return false;
  try{
    if(h.translationText&&libTranslationVersion(h.translationText)===h.translationVersion){
      S.libraryTranslations[block.id]=h.translationText;
      libTranslationLanguages[block.id]=h.language||'';
      libTranslationProviders[block.id]=h.provider||'';
      return true;
    }
    var r=await api('/api/translate',{method:'POST',body:JSON.stringify({
      text:block.text,provider:h.provider,targetLanguage:h.language,cacheOnly:true
    })});
    if(S.libraryDocId!==doc.id)return false;
    if(r.text&&libTranslationVersion(r.text)===h.translationVersion){
      S.libraryTranslations[block.id]=r.text;
      libTranslationLanguages[block.id]=h.language||'';
      libTranslationProviders[block.id]=h.provider||'';
      return true;
    }
  }catch(e){}
  return false;
}
async function translateLibraryDoc(all){
  var doc=S.libraryDoc;
  if(!doc||!Array.isArray(doc.blocks)||!doc.blocks.length)return;
  var provider=$('#toolTranslateProvider')?$('#toolTranslateProvider').value:'openai';
  var target=$('#toolTranslateTargetLang')?$('#toolTranslateTargetLang').value:'zh-CN';
  var pending=doc.blocks.filter(function(b){
    if(!all&&S.libraryTranslations[b.id])return false;
    return true;
  });
  if(!pending.length)return;
  var btn=$('#libTranslateAll');
  if(btn){btn.disabled=true;btn.textContent='翻译中…';}
  var done=0;
  var token=++libTranslateToken;
  for(var i=0;i<pending.length;i++){
    if(token!==libTranslateToken||S.libraryDocId!==doc.id)break;
    var block=pending[i];
    try{
      var r=await api('/api/translate',{method:'POST',body:JSON.stringify({
        text:block.text,provider:provider,targetLanguage:target,articleKey:'lib:'+doc.id+':'+block.id
      }),timeout:60000});
      if(token!==libTranslateToken||S.libraryDocId!==doc.id)break;
      var text=String((r&&r.text)||'').trim();
      if(text){
        S.libraryTranslations[block.id]=text;
        libTranslationLanguages[block.id]=target;
        libTranslationProviders[block.id]=provider;
        var el=$('#libBlocks [data-block="'+block.id+'"] [data-role="zh"]');
        if(el){el.textContent=text;el.classList.remove('empty');}
      }
    }catch(e){
      /* 单段失败不打断整篇：标记出来，主人可以重试。 */
      var el2=$('#libBlocks [data-block="'+block.id+'"] [data-role="zh"]');
      if(el2){el2.textContent='翻译失败：'+e.message;el2.classList.add('pending');}
    }
    done++;
    if(btn)btn.textContent='翻译中 '+done+'/'+pending.length+'…';
  }
  if(token!==libTranslateToken)return;
  if(S.libraryDocId===doc.id)renderLibMarks();
  if(btn){btn.disabled=false;btn.textContent='翻译全文';}
  if(S.libraryDocId!==doc.id)return;
  toast(done?('已翻译 '+done+' 段'):'没有需要翻译的段落');
}

/* ---------- 划线 / 笔记 ---------- */
var libSelection=null;
function libHideSelectBar(){var bar=$('#libSelectBar');if(bar)bar.classList.remove('show');var editor=$('#libNoteEditor');if(editor)editor.remove();libSelection=null;}
function libShowSelectBar(rect){
  var bar=$('#libSelectBar');if(!bar)return;
  bar.classList.add('show');
  var top=rect.top-bar.offsetHeight-8;
  if(top<8)top=rect.bottom+8;
  bar.style.top=top+'px';
  bar.style.left=Math.max(8,Math.min(window.innerWidth-bar.offsetWidth-8,rect.left+rect.width/2-bar.offsetWidth/2))+'px';
}
function libOnSelection(){
  var sel=window.getSelection();
  if(!sel||sel.isCollapsed||!sel.rangeCount){libHideSelectBar();return;}
  var block=closestBlock(sel.anchorNode);
  if(!block||!S.libraryDocId){libHideSelectBar();return;}
  function textRole(node){
    var el=node&&(node.nodeType===1?node:node.parentElement);
    var field=el&&el.closest('[data-role="src"],[data-role="zh"]');
    return field&&block.contains(field)?field:null;
  }
  var field=textRole(sel.anchorNode);
  if(!field||field!==textRole(sel.focusNode)){libHideSelectBar();return;}
  var text=String(sel.toString()||'').trim();
  if(text.length<2){libHideSelectBar();return;}
  if(closestBlock(sel.focusNode)!==block){libHideSelectBar();return;}
  /* 记录锚点：原话 + 前后 32 字，重渲染后靠前后文重新定位（TextQuote 思路）。 */
  var srcEl=field;
  var full=srcEl?String(srcEl.textContent||''):'';
  var idx=full.indexOf(text);
  try{
    var before=document.createRange();before.selectNodeContents(srcEl);before.setEnd(sel.getRangeAt(0).startContainer,sel.getRangeAt(0).startOffset);
    idx=before.toString().length;
  }catch(e){}
  libSelection={
    blockId:block.getAttribute('data-block'),
    role:field.getAttribute('data-role')==='zh'?'translation':'source',
    language:libTranslationLanguages[block.getAttribute('data-block')]||'',
    provider:libTranslationProviders[block.getAttribute('data-block')]||'',
    translationVersion:field.getAttribute('data-role')==='zh'?libTranslationVersion(full):'',
    quote:text,
    prefix:idx>0?full.slice(Math.max(0,idx-32),idx):'',
    suffix:idx>=0?full.slice(idx+text.length,idx+text.length+32):''
  };
  var range=sel.getRangeAt(0);
  libShowSelectBar(range.getBoundingClientRect());
}
function closestBlock(node){
  var el=node&&(node.nodeType===1?node:node.parentElement);
  while(el&&el!==document.body){
    if(el.classList&&el.classList.contains('lib-block'))return el;
    el=el.parentElement;
  }
  return null;
}
async function saveLibHighlight(color,note){
  if(!libSelection||!S.libraryDocId)return;
  try{
    var r=await api('/api/library/highlight',{method:'POST',body:JSON.stringify({
      docId:S.libraryDocId,
      highlight:{blockId:libSelection.blockId,quote:libSelection.quote,prefix:libSelection.prefix,suffix:libSelection.suffix,color:color,note:note||'',
        role:libSelection.role,language:libSelection.language,provider:libSelection.provider,translationVersion:libSelection.translationVersion,
        translationText:libSelection.role==='translation'?S.libraryTranslations[libSelection.blockId]:''}
    })});
    S.libraryHighlights.unshift(r.highlight);
    libHideSelectBar();
    window.getSelection().removeAllRanges();
    renderLibMarks();
    toast('已划线');
  }catch(e){toast('划线保存失败：'+e.message);}
}
async function saveLibNote(body){
  if(!libSelection||!S.libraryDocId)return;
  try{
    var r=await api('/api/library/note',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,note:{
      blockId:libSelection.blockId,body:body,role:libSelection.role,quote:libSelection.quote,language:libSelection.language
    }})});
    S.libraryNotes.unshift(r.note);
    libHideSelectBar();
    window.getSelection().removeAllRanges();
    renderLibMarks();
    toast('已保存笔记');
    return true;
  }catch(e){toast('笔记保存失败：'+e.message);return false;}
}
function openLibNoteEditor(){
  var bar=$('#libSelectBar');
  if(!bar||!libSelection)return;
  var existing=$('#libNoteEditor');
  if(existing){var oldInput=existing.querySelector('textarea');if(oldInput)oldInput.focus();return;}
  var editor=document.createElement('div');editor.className='lib-note-editor';editor.id='libNoteEditor';
  var input=document.createElement('textarea');input.rows=3;input.maxLength=8000;input.placeholder='写下这段文字的笔记…';
  var actions=document.createElement('div');actions.className='lib-note-editor-actions';
  var cancel=document.createElement('button');cancel.type='button';cancel.className='btn';cancel.textContent='取消';
  var save=document.createElement('button');save.type='button';save.className='btn';save.textContent='保存笔记';
  cancel.addEventListener('click',function(){editor.remove();});
  save.addEventListener('click',function(){
    var text=String(input.value||'').trim();
    if(!text){toast('先写一点笔记内容');input.focus();return;}
    save.disabled=true;
    saveLibNote(text).then(function(ok){if(!ok)save.disabled=false;});
  });
  input.addEventListener('keydown',function(e){
    if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();save.click();}
    if(e.key==='Escape'){e.preventDefault();editor.remove();}
  });
  actions.appendChild(cancel);actions.appendChild(save);editor.appendChild(input);editor.appendChild(actions);bar.appendChild(editor);
  /* 展开后浮动条变大，重新收进可视区域。 */
  var box=bar.getBoundingClientRect();
  bar.style.left=Math.max(8,Math.min(box.left,window.innerWidth-box.width-8))+'px';
  bar.style.top=Math.max(8,Math.min(box.top,window.innerHeight-box.height-8))+'px';
  input.focus();
}
async function deleteLibHighlight(id){
  var removedMarker=(S.libraryHighlights||[]).find(function(h){return h.id===id&&h.kind==='pdf-marker';})||null;
  var wasMarker=!!removedMarker;
  try{
    var result=await api('/api/library/highlight-delete',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,id:id})});
    S.libraryHighlights=S.libraryHighlights.filter(function(h){return h.id!==id;});
    if(wasMarker&&removedMarker&&result&&result.deleted){
      libMarkerRedoStack.push({page:removedMarker.page,points:removedMarker.points,strokeWidth:removedMarker.strokeWidth,color:removedMarker.color});
      if(libMarkerRedoStack.length>50)libMarkerRedoStack.shift();
    }
    renderLibMarks();
    syncLibMarkerUi();
    toast(result&&result.deleted?(wasMarker?'已擦除记号笔':'已删除划线'):'已清除页面残留笔迹');
  }catch(e){
    /* A stale client can display a mark that the server already deleted. Reconcile from the source
       of truth so a 404 does not leave an undeletable card or <mark> in the current page. */
    try{
      var latest=await api('/api/library/doc?id='+encodeURIComponent(S.libraryDocId));
      S.libraryHighlights=Array.isArray(latest.highlights)?latest.highlights:[];
      S.libraryNotes=Array.isArray(latest.notes)?latest.notes:[];
      renderLibMarks();
      if(!S.libraryHighlights.some(function(h){return h.id===id;})){
        toast('这条划线已不存在，已清除页面残留');
        return;
      }
    }catch(syncError){}
    toast('删除划线失败：'+e.message);
  }
}
async function deleteLibNote(id){
  try{
    var result=await api('/api/library/note-delete',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,id:id})});
    S.libraryNotes=S.libraryNotes.filter(function(n){return n.id!==id;});
    renderLibMarks();
    toast(result&&result.deleted?'已删除笔记':'已清除页面残留笔记');
  }catch(e){
    try{
      var latest=await api('/api/library/doc?id='+encodeURIComponent(S.libraryDocId));
      S.libraryHighlights=Array.isArray(latest.highlights)?latest.highlights:[];
      S.libraryNotes=Array.isArray(latest.notes)?latest.notes:[];
      renderLibMarks();
      if(!S.libraryNotes.some(function(n){return n.id===id;})){
        toast('这条笔记已不存在，已清除页面残留');
        return;
      }
    }catch(syncError){}
    toast('删除笔记失败：'+e.message);
  }
}
async function clearLibHighlights(){
  if(!S.libraryDocId||!S.libraryHighlights.length){toast('当前文献没有划线');return;}
  var docId=S.libraryDocId;
  if(!await libConfirm('清除这篇文献的全部 '+S.libraryHighlights.length+' 条划线？')||S.libraryDocId!==docId)return;
  for(var h of S.libraryHighlights.slice())await deleteLibHighlight(h.id);
}
var libExportObjectUrl='';
async function exportLibNotes(){
  var doc=S.libraryDoc;
  if(!doc){toast('请先打开一篇文献');return;}
  var lines=['# '+doc.title,''];
  if(doc.author)lines.push('作者：'+doc.author);
  if(doc.url)lines.push('原文：'+doc.url);
  lines.push('');
  var blocksById=new Map((doc.blocks||[]).map(function(b){return [b.id,b];}));
  function appendQuote(blockId,fallback){
    var block=blocksById.get(blockId);
    if(block&&block.page)lines.push('第 '+block.page+' 页');
    var quote=String((block&&block.text)||fallback||'');
    if(quote)lines.push.apply(lines,quote.split(/\r?\n/).map(function(line){return '> '+line;}));
    else lines.push('（原文段落已不可用）');
  }
  if(S.libraryHighlights.length){
    lines.push('## 划线');
    S.libraryHighlights.forEach(function(h){
      if(h.role==='translation'){
        lines.push('译文划线'+(h.language?' ('+h.language+')':''));
        lines.push('> '+String(h.quote||'').replace(/\n/g,'\n> '));
      }else if(h.kind==='pdf-marker'){
        if(h.page)lines.push('第 '+h.page+' 页（记号笔）');
        lines.push('> '+String(h.quote||'').replace(/\n/g,'\n> '));
      }else appendQuote(h.blockId,h.quote);
      if(h.note)lines.push('批注：'+h.note);
      lines.push('');
    });
    lines.push('');
  }
  if(S.libraryNotes.length){
    lines.push('## 笔记');
    S.libraryNotes.forEach(function(n){
      if(n.role==='translation'){
        lines.push('译文笔记'+(n.language?' ('+n.language+')':''));
        if(n.quote)lines.push('> '+String(n.quote).replace(/\n/g,'\n> '));
      }else appendQuote(n.blockId,'');
      lines.push('笔记：'+n.body,'');
    });
    lines.push('');
  }
  if(!S.libraryHighlights.length&&!S.libraryNotes.length)lines.push('（还没有划线或笔记）');
  var blob=new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'});
  var filename=(doc.title||'文献笔记').replace(/[\\/:*?"<>|]/g,'_')+'.md';
  var status=$('#libExportStatus');
  if(typeof window.showSaveFilePicker==='function'){
    try{
      var handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:'Markdown 文件',accept:{'text/markdown':['.md']}}]});
      var writable=await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      if(status)status.textContent='已保存到您选择的位置：'+handle.name;
      toast('笔记已保存：'+handle.name);
      return;
    }catch(e){
      if(e&&e.name==='AbortError'){
        if(status)status.textContent='已取消保存';
        return;
      }
    }
  }
  if(libExportObjectUrl)URL.revokeObjectURL(libExportObjectUrl);
  libExportObjectUrl=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=libExportObjectUrl;
  a.download=filename;
  a.click();
  if(status)status.innerHTML='下载已触发：<a href="'+libExportObjectUrl+'" download="'+esc(filename)+'">'+esc(filename)+'</a>（点击文件名可再次下载；保存位置由浏览器管理）';
  toast('已生成导出文件：'+filename+'，可在阅读工具栏点击文件名下载');
}

