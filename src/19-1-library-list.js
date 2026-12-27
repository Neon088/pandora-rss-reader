/* ===== 文献库（Library）：导入 PDF / arXiv / 博客，中英对照阅读，划线批注，AI 问答 =====
   视图状态挂在 S 上（见 00-entry.js）：libraryDocs / libraryDocId / libraryDoc /
   libraryTranslations / libraryHighlights / libraryNotes / libraryQaHistory。
   后端接口在 lib/library.cjs、lib/library-search.cjs、lib/library-chat.cjs。 */

/* ---------- 列表：侧边栏文献树 ----------
   文献库不再在主栏里放卡片列表，而是和订阅源一样长在侧边栏：分组可折叠 / 双击重命名 / 删除，
   文献以文件名（标题）直接显示在所属分组下面，点一下就打开阅读，拖到分组上即可归组。 */
async function loadLibrary(force){
  if(S.libraryLoading&&!force)return;
  S.libraryLoading=true;
  try{
    var r=await api('/api/library');
    S.libraryDocs=Array.isArray(r.docs)?r.docs:[];
  }catch(e){
    S.libraryDocs=[];
    toast('文献库加载失败：'+e.message);
  }finally{S.libraryLoading=false;}
  await loadLibraryFolders();
  renderLibraryList();
}
async function loadLibraryFolders(){
  try{var r=await api('/api/library/folders');S.libraryFolders=Array.isArray(r.folders)?r.folders:[];}
  catch(e){S.libraryFolders=[];}
  syncLibImportFolderOptions();
}
function libFolderName(id){
  var f=(S.libraryFolders||[]).find(function(x){return x.id===id;});
  return f?f.name:'';
}
/* 分组 id 以 lf- 开头，订阅源文件夹以 f- 开头，所以折叠状态可以和订阅源共用同一份 localStorage 记录。 */
function libFolderRowHTML(f,count){
  var open=folderIsOpen(f.id);
  return '<div draggable="true" class="folder-item'+(open?' open':'')+'" data-lib-folder="'+esc(f.id)+'" title="单击折叠/展开；双击或点 ✎ 重命名">'+
    '<span class="folder-caret">▶</span><span class="folder-icon">📁</span>'+
    '<span class="folder-name">'+esc(f.name)+'</span><span class="folder-count">'+count+'</span>'+
    '<span class="folder-del lib-folder-rename" data-lib-folder-rename="'+esc(f.id)+'" title="重命名分组">✎</span>'+
    '<span class="folder-del" data-lib-folder-del="'+esc(f.id)+'" title="删除分组（文献保留，移回顶层）">×</span></div>';
}
/* 文献行用独立的 .lib-doc-item（而不是 .src-item）：订阅源的拖拽处理器靠 .src-item 识别拖动对象，
   共用类名会让两边互相接住对方的事件。 */
function libDocRowHTML(d){
  var icon=d.kind==='pdf'?'📄':d.kind==='ebook'?'📚':d.kind==='arxiv'?'🎓':'🌐';
  var title=d.title||'未命名文献';
  return '<div class="lib-doc-item'+(S.libraryDocId===d.id?' active':'')+'" data-lib="'+esc(d.id)+'" draggable="true" title="'+esc(title)+(d.needsOcr?'（待 OCR）':'')+'">'+
    '<span class="lib-doc-ic">'+icon+'</span>'+
    '<span class="lib-doc-name">'+esc(title)+'</span>'+
    '<span class="lib-read-state" title="'+({unread:'未读',reading:'阅读中',read:'已读'}[d.readingStatus]||'未读')+'">'+
      ({reading:'◐',read:'✓'}[d.readingStatus]||'')+'</span>'+
    (d.needsOcr?'<span class="lib-tag ocr" title="扫描版 PDF，尚未 OCR，暂无正文">OCR</span>':'')+
    '<span class="lib-doc-del lib-doc-move" data-lib-move="'+esc(d.id)+'" title="移动到分组…（也可以直接拖拽）">📁</span>'+
    '<span class="lib-doc-del" data-lib-del="'+esc(d.id)+'" title="删除该文献">×</span></div>';
}
/* 「移动到分组」菜单：拖拽之外的备用入口（面板里拖拽不顺手时用它）。 */
function closeLibMoveMenu(){
  var m=$('#libMoveMenu');if(m)m.remove();
  if(libMoveMenuOutside._bound){document.removeEventListener('mousedown',libMoveMenuOutside);libMoveMenuOutside._bound=false;}
}
function libMoveMenuOutside(e){
  var m=$('#libMoveMenu');
  if(!m||m.contains(e.target))return;
  closeLibMoveMenu();
}
function openLibMoveMenu(docId,anchor){
  closeLibMoveMenu();
  var doc=S.libraryDocs.find(function(d){return d.id===docId;});
  if(!doc)return;
  var m=document.createElement('div');
  m.className='lib-move-menu';m.id='libMoveMenu';
  var items=[{id:'',name:'顶层（不分组）'}].concat(S.libraryFolders||[]);
  m.innerHTML='<div class="lib-move-title">移动到…</div>'+items.map(function(f){
    var cur=(doc.folderId||'')===f.id;
    return '<div class="lib-move-item'+(cur?' current':'')+'" data-move-to="'+esc(f.id)+'">'+esc(f.name)+(cur?' ✓':'')+'</div>';
  }).join('')+(items.length===1?'<div class="lib-move-hint">还没有分组。点文献库标题旁的文件夹图标新建。</div>':'');
  document.body.appendChild(m);
  var r=anchor.getBoundingClientRect();
  m.style.top=Math.min(window.innerHeight-m.offsetHeight-8,r.bottom+4)+'px';
  m.style.left=Math.max(8,Math.min(window.innerWidth-m.offsetWidth-8,r.right-m.offsetWidth))+'px';
  m.addEventListener('click',function(e){
    var it=e.target.closest&&e.target.closest('[data-move-to]');
    if(!it)return;
    var target=it.getAttribute('data-move-to');
    closeLibMoveMenu();
    if((doc.folderId||'')===target)return;
    moveLibDoc(docId,target);
  });
  setTimeout(function(){document.addEventListener('mousedown',libMoveMenuOutside);libMoveMenuOutside._bound=true;},0);
}
function renderLibraryList(){
  var cnt=$('#cntLibrary');if(cnt)cnt.textContent=S.libraryDocs.length;
  var nav=$('#libraryNav');if(!nav)return;
  var docs=S.libraryDocs;
  var folders=S.libraryFolders||[];
  var folderIds={};folders.forEach(function(f){folderIds[f.id]=1;});
  /* 顺序与订阅源一致：顶层条目在前，然后每个分组及其中的文献。 */
  var top=docs.filter(function(d){return !d.folderId||!folderIds[d.folderId];});
  var html='';
  mixedOrder(top,folders).forEach(function(entry){
    if(!entry.folder){html+=libDocRowHTML(entry.item);return;}
    var f=entry.folder;
    var kids=docs.filter(function(d){return d.folderId===f.id;});
    html+=libFolderRowHTML(f,kids.length);
    html+='<div class="folder-children'+(folderIsOpen(f.id)?'':' collapsed')+'" data-lib-folder-children="'+esc(f.id)+'">'+kids.map(libDocRowHTML).join('')+'</div>';
  });
  if(!docs.length&&!folders.length)html='<div class="lib-side-empty">还没有文献。点标题右侧的 + 导入 PDF、电子书、arXiv 论文或网页链接。</div>';
  nav.innerHTML=html;
  bindLibNavEvents(nav);
}
function bindLibNavEvents(nav){
  if(nav._libBound)return;
  nav._libBound=true;
  nav.addEventListener('click',function(e){
    var t=e.target;
    var frename=t.closest&&t.closest('[data-lib-folder-rename]');
    if(frename){e.preventDefault();e.stopPropagation();renameLibFolderInline(frename.getAttribute('data-lib-folder-rename'));return;}
    var fmove=t.closest&&t.closest('[data-lib-move]');
    if(fmove){e.preventDefault();e.stopPropagation();openLibMoveMenu(fmove.getAttribute('data-lib-move'),fmove);return;}
    var fdel=t.closest&&t.closest('[data-lib-folder-del]');
    if(fdel){e.preventDefault();e.stopPropagation();removeLibFolder(fdel.getAttribute('data-lib-folder-del'));return;}
    var del=t.closest&&t.closest('[data-lib-del]');
    if(del){e.preventDefault();e.stopPropagation();removeLibraryDoc(del.getAttribute('data-lib-del'));return;}
    var folder=t.closest&&t.closest('.folder-item[data-lib-folder]');
    if(folder){
      e.preventDefault();
      var fid=folder.getAttribute('data-lib-folder');
      setFolderOpen(fid,!folderIsOpen(fid));renderLibraryList();return;
    }
    var item=t.closest&&t.closest('.lib-doc-item');
    if(item&&item.getAttribute('data-lib')){e.preventDefault();openLibraryDoc(item.getAttribute('data-lib'));}
  });
  /* 分组双击重命名（与订阅源文件夹一致）。 */
  nav.addEventListener('dblclick',function(e){
    var folder=e.target.closest&&e.target.closest('.folder-item[data-lib-folder]');
    if(folder){e.preventDefault();renameLibFolderInline(folder.getAttribute('data-lib-folder'));}
  });
  bindLibNavDragAndDrop(nav);
  bindFolderDrag(nav,{attr:'data-lib-folder',items:function(){var ids={};(S.libraryFolders||[]).forEach(function(f){ids[f.id]=1;});return S.libraryDocs.filter(function(d){return !d.folderId||!ids[d.folderId];});},url:'/api/library/folders/order',get:function(){return S.libraryFolders;},set:function(v){S.libraryFolders=v;},render:function(){renderLibraryList();syncLibImportFolderOptions();}});
}
/* 拖拽归组：拖到分组上 = 移入该分组；拖到某篇文献上 = 和它同组；拖到文献树空白处 = 移到顶层。
   只在 #libraryNav 范围内响应，不拦截订阅源那边的拖放。 */
function bindLibNavDragAndDrop(nav){
  var root=nav.closest('#sidebar')||nav;
  var dragId=null;
  function clearMarks(){$$('#libraryNav .lib-doc-item, #libraryNav .folder-item').forEach(function(el){el.classList.remove('dragging','drop-into');});}
  nav.addEventListener('dragstart',function(e){
    var item=e.target.closest&&e.target.closest('.lib-doc-item');
    if(!item)return;
    dragId=item.getAttribute('data-lib');
    item.classList.add('dragging');
    try{e.dataTransfer.setData('text/plain','library-doc:'+dragId);e.dataTransfer.effectAllowed='move';}catch(err){}
  });
  nav.addEventListener('dragend',function(){dragId=null;clearMarks();});
  root.addEventListener('dragover',function(e){
    if(!dragId)return;
    var folder=e.target.closest&&e.target.closest('.folder-item[data-lib-folder]');
    var inTree=folder||(e.target.closest&&e.target.closest('#libraryNav'));
    if(!inTree)return;
    e.preventDefault();
    try{e.dataTransfer.dropEffect='move';}catch(err){}
    clearMarks();
    if(folder)folder.classList.add('drop-into');
  });
  root.addEventListener('drop',function(e){
    if(!dragId)return;
    var id=dragId;dragId=null;
    clearMarks();
    var folder=e.target.closest&&e.target.closest('.folder-item[data-lib-folder]');
    var row=e.target.closest&&e.target.closest('.lib-doc-item');
    var inTree=folder||row||(e.target.closest&&e.target.closest('#libraryNav'));
    if(!inTree)return;
    e.preventDefault();
    var doc=S.libraryDocs.find(function(d){return d.id===id;});
    if(!doc)return;
    /* 落在文献行上：与那篇文献同组；落在分组上：进该分组；落在空白处：顶层。 */
    var rowDoc=row?S.libraryDocs.find(function(d){return d.id===row.getAttribute('data-lib');}):null;
    var target=folder?folder.getAttribute('data-lib-folder'):(rowDoc?(rowDoc.folderId||''):'');
    if((doc.folderId||'')===target)return;
    moveLibDoc(id,target);
  });
}
/* ---------- 文献分组管理 ---------- */
async function createLibFolder(){
  /* 先按占位名创建，随后就地重命名（与订阅源的「新文件夹」同一套交互）。 */
  var made=null;
  try{made=(await api('/api/library/folders',{method:'POST',body:JSON.stringify({name:'新分组'})})).folder;}
  catch(e){
    try{made=(await api('/api/library/folders',{method:'POST',body:JSON.stringify({name:'新分组 '+new Date().toISOString().slice(11,19)})})).folder;}
    catch(err){toast('新建分组失败：'+err.message);return;}
  }
  S.libraryFolders.push(made);
  setFolderOpen(made.id,true);
  renderLibraryList();
  renameLibFolderInline(made.id);
}
function renameLibFolderInline(id){
  var item=document.querySelector('#libraryNav .folder-item[data-lib-folder="'+(window.CSS&&CSS.escape?CSS.escape(id):id)+'"]');
  var nameEl=item&&item.querySelector('.folder-name');
  var folder=(S.libraryFolders||[]).find(function(f){return f.id===id;});
  if(!item||!nameEl||!folder||item.querySelector('.folder-rename-input'))return;
  var input=document.createElement('input');
  input.className='folder-rename-input';input.type='text';input.value=folder.name;input.maxLength=60;
  nameEl.replaceWith(input);item.draggable=false;input.focus();input.select();
  var done=false;
  function finish(commit){
    if(done)return;done=true;
    var name=(input.value||'').trim();
    input.replaceWith(nameEl);item.draggable=true;
    if(!commit||!name||name===folder.name)return;
    api('/api/library/folders',{method:'PUT',body:JSON.stringify({id:id,name:name})}).then(function(r){
      var i=S.libraryFolders.findIndex(function(f){return f.id===id;});if(i>=0)S.libraryFolders[i]=r.folder;
      renderLibraryList();syncLibImportFolderOptions();toast('分组已重命名');
    }).catch(function(e){toast('重命名失败：'+e.message);});
  }
  input.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.preventDefault();finish(false);}});
  input.addEventListener('blur',function(){finish(true);});
  /* 输入框在分组行里面：拦住点击，免得触发折叠。 */
  input.addEventListener('click',function(e){e.stopPropagation();});
  input.addEventListener('dblclick',function(e){e.stopPropagation();});
}
async function removeLibFolder(id){
  var folder=(S.libraryFolders||[]).find(function(f){return f.id===id;});
  if(!folder)return;
  /* 删除分组不会丢文献：其中的文献由后端移回顶层，所以不需要二次确认。 */
  try{
    await api('/api/library/folders/'+encodeURIComponent(id),{method:'DELETE'});
    S.libraryFolders=S.libraryFolders.filter(function(f){return f.id!==id;});
    S.libraryDocs.forEach(function(d){if(d.folderId===id)d.folderId='';});
    renderLibraryList();syncLibImportFolderOptions();
    toast('已删除分组「'+folder.name+'」，其中的文献已移到顶层');
  }catch(e){toast('删除失败：'+e.message);}
}
async function moveLibDoc(docId,folderId){
  try{
    var r=await api('/api/library/move',{method:'POST',body:JSON.stringify({docId:docId,folderId:folderId})});
    var i=S.libraryDocs.findIndex(function(d){return d.id===docId;});
    if(i>=0){
      /* 移出分组时后端不带 folderId 字段，Object.assign 会留下旧值，所以这里显式覆盖。 */
      var merged=Object.assign({},S.libraryDocs[i],r.doc||{});
      merged.folderId=(r.doc&&r.doc.folderId)||'';
      S.libraryDocs[i]=merged;
    }
    await loadLibraryFolders();
    renderLibraryList();
    toast(folderId?'已移入「'+libFolderName(folderId)+'」':'已移到顶层');
  }catch(e){toast('移动失败：'+e.message);}
}
/* 页面内确认框（DSH 沙箱会拦 confirm()）。 */
function libConfirm(message,action){
  return new Promise(function(resolve){
    var mask=document.createElement('div');mask.className='modal-mask show';mask.style.zIndex='80'; /* 要盖在设置窗口（70）之上 */
    mask.innerHTML='<div class="modal"><h3>请确认</h3><p class="hint">'+esc(message)+'</p>'+
      '<button class="btn" type="button" data-no>取消</button> <button class="btn" type="button" data-yes>'+esc(action||'确认删除')+'</button></div>';
    mask.addEventListener('click',function(e){
      var yes=e.target.hasAttribute('data-yes');
      if(!yes&&!e.target.hasAttribute('data-no')&&e.target!==mask)return;
      mask.remove();resolve(yes);
    });
    document.body.appendChild(mask);
  });
}
async function removeLibraryDoc(id){
  var d=S.libraryDocs.find(function(x){return x.id===id;});
  if(!d)return;
  if(!await libConfirm('删除「'+d.title+'」？原件、划线和笔记会一起删除，无法恢复。'))return;
  try{
    await api('/api/library/'+encodeURIComponent(id),{method:'DELETE'});
    toast('已删除文献：'+d.title);
    if(S.libraryDocId===id)closeLibraryDoc();
    await loadLibrary(true);
  }catch(e){toast('删除失败：'+e.message);}
}

