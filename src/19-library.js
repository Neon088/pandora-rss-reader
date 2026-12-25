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
    var mask=document.createElement('div');mask.className='modal-mask show';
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

/* ---------- 导入 ---------- */
function syncLibImportFolderOptions(){
  var sel=$('#libImportFolder');if(!sel)return;
  var prev=sel.value||'';
  var html='<option value="">顶层（不分组）</option><option value="__new__">＋ 新建分组…</option>';
  (S.libraryFolders||[]).forEach(function(f){
    html+='<option value="'+esc(f.id)+'">'+esc(f.name)+'</option>';
  });
  sel.innerHTML=html;
  if(prev&&(S.libraryFolders||[]).some(function(f){return f.id===prev;}))sel.value=prev;
}
function openLibImport(){
  var m=$('#libImportModal');if(!m)return;
  m.classList.add('show');
  $('#libImportErr').textContent='';
  $('#libImportTitle').value='';
  $('#libImportUrl').value='';
  syncLibImportFolderOptions();
  syncLibImportKindHint();
  var newBox=$('#libImportNewFolderBox');if(newBox)newBox.hidden=true;
}
function closeLibImport(){var m=$('#libImportModal');if(m)m.classList.remove('show');}
/* 来源类型不再让主人选：按文件扩展名或链接内容自动识别。 */
function libKindForFile(file){
  var m=String((file&&file.name)||'').toLowerCase().match(/\.([a-z0-9]+)$/);
  var ext=m?m[1]:'';
  if(ext==='pdf')return 'pdf';
  if(ext==='epub'||ext==='mobi'||ext==='azw3'||ext==='azw'||ext==='prc')return 'ebook';
  return '';
}
function libKindForUrl(url){
  var u=String(url||'').trim();
  if(/^(arxiv:\/?\/?)?\d{4}\.\d{4,5}(v\d+)?$/i.test(u))return 'arxiv';
  if(/arxiv\.org\//i.test(u))return 'arxiv';
  return 'web';
}
var LIB_KIND_NAMES={pdf:'PDF（按原页显示）',ebook:'电子书（抽取正文）',arxiv:'arXiv 论文',web:'网页 / 博客'};
function syncLibImportKindHint(){
  var hint=$('#libImportKindHint');if(!hint)return;
  var input=$('#libImportFile');
  var file=input&&input.files&&input.files[0];
  var kind=file?libKindForFile(file):'';
  if(file&&!kind)hint.textContent='不认识这个文件类型，目前支持 PDF、EPUB、MOBI、AZW3';
  else hint.textContent=kind?('将按「'+LIB_KIND_NAMES[kind]+'」导入'):'';
}
function readPdfAsBase64(file){
  return new Promise(function(resolve,reject){
    var reader=new FileReader();
    reader.onload=function(){resolve(String(reader.result||'').split(',')[1]||'');};
    reader.onerror=function(){reject(new Error('读取文件失败'));};
    reader.readAsDataURL(file);
  });
}
/* ---------- PDF 文字 → 段落 ----------
   以前每行就是一个 block：翻译按行进行、语义断裂，还很快撞上段落上限。
   现在按行距、缩进和句末标点把行合并成段落，并处理英文断词、双栏版面和重复页眉页脚。 */

/* 中文（含全角标点）判断：中文行合并时不加空格。 */
function libIsCjkChar(ch){
  return /[\u3400-\u9fff\u3040-\u30ff\u3000-\u303f\uff00-\uffef]/.test(String(ch||''));
}
/* 两段文字拼接：中文之间不加空格，中英文之间加一个空格。 */
function libJoinParts(a,b){
  var left=String(a||''),right=String(b||'');
  if(!left)return right;
  if(!right)return left;
  if(libIsCjkChar(left.charAt(left.length-1))||libIsCjkChar(right.charAt(0)))return left+right;
  return left+' '+right;
}
/* 标题行：宁可漏判，也不要把正文当成标题。 */
function libIsHeadingLine(text){
  var t=String(text||'').trim();
  if(!t||t.length>80)return false;
  if(/^(abstract|introduction|background|related work|method(s)?|experiment(s)?|results?|conclusion|discussion|references|appendix|摘要|引言|前言|相关工作|方法|实验|结果|结论|讨论|参考文献|致谢)/i.test(t))return true;
  if(/^\d+(?:\.\d+)*\.?\s+\S/.test(t)&&t.length<60)return true;
  if(/^(第[一二三四五六七八九十\d]+[章节]|[一二三四五六七八九十]+、)/.test(t))return true;
  return false;
}
function libEndsSentence(text){
  return /[。！？；;：:，,、.!?]\s*$/.test(String(text||''));
}
/* 页宽内的两栏检测：找出中间一大片没有任何文字的竖直空隙。
   找到就把行分成左右两栏，先读左栏再读右栏（否则两栏会串行）。 */
function libSplitColumns(lines,pageWidth){
  if(!lines.length||!pageWidth)return null;
  var minX=Infinity,maxX=-Infinity;
  lines.forEach(function(l){if(l.xMin<minX)minX=l.xMin;if(l.xMax>maxX)maxX=l.xMax;});
  if(!isFinite(minX)||!isFinite(maxX)||maxX-minX<pageWidth*0.5)return null;
  /* 用 40 个竖直切片统计每一片上出现的行数，找中间的空白带。 */
  var slices=40,counts=new Array(slices).fill(0);
  lines.forEach(function(l){
    var a=Math.max(0,Math.floor((l.xMin-minX)/(maxX-minX)*slices));
    var b=Math.min(slices-1,Math.floor((l.xMax-minX)/(maxX-minX)*slices));
    for(var i=a;i<=b;i++)counts[i]++;
  });
  var best=-1,bestStart=-1,run=0,runStart=0;
  for(var i=0;i<slices;i++){
    if(counts[i]===0){if(run===0)runStart=i;run++;}
    else{run=0;}
    /* 空隙要在中间（0.25~0.75），太靠边多半是页边距而不是栏间空隙。 */
    if(run>best&&runStart/slices>0.25&&(runStart+run)/slices<0.75){best=run;bestStart=runStart;}
  }
  if(best<3)return null;
  var gapStart=minX+(maxX-minX)*(bestStart/slices);
  var gapEnd=minX+(maxX-minX)*((bestStart+best)/slices);
  var left=[],right=[];
  lines.forEach(function(l){ if(l.xMax<=gapStart)left.push(l); else if(l.xMin>=gapEnd)right.push(l); });
  if(left.length<3||right.length<3)return null;
  return {left:left,right:right};
}
/* 一页的行 → 段落块。 */
function libMergeLinesIntoParagraphs(lines,pageWidth){
  var out=[];
  if(!lines.length)return out;
  /* 行距中位数：用来判断「段间距比行距大」。pdf.js 的 y 向上增大，
     行按从上到下排列时差值应为正；这里用绝对值兜住顺序不同的情况。 */
  var gaps=[];
  for(var i=1;i<lines.length;i++){var g=Math.abs(lines[i].y-lines[i-1].y);if(g>0)gaps.push(g);}
  gaps.sort(function(a,b){return a-b;});
  var medianGap=gaps.length?gaps[Math.floor((gaps.length-1)/2)]:0;
  var rightEdge=0;
  lines.forEach(function(l){if(l.xMax>rightEdge)rightEdge=l.xMax;});
  var current=null;
  function flush(){
    if(!current)return;
    var text=current.text;
    if(text&&text.trim())out.push({type:current.type,text:text.trim(),page:current.page});
    current=null;
  }
  lines.forEach(function(line,index){
    var text=String(line.text||'').replace(/\s+/g,' ').trim();
    if(!text)return;
    var isHeading=libIsHeadingLine(text);
    var prev=index>0?lines[index-1]:null;
    if(isHeading){
      /* 标题自己成段。 */
      flush();
      current={type:'h2',text:text,page:line.page,firstX:line.xMin};
      flush();
      return;
    }
    var breakBefore=false;
    if(current&&prev){
      var prevText=String(prev.text||'').trim();
      /* 上一行在右边距之前就结束了 → 段落结束。 */
      var endedEarly=pageWidth&&rightEdge&&(prev.xMax<rightEdge-pageWidth*0.06);
      var bigGap=medianGap>0&&Math.abs(line.y-prev.y)>medianGap*1.45;
      var indented=current.firstX!==null&&current.firstX!==undefined&&pageWidth&&(line.xMin>current.firstX+pageWidth*0.02);
      if(libEndsSentence(prevText)&&(endedEarly||bigGap))breakBefore=true;
      else if(bigGap)breakBefore=true;
      else if(indented&&libEndsSentence(prevText))breakBefore=true;
      /* 英文断词：上一行以连字符结尾且下一行是小写字母开头 → 去掉连字符直接接上。 */
      if(!breakBefore&&/-$/.test(current.text)&&/^[a-z]/.test(text)){
        current.text=current.text.replace(/-$/,'')+text;
        return;
      }
    }
    if(!current||breakBefore){
      flush();
      current={type:'p',text:'',page:line.page,firstX:line.xMin};
    }
    current.text=current.text?libJoinParts(current.text,text):text;
  });
  flush();
  return out;
}
var LIB_MAX_PDF_PAGES=2000;
/* 抽取页数上限：只用来兜住极端文件，并且一定会明确告诉用户「已截断」。 */
function libPdfPageLimit(pageCount){
  var total=Math.max(0,Number(pageCount)||0);
  var limit=Math.min(total,LIB_MAX_PDF_PAGES);
  return {limit:limit,total:total,truncated:limit<total};
}
var LIB_MAX_PDF_BLOCKS=4000;
/* 重复页眉 / 页脚过滤：同一段文字在多页的顶部或底部反复出现，就是版面装饰。
   pdf.js 的 y 从底部向上增长，所以页顶是大 y、页底是小 y。 */
function libFilterRepeatedFurniture(pages){
  var count={};
  pages.forEach(function(page){
    page.lines.forEach(function(line){
      if(!line.top&&!line.bottom)return;
      var key=String(line.text||'').replace(/\s+/g,' ').trim().toLowerCase();
      if(key.length<3)return;
      count[key]=(count[key]||0)+1;
    });
  });
  var threshold=Math.max(2,Math.ceil(pages.length*0.5));
  var furniture={};
  Object.keys(count).forEach(function(key){if(count[key]>=threshold)furniture[key]=true;});
  if(!Object.keys(furniture).length)return;
  pages.forEach(function(page){
    page.lines=page.lines.filter(function(line){
      if(!line.top&&!line.bottom)return true;
      var key=String(line.text||'').replace(/\s+/g,' ').trim().toLowerCase();
      return !furniture[key];
    });
  });
}
/* 用 pdf.js 在浏览器里抽取 PDF 文字，按行距/缩进/标点合并成段落块后回传后端入库。
   扫描版（抽不出文字）标记 needsOcr，入库后显示「待 OCR」。 */
async function extractPdfBlocks(file){
  var pdfjs=await libLoadPdfJs();
  var buffer=await file.arrayBuffer();
  var pdf=await pdfjs.getDocument({data:new Uint8Array(buffer)}).promise;
  var pageCount=pdf.numPages;
  var plan=libPdfPageLimit(pageCount);
  var truncated=plan.truncated;
  var pages=[];
  for(var p=1;p<=plan.limit;p++){
    var page=await pdf.getPage(p);
    var viewport=page.getViewport({scale:1});
    var content=await page.getTextContent();
    /* 按 y 坐标分组：pdf.js 的 item 顺序不一定按行，同一行的字块 y 接近。 */
    var lines=[];
    for(var i=0;i<content.items.length;i++){
      var item=content.items[i];
      if(!item.str||!item.str.trim())continue;
      var y=item.transform?item.transform[5]:0;
      var x=item.transform?item.transform[4]:0;
      var w=Number(item.width)||0;
      var line=null;
      for(var k=0;k<lines.length;k++){if(Math.abs(lines[k].y-y)<2.5){line=lines[k];break;}}
      if(!line){line={y:y,text:'',xMin:x,xMax:x+w};lines.push(line);}
      line.text+=(line.text?' ':'')+item.str;
      if(x<line.xMin)line.xMin=x;
      if(x+w>line.xMax)line.xMax=x+w;
    }
    /* 没有宽度信息时（少数 PDF），用字符长度粗略估算右边界。 */
    lines.forEach(function(line){
      line.text=String(line.text||'').replace(/\s+/g,' ').trim();
      if(line.xMax<=line.xMin)line.xMax=line.xMin+line.text.length*4;
    });
    var topZone=viewport.height*0.92,bottomZone=viewport.height*0.08;
    lines.forEach(function(line){
      line.page=p;
      line.top=line.y>=topZone;
      line.bottom=line.y<=bottomZone;
    });
    lines=lines.filter(function(line){return line.text.length>=2;});
    pages.push({page:p,width:viewport.width,height:viewport.height,lines:lines});
  }
  try{await pdf.destroy();}catch(e){}
  libFilterRepeatedFurniture(pages);
  var blocks=[];
  pages.forEach(function(page){
    var lines=page.lines.slice().sort(function(a,b){return b.y-a.y;});
    /* 双栏：先读左栏再读右栏，否则两栏会串成一段。 */
    var columns=libSplitColumns(lines,page.width);
    if(columns){
      var left=columns.left.slice().sort(function(a,b){return b.y-a.y;});
      var right=columns.right.slice().sort(function(a,b){return b.y-a.y;});
      lines=left.concat(right);
    }
    blocks=blocks.concat(libMergeLinesIntoParagraphs(lines,page.width));
  });
  var blockTruncated=false;
  if(blocks.length>LIB_MAX_PDF_BLOCKS){
    blocks=blocks.slice(0,LIB_MAX_PDF_BLOCKS);
    blockTruncated=true;
  }
  return {blocks:blocks,pages:pageCount,truncated:truncated||blockTruncated,limit:plan.limit};
}
var libPdfJsPromise=null;
function libLoadPdfJs(){
  if(libPdfJsPromise)return libPdfJsPromise;
  /* pdf.js 以同源真实文件提供（public/vendor/pdf-loader.mjs），用动态 import 加载：
     面板的 CSP 是 script-src 'self'，inline module 脚本和 blob: URL 都会被拦，只有同源文件可以。 */
  var runtime=window.__RSS_READER__||{};
  var base=runtime.base||'';
  var url=base+'/static/vendor/pdf-loader.mjs';
  libPdfJsPromise=import(url).then(function(mod){
    var lib=(mod&&mod.default)||window.__PDFJS__;
    if(!lib||typeof lib.getDocument!=='function')throw new Error('pdf.js 未正确加载');
    return lib;
  }).catch(function(e){
    libPdfJsPromise=null; /* 允许下次重试 */
    throw new Error('pdf.js 加载失败：'+((e&&e.message)||e));
  });
  return libPdfJsPromise;
}
async function submitLibImport(){
  var err=$('#libImportErr');if(err)err.textContent='';
  /* 类型自动识别：选了文件按扩展名，否则按链接内容。 */
  var title=$('#libImportTitle')?$('#libImportTitle').value.trim():'';
  var url=$('#libImportUrl')?$('#libImportUrl').value.trim():'';
  var picked=$('#libImportFile');
  var pickedFile=picked&&picked.files&&picked.files[0];
  var kind=pickedFile?libKindForFile(pickedFile):(url?libKindForUrl(url):'');
  if(pickedFile)url='';
  var go=$('#libImportGo');
  if(go){go.disabled=true;go.textContent='导入中…';}
  try{
    if(!kind)throw new Error(pickedFile?'不认识这个文件类型，目前支持 PDF、EPUB、MOBI、AZW3':'请选择文件，或填写链接 / arXiv 编号');
    var payload={kind:kind,title:title,url:url};
    var folderSel=$('#libImportFolder');
    if(folderSel&&folderSel.value&&folderSel.value!=='__new__')payload.folderId=folderSel.value;
    if(kind==='ebook'){
      var ebInput=$('#libImportFile');
      var ebFile=ebInput&&ebInput.files&&ebInput.files[0];
      if(!ebFile)throw new Error('请选择电子书文件');
      if(ebFile.size>64*1024*1024)throw new Error('电子书超过 64 MB 上限');
      payload.fileBase64=await readPdfAsBase64(ebFile);
      payload.filename=ebFile.name;
      /* 不用文件名占位标题：让后端用电子书里自带的书名 / 作者，没有再退回文件名。 */
      payload.title=title;
    }else if(kind==='pdf'){
      var input=$('#libImportFile');
      var file=input&&input.files&&input.files[0];
      if(!file)throw new Error('请选择 PDF 文件');
      if(file.size>64*1024*1024)throw new Error('PDF 超过 64 MB 上限');
      payload.pdfBase64=await readPdfAsBase64(file);
      if(!title)title=file.name.replace(/\.pdf$/i,'');
      payload.title=title;
      try{
        var extracted=await extractPdfBlocks(file);
        payload.blocks=extracted.blocks;
        payload.pages=extracted.pages;
        if(!extracted.blocks.length)payload.needsOcr=true;
        if(extracted.truncated)toast('PDF 较大，已抽取前 '+extracted.limit+' 页（共 '+extracted.pages+' 页），部分内容未导入');
      }catch(e){
        /* 抽取失败不阻断入库：PDF 原件仍会保存，标记待 OCR，主人之后可以重试。 */
        payload.needsOcr=true;
        toast('PDF 文字抽取失败，已按原件入库：'+e.message);
      }
    }else if(kind==='arxiv'){
      if(!url)throw new Error('请填写 arXiv 编号或链接');
      payload.arxivId=url;
    }else{
      if(!url)throw new Error('请填写网页链接');
      if(!/^https?:\/\//i.test(url))throw new Error('链接需以 http:// 或 https:// 开头');
    }
    var r=await api('/api/library/import',{method:'POST',body:JSON.stringify(payload),timeout:120000});
    closeLibImport();
    toast(r.updated?'文献已更新':'文献已入库');
    await loadLibrary(true);
    if(r.doc&&r.doc.id)await openLibraryDoc(r.doc.id);
  }catch(e){
    if(err)err.textContent=e.message;
    toast('导入失败：'+e.message);
  }finally{
    if(go){go.disabled=false;go.textContent='导入';}
  }
}

/* ---------- 阅读 ---------- */
/* ---------- 阅读位置：按文献记在本机浏览器里 ---------- */
var libPositionTimer=0;
function libScroller(){
  var box=$('#libBlocks');
  return box&&box.scrollHeight>box.clientHeight+4&&getComputedStyle(box).overflowY!=='visible'?box:$('#libReader');
}
function libReadPositions(){try{return JSON.parse(localStorage.getItem('rr_lib_positions'))||{};}catch(e){return {};}}
function libSavePosition(id){
  if(!id||S.libraryDocId!==id)return;
  var sc=libScroller();if(!sc)return;
  var top=sc.getBoundingClientRect().top;
  var all=libReadPositions();
  var pos={ratio:sc.scrollTop/Math.max(1,sc.scrollHeight-sc.clientHeight)};
  var blocks=document.querySelectorAll('#libBlocks [data-block]');
  for(var i=0;i<blocks.length;i++){
    var r=blocks[i].getBoundingClientRect();
    if(r.bottom>top+8){pos.block=blocks[i].getAttribute('data-block');pos.offset=r.top-top;break;}
  }
  all[id]=pos;
  try{localStorage.setItem('rr_lib_positions',JSON.stringify(all));}catch(e){}
}
/* 目录高亮：正文顶部往下 80px 以内、最靠后的那个章节标题就是当前章节。 */
function libUpdateTocActive(){
  var items=document.querySelectorAll('#list .lib-toc-item'),sc=libScroller();
  if(!items.length||!sc)return;
  var line=sc.getBoundingClientRect().top+80,active=null;
  for(var i=0;i<items.length;i++){
    var el=$('#libBlocks [data-block="'+items[i].getAttribute('data-lib-toc')+'"]');
    if(!el)continue;
    if(el.getBoundingClientRect().top>line)break;
    active=items[i];
  }
  var old=$('#list .lib-toc-item.active');
  if(old===active)return;
  if(old){old.classList.remove('active');old.removeAttribute('aria-current');}
  if(active){
    active.classList.add('active');active.setAttribute('aria-current','location');
    active.scrollIntoView({block:'nearest'});
  }
}
function libQueueSavePosition(){
  var id=S.libraryDocId;
  libUpdateReadingPosition();
  clearTimeout(libPositionTimer);
  libPositionTimer=setTimeout(function(){libSavePosition(id);},250);
  requestAnimationFrame(libUpdateTocActive);
}
function libUpdateReadingPosition(){
  var label=$('#libReadingPosition'),doc=S.libraryDoc,sc=libScroller();
  if(!label||!doc||!sc)return;
  if(document.body.classList.contains('lib-3d-open'))return;
  var top=sc.getBoundingClientRect().top+12;
  var pages=Array.from(document.querySelectorAll('#libBlocks .lib-pdf-page'));
  if(pages.length){
    var current=pages.find(function(el){return el.getBoundingClientRect().bottom>top;})||pages[pages.length-1];
    label.textContent=current.getAttribute('data-pdf-page')+' / '+pages.length;
    return;
  }
  var max=Math.max(1,sc.scrollHeight-sc.clientHeight);
  var progress=Math.round(Math.min(1,Math.max(0,sc.scrollTop/max))*100);
  var chapter='';
  if(doc.kind==='ebook'){
    var blocks=Array.from(document.querySelectorAll('#libBlocks .lib-block'));
    var active=blocks[0]?blocks[0].getAttribute('data-block'):'';
    blocks.forEach(function(el){if(el.getBoundingClientRect().top<=top)active=el.getAttribute('data-block');});




    var order=new Map((doc.blocks||[]).map(function(b,i){return [b.id,i];}));
    var tocItems=(doc.toc||[]).slice().sort(function(a,b){return (order.get(a.blockId)??-1)-(order.get(b.blockId)??-1);});
    tocItems.forEach(function(item){
      if(order.has(item.blockId)&&order.get(item.blockId)<=(order.get(active)||0))chapter=item.title;
    });
  }
  label.textContent=(chapter?chapter+' · ':'')+progress+'%';
}
function libRestorePosition(id){
  var pos=libReadPositions()[id],sc=libScroller();
  if(!sc)return;
  if(!pos){sc.scrollTop=0;return;}
  var el=pos.block&&$('#libBlocks [data-block="'+pos.block+'"]');
  if(el)sc.scrollTop+=el.getBoundingClientRect().top-sc.getBoundingClientRect().top-pos.offset;
  else sc.scrollTop=pos.ratio*(sc.scrollHeight-sc.clientHeight);
}
var libOpenRequest=0;
var libStatusWrites=new Map();
async function openLibraryDoc(id){
  var request=++libOpenRequest;
  try{
    var findBar=$('#libFindBar');if(findBar&&!findBar.hidden)$('#libFindClose').click();
    var sameDoc=S.libraryDocId===id;
    var r=await api('/api/library/doc?id='+encodeURIComponent(id));
    if(request!==libOpenRequest)return;
    if(!sameDoc)S.libViewMode='pages'; /* 每打开一篇新文献都先按原页显示 */
    S.libraryDoc=r;S.libraryDocId=r.id;
    var status=r.readingStatus==='read'?'read':'reading';
    updateLibReadingStatus(r.id,status,true);
    if(!sameDoc){S.libraryQaHistory=Array.isArray(r.qa)?r.qa:[];libShowTab('marks');}
    renderLibQaHistory();
    S.libraryTranslations={};
    libTranslationLanguages={};
    libTranslationProviders={};
    S.libraryHighlights=Array.isArray(r.highlights)?r.highlights:[];
    S.libraryNotes=Array.isArray(r.notes)?r.notes:[];
    /* 记住打开文献之前所在的订阅视图：文献列表现在常驻侧边栏，没有单独的列表页可回，
       关闭阅读区时要回到这里。已经在读另一篇文献时不要覆盖。 */
    if(S.feed!=='library')S.libraryPrevFeed=S.feed;
    S.feed='library';
    document.body.classList.add('library-open');
    $('.body').classList.add('library-open');
    renderNav();renderLibraryList();renderLibraryToc();renderLibraryReader();
    libRestorePosition(r.id);
    libUpdateTocActive();
    await restoreLibTranslationMarks(r);
    if(request!==libOpenRequest||S.libraryDocId!==r.id)return;
    /* 有未翻译的段落时自动补译（逐段，带缓存）。 */
    /* 整本书动辄上千段，逐段调用翻译接口既慢又费额度：超过 60 段就不自动翻译，
       等主人点「翻译全文」或选中段落再翻。 */
    if((r.blocks||[]).length<=60)translateLibraryDoc(false);
  }catch(e){toast('打开文献失败：'+e.message);}
}
async function updateLibReadingStatus(id,status,opened){
  var previous=libStatusWrites.get(id)||Promise.resolve();
  var write=previous.catch(function(){}).then(function(){
    return api('/api/library/status',{method:'POST',body:JSON.stringify({docId:id,status:status,opened:!!opened})});
  });
  libStatusWrites.set(id,write);
  try{
    var r=await write;
    var item=(S.libraryDocs||[]).find(function(d){return d.id===id;});
    if(item)Object.assign(item,r.doc);
    if(S.libraryDocId===id&&S.libraryDoc)Object.assign(S.libraryDoc,r.doc);
    renderLibraryList();
  }catch(e){toast('阅读状态保存失败：'+e.message);}
  finally{if(libStatusWrites.get(id)===write)libStatusWrites.delete(id);}
}
/* 关掉文献阅读区。restore=false 表示调用方马上要切到别的订阅视图，这里就不必再恢复上一个视图
   （否则会把上一个视图白白加载一遍）。 */
function closeLibraryDoc(restore){
  ++libOpenRequest;
  var findBar=$('#libFindBar');if(findBar&&!findBar.hidden)$('#libFindClose').click();
  if(document.body.classList.contains('lib-3d-open'))libExit3d(false);
  S.libraryDocId='';S.libraryDoc=null;
  S.libraryTranslations={};S.libraryHighlights=[];S.libraryNotes=[];
  document.body.classList.remove('library-open');
  var b=$('.body');if(b)b.classList.remove('library-open');
  var lr=$('#libReader');if(lr)lr.hidden=true;
  renderLibraryToc();
  if(S.feed==='library'){
    S.feed=S.libraryPrevFeed||'all';
    S.libraryPrevFeed='';
    if(restore!==false)restoreViewAfterLibrary();
  }
  renderNav();renderLibraryList();
}
/* 回到打开文献之前的订阅视图，并把文章列表那一栏重新画出来。 */
function restoreViewAfterLibrary(){
  var feed=S.feed;
  S.idx=0;
  setChannelName(feed==='all'?(curSrc()?curSrc().name:'全部订阅'):(feed==='starred'?'全部订阅 · 收藏':feed==='unread'?'全部订阅 · 未读':feed==='recommended'?'为你推荐':'全部订阅'));
  var box=$('#list');if(box)box.innerHTML='<div class="empty"><b>正在加载…</b>请稍候</div>';
  if(feed==='all')loadFeed(false);else loadGlobalView(false);
}
function libBlockType(tag){return /^(h[1-6])$/.test(tag)?tag:'p';}
function renderLibraryReader(){
  var lr=$('#libReader');if(!lr)return;
  var doc=S.libraryDoc;
  if(!doc){lr.hidden=true;return;}
  if(document.body.classList.contains('lib-3d-open'))libExit3d(false);
  lr.hidden=false;
  var status=$('#libReadingStatus');
  if(status)status.value=doc.readingStatus==='unread'?'reading':(doc.readingStatus||'reading');
  lr.setAttribute('data-document-kind',doc.kind||'');
  var head=$('#libHead');
  if(head){
    var meta=(doc.author?esc(doc.author):'')+(doc.source?' · '+esc(doc.source):'')+(doc.pages?' · '+doc.pages+' 页':'');
    head.innerHTML='<h2>'+esc(doc.title)+'</h2><div class="meta">'+meta+
      (doc.url?' · <a href="'+esc(doc.url)+'" target="_blank" rel="noopener">原文链接 ↗</a>':'')+
      (doc.needsOcr?' · <span class="lib-tag ocr">扫描版，待 OCR</span>':'')+'</div>';
  }
  var metaEl=$('#libDocMeta');
  var pagesMode=libViewMode(doc)==='pages';
  if(metaEl)metaEl.textContent=pagesMode?(doc.pages?doc.pages+' 页 · 原页显示':'原页显示'):(doc.blocks||[]).length+' 段';
  var vm=$('#libViewMode');
  if(vm){
    vm.hidden=!libCanShowPages(doc);
    vm.textContent=pagesMode?'切换到文字模式':'显示 PDF 原页';
    vm.title=pagesMode?'按抽取 / OCR 出来的文字阅读，可逐段翻译':'按 PDF 原来的页面样子显示';
  }
  var b3=$('#lib3dBtn');
  if(b3){b3.hidden=!libCanShowPages(doc)||doc.kind!=='pdf'||document.body.classList.contains('lib-3d-open');b3.title='以立体书的形式翻页阅读';}
  var ta=$('#libTranslateAll');
  if(ta)ta.hidden=pagesMode;
  renderLibBlocks();
  syncLibOcrButton();
}
/* PDF 默认按原页显示（主人要求：先以 PDF 形式加载，需要翻译时再走文字 / OCR）。 */
function libCanShowPages(doc){
  if(!doc||doc.kind!=='pdf')return false;
  var d=(S.libraryDocs||[]).find(function(x){return x.id===doc.id;});
  return !!(d&&d.hasFile);
}
function libViewMode(doc){
  return libCanShowPages(doc)?(S.libViewMode||'pages'):'text';
}
var libPdfRenderToken=0;
var libPdfObserver=null;
/* 用 pdf.js 把原件逐页画出来：先放占位块撑出滚动高度，页面进入视口附近才真正渲染，
   几百页的书也不会一次画完。 */
async function renderLibPdfPages(doc){
  var box=$('#libBlocks');if(!box)return;
  var token=++libPdfRenderToken;
  box.innerHTML='<div class="lib-empty">正在加载 PDF…</div>';
  var runtime=window.__RSS_READER__||{};
  var base=runtime.base||'';
  var headers={};
  if(runtime.token)headers['x-pandora-rss-reader-token']=runtime.token;
  var r;
  try{r=await fetch(base+'/api/library/file?id='+encodeURIComponent(doc.id),{headers:headers});}
  catch(e){r=null;}
  if(token!==libPdfRenderToken)return;
  if(!r||!r.ok){
    var j=r?await r.json().catch(function(){return {};}):{};
    box.innerHTML='<div class="lib-empty">无法加载 PDF 原件：'+esc((j&&j.error)||('HTTP '+(r?r.status:'网络错误')))+'<br>可以点「切换到文字模式」阅读已抽取的文字。</div>';
    return;
  }
  var pdf;
  try{
    var pdfjs=await libLoadPdfJs();
    pdf=await pdfjs.getDocument({data:new Uint8Array(await r.arrayBuffer())}).promise;
  }catch(e){
    if(token!==libPdfRenderToken)return;
    box.innerHTML='<div class="lib-empty">PDF 解析失败：'+esc(e.message)+'</div>';
    return;
  }
  if(token!==libPdfRenderToken){try{await pdf.destroy();}catch(e){}return;}
  var first=await pdf.getPage(1);
  var vp=first.getViewport({scale:1});
  var ratio=vp.height/vp.width;
  var html='';
  for(var p=1;p<=pdf.numPages;p++){
    html+='<div class="lib-pdf-page" data-pdf-page="'+p+'" style="aspect-ratio:'+vp.width+' / '+vp.height+'"><div class="lib-pdf-ph">'+p+'</div></div>';
  }
  box.innerHTML=html;
  if(libPdfObserver)libPdfObserver.disconnect();
  libUpdateReadingPosition();
  libPdfObserver=new IntersectionObserver(function(entries){
    entries.forEach(function(en){
      if(!en.isIntersecting)return;
      libPdfObserver.unobserve(en.target);
      drawLibPdfPage(pdf,en.target);
    });
  },{rootMargin:'800px 0px'});
  Array.from(box.querySelectorAll('.lib-pdf-page')).forEach(function(el){libPdfObserver.observe(el);});
}
async function drawLibPdfPage(pdf,el){
  var p=Number(el.getAttribute('data-pdf-page'))||1;
  try{
    var page=await pdf.getPage(p);
    var width=Math.max(320,el.clientWidth||800);
    var base=page.getViewport({scale:1});
    var scale=Math.min(2.5,width/base.width*(window.devicePixelRatio||1));
    var vp=page.getViewport({scale:scale});
    var canvas=document.createElement('canvas');
    canvas.width=Math.round(vp.width);canvas.height=Math.round(vp.height);
    var ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    await page.render({canvasContext:ctx,viewport:vp}).promise;
    el.innerHTML='';el.appendChild(canvas);
  }catch(e){
    el.innerHTML='<div class="lib-empty">第 '+p+' 页渲染失败</div>';
  }
}
/* ---- 3D 阅读：用 CSS 3D 变换做双页展开与翻页，页面纹理复用 pdf.js 渲染，不引入新依赖。 ---- */
/* ---- 3D 阅读（three.js）：纸张是分段网格，翻页时按 Folio bend.js 的铰接链思路连续弯曲。 ---- */
var lib3d={pdf:null,docId:'',page:1,spread:1,cache:new Map(),turning:false,token:0,three:null,scene:null,camera:null,renderer:null,book:null,leaf:null,leaves:[],textures:new Map(),raf:0,
  thick:0,camDist:0,camPitch:.52,camYaw:0,leftStack:null,rightStack:null,rotating:null,sel:null,marks:[],textLayer:{},hover:null};
var lib3dThreePromise=null;
function libLoadThree(){
  if(lib3dThreePromise)return lib3dThreePromise;
  var runtime=window.__RSS_READER__||{},base=runtime.base||'';
  lib3dThreePromise=import(base+'/static/vendor/three-loader.mjs').then(function(mod){
    var T=mod&&mod.default?mod.default:window.__THREE__;
    if(!T||!T.WebGLRenderer)throw new Error('three.js 未正确加载');
    return T;
  }).catch(function(e){lib3dThreePromise=null;throw new Error('three.js 加载失败：'+((e&&e.message)||e));});
  return lib3dThreePromise;
}
function lib3dSpreadCount(total){return Math.ceil(total/2);}
/* 把某一页渲染成 canvas 作为纹理来源；缓存 canvas，超过范围返回 null。 */
async function lib3dRenderPage(page){
  if(!page)return null;
  if(lib3d.cache.has(page))return lib3d.cache.get(page);
  var pdf=lib3d.pdf,token=lib3d.token;
  var pg=await pdf.getPage(page);
  var base=pg.getViewport({scale:1});
  /* 按页面原始比例渲染到 1400px 高，作为 3D 纸张的纹理。 */
  var targetH=1400,scale=targetH/base.height;
  var vp=pg.getViewport({scale:scale});
  var canvas=document.createElement('canvas');
  canvas.width=Math.round(vp.width);canvas.height=Math.round(vp.height);
  var ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  await pg.render({canvasContext:ctx,viewport:vp}).promise;
  if(token!==lib3d.token){canvas.width=0;return null;}
  lib3d.cache.set(page,canvas);
  /* 清理离当前页太远的缓存画布，并同步释放纹理 Map 里不再被任何叶子引用的纹理，
     避免长时间翻页时纹理对象随翻过的页面持续累积。 */
  Array.from(lib3d.cache.keys()).forEach(function(k){
    if(Math.abs(k-lib3d.page)<=6)return;
    var canvas=lib3d.cache.get(k);
    lib3d.cache.delete(k);
    var tex=lib3d.textures.get(canvas);
    if(tex&&!lib3dLeafUsesTexture(tex))tex.dispose();
    lib3d.textures.delete(canvas);
  });
  return canvas;
}
/* 程序生成暖木桌面纹理：底色加随机木纹条纹和细微噪点，避免纯色平面的塑料感。 */
function lib3dMakeDeskTexture(T){
  var c=document.createElement('canvas');c.width=512;c.height=512;
  var ctx=c.getContext('2d');
  var grad=ctx.createLinearGradient(0,0,512,512);
  grad.addColorStop(0,'#5a4433');grad.addColorStop(.5,'#4e3a2b');grad.addColorStop(1,'#43301f');
  ctx.fillStyle=grad;ctx.fillRect(0,0,512,512);
  /* 木纹：沿水平方向的长条纹，深浅随机，带轻微弯曲。 */
  for(var i=0;i<90;i++){
    var y=Math.random()*512,shade=0.5+Math.random()*0.5;
    ctx.strokeStyle='rgba(' + Math.round(90*shade) + ',' + Math.round(64*shade) + ',' + Math.round(44*shade) + ',' + (0.12+Math.random()*0.2) + ')';
    ctx.lineWidth=0.6+Math.random()*2.2;
    ctx.beginPath();ctx.moveTo(0,y);
    for(var x=0;x<=512;x+=32)ctx.lineTo(x,y+Math.sin(x*0.02+i)*3+(Math.random()-0.5)*2);
    ctx.stroke();
  }
  /* 细微噪点，打散过于平滑的表面。 */
  for(var n=0;n<2600;n++){
    ctx.fillStyle='rgba(0,0,0,' + (Math.random()*0.06) + ')';
    ctx.fillRect(Math.random()*512,Math.random()*512,1.4,1.4);
  }
  var t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;
  t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(2,2);t.anisotropy=4;
  return t;
}
/* 程序生成页堆侧面纹理：密集的细横线模拟一叠纸的边缘层次。 */
function lib3dMakeStackTexture(T){
  var c=document.createElement('canvas');c.width=64;c.height=256;
  var ctx=c.getContext('2d');
  ctx.fillStyle='#efe8db';ctx.fillRect(0,0,64,256);
  for(var y=0;y<256;y+=2){
    var shade=0.82+Math.random()*0.18;
    ctx.strokeStyle='rgba(' + Math.round(200*shade) + ',' + Math.round(188*shade) + ',' + Math.round(168*shade) + ',0.9)';
    ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(0,y+Math.random());ctx.lineTo(64,y+Math.random());ctx.stroke();
  }
  var t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;
  t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=4;
  return t;
}
/* 判断纹理是否仍被当前场景里的某张叶子使用（正面、反面或独占翻转纹理）。 */
function lib3dLeafUsesTexture(tex){
  return lib3d.leaves.some(function(l){
    return (l.front.material.map===tex)||(l.back.material.map===tex)||
      (l.ownedTextures||[]).some(function(t){return t===tex;});
  });
}
/* 一张「叶」：正面和反面各贴一页，沿横向 SEG 段弯曲。t=0 平放在右侧，t=1 平放在左侧。 */
var LIB3D_SEG=28;
function lib3dMakeLeaf(T,W,H){
  var cols=LIB3D_SEG+1;
  var geo=new T.PlaneGeometry(W,H,LIB3D_SEG,1);
  /* PlaneGeometry 的顶点按行排列，只有两行，每行 cols 个。把 uv 和位置索引记住。 */
  var pos=geo.attributes.position;
  /* 正面和反面各一个 mesh，共享同一份几何体，弯曲时一起变形。 */
  var front=new T.Mesh(geo,new T.MeshStandardMaterial({roughness:.92,side:T.FrontSide}));
  var back=new T.Mesh(geo,new T.MeshStandardMaterial({roughness:.92,side:T.BackSide}));
  front.castShadow=true;front.receiveShadow=true;
  var group=new T.Group();group.add(front);group.add(back);
  /* PlaneGeometry 在 x-y 平面；绕 x 轴转 -90° 让纸平铺在桌面上，局部 +y 变成世界 -z，局部 +z 变成世界 +y。 */
  group.rotation.x=-Math.PI/2;
  /* 记住每一列原始的 y（两行），弯曲时在此基础上叠加下垂，避免重复累加。 */
  var baseY=new Float32Array(pos.count);
  for(var i=0;i<pos.count;i++)baseY[i]=pos.getY(i);
  return {front:front,back:back,group:group,W:W,H:H,cols:cols,pos:pos,geo:geo,baseY:baseY};
}
/* 纸张侧边：把弯曲后每一列的上下边缘连成一条窄带，翻页时能看到纸的厚度。 */
function lib3dMakeEdge(T,leaf){
  var n=leaf.cols,geo=new T.BufferGeometry();
  var arr=new Float32Array(n*2*3);
  geo.setAttribute('position',new T.BufferAttribute(arr,3));
  var idx=[];
  for(var i=0;i<n-1;i++){var a=i*2;idx.push(a,a+1,a+2,a+1,a+3,a+2);}
  geo.setIndex(idx);
  var mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color:0xf3eee4,roughness:.9,side:T.DoubleSide}));
  leaf.group.add(mesh);leaf.edge=mesh;leaf.edgeArr=arr;
  return mesh;
}
function lib3dUpdateEdge(leaf,thick){
  if(!leaf.edge)return;
  var pos=leaf.pos,arr=leaf.edgeArr,n=leaf.cols;
  for(var i=0;i<n;i++){
    var x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
    arr[i*6]=x;arr[i*6+1]=y;arr[i*6+2]=z;
    arr[i*6+3]=x;arr[i*6+4]=y;arr[i*6+5]=z-thick;
  }
  leaf.edge.geometry.attributes.position.needsUpdate=true;
  leaf.edge.geometry.computeVertexNormals();
}
/* 核心：按进度 t 和弯曲量 bend 重排顶点。
   每段角度在「右平躺」(0) 与「左平躺」(π) 之间插值，并向自由边缘叠加滞后弯曲，再把角度积分成 x,z。 */
function lib3dBendLeaf(leaf,t,bend,sag){
  var pos=leaf.pos,cols=leaf.cols,W=leaf.W;
  var angle=new Float32Array(cols),x=new Float32Array(cols),z=new Float32Array(cols);
  for(var i=0;i<cols;i++){
    var u=i/(cols-1);
    /* 边缘滞后：自由边缘比书脊晚转，形成纸的弧度；中段弯曲最强。 */
    var lag=bend*Math.pow(u,1.5)*Math.sin(Math.PI*Math.min(1,Math.max(0,t)));
    var tt=Math.max(0,Math.min(1,t-lag));
    angle[i]=Math.PI*tt;
  }
  /* 从书脊向外积分。t=0 向 +x 展开（右页），t=1 向 -x 展开（左页）。 */
  x[0]=0;z[0]=0;
  for(var i=1;i<cols;i++){
    var ds=W/(cols-1);
    var a=(angle[i-1]+angle[i])/2;
    x[i]=x[i-1]+Math.cos(a)*ds;
    z[i]=z[i-1]+Math.sin(a)*ds;
  }
  /* 重力下垂：自由边缘在半空时往下垂一点，落下时恢复。 */
  var air=Math.sin(Math.PI*t);
  for(var i=0;i<cols;i++){
    var u=i/(cols-1);
    var dy=leaf.baseY[i],dy2=leaf.baseY[i+cols];
    pos.setXYZ(i,x[i],dy,z[i]-sag*air*u*u);
    pos.setXYZ(i+cols,x[i],dy2,z[i]-sag*air*u*u);
  }
  pos.needsUpdate=true;
  leaf.geo.computeVertexNormals();
  lib3dUpdateEdge(leaf,lib3d.thick||0);
}
/* 一页的纹理：正面用 front，反面用 back（镜像）。同一页面 canvas 复用同一纹理对象，避免重复创建。
   flip（左页）时正面要贴到反面网格并左右翻转，这种纹理是独占的、不进复用 Map，由调用方负责释放。 */
function lib3dLeafMaterial(T,front,back,flip){
  function tex(c){
    if(!c)return null;
    /* 同一 canvas 已有纹理就复用，防止翻页时同一页重复建纹理导致 Map 膨胀。 */
    if(lib3d.textures.has(c))return lib3d.textures.get(c);
    /* pdf.js 画布的原点在左上，PlaneGeometry 的 v=0 在底部，所以要翻转 Y。 */
    var t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;t.flipY=true;
    lib3d.textures.set(c,t);return t;
  }
  /* flip 正面纹理：左右翻转，独占，不进 Map。 */
  var frontMap=null;
  if(flip&&front){
    frontMap=new T.CanvasTexture(front);
    frontMap.colorSpace=T.SRGBColorSpace;frontMap.anisotropy=4;frontMap.flipY=true;
    frontMap.wrapS=T.RepeatWrapping;frontMap.repeat.x=-1;frontMap.offset.x=1;frontMap.needsUpdate=true;
  }else frontMap=tex(front);
  /* 反面纹理：左右翻转，这样从背面看到的内容方向正确。反面用独立纹理对象，repeat 与正面不同。 */
  var backMap=null;
  if(back){
    backMap=lib3d.textures.has(back)?lib3d.textures.get(back):null;
    if(!backMap){backMap=new T.CanvasTexture(back);backMap.colorSpace=T.SRGBColorSpace;backMap.anisotropy=4;backMap.flipY=true;
      backMap.wrapS=T.RepeatWrapping;backMap.repeat.x=-1;backMap.offset.x=1;lib3d.textures.set(back,backMap);}
  }
  return {frontMap:frontMap,backMap:backMap};
}
async function lib3dBuildScene(T){
  var stage=$('#lib3dStage'),panel=$('#lib3d');
  stage.innerHTML='';
  /* 纸张按 PDF 第一页的实际比例贴满舞台高度的 86%，宽度由比例推算。 */
  var first=await lib3d.pdf.getPage(1),fv=first.getViewport({scale:1});
  var ratio=fv.height/fv.width;
  var H=stage.clientHeight*0.86,W=H/ratio;
  lib3d.thick=H*0.004;
  var renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
  renderer.setSize(stage.clientWidth,stage.clientHeight);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.05;
  stage.appendChild(renderer.domElement);
  var scene=new T.Scene();
  var camera=new T.PerspectiveCamera(26,stage.clientWidth/stage.clientHeight,1,8000);
  /* 默认俯角约 62°，小 FOV 加远距离减少透视变形，页面接近正对屏幕，阅读优先。 */
  lib3d.camDist=H*2.7;lib3d.camPitch=1.08;lib3d.camYaw=0;lib3d.camTargetY=H*0.04;
  lib3dUpdateCamera(camera);
  /* 灯光：暖色主光从左上方来并投射柔和阴影，冷色补光从右侧补亮纸面，
     半球光模拟桌面反射的暖色环境光，让纸面有自然的明暗层次。 */
  var key=new T.DirectionalLight(0xffe9c4,1.6);key.position.set(-W*0.9,H*1.9,H*1.2);key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);
  key.shadow.camera.left=-W*1.6;key.shadow.camera.right=W*1.6;
  key.shadow.camera.top=H*1.6;key.shadow.camera.bottom=-H*1.6;
  key.shadow.camera.near=1;key.shadow.camera.far=H*6;
  key.shadow.bias=-0.0004;key.shadow.radius=6;
  scene.add(key);
  var fill=new T.DirectionalLight(0xd8e2ff,.45);fill.position.set(W*1.1,H*0.9,-H*0.5);scene.add(fill);
  scene.add(new T.HemisphereLight(0xfff2df,0x4a3826,.55));
  /* 桌面：暖木色，带程序生成的木纹和轻微粗糙度变化，书下有接触阴影。 */
  var deskTex=lib3dMakeDeskTexture(T);
  var desk=new T.Mesh(new T.PlaneGeometry(W*7,H*5),new T.MeshStandardMaterial({map:deskTex,color:0xffffff,roughness:.82,metalness:0}));
  desk.rotation.x=-Math.PI/2;desk.position.y=-H*0.035;desk.receiveShadow=true;scene.add(desk);
  lib3d.deskTexture=deskTex;
  /* 书本整体放进一个组，旋转视角时旋转这个组，而不是相机，这样阴影和光照保持稳定。 */
  var book=new T.Group();scene.add(book);
  /* 封面加厚并带内衬，看起来像硬壳精装而不是平板。 */
  var coverThick=lib3d.thick*7;
  var cover=new T.Mesh(new T.BoxGeometry(W*2.14,coverThick,H*1.08),new T.MeshStandardMaterial({color:0x5d3f28,roughness:.72,metalness:.04}));
  cover.position.set(0,-coverThick/2-lib3d.thick,0);cover.receiveShadow=true;cover.castShadow=true;book.add(cover);
  var liner=new T.Mesh(new T.BoxGeometry(W*2.02,lib3d.thick*1.2,H*1.0),new T.MeshStandardMaterial({color:0x8a6a4a,roughness:.85}));
  liner.position.set(0,-lib3d.thick*0.4,0);liner.receiveShadow=true;book.add(liner);
  /* 书脊：半圆弧面贴在中缝下方，弧面朝外，颜色比封面深一档。 */
  var spine=new T.Mesh(new T.CylinderGeometry(lib3d.thick*7,lib3d.thick*7,H*1.08,24,1,false,0,Math.PI),
    new T.MeshStandardMaterial({color:0x4a3220,roughness:.8}));
  spine.rotation.z=Math.PI/2;spine.rotation.y=Math.PI/2;spine.position.set(0,-coverThick/2-lib3d.thick,0);
  book.add(spine);
  /* 左右两边的页堆：侧面用程序生成的纸张层次纹理，顶面保持浅色。 */
  var stackSideTex=lib3dMakeStackTexture(T);
  var stackMat=new T.MeshStandardMaterial({color:0xf1ebe0,roughness:.95});
  var stackSide=new T.MeshStandardMaterial({map:stackSideTex,roughness:.9});
  var leftStack=new T.Mesh(new T.BoxGeometry(W,1,H),[stackSide,stackSide,stackMat,stackMat,stackSide,stackSide]);
  var rightStack=new T.Mesh(new T.BoxGeometry(W,1,H),[stackSide,stackSide,stackMat,stackMat,stackSide,stackSide]);
  leftStack.position.set(-W/2,0,0);rightStack.position.set(W/2,0,0);
  leftStack.castShadow=rightStack.castShadow=true;book.add(leftStack);book.add(rightStack);
  lib3d.stackTexture=stackSideTex;
  lib3d.three=T;lib3d.renderer=renderer;lib3d.scene=scene;lib3d.camera=camera;lib3d.W=W;lib3d.H=H;
  lib3d.book=book;lib3d.leftStack=leftStack;lib3d.rightStack=rightStack;
  lib3d.leaves=[];
  lib3dAnimateLoop();
}
function lib3dUpdateCamera(camera){
  var c=camera||lib3d.camera;if(!c)return;
  var d=lib3d.camDist,p=lib3d.camPitch,y=lib3d.camYaw;
  var ty=lib3d.camTargetY||0;
  c.position.set(Math.sin(y)*Math.cos(p)*d,Math.sin(p)*d,Math.cos(y)*Math.cos(p)*d);
  c.lookAt(0,ty,0);
}
/* 根据当前翻到第几页更新两侧页堆的厚度：没翻过的纸在右边，翻过的在左边。 */
function lib3dUpdateStacks(){
  var b=lib3d.book;if(!b||!lib3d.pdf)return;
  var total=lib3dSpreadCount(lib3d.pdf.numPages),done=lib3d.spread-1,rest=total-done;
  var per=Math.min(lib3d.H*0.03,lib3d.thick*2.2),maxH=lib3d.H*0.18;
  var lh=Math.min(maxH,Math.max(lib3d.thick,done*per)),rh=Math.min(maxH,Math.max(lib3d.thick,rest*per));
  lib3d.leftStack.scale.y=lh;lib3d.leftStack.position.y=lh/2;
  lib3d.rightStack.scale.y=rh;lib3d.rightStack.position.y=rh/2;
}
function lib3dAnimateLoop(){
  cancelAnimationFrame(lib3d.raf);
  function frame(){
    lib3d.raf=requestAnimationFrame(frame);
    if(!lib3d.renderer)return;
    lib3d.renderer.render(lib3d.scene,lib3d.camera);
  }
  frame();
}
function lib3dAddLeaf(front,back,t,bend,sag,flip){
  var T=lib3d.three;if(!T)return null;
  var leaf=lib3dMakeLeaf(T,lib3d.W,lib3d.H);
  lib3dMakeEdge(T,leaf);
  var maps=lib3dLeafMaterial(T,front,back,flip);
  /* 左页的顶点向 -x 展开，几何相当于镜像，从上方看到的是反面材质；正面贴到反面网格上。
     flip 正面纹理是独占的（不进复用 Map），记入 ownedTextures，随叶子释放一起 dispose。 */
  var frontMesh=flip?leaf.back:leaf.front;
  frontMesh.material.map=maps.frontMap;frontMesh.material.needsUpdate=true;
  leaf.back.material.map=maps.backMap;leaf.back.material.needsUpdate=true;
  if(flip&&maps.frontMap)leaf.ownedTextures=[maps.frontMap];
  lib3dBendLeaf(leaf,t,bend,sag);
  /* 静止的叶子贴在页堆顶面，翻页中的叶子略微抬高。 */
  var stackY=t===0?(lib3d.rightStack?lib3d.rightStack.position.y+lib3d.rightStack.scale.y/2:lib3d.thick):0;
  var stackL=t===1?(lib3d.leftStack?lib3d.leftStack.position.y+lib3d.leftStack.scale.y/2:lib3d.thick):0;
  leaf.group.position.y=Math.max(lib3d.thick*2,stackY,stackL)+(t>0&&t<1?lib3d.thick*3:0);
  lib3d.book.add(leaf.group);
  lib3d.leaves.push(leaf);
  return leaf;
}
/* 释放所有叶子：几何、材质、叶子独占的翻转纹理，并清理 Map 里不再被剩余叶子引用的纹理。
   复用纹理（正向/反面共享）只在退出 3D 时统一 dispose，避免误删仍被引用的对象。 */
function lib3dClearLeaves(){
  lib3d.leaves.forEach(function(l){
    lib3d.book.remove(l.group);
    l.geo.dispose();l.front.material.dispose();l.back.material.dispose();
    if(l.edge){l.edge.geometry.dispose();l.edge.material.dispose();}
    (l.ownedTextures||[]).forEach(function(t){t.dispose();});
  });
  lib3d.leaves=[];
}
async function lib3dShow(spread,animate){
  var pdf=lib3d.pdf;
  if(!pdf||lib3d.turning)return;
  var spreads=lib3dSpreadCount(pdf.numPages);
  spread=Math.max(1,Math.min(spreads,spread));
  var left=spread*2-1,right=spread*2;
  var dir=spread>lib3d.spread?1:(spread<lib3d.spread?-1:0);
  var token=++lib3d.token;
  lib3d.turning=!!(animate&&dir);
  var imgs={};
  var pages=[left,right];
  if(lib3d.turning)pages.push(left-dir*2,right-dir*2);
  await Promise.all(pages.map(async function(p){imgs[p]=await lib3dRenderPage(p);}));
  if(token!==lib3d.token)return;
  var prevSpread=lib3d.spread;
  /* 正在翻的叶需要的旧页：在更新 spread 之前先把它们渲染出来。 */
  if(lib3d.turning){
    var oldPages=dir>0?[prevSpread*2]:[prevSpread*2-1];
    await Promise.all(oldPages.map(async function(p){if(!imgs[p])imgs[p]=await lib3dRenderPage(p);}));
    if(token!==lib3d.token)return;
  }
  lib3d.spread=spread;lib3d.page=left;
  var info=$('#lib3dPageInfo');
  if(info)info.textContent=(right<=pdf.numPages?'第 '+left+'–'+right+' 页':'第 '+left+' 页')+' · 共 '+pdf.numPages+' 页';
  var pv=$('#lib3dPrev'),nx=$('#lib3dNext');
  if(pv)pv.disabled=spread<=1;
  if(nx)nx.disabled=spread>=spreads;
  if(!lib3d.turning||!animate){lib3dPaintStatic(imgs,left,right);return;}
  /* 翻页：正在翻的那张叶从一侧转到另一侧，其余叶静止。 */
  var turningLeaf,staticFront,staticBack,turningFront,turningBack;
  if(dir>0){
    /* 向后翻：当前右页（prevRight）是叶的正面，翻过去后背面是新左页。 */
    turningFront=imgs[prevSpread*2];turningBack=imgs[left];
    staticFront=imgs[right];staticBack=null;
    lib3dClearLeaves();
    var rightLeaf=lib3dAddLeaf(staticFront,null,0,0,0);
    turningLeaf=lib3dAddLeaf(turningFront,turningBack,0,0.35,lib3d.H*0.06);
  }else{
    /* 向前翻：复用向后翻的动画，但页面对调。开始时右侧显示新右页，翻过去后左侧显示原左页。 */
    turningFront=imgs[prevSpread*2-1];turningBack=imgs[right];
    lib3dClearLeaves();
    lib3dAddLeaf(imgs[left],null,1,0,0,true);
    turningLeaf=lib3dAddLeaf(turningFront,turningBack,0,0.35,lib3d.H*0.06);
  }
  await lib3dAnimateTurn(turningLeaf,1,token);
  if(token!==lib3d.token)return;
  lib3d.turning=false;
  lib3dPaintStatic(imgs,left,right);
}
function lib3dPaintStatic(imgs,left,right){
  lib3dClearLeaves();
  if(imgs[left])lib3dAddLeaf(imgs[left],null,1,0,0,true);
  if(imgs[right])lib3dAddLeaf(imgs[right],null,0,0,0);
}
/* 逐帧驱动翻页，带轻微过冲回弹。 */
function lib3dAnimateTurn(leaf,dir,token){
  if(!leaf)return Promise.resolve(false);
  return new Promise(function(resolve){
    var start=null,DUR=820;
    function frame(ts){
      if(token!==lib3d.token){resolve(false);return;}
      if(start===null)start=ts;
      var p=Math.min(1,(ts-start)/DUR);
      var back=1.08,e=p<1?1+(back+1)*Math.pow(p-1,3)+back*Math.pow(p-1,2):1;
      var t=dir>0?e:1-e;
      var air=Math.sin(Math.PI*Math.min(1,Math.max(0,t)));
      lib3dBendLeaf(leaf,t,0.45*air,lib3d.H*0.07*air);
      if(p<1)requestAnimationFrame(frame);else resolve(true);
    }
    requestAnimationFrame(frame);
  });
}
async function libEnter3d(){
  var doc=S.libraryDoc;
  if(!doc||!libCanShowPages(doc)){toast('3D 阅读只支持有原件的 PDF');return;}
  var stage=$('#lib3dStage'),panel=$('#lib3d');
  if(!stage||!panel)return;
  var pages=Array.from(document.querySelectorAll('#libBlocks .lib-pdf-page'));
  var sc=libScroller(),top=sc?sc.getBoundingClientRect().top+12:0;
  var current=pages.find(function(el){return el.getBoundingClientRect().bottom>top;})||pages[0];
  lib3d.entryPage=current?Number(current.getAttribute('data-pdf-page'))||1:1;
  panel.hidden=false;
  document.body.classList.add('lib-3d-open');
  $('#lib3dBtn').hidden=true;
  stage.innerHTML='<div class="lib-empty">正在准备 3D 阅读…</div>';
  lib3d.token++;lib3d.docId=doc.id;lib3d.cache=new Map();lib3d.pdf=null;lib3d.turning=false;
  try{
    var runtime=window.__RSS_READER__||{},base=runtime.base||'',headers={};
    if(runtime.token)headers['x-pandora-rss-reader-token']=runtime.token;
    var r=await fetch(base+'/api/library/file?id='+encodeURIComponent(doc.id),{headers:headers});
    if(!r.ok)throw new Error('无法加载 PDF 原件');
    var pdfjs=await libLoadPdfJs();
    lib3d.pdf=await pdfjs.getDocument({data:new Uint8Array(await r.arrayBuffer())}).promise;
    var T=await libLoadThree();
    if(lib3d.docId!==doc.id)return;
    await lib3dBuildScene(T);
    var target=Math.ceil(lib3d.entryPage/2);
    await lib3dOpenBook(target);
    if(lib3d.docId!==doc.id)return;
    lib3dBindDrag();
    lib3dBindRotate();
  }catch(e){
    stage.innerHTML='<div class="lib-empty">3D 阅读初始化失败：'+esc(e.message)+'</div>';
  }
}
/* 进入 3D 时的展开动画：书本先是合上的，封面翻开后再显示当前页。 */
async function lib3dOpenBook(target){
  var T=lib3d.three;if(!T||!lib3d.book)return lib3dShow(target,false);
  var W=lib3d.W,H=lib3d.H;
  /* 合上的书：一个扁盒子，盖在右半边。 */
  var closed=new T.Group();
  var block=new T.Mesh(new T.BoxGeometry(W,lib3d.H*0.12,H),new T.MeshStandardMaterial({color:0xf4efe5,roughness:.95}));
  block.position.set(W/2,lib3d.H*0.06,0);closed.add(block);
  var lid=new T.Mesh(new T.BoxGeometry(W,lib3d.thick*3,H*1.02),new T.MeshStandardMaterial({color:0x6b4a2f,roughness:.8}));
  lid.position.set(W/2,lib3d.H*0.12+lib3d.thick*1.5,0);lid.castShadow=true;closed.add(lid);
  lib3d.book.add(closed);
  lib3d.leftStack.visible=lib3d.rightStack.visible=false;
  await new Promise(function(resolve){
    var start=null,DUR=900;
    function frame(ts){
      if(!lib3d.book){resolve();return;}
      if(start===null)start=ts;
      var p=Math.min(1,(ts-start)/DUR),e=1-Math.pow(1-p,3);
      /* 封面绕书脊翻开，页块随之变成左右两堆。 */
      lid.rotation.z=-Math.PI*e;
      lid.position.set(Math.cos(Math.PI*e)*W/2,lib3d.H*0.12+Math.sin(Math.PI*e)*W/2+lib3d.thick*1.5,0);
      block.scale.x=1-e*0.5;block.position.x=W/2*(1-e);
      block.scale.y=1-e*0.9;block.position.y=lib3d.H*0.06*(1-e*0.9);
      if(p<1)requestAnimationFrame(frame);else resolve();
    }
    requestAnimationFrame(frame);
  });
  lib3d.book.remove(closed);
  block.geometry.dispose();lid.geometry.dispose();
  lib3d.leftStack.visible=lib3d.rightStack.visible=true;
  await lib3dShow(target,false);
}
function libExit3d(restore){
  var panel=$('#lib3d');
  if(!panel||panel.hidden)return;
  lib3dDrag=null;
  panel.hidden=true;
  document.body.classList.remove('lib-3d-open');
  var btn=$('#lib3dBtn');if(btn)btn.hidden=false;
  lib3d.token++;lib3d.turning=false;
  cancelAnimationFrame(lib3d.raf);
  lib3dClearLeaves();
  lib3d.textures.forEach(function(t){t.dispose();});lib3d.textures=new Map();
  if(lib3d.deskTexture){lib3d.deskTexture.dispose();lib3d.deskTexture=null;}
  if(lib3d.stackTexture){lib3d.stackTexture.dispose();lib3d.stackTexture=null;}
  if(lib3d.renderer){try{lib3d.renderer.dispose();}catch(e){}try{lib3d.renderer.forceContextLoss&&lib3d.renderer.forceContextLoss();}catch(e){}lib3d.renderer=null;}
  var st=$('#lib3dStage');if(st)st.innerHTML='';
  var pdf=lib3d.pdf;lib3d.pdf=null;lib3d.cache=new Map();lib3d.scene=null;lib3d.camera=null;
  if(pdf){try{pdf.destroy();}catch(e){}}
  if(restore===false)return;
  var target=$('#libBlocks [data-pdf-page="'+lib3d.page+'"]');
  if(target)target.scrollIntoView({block:'start'});
  libUpdateReadingPosition();
}
function lib3dOnKey(e){
  var panel=$('#lib3d');
  if(!panel||panel.hidden)return;
  if(e.key==='Escape'){e.preventDefault();libExit3d();return;}
  if(e.target&&(e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA'||e.target.tagName==='SELECT'))return;
  if(e.key==='ArrowRight'||e.key==='PageDown'){e.preventDefault();lib3dShow(lib3d.spread+1,true);}
  else if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();lib3dShow(lib3d.spread-1,true);}
}
/* 视角旋转：按住舞台空白处拖动，旋转书本组；双击复位。 */
var lib3dRotDrag=null;
function lib3dBindRotate(){
  var stage=$('#lib3dStage');
  if(!stage||stage._lib3dRot)return;
  stage._lib3dRot=true;
  stage.addEventListener('pointerdown',function(e){
    if(e.pointerType==='mouse'&&e.button!==0)return;
    /* 按在书页上则翻页，按在书页外的桌面空白处则旋转视角。 */
    var hit=lib3dPick(e.clientX,e.clientY);
    if(hit)return;
    lib3dRotDrag={x:e.clientX,y:e.clientY,yaw:lib3d.camYaw,pitch:lib3d.camPitch};
  });
  stage.addEventListener('pointermove',function(e){
    var d=lib3dRotDrag;if(!d)return;
    var dx=(e.clientX-d.x)/stage.clientWidth,dy=(e.clientY-d.y)/stage.clientHeight;
    lib3d.camYaw=d.yaw+dx*1.6;
    lib3d.camPitch=Math.max(.12,Math.min(1.35,d.pitch+dy*1.2));
    lib3dUpdateCamera();
    stage.classList.add('rotating');
  });
  function end(){lib3dRotDrag=null;stage.classList.remove('rotating');}
  stage.addEventListener('pointerup',end);stage.addEventListener('pointercancel',end);
  stage.addEventListener('dblclick',function(){lib3dResetView();});
  var reset=$('#lib3dResetBtn');if(reset&&!reset._lib3d){reset._lib3d=true;reset.onclick=function(){lib3dResetView();};}
  var rot=$('#lib3dRotateBtn');if(rot&&!rot._lib3d){rot._lib3d=true;rot.onclick=function(){lib3d.camYaw+=Math.PI/6;lib3dUpdateCamera();};}
}
/* 判断屏幕坐标是否落在某张纸的范围内，返回 true/false。 */
function lib3dPick(cx,cy){
  var T=lib3d.three,stage=$('#lib3dStage');
  if(!T||!lib3d.camera||!stage)return false;
  var r=stage.getBoundingClientRect();
  var ndc=new T.Vector2(((cx-r.left)/r.width)*2-1,-((cy-r.top)/r.height)*2+1);
  var ray=new T.Raycaster();ray.setFromCamera(ndc,lib3d.camera);
  var meshes=[];lib3d.leaves.forEach(function(l){meshes.push(l.front,l.back);});
  return ray.intersectObjects(meshes,false).length>0;
}
function lib3dResetView(){
  lib3d.camYaw=0;lib3d.camPitch=1.08;lib3d.camTargetY=lib3d.H*0.04;lib3dUpdateCamera();
}
/* 鼠标或触摸拖拽翻页：按住页面横向拖动，正在翻的叶随手弯曲；松手时超过阈值就翻过去，否则弹回。 */
var lib3dDrag=null;
function lib3dBindDrag(){
  var stage=$('#lib3dStage');
  if(!stage||stage._lib3dDrag)return;
  stage._lib3dDrag=true;
  function start(x){
    if(!lib3d.pdf||lib3d.turning)return;
    lib3dDrag={x:x,dx:0,width:stage.clientWidth/2,active:false,leaf:null,dir:0,target:0};
    stage.classList.add('dragging');
  }
  async function move(x){
    var d=lib3dDrag;if(!d)return;
    d.dx=x-d.x;
    if(!d.active){
      if(Math.abs(d.dx)<8)return;
      d.active=true;d.dir=d.dx<0?1:-1;
      if(d.dir>0&&lib3d.spread>=lib3dSpreadCount(lib3d.pdf.numPages)){lib3dDrag=null;stage.classList.remove('dragging');return;}
      if(d.dir<0&&lib3d.spread<=1){lib3dDrag=null;stage.classList.remove('dragging');return;}
      d.target=d.dir>0?lib3d.spread+1:lib3d.spread-1;
      /* 准备正在翻的叶：正面是当前侧的页，背面是目标侧的页。 */
      var pdf=lib3d.pdf,imgs={};
      if(d.dir>0){imgs.a=await lib3dRenderPage(lib3d.spread*2);imgs.b=await lib3dRenderPage(d.target*2-1);}
      else{imgs.a=await lib3dRenderPage(d.target*2);imgs.b=await lib3dRenderPage(lib3d.spread*2-1);}
      lib3dClearLeaves();
      lib3dAddLeaf(imgs[d.dir>0?'a':'b'],null,d.dir>0?1:0,0,0,d.dir>0);
      d.leaf=lib3dAddLeaf(imgs.a,imgs.b,0,0,0);
      if(!d.leaf){lib3dDrag=null;stage.classList.remove('dragging');return;}
    }
    if(!d.leaf)return;
    var ratio=Math.min(1,Math.abs(d.dx)/d.width);
    var t=ratio;
    var air=Math.sin(Math.PI*t);
    lib3dBendLeaf(d.leaf,t,0.5*air,lib3d.H*0.08*air);
  }
  function end(){
    var d=lib3dDrag;lib3dDrag=null;
    stage.classList.remove('dragging');
    if(!d||!d.active)return;
    var ratio=Math.abs(d.dx)/d.width;
    if(ratio>0.22)lib3dShow(d.target,true);
    else lib3dShow(lib3d.spread,false);
  }
  stage.addEventListener('pointerdown',function(e){if(e.pointerType==='mouse'&&e.button!==0)return;try{stage.setPointerCapture(e.pointerId);}catch(err){}start(e.clientX);});
  stage.addEventListener('pointermove',function(e){move(e.clientX);});
  stage.addEventListener('pointerup',end);
  stage.addEventListener('pointercancel',end);
}
/* 待 OCR 的文献在阅读页顶部显示一个 OCR 按钮；已配置视觉模型时才可用。 */
function syncLibOcrButton(){
  var doc=S.libraryDoc;
  var bar=$('#libToolbar');
  if(!bar)return;
  var existing=$('#libOcrBtn');
  if(existing)existing.remove();
  if(!doc||!doc.needsOcr)return;
  var btn=document.createElement('button');
  btn.className='btn';btn.id='libOcrBtn';btn.type='button';
  btn.textContent='OCR 识别文字';
  btn.title='扫描版 PDF：逐页渲染成图片，交给视觉模型识别文字后写回文献';
  btn.onclick=runLibOcr;
  var back=$('#libBackBtn');
  if(back&&back.nextSibling)bar.insertBefore(btn,back.nextSibling);
  else bar.appendChild(btn);
}
/* 用 pdf.js 把当前文献的 PDF 原件逐页渲染成 PNG，传给后端 OCR。
   页数受设置里的 ocrMaxPages 限制；超出会提示分批。 */
async function runLibOcr(){
  var doc=S.libraryDoc;
  if(!doc||!doc.needsOcr){toast('当前文献不需要 OCR');return;}
  var btn=$('#libOcrBtn');
  if(btn){btn.disabled=true;btn.textContent='准备中…';}
  try{
    /* 取原件 PDF 字节。后端 /api/library/doc 不返回文件本身，单独加一个取文件的入口。 */
    var runtime=window.__RSS_READER__||{};
    var base=runtime.base||'';
    var headers={};
    if(runtime.token)headers['x-pandora-rss-reader-token']=runtime.token;
    var r=await fetch(base+'/api/library/file?id='+encodeURIComponent(doc.id),{headers:headers});
    if(!r.ok){
      var j=await r.json().catch(function(){return {};});
      throw new Error(j.error||('HTTP '+r.status));
    }
    var buffer=await r.arrayBuffer();
    if(btn)btn.textContent='渲染页面…';
    var pdfjs=await libLoadPdfJs();
    var pdf=await pdfjs.getDocument({data:new Uint8Array(buffer)}).promise;
    var maxPages=60;
    try{
      var cfg=await api('/api/config');
      maxPages=Number(cfg.ocrMaxPages)||60;
    }catch(e){}
    var finished=new Set(doc.ocrDonePages||[]);
    var todo=[];
    for(var n=1;n<=pdf.numPages&&todo.length<maxPages;n++)if(!finished.has(n))todo.push(n);
    var count=todo.length;
    var pages=[],total=0,errors=[];
    /* 每 4 页提交一次，中途失败时已识别的页不会丢。 */
    async function flush(){
      if(!pages.length)return;
      try{
        var res=await api('/api/library/ocr',{method:'POST',body:JSON.stringify({docId:doc.id,pages:pages,totalPages:pdf.numPages}),timeout:600000});
        total+=res.blocks;errors=errors.concat(res.errors||[]);
      }catch(e){errors.push(e.message);}
      pages=[];
    }
    for(var k=0;k<count;k++){
      var p=todo[k];
      if(btn)btn.textContent='识别中 '+(k+1)+'/'+count+'…';
      var page=await pdf.getPage(p);
      var viewport=page.getViewport({scale:2});
      var canvas=document.createElement('canvas');
      canvas.width=Math.round(viewport.width);
      canvas.height=Math.round(viewport.height);
      var ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      await page.render({canvasContext:ctx,viewport:viewport}).promise;
      var dataUrl=canvas.toDataURL('image/png');
      pages.push({page:p,imageBase64:String(dataUrl||'').split(',')[1]||''});
      if(pages.length>=4)await flush();
    }
    await flush();
    var numPages=pdf.numPages;
    try{await pdf.destroy();}catch(e){}
    if(errors.length)toast('部分页失败，可再次点击 OCR 重试：'+errors.join('；'));
    else if(finished.size+count<numPages)toast('本次识别 '+count+' 页，再次点击 OCR 继续剩余页面');
    else toast('OCR 完成：识别出 '+total+' 个段落');
    /* 重新拉取文献，刷新阅读页；OCR 出文字后切到文字模式，方便直接翻译。 */
    S.libViewMode='text';
    await openLibraryDoc(doc.id);
  }catch(e){
    toast('OCR 失败：'+e.message);
  }finally{
    var b=$('#libOcrBtn');
    if(b){b.disabled=false;b.textContent='OCR 识别文字';}
  }
}
function renderLibBlocks(){
  var box=$('#libBlocks');if(!box)return;
  var doc=S.libraryDoc;
  renderLibHighlightPanel();
  if(doc&&libViewMode(doc)==='pages'){renderLibPdfPages(doc);return;}
  libPdfRenderToken++;
  if(!doc||!Array.isArray(doc.blocks)||!doc.blocks.length){
    box.innerHTML='<div class="lib-empty">'+(doc&&doc.needsOcr?'这是扫描版 PDF，还没有抽取到文字。<br>可以接入 OCR 后再试，或直接在原文链接里阅读。':'这篇文献还没有正文段落。')+'</div>';
    return;
  }
  var html=doc.blocks.map(function(block){
    var tag=libBlockType(block.type);
    var inner=esc(block.text);
    var zh=S.libraryTranslations[block.id]||'';
    var pageTag=block.page?'<span class="page-tag">p'+block.page+'</span>':'';
    var zhClass=zh?'zh-text':'zh-text empty';
    return '<div class="lib-block" data-block="'+esc(block.id)+'">'+
      '<span class="blk-id">'+esc(block.id)+'</span>'+
      '<'+tag+' class="src-text" data-role="src">'+pageTag+inner+'</'+tag+'>'+
      '<div class="'+zhClass+'" data-role="zh">'+esc(zh)+'</div>'+
      '<div class="lib-block-notes" data-role="notes"></div>'+
      '</div>';
  }).join('');
  box.innerHTML=html;
  renderLibMarks();
  libUpdateReadingPosition();
}

/* The RSS list column becomes the book outline while an ebook is open. */
function renderLibraryToc(){
  var head=$('#listCount'),sort=$('.sort-seg'),box=$('#list');
  if(!head||!box)return;
  var doc=S.libraryDoc;
  var active=!!(doc&&doc.kind==='ebook');
  document.body.classList.toggle('library-toc-open',active);
  var body=$('.body');if(body)body.classList.toggle('library-toc-open',active);
  if(sort)sort.hidden=active;
  if(!active)return;
  var toc=Array.isArray(doc.toc)?doc.toc:[];
  if(!toc.length){
    toc=(doc.blocks||[]).map(function(b,i){return {title:b.text,blockId:b.id,type:b.type,index:i};})
      .filter(function(b){return /^(h[1-6])$/i.test(b.type||'')||b.index===0;});
  }
  head.textContent='目录 · '+toc.length+' 项';
  box.innerHTML=toc.length?toc.map(function(item,i){
    return '<button class="lib-toc-item" type="button" data-lib-toc="'+esc(item.blockId||'')+'"><span class="lib-toc-num">'+(i+1)+'</span><span>'+esc(item.title||'未命名章节')+'</span></button>';
  }).join(''):'<div class="empty lib-toc-empty">这本书没有可用目录</div>';
}
/* 把划线和笔记按段落挂回对应的块上。 */
function renderLibMarks(){
  var box=$('#libBlocks');if(!box){renderLibHighlightPanel();return;}
  var byBlock={};
  S.libraryHighlights.forEach(function(h){(byBlock[h.blockId]=byBlock[h.blockId]||[]).push(h);});
  S.libraryNotes.forEach(function(n){(byBlock[n.blockId]=byBlock[n.blockId]||[]).push(Object.assign({kind:'note'},n));});
  Array.from(box.querySelectorAll('.lib-block')).forEach(function(el){
    var id=el.getAttribute('data-block');
    var notesEl=el.querySelector('[data-role="notes"]');
    if(!notesEl)return;
    var marks=(byBlock[id]||[]);
    var noteHtml=marks.filter(function(m){return m.kind==='note';}).map(function(n){
      return '<div class="lib-note-card" data-note="'+esc(n.id)+'">📝 '+esc(n.body)+
        '<button class="del" type="button" data-note-del="'+esc(n.id)+'">删除</button></div>';
    }).join('');
    notesEl.innerHTML=noteHtml;
    var srcEl=el.querySelector('[data-role="src"]');
    if(srcEl){
      /* Start from canonical text on every redraw so deleted/replaced marks cannot linger or nest. */
      var sourceBlock=(S.libraryDoc.blocks||[]).find(function(b){return b.id===id;});
      if(sourceBlock)srcEl.innerHTML=(sourceBlock.page?'<span class="page-tag">p'+sourceBlock.page+'</span>':'')+esc(sourceBlock.text);
      /* 在原文里把划线原文包成 <mark>，方便点击定位。 */
      function paintMarks(element,role){
      if(!element)return;
      marks.filter(function(m){return m.kind!=='note'&&m.quote&&(m.role||'source')===role&&
        (role!=='translation'||m.translationVersion===libTranslationVersion(element.textContent));}).forEach(function(m){
        try{
          var walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT,null);
          var nodes=[],joined='',node;
          while((node=walker.nextNode())){
            if(!node.data)continue;
            nodes.push({node:node,start:joined.length});
            joined+=node.data;
          }
          var idx=joined.indexOf(m.quote),candidate=idx;
          while(candidate>=0){
            var beforeOk=!m.prefix||joined.slice(Math.max(0,candidate-m.prefix.length),candidate).endsWith(m.prefix);
            var afterOk=!m.suffix||joined.slice(candidate+m.quote.length,candidate+m.quote.length+m.suffix.length).startsWith(m.suffix);
            if(beforeOk&&afterOk){idx=candidate;break;}
            candidate=joined.indexOf(m.quote,candidate+1);
          }
          if(candidate<0)return;
          var start=null,end=null,quoteEnd=idx+m.quote.length;
          for(var ni=0;ni<nodes.length;ni++){
            var rec=nodes[ni],finish=rec.start+rec.node.data.length;
            if(!start&&idx>=rec.start&&idx<=finish)start={node:rec.node,offset:idx-rec.start};
            if(quoteEnd>=rec.start&&quoteEnd<=finish){end={node:rec.node,offset:quoteEnd-rec.start};break;}
          }
          if(!start||!end)return;
          var range=document.createRange();range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);
          var mark=document.createElement('mark');
          mark.className='lib-hl '+(m.color||'yellow');
          mark.setAttribute('data-hl',m.id);
          try{range.surroundContents(mark);}catch(e2){
            try{mark.appendChild(range.extractContents());range.insertNode(mark);}catch(e3){}
          }
        }catch(e){}
      });
      }
      paintMarks(srcEl,'source');
      var zhEl=el.querySelector('[data-role="zh"]');
      if(zhEl){
        zhEl.textContent=S.libraryTranslations[id]||'';
        paintMarks(zhEl,'translation');
      }
    }
  });
  renderLibHighlightPanel();
  libFindPaint();
}
/* A stable fingerprint of the displayed translation prevents stale marks
   from being painted onto a different translation. */
function libTranslationVersion(text){
  var h=2166136261,s=String(text||'');
  for(var i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}
  return s.length+':'+(h>>>0).toString(16);
}
function renderLibHighlightPanel(){
  var list=$('#libHighlightList'),count=$('#libHighlightCount');
  if(!list)return;
  var highlights=Array.isArray(S.libraryHighlights)?S.libraryHighlights:[];
  var notes=Array.isArray(S.libraryNotes)?S.libraryNotes:[];
  var items=highlights.map(function(item){return {kind:'highlight',id:item.id,blockId:item.blockId,text:item.quote,role:item.role,createdAt:item.createdAt};})
    .concat(notes.map(function(item){return {kind:'note',id:item.id,blockId:item.blockId,text:item.body,createdAt:item.createdAt};}))
    .sort(function(a,b){return Number(b.createdAt||0)-Number(a.createdAt||0);});
  if(count)count.textContent=String(items.length);
  if(!items.length){list.innerHTML='<div class="lib-marks-empty">还没有划线或笔记。选中文字后可添加。</div>';return;}
  list.innerHTML=items.map(function(item){
    var date=item.createdAt?new Date(item.createdAt).toLocaleDateString():'未记录日期';
    var kindLabel=item.kind==='note'?'笔记':item.role==='translation'?'译文划线':'划线';
    var delAttr=item.kind==='note'?'data-panel-note-del':'data-panel-hl-del';
    return '<div class="lib-highlight-item '+(item.kind==='note'?'is-note':'is-highlight')+'">'+
      '<button class="lib-highlight-jump" type="button" data-lib-mark-jump="'+item.kind+'" data-mark-id="'+esc(item.id)+'">'+
        '<span class="lib-highlight-quote">'+esc(item.text||'（空内容）')+'</span>'+
        '<span class="lib-highlight-meta">'+kindLabel+' · 段落 '+esc(item.blockId||'?')+' · '+esc(date)+'</span>'+
      '</button>'+
      '<button class="lib-highlight-delete" type="button" aria-label="删除这条'+kindLabel+'" '+delAttr+'="'+esc(item.id)+'">删除</button>'+
    '</div>';
  }).join('');
}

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
  try{
    var result=await api('/api/library/highlight-delete',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,id:id})});
    S.libraryHighlights=S.libraryHighlights.filter(function(h){return h.id!==id;});
    renderLibMarks();
    toast(result&&result.deleted?'已删除划线':'已清除页面残留划线');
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
  exp.onclick=async function(){
    exp.disabled=true;info.textContent='正在准备备份…';
    try{
      var data=await api('/api/backup/export',{timeout:120000});
      var url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
      var a=document.createElement('a');a.href=url;a.download='pandora-backup-'+new Date().toISOString().slice(0,10)+'.json';a.click();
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
      var data=JSON.parse(await file.files[0].text());
      var r=await api('/api/backup/inspect',{method:'POST',body:JSON.stringify(data),timeout:120000});
      selected=data;restore.disabled=false;
      info.textContent='备份时间 '+(r.info.createdAt||'未知')+' · '+r.info.files+' 个文件 · '+Math.round(r.info.bytes/1024)+' KB';
    }catch(e){info.textContent='备份检查失败：'+e.message;}
  };
  restore.onclick=async function(){
    if(!selected||!await libConfirm('恢复将在重启后替换当前数据。现有数据会另存副本。继续？','准备恢复'))return;
    restore.disabled=true;
    try{
      await api('/api/backup/stage',{method:'POST',body:JSON.stringify(selected),timeout:120000});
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
    renderLibraryReader();
  };
  var b3=$('#lib3dBtn');
  if(b3)b3.onclick=libEnter3d;
  var ex3=$('#lib3dExit');if(ex3)ex3.onclick=function(){libExit3d();};
  var pv3=$('#lib3dPrev');if(pv3)pv3.onclick=function(){lib3dShow(lib3d.spread-1,true);};
  var nx3=$('#lib3dNext');if(nx3)nx3.onclick=function(){lib3dShow(lib3d.spread+1,true);};
  if(!window.__lib3dKeyBound){window.__lib3dKeyBound=true;document.addEventListener('keydown',lib3dOnKey);}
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
      var block=Array.from(document.querySelectorAll('#libBlocks .lib-block')).find(function(el){return el.getAttribute('data-block')===item.blockId;});
      var mark=kind==='note'?null:Array.from(document.querySelectorAll('#libBlocks mark.lib-hl')).find(function(el){return el.getAttribute('data-hl')===id;});
      var target=mark||block;
      if(!target)return;
      if(typeof libFindReveal==='function')libFindReveal((function(){var r=document.createRange();r.selectNodeContents(target);return r;})());
      else target.scrollIntoView({behavior:'smooth',block:'center'});
      if(block){block.classList.add('lib-jump-active');setTimeout(function(){block.classList.remove('lib-jump-active');},1400);}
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
