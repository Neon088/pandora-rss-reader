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
/* 统一的页码位置模型：PDF 原页用真实页码；文字模式下 PDF 有页码块用块页码，否则（EPUB）按屏折算虚拟页，显示统一为「当前页 / 总页数」。 */
function libPageNavInfo(){
  var doc=S.libraryDoc,sc=libScroller();
  if(!doc||!sc)return null;
  var pages=Array.from(document.querySelectorAll('#libBlocks .lib-pdf-page'));
  var maxScroll=Math.max(0,sc.scrollHeight-sc.clientHeight);
  var ratio=maxScroll?Math.min(1,Math.max(0,sc.scrollTop/maxScroll)):0;
  if(pages.length){
    var top=sc.getBoundingClientRect().top+12;
    var current=pages.find(function(el){return el.getBoundingClientRect().bottom>top;})||pages[pages.length-1];
    return {mode:'pdf',cur:Number(current.getAttribute('data-pdf-page'))||1,total:pages.length,sc:sc,pct:Math.round(ratio*100)};
  }
  var blocks=(doc.blocks||[]),cur=0;
  var hasPages=doc.kind==='pdf'&&Number(doc.pages)>0&&blocks.some(function(b){return Number(b.page)>0;});
  if(hasPages){
    var total=Number(doc.pages);
    var topB=sc.getBoundingClientRect().top+12;
    var blockEls=Array.from(document.querySelectorAll('#libBlocks [data-block]'));
    var activeEl=blockEls.find(function(el){return el.getBoundingClientRect().bottom>topB;});
    cur=0;
    if(activeEl){var b=blocks.find(function(x){return x.id===activeEl.getAttribute('data-block');});cur=Number(b&&b.page)||0;}
    if(!cur)cur=Math.round(ratio*(total-1))+1;
    return {mode:'blockpage',cur:Math.max(1,Math.min(total,cur)),total:total,sc:sc,pct:Math.round(ratio*100)};
  }
  var ch=Math.max(120,sc.clientHeight||sc.getBoundingClientRect().height||600);
  var vTotal=Math.max(1,Math.round(sc.scrollHeight/ch));
  cur=Math.max(1,Math.min(vTotal,Math.round(ratio*(vTotal-1))+1));
  var chapter='';
  if(doc.kind==='ebook'){
    var bEls=Array.from(document.querySelectorAll('#libBlocks .lib-block'));
    var activeId=bEls.length?bEls[0].getAttribute('data-block'):'';
    bEls.forEach(function(el){if(el.getBoundingClientRect().top<=sc.getBoundingClientRect().top+60)activeId=el.getAttribute('data-block');});
    var order=new Map(blocks.map(function(b,i){return [b.id,i];}));
    (doc.toc||[]).slice().sort(function(a,b){return (order.get(a.blockId)??-1)-(order.get(b.blockId)??-1);}).forEach(function(item){
      if(order.has(item.blockId)&&order.get(item.blockId)<=(order.get(activeId)||0))chapter=item.title;
    });
  }
  return {mode:'scroll',cur:cur,total:vTotal,sc:sc,pct:Math.round(ratio*100),chapter:chapter};
}
function libUpdateReadingPosition(){
  var label=$('#libReadingPosition'),doc=S.libraryDoc;
  if(!label||!doc)return;
  var info=libPageNavInfo();
  if(!info)return;
  var btn=$('#libPageCurBtn'),input=$('#libPageInput'),totalBtn=$('#libPageTotalBtn');
  /* 输入框打开时不刷新它的显示与焦点，避免滚动事件打断输入 */
  if(btn&&input&&input.hidden)btn.textContent=String(info.cur);
  if(totalBtn)totalBtn.textContent=String(info.total);
  label.title='第 '+info.cur+' 页 / 共 '+info.total+' 页 · 进度 '+info.pct+'%'+(info.chapter?' · '+info.chapter:'')+'（点左侧页码输入跳转，点右侧总页数打开缩略图预览）';
  if(typeof libPagePickerSyncCurrent==='function')libPagePickerSyncCurrent();
}
function libScrollElIntoView(el){
  if(!el)return;
  var blk=document.getElementById('libBlocks'),sc=libScroller();
  var target=(blk&&blk.scrollHeight>blk.clientHeight+4&&/(auto|scroll)/.test(getComputedStyle(blk).overflowY))?blk:sc;
  if(!target)return;
  target.scrollTop+=(el.getBoundingClientRect().top-target.getBoundingClientRect().top)-6;
}
function libJumpToPage(rawPage){
  var info=libPageNavInfo();
  if(!info)return false;
  var n=Math.round(Number(rawPage));
  if(!Number.isFinite(n)){toast('请输入有效的页码');return false;}
  n=Math.max(1,Math.min(info.total,n));
  if(info.mode==='pdf'){
    var el=document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+n+'"]');
    if(el)libScrollElIntoView(el);
  }else if(info.mode==='blockpage'){
    var blocks=(S.libraryDoc.blocks||[]),targetB=null;
    for(var i=0;i<blocks.length;i++){if(Number(blocks[i].page)>=n){targetB=blocks[i];break;}}
    var tEl=targetB?document.querySelector('#libBlocks [data-block="'+targetB.id+'"]'):null;
    if(tEl)libScrollElIntoView(tEl);
    else info.sc.scrollTop=Math.max(0,info.sc.scrollHeight-info.sc.clientHeight);
  }else{
    var maxScroll=Math.max(0,info.sc.scrollHeight-info.sc.clientHeight);
    info.sc.scrollTop=info.total<=1?0:((n-1)/(info.total-1))*maxScroll;
    var blk=document.getElementById('libBlocks');
    if(info.sc.id!=='libBlocks'&&blk&&blk.scrollHeight>blk.clientHeight+4&&/(auto|scroll)/.test(getComputedStyle(blk).overflowY)){
      blk.scrollTop=maxScroll*(info.total<=1?0:(n-1)/(info.total-1));
    }
  }
  libUpdateReadingPosition();
  /* 跳转后面板保持打开，并同步高亮新的当前页卡片 */
  if(libPagePickerOpen){
    setTimeout(function(){
      /* 先按目标页码直接标记，再按滚动位置校正 */
      var grid=$('#libPagePickerGrid');
      if(grid){
        var cards=grid.querySelectorAll('.lib-page-card');
        for(var i=0;i<cards.length;i++){
          cards[i].classList.toggle('current',Number(cards[i].getAttribute('data-page'))===n);
        }
        var curCard=grid.querySelector('.lib-page-card.current');
        if(curCard)grid.scrollTop=Math.max(0,curCard.offsetTop-grid.offsetTop-grid.clientHeight/2+curCard.offsetHeight/2);
      }
      libPagePickerSyncCurrent();
    },120);
  }
  if(S.libraryDocId)setTimeout(function(){libSavePosition(S.libraryDocId);},120);
  return true;
}
function libClosePageInput(){
  var btn=$('#libPageCurBtn'),input=$('#libPageInput');
  if(input&&!input.hidden){input.hidden=true;if(btn)btn.hidden=false;}
  libUpdateReadingPosition();
}
/* ---------- 悬停高亮弹出备注浮窗 ----------
   覆盖文字划线（mark.lib-hl）和 PDF 原页记号笔笔迹（按像素距离命中线段）；
   只对有备注的高亮弹窗；鼠标移开、按下涂画或页面滚动时立即隐藏。 */
function hideLibHlNoteTip(){
  var tip=$('#libHlNoteTip');if(tip)tip.hidden=true;
}
function showLibHlNoteTip(note,page,clientX,clientY){
  var tip=$('#libHlNoteTip');
  if(!tip){
    tip=document.createElement('div');tip.id='libHlNoteTip';tip.className='lib-hl-note-tip';tip.hidden=true;
    tip.innerHTML='<div class="lib-hl-note-tip-label">💭 备注</div><div class="lib-hl-note-tip-body"></div>';
    document.body.appendChild(tip);
  }
  tip.querySelector('.lib-hl-note-tip-label').textContent='备注'+(page?' · 第 '+page+' 页':'');
  tip.querySelector('.lib-hl-note-tip-body').textContent=note;
  tip.hidden=false;
  /* 先显示测量尺寸，再定位到光标右上方；上方放不下就放下方 */
  var tw=tip.offsetWidth||260,th=tip.offsetHeight||60;
  var x=clientX+14,y=clientY-th-14;
  if(y<8)y=clientY+20;
  x=Math.max(8,Math.min((window.innerWidth||1200)-tw-8,x));
  y=Math.max(8,Math.min((window.innerHeight||800)-th-8,y));
  tip.style.left=Math.round(x)+'px';
  tip.style.top=Math.round(y)+'px';
}
function libDistToMarkerSegsPx(h,nx,ny,rect){
  /* 命中要按真实笔迹几何（多段高亮每一段、竖排每一列）来算，而不是只看首尾两点连线。 */
  var segs=libMarkerSegsOf(h),best=Infinity;
  var px=nx*rect.width,py=ny*rect.height;
  for(var i=0;i<segs.length;i++){
    var g=segs[i];
    var ax=g[0]*rect.width,ay=g[1]*rect.height,bx=g[2]*rect.width,by=g[3]*rect.height;
    var vx=bx-ax,vy=by-ay,wx=px-ax,wy=py-ay,len2=vx*vx+vy*vy;
    var t=len2>0?Math.max(0,Math.min(1,(wx*vx+wy*vy)/len2)):0;
    var d=Math.hypot(wx-t*vx,wy-t*vy);
    if(d<best)best=d;
  }
  return best;
}
function bindLibHlNoteTip(){
  if(window.__libHlNoteTipBound)return;
  window.__libHlNoteTipBound=true;
  document.addEventListener('pointermove',function(e){
    if(!S.libraryDocId||e.buttons!==0){hideLibHlNoteTip();return;}
    var t=e.target;
    if(!t||!t.closest){hideLibHlNoteTip();return;}
    /* 鼠标在悬浮条等 UI 控件上时不弹 */
    if(t.closest('#libToolbar, .lib-marker-float, .lib-page-picker, #libMarksPanel, .lib-hl-note-tip')){hideLibHlNoteTip();return;}
    /* 1) 文字模式里的 <mark> 划线 */
    var markEl=t.closest('mark.lib-hl[data-hl]');
    if(markEl){
      var mid=markEl.getAttribute('data-hl');
      var mh=(S.libraryHighlights||[]).find(function(h){return h.id===mid;});
      if(mh&&mh.note){showLibHlNoteTip(mh.note,mh.page,e.clientX,e.clientY);return;}
    }
    /* 2) PDF 原页上的高亮笔迹 */
    var pageEl=t.closest('.lib-pdf-page');
    if(pageEl){
      var pNum=Number(pageEl.getAttribute('data-pdf-page'))||0,rect=pageEl.getBoundingClientRect();
      if(rect.width>0&&rect.height>0){
        var nx=(e.clientX-rect.left)/rect.width,ny=(e.clientY-rect.top)/rect.height;
        var cands=(S.libraryHighlights||[]).filter(function(h){return h.kind==='pdf-marker'&&Number(h.page)===pNum&&h.note&&(Array.isArray(h.segments)&&h.segments.length||Array.isArray(h.points));});
        var bestHit=null,bestD=Infinity;
        for(var i=0;i<cands.length;i++){
          /* 悬停命中范围覆盖整条马克笔宽度（笔宽的一半）再留一点容差，整个高亮色带任一位置都能弹备注 */
          var swPx=(Number(cands[i].strokeWidth)||0.028)*rect.width,tol=swPx*0.75+8;
          var d=libDistToMarkerSegsPx(cands[i],nx,ny,rect);
          if(d<=tol&&d<bestD){bestD=d;bestHit=cands[i];}
        }
        if(bestHit){showLibHlNoteTip(bestHit.note,pNum,e.clientX,e.clientY);return;}
      }
    }
    hideLibHlNoteTip();
  },{passive:true});
  /* 滚动与按下鼠标时立刻收起浮窗（scroll 用捕获阶段才能收到内部滚动容器的滚动事件） */
  document.addEventListener('scroll',hideLibHlNoteTip,true);
  document.addEventListener('pointerdown',hideLibHlNoteTip,true);
  window.addEventListener('resize',hideLibHlNoteTip);
  window.addEventListener('blur',hideLibHlNoteTip);
}
function bindLibPageNavEvents(){
  var btn=$('#libPageCurBtn'),input=$('#libPageInput'),totalBtn=$('#libPageTotalBtn');
  if(!btn||!input||!totalBtn||btn._pageNavBound)return;
  btn._pageNavBound=true;
  btn.onclick=function(){
    libUpdateReadingPosition();
    btn.hidden=true;input.hidden=false;
    input.value=btn.textContent.trim();
    input.min='1';
    var info=libPageNavInfo();if(info)input.max=String(info.total);
    input.focus();input.select();
  };
  input.addEventListener('keydown',function(e){
    if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(libJumpToPage(input.value))libClosePageInput();}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();libClosePageInput();}
  });
  input.addEventListener('blur',function(){setTimeout(libClosePageInput,80);});
  bindLibPagePickerEvents(totalBtn);
}

/* ---------- 页码缩略图预览面板 ----------
   PDF 原页用 pdf.js 懒加载渲染真实页面缩略图（IntersectionObserver 只画可见卡片，队列并发 4）；
   EPUB / 文字模式没有固定页图，用页号 + 该页起始段落摘要的预览卡片。 */
var libPagePickerOpen=false,libPickerToken=0,libThumbCache=new Map(),libThumbObserver=null,libThumbQueue=[],libThumbActive=0;
var libPageZoom=1,libPickerCards=[];
var LIB_PAGE_ZOOM_LEVELS=[0.75,1,1.35,1.75,2.2];
/* 缩略图缩放：改变网格列宽，并按新尺寸重新渲染可见缩略图（更大时用更高分辨率）。 */
function libApplyPageZoom(delta){
  var idx=LIB_PAGE_ZOOM_LEVELS.indexOf(libPageZoom);
  if(idx<0)idx=1;
  var next=Math.max(0,Math.min(LIB_PAGE_ZOOM_LEVELS.length-1,idx+delta));
  var level=LIB_PAGE_ZOOM_LEVELS[next];
  if(level===libPageZoom)return;
  libPageZoom=level;
  var grid=$('#libPagePickerGrid');
  if(grid)grid.style.setProperty('--lib-page-thumb-min',Math.round(78*level)+'px');
  var label=$('#libPageZoomLevel');
  if(label)label.textContent=Math.round(level*100)+'%';
  var out=$('#libPageZoomOut'),inp=$('#libPageZoomIn');
  if(out)out.disabled=next<=0;
  if(inp)inp.disabled=next>=LIB_PAGE_ZOOM_LEVELS.length-1;
  /* 重新渲染缩略图：新尺寸越大，渲染分辨率越高 */
  libThumbCache.clear();
  var token=++libPickerToken;
  if(libPickerCards.length&&libFillPickerPdfThumbs)libFillPickerPdfThumbs(grid,libPickerCards,token);
}
function libEnsurePdfDoc(){
  var doc=S.libraryDoc;
  if(!doc)return Promise.reject(new Error('请先打开文献'));
  if(libPdfDocRef&&libPdfDocId===doc.id)return Promise.resolve(libPdfDocRef);
  return (async function(){
    var runtime=window.__RSS_READER__||{},headers={};
    if(runtime.token)headers['x-pandora-rss-reader-token']=runtime.token;
    var r=await fetch((runtime.base||'')+'/api/library/file?id='+encodeURIComponent(doc.id),{headers:headers});
    if(!r.ok)throw new Error('无法加载 PDF 原件');
    var pdfjs=await libLoadPdfJs();
    var pdf=await pdfjs.getDocument({data:new Uint8Array(await r.arrayBuffer())}).promise;
    libPdfDocRef=pdf;libPdfDocId=doc.id;
    return pdf;
  })();
}
function libPagePickerSyncCurrent(){
  if(!libPagePickerOpen)return;
  var info=libPageNavInfo();if(!info)return;
  var grid=$('#libPagePickerGrid');if(!grid)return;
  var cards=grid.querySelectorAll('.lib-page-card');
  for(var i=0;i<cards.length;i++){
    var p=Number(cards[i].getAttribute('data-page'));
    cards[i].classList.toggle('current',p===info.cur);
  }
}function libTogglePagePicker(force){
  var picker=$('#libPagePicker');
  if(!picker)return;
  var next=typeof force==='boolean'?force:!libPagePickerOpen;
  if(next&&!(S.libraryDoc&&S.libraryDocId)){return;}
  libPagePickerOpen=next;
  picker.hidden=!next;
  /* 嵌入左侧 .listcol 栏（与 EPUB 目录同一栏位）：打开时显示该栏并让正文让位 */
  document.body.classList.toggle('page-picker-docked',next);
  var bodyEl=$('.body');if(bodyEl)bodyEl.classList.toggle('page-picker-docked',next);
  var btn=$('#libPagePickerBtn');
  if(btn){btn.classList.toggle('on',next);btn.setAttribute('aria-expanded',String(next));}
  libPickerToken++;
  if(libThumbObserver){libThumbObserver.disconnect();}
  libThumbQueue=[];libThumbActive=0;
  if(next)buildLibPagePicker();
}
function syncLibPagePickerBtn(){
  var b=$('#libPagePickerBtn');if(!b)return;
  var lr=$('#libReader');
  b.hidden=!(S.libraryDoc&&lr&&!lr.hidden);
}
function buildLibPagePicker(){
  var grid=$('#libPagePickerGrid'),title=$('#libPagePickerTitle');
  if(!grid)return;
  var info=libPageNavInfo();
  if(!info){grid.innerHTML='';return;}
  var isPdfPages=info.mode==='pdf'||(info.mode==='blockpage'&&libCanShowPages(S.libraryDoc));
  if(title){title.textContent='页码预览 · 共 '+info.total+' 页';title.title=S.libraryDoc.title||'';}
  grid.className='lib-page-picker-grid';
  grid.style.setProperty('--lib-page-thumb-min',Math.round(78*libPageZoom)+'px');
  var zoomLabel=$('#libPageZoomLevel');
  if(zoomLabel)zoomLabel.textContent=Math.round(libPageZoom*100)+'%';
  var zOut=$('#libPageZoomOut'),zIn=$('#libPageZoomIn');
  if(zOut)zOut.disabled=LIB_PAGE_ZOOM_LEVELS.indexOf(libPageZoom)<=0;
  if(zIn)zIn.disabled=LIB_PAGE_ZOOM_LEVELS.indexOf(libPageZoom)>=LIB_PAGE_ZOOM_LEVELS.length-1;
  grid.innerHTML='';
  var frag=document.createDocumentFragment(),cards=[];
  for(var p=1;p<=info.total;p++){
    var card=document.createElement('button');
    card.type='button';card.className='lib-page-card'+(isPdfPages?'':' epub-card')+(p===info.cur?' current':'');
    card.setAttribute('data-page',String(p));
    var thumb=document.createElement('div');thumb.className='lib-page-thumb';
    if(isPdfPages){thumb.textContent=String(p);}
    else{
      var pv=document.createElement('div');pv.className='lib-page-thumb-preview';thumb.appendChild(pv);
      card._thumbPreview=pv;
    }
    var num=document.createElement('div');num.className='lib-page-card-num';num.textContent=String(p);
    card.appendChild(thumb);card.appendChild(num);
    card.onclick=function(pg){return function(){libJumpToPage(pg);};}(p);
    frag.appendChild(card);cards.push(card);
  }
  grid.appendChild(frag);
  libPickerCards=cards;
  if(!isPdfPages){
    fillLibPickerTextPreviews(grid,cards,info);
  }else{
    libFillPickerPdfThumbs(grid,cards,libPickerToken);
  }
  /* 只在首次打开时把当前页卡片滚到视野中间；之后点击缩略图保持面板打开，不再强制重置滚动位置 */
  var pkToken=libPickerToken;
  requestAnimationFrame(function(){
    if(pkToken!==libPickerToken)return;
    var curCard=grid.querySelector('.lib-page-card.current');
    if(curCard){grid.scrollTop=Math.max(0,curCard.offsetTop-grid.offsetTop-grid.clientHeight/2+curCard.offsetHeight/2);}
  });
}
function fillLibPickerTextPreviews(grid,cards,info){
  var blk=document.getElementById('libBlocks'),sc=info.sc||libScroller();
  if(!blk||!sc)return;
  var target=(blk&&blk.scrollHeight>blk.clientHeight+4)?blk:sc;
  var els=Array.from(blk.querySelectorAll('.lib-block'));
  var tops=els.map(function(el){var src=el.querySelector('[data-role="src"]');var t=String((src&&src.textContent)||el.textContent||'').replace(/^b\d+/, '').trim();return {top:el.getBoundingClientRect().top-target.getBoundingClientRect().top+target.scrollTop,text:t};});
  tops.sort(function(a,b){return a.top-b.top;});
  var maxScroll=Math.max(0,target.scrollHeight-target.clientHeight);
  for(var i=0;i<cards.length;i++){
    var p=Number(cards[i].getAttribute('data-page'));
    var tScroll=info.total<=1?0:((p-1)/(info.total-1))*maxScroll;
    var found=null;
    for(var j=0;j<tops.length;j++){if(tops[j].top>=tScroll-20){found=tops[j];break;}}
    if(!found&&tops.length)found=tops[tops.length-1];
    var pv=cards[i]._thumbPreview;
    if(pv)pv.textContent=found?('第 '+p+' 页 · '+found.text.slice(0,110)):('第 '+p+' 页');
  }
}
function libFillPickerPdfThumbs(grid,cards,token){
  libEnsurePdfDoc().then(function(pdf){
    if(token!==libPickerToken||!libPagePickerOpen)return;
    libThumbCache.clear();
    libThumbObserver=new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(!en.isIntersecting)return;
        libThumbObserver.unobserve(en.target);
        var p=Number(en.target.getAttribute('data-page'));
        libThumbQueue.push({card:en.target,page:p,pdf:pdf,token:token});
      });
      pumpLibThumbQueue();
    },{root:grid,rootMargin:'240px 0px'});
    cards.forEach(function(c){libThumbObserver.observe(c);});
  }).catch(function(e){
    if(token===libPickerToken)toast('缩略图加载失败：'+e.message);
  });
}
function pumpLibThumbQueue(){
  while(libThumbActive<4&&libThumbQueue.length){
    var job=libThumbQueue.shift();
    if(job.token!==libPickerToken||!libPagePickerOpen)continue;
    if(libThumbCache.has(job.page)){
      setLibCardThumbImg(job.card,libThumbCache.get(job.page));
      continue;
    }
    runLibThumbJob(job);
  }
}
function runLibThumbJob(job){
  libThumbActive++;
  renderOneLibThumb(job.pdf,job.page).then(function(dataUrl){
    if(libThumbCache.size>180)libThumbCache.delete(libThumbCache.keys().next().value);
    libThumbCache.set(job.page,dataUrl);
    if(job.token===libPickerToken)setLibCardThumbImg(job.card,dataUrl);
  }).catch(function(){}).finally(function(){libThumbActive--;pumpLibThumbQueue();});
}
function setLibCardThumbImg(card,dataUrl){
  var thumb=card.querySelector('.lib-page-thumb');if(!thumb)return;
  thumb.innerHTML='';
  var img=document.createElement('img');
  img.src=dataUrl;img.alt='';img.loading='lazy';
  img.style.cssText='display:block;width:100%;height:100%;object-fit:contain;background:#fff;';
  thumb.appendChild(img);
}
async function renderOneLibThumb(pdf,pageNum){
  var page=await pdf.getPage(pageNum);
  var base=page.getViewport({scale:1});
  var scale=(170*libPageZoom*(window.devicePixelRatio||1))/base.width;
  scale=Math.min(1.6,Math.max(0.3,scale));
  var vp=page.getViewport({scale:scale});
  var c=document.createElement('canvas');c.width=Math.round(vp.width);c.height=Math.round(vp.height);
  var g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
  await page.render({canvasContext:g,viewport:vp}).promise;
  return c.toDataURL('image/jpeg',0.82);
}
function bindLibPagePickerEvents(){
  var btn=$('#libPagePickerBtn');
  if(btn)btn.onclick=function(){libTogglePagePicker();};
  var closeBtn=$('#libPagePickerClose');if(closeBtn)closeBtn.onclick=function(){libTogglePagePicker(false);};
  var zOut=$('#libPageZoomOut'),zIn=$('#libPageZoomIn');
  if(zOut)zOut.onclick=function(){libApplyPageZoom(-1);};
  if(zIn)zIn.onclick=function(){libApplyPageZoom(1);};
  var jumpIn=$('#libPagePickerJump');
  if(jumpIn)jumpIn.addEventListener('keydown',function(e){
    if(e.key==='Enter'){e.preventDefault();e.stopPropagation();var v=Number(jumpIn.value);if(v>0){libJumpToPage(v);}}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();libTogglePagePicker(false);}
  });
  if(!window.__libPagePickerGlobalBound){
    window.__libPagePickerGlobalBound=true;
    document.addEventListener('keydown',function(e){
      if(e.key==='Escape'&&libPagePickerOpen){e.preventDefault();e.stopPropagation();libTogglePagePicker(false);}
    },true);
  }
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
/* 打开短文献时是否自动翻译：默认关闭，在设置里开启（只存在本机浏览器）。 */
function libAutoTranslate(){try{return localStorage.getItem('rr_lib_autotranslate')==='1';}catch(e){return false;}}
async function openLibraryDoc(id){
  var request=++libOpenRequest;
  try{
    var findBar=$('#libFindBar');if(findBar&&!findBar.hidden)$('#libFindClose').click();
    var sameDoc=S.libraryDocId===id;
    var r=await api('/api/library/doc?id='+encodeURIComponent(id));
    if(request!==libOpenRequest)return;
    if(!sameDoc){S.libViewMode='pages';libMarkerOn=true;libMarkerErase=false;libMarkerRedoStack=[];libOpenHlNoteId='';} /* 每打开一篇新文献都先按原页显示，记号笔默认可直接画 */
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
    libAutoRecognizePendingMarkers(S.libraryHighlights,r.id);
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
    if(libAutoTranslate()&&(r.blocks||[]).length<=60)translateLibraryDoc(false);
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
  setLibMarkerMode(false);
  libTogglePagePicker(false);
  syncLibPagePickerBtn();
  var findBar=$('#libFindBar');if(findBar&&!findBar.hidden)$('#libFindClose').click();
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
  libTogglePagePicker(false);
  var doc=S.libraryDoc;
  if(!doc){lr.hidden=true;libPdfDocRef=null;libPdfDocId='';return;}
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
  libClosePageInput();
  var vm=$('#libViewMode');
  if(vm){
    vm.hidden=!libCanShowPages(doc);
    vm.textContent=pagesMode?'切换到文字模式':'显示 PDF 原页';
    vm.title=pagesMode?'按抽取 / OCR 出来的文字阅读，可逐段翻译':'按 PDF 原来的页面样子显示';
  }
  var ta=$('#libTranslateAll');
  if(ta)ta.hidden=pagesMode;
  if(!pagesMode)libMarkerOn=false;
  syncLibMarkerUi();
  renderLibBlocks();
  syncLibOcrButton();
  syncLibPagePickerBtn();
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
var libPdfDocRef=null,libPdfDocId='';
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
    libPdfDocRef=null;libPdfDocId='';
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
  libPdfDocRef=pdf;libPdfDocId=doc.id;
  var first=await pdf.getPage(1);
  var vp=first.getViewport({scale:1});
  var ratio=vp.height/vp.width;
  var html='';
  for(var p=1;p<=pdf.numPages;p++){
    html+='<div class="lib-pdf-page" data-pdf-page="'+p+'" data-ratio="'+ratio+'" style="aspect-ratio:'+vp.width+' / '+vp.height+'"><div class="lib-pdf-ph">'+p+'</div></div>';
  }
  box.innerHTML=html;
  renderLibPdfMarkerOverlays();
  syncLibMarkerUi();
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
    el.setAttribute('data-ratio',String(base.height/base.width));
    var ph=el.querySelector('.lib-pdf-ph');if(ph)ph.remove();
    var oldCanvas=el.querySelector('canvas');if(oldCanvas)oldCanvas.remove();
    el.insertBefore(canvas,el.firstChild);
    renderLibPdfMarkerOverlaysForPage(el);
  }catch(e){
    var phErr=el.querySelector('.lib-pdf-ph');if(phErr)phErr.textContent='第 '+p+' 页渲染失败';
  }
}
/* ---------- PDF 原页记号笔高亮 ----------
   扫描版 PDF 没有文字层，记号笔直接画在每页覆盖的 SVG 层上；坐标按页宽/高归一化（0..1），缩放不偏移。
   笔迹存进现有 highlights 存储（kind:'pdf-marker'），与划线共用持久化、删除、导出与备份。 */
var libMarkerOn=false,libMarkerColor='yellow',libMarkerErase=false,libMarkerDraft=null;
var libMarkerStraight=true,libMarkerBlock=false,libMarkerFreeHand=false,libMarkerHover=false,libMarkerHoverTimer=0,libMarkerRedoStack=[];
var LIB_MARKER_VB_W=1000;
function setLibMarkerMode(on){
  libMarkerOn=!!on;
  if(!libMarkerOn){libMarkerDraft=null;libMarkerErase=false;}
  syncLibMarkerUi();
}
function syncLibMarkerUi(){
  var pagesMode=!!(S.libraryDoc&&libViewMode(S.libraryDoc)==='pages');
  var canPages=libCanShowPages(S.libraryDoc)&&pagesMode;
  if(!canPages)libMarkerOn=false;
  /* 工具条固定在页码上方、原页模式下始终显示（不依赖开启/悬停状态） */
  var bar=$('#libMarkerFloat');
  if(bar)bar.hidden=!canPages;
  var box=$('#libBlocks');
  if(box)box.classList.toggle('lib-marker-on',libMarkerOn&&pagesMode);
  if(box)box.classList.toggle('lib-marker-erase',libMarkerOn&&libMarkerErase);
  if(box)box.classList.toggle('lib-marker-block',libMarkerOn&&libMarkerBlock);
  $$('.lib-mtool[data-mcolor]').forEach(function(s){
    var sel=s.getAttribute('data-mcolor')===libMarkerColor;
    s.classList.toggle('on',sel&&!libMarkerErase&&libMarkerOn);
  });
  var er=$('#libMarkerErase');
  if(er){er.classList.toggle('on',libMarkerErase&&libMarkerOn);er.setAttribute('aria-pressed',String(!!(libMarkerErase&&libMarkerOn)));}
  var st=$('#libMarkerStraight');
  if(st){
    st.classList.toggle('on',libMarkerFreeHand);
    st.setAttribute('aria-pressed',String(libMarkerFreeHand));
    st.title=libMarkerFreeHand?'自由手绘模式：按住任意拖动即可画笔迹（点击切回文字选择）':'文字选择模式：按住文字拖动可跨行选择（点击切换自由手绘）';
  }
  var bl=$('#libMarkerBlock');
  if(bl){
    bl.classList.toggle('on',libMarkerBlock);
    bl.setAttribute('aria-pressed',String(libMarkerBlock));
    bl.title=libMarkerBlock?'框选模式：拖出矩形可跨行跨列高亮（点击返回单行模式）':'框选：拖出矩形，可跨行跨列高亮一段文字';
  }
  var undo=$('#libMarkerUndo');
  if(undo)undo.disabled=!(S.libraryHighlights||[]).some(function(h){return h.kind==='pdf-marker';});
  var redo=$('#libMarkerRedo');
  if(redo)redo.disabled=!libMarkerRedoStack.length;
  if(!libMarkerOn){
    document.querySelectorAll('#libBlocks path.lib-marker-draft').forEach(function(p){p.remove();});
  }
}
function libMarkerViewBoxH(el){
  var ratio=Number(el.getAttribute('data-ratio'));
  if(!ratio||!isFinite(ratio)){
    var m=String(el.getAttribute('style')||'').match(/aspect-ratio:\s*([0-9.]+)\s*\/\s*([0-9.]+)/);
    if(m)ratio=Number(m[2])/Number(m[1]);else ratio=1.4;
  }
  return Math.round(LIB_MARKER_VB_W*ratio);
}
function ensureLibMarkerLayer(el){
  var svg=el.querySelector('svg.lib-pdf-marker-layer');
  if(!svg){
    svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','lib-pdf-marker-layer');
    svg.setAttribute('data-marker-page',el.getAttribute('data-pdf-page')||'');
    svg.setAttribute('aria-hidden','true');
    el.appendChild(svg);
  }
  svg.setAttribute('viewBox','0 0 '+LIB_MARKER_VB_W+' '+libMarkerViewBoxH(el));
  return svg;
}
/* 用二次贝塞尔中点平滑把离散笔迹点连成圆润记号笔路径（SVG 坐标空间，宽高同比例缩放不变形）。 */
function libMarkerPathD(points,hVb){
  var n=points.length;if(!n)return '';
  function px(p){return Math.round(p[0]*LIB_MARKER_VB_W*10)/10+' '+Math.round(p[1]*hVb*10)/10;}
  if(n===1)return 'M '+px(points[0]);
  if(n===2)return 'M '+px(points[0])+' L '+px(points[1]);
  var d='M '+px(points[0]);
  for(var i=1;i<n-1;i++){
    var mx=(points[i][0]+points[i+1][0])/2,my=(points[i][1]+points[i+1][1])/2;
    d+=' Q '+px(points[i])+' '+px([mx,my]);
  }
  d+=' L '+px(points[n-1]);
  return d;
}
/* 框选（跨行/跨列）笔迹：把多段线段合并成一条 path 的多个子路径，一笔一个 SVG 元素，便于擦除与悬停。 */
function libMarkerSegmentsPathD(segments,hVb){
  if(!segments||!segments.length)return '';
  function px(x,y){return Math.round(x*LIB_MARKER_VB_W*10)/10+' '+Math.round(y*hVb*10)/10;}
  return segments.map(function(s){
    return 'M '+px(s[0],s[1])+' L '+px(s[2],s[3]);
  }).join(' ');
}
function renderLibPdfMarkerOverlaysForPage(el){
  var svg=ensureLibMarkerLayer(el),pageNum=Number(el.getAttribute('data-pdf-page'))||0;
  var hVb=libMarkerViewBoxH(el);
  Array.from(svg.querySelectorAll('path.lib-marker-stroke')).forEach(function(p){p.remove();});
  var list=(S.libraryHighlights||[]).filter(function(h){return h.kind==='pdf-marker'&&Number(h.page)===pageNum;}).slice().reverse();
  list.forEach(function(h){
    if(Array.isArray(h.segments)&&h.segments.length){
      var segPath=document.createElementNS('http://www.w3.org/2000/svg','path');
      segPath.setAttribute('class','lib-marker-stroke');
      segPath.setAttribute('data-color',h.color||'yellow');
      segPath.setAttribute('data-hl',h.id);
      segPath.setAttribute('stroke-width',String(Math.round((Number(h.strokeWidth)||0.028)*LIB_MARKER_VB_W)));
      segPath.setAttribute('d',libMarkerSegmentsPathD(h.segments,hVb));
      svg.appendChild(segPath);
      return;
    }
    if(!Array.isArray(h.points)||h.points.length<2)return;
    var path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('class','lib-marker-stroke');
    path.setAttribute('data-color',h.color||'yellow');
    path.setAttribute('data-hl',h.id);
    path.setAttribute('stroke-width',String(Math.round((Number(h.strokeWidth)||0.028)*LIB_MARKER_VB_W)));
    path.setAttribute('d',libMarkerPathD(h.points,hVb));
    svg.appendChild(path);
  });
}
function renderLibPdfMarkerOverlays(){
  $$('#libBlocks .lib-pdf-page').forEach(function(el){renderLibPdfMarkerOverlaysForPage(el);});
}
/* 查找距离点击位置最近的一笔（归一化距离阈值），用于橡皮擦、右键或 Alt 点击擦除。
   框选（segments 多段）的每一段都参与命中判断。 */
function findMarkerStrokeAt(pageNum,nx,ny){
  var candidates=(S.libraryHighlights||[]).filter(function(h){return h.kind==='pdf-marker'&&Number(h.page)===pageNum;});
  var ratio=1.4;
  var el=document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+pageNum+'"]');
  if(el)ratio=libMarkerViewBoxH(el)/LIB_MARKER_VB_W;
  var best=null,bestD=Infinity;
  for(var i=0;i<candidates.length;i++){
    var h=candidates[i],sw=Number(h.strokeWidth)||0.028;
    var tol=sw*0.75+0.012;
    var segs=Array.isArray(h.segments)&&h.segments.length?h.segments:null;
    if(segs){
      for(var s=0;s<segs.length;s++){
        var sg=segs[s];
        var dSeg=libDistToSegment(nx,ny,sg[0],sg[1],sg[2],sg[3],ratio);
        if(dSeg<bestD){bestD=dSeg;best=h;}
        if(dSeg<=tol)return h;
      }
      continue;
    }
    var pts=h.points||[];
    for(var j=0;j<pts.length;j++){
      var dx=(pts[j][0]-nx),dy=(pts[j][1]-ny)/ratio;
      var d=Math.sqrt(dx*dx+dy*dy);
      if(d<bestD){bestD=d;best=h;}
      if(d<=tol)return h; /* candidates 按新到旧排，命中最近一笔优先擦最新 */
    }
  }
  return bestD<=0.05?best:null;
}
/* 点到线段的最短距离（x 为归一化宽，y 为归一化高，需按页面高宽比换算）。 */
function libDistToSegment(nx,ny,x0,y0,x1,y1,ratio){
  var ax=(x0-nx),ay=(y0-ny)/ratio,bx=(x1-nx),by=(y1-ny)/ratio;
  var vx=bx-ax,vy=by-ay,len2=vx*vx+vy*vy;
  var t=len2>0?Math.max(0,Math.min(1,(-ax*vx-ay*vy)/len2)):0;
  return Math.hypot(-(ax+t*vx),-(ay+t*vy));
}
async function redoLibMarker(){
  var item=libMarkerRedoStack.pop();
  if(!item||!S.libraryDocId)return;
  var docId=S.libraryDocId;
  try{
    var r=await api('/api/library/highlight',{method:'POST',body:JSON.stringify({
      docId:docId,highlight:{kind:'pdf-marker',page:item.page,points:item.points,strokeWidth:item.strokeWidth,color:item.color,blockId:'pdf-p'+item.page,quote:'PDF 第 '+item.page+' 页记号笔'}
    })});
    if(S.libraryDocId!==docId)return;
    S.libraryHighlights.unshift(r.highlight);
    renderLibPdfMarkerOverlays();renderLibHighlightPanel();syncLibMarkerUi();
  }catch(e){
    libMarkerRedoStack.push(item);
    toast('重做失败：'+e.message);
  }
}
/* ---------- 高亮画完自动对齐文字行 ----------
   扫描版 PDF 没有文字层，直接分析当前页 pdf.js 渲染画布（不受 SVG 笔迹覆盖影响）的横向暗像素密度：
   找出离落笔位置最近的文字行带，松手后把笔迹压平到行中心、匹配行高厚度，并把左右两端对齐到字符边界。 */
function libMarkerAnalyzeInk(pageEl){
  var canvas=pageEl&&pageEl.querySelector('canvas');
  if(!canvas||!canvas.width||!canvas.height)return null;
  /* 缓存要跟着画布内容变化失效：pdf.js 是先插入空白画布再渲染，若按画布对象缓存，
     首次空白时算出的（竖排/横排）判定会被一直复用。这里用粗粒度墨迹签名判断内容是否变化。 */
  var sig='';
  try{
    var sc=document.createElement('canvas');sc.width=48;sc.height=48;
    var sg=sc.getContext('2d',{willReadFrequently:true});
    sg.drawImage(canvas,0,0,48,48);
    var sd=sg.getImageData(0,0,48,48).data,dark=0;
    for(var si=0;si<sd.length;si+=4)if(sd[si]<150)dark++;
    sig=String(dark);
  }catch(e){sig='';}
  var cache=pageEl._libInkCache;
  if(cache&&cache.canvas===canvas&&cache.w===canvas.width&&cache.sig===sig)return cache.profile;
  var anW=720,anH=Math.max(200,Math.round(canvas.height*anW/canvas.width));
  var c=document.createElement('canvas');c.width=anW;c.height=anH;
  var g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(canvas,0,0,anW,anH);
  var data=g.getImageData(0,0,anW,anH).data;
  var lum=new Uint8Array(anW*anH);
  for(var i=0;i<anW*anH;i++){
    var o=i*4,lumVal=data[o]*0.299+data[o+1]*0.587+data[o+2]*0.114;
    lum[i]=lumVal<138?1:0;
  }
  var rows=new Int32Array(anH),xL=Math.floor(anW*0.04),xR=Math.ceil(anW*0.96);
  for(var y=0;y<anH;y++){
    var cnt=0,base=y*anW;
    for(var x=xL;x<xR;x++)cnt+=lum[base+x];
    rows[y]=cnt;
  }
  /* ±2 行平滑跨过字内笔画间隙，再提取连续文字行带 */
  var sm=new Int32Array(anH);
  for(var y2=0;y2<anH;y2++){
    var s=0;for(var k=Math.max(0,y2-2);k<=Math.min(anH-1,y2+2);k++)s+=rows[k];
    sm[y2]=s;
  }
  var th=Math.max(8,Math.round(anW*0.02)),rawBands=[],start=-1;
  for(var y3=0;y3<anH;y3++){
    if(sm[y3]>=th){if(start<0)start=y3;}
    else if(start>=0){rawBands.push({top:start,bottom:y3-1});start=-1;}
  }
  if(start>=0)rawBands.push({top:start,bottom:anH-1});
  var bands=[];
  for(var bi=0;bi<rawBands.length;bi++){
    var b=rawBands[bi];
    if(b.bottom-b.top+1<3)continue;
    if(bands.length&&b.top-bands[bands.length-1].bottom<=4){
      bands[bands.length-1].bottom=b.bottom;
    }else bands.push({top:b.top,bottom:b.bottom});
  }
  bands.forEach(function(b){b.mid=(b.top+b.bottom)/2;b.height=b.bottom-b.top+1;});
  /* 列投影：用于识别竖排文字（列之间有明显空隙，行之间没有） */
  var colCnt=new Int32Array(anW);
  for(var y4=0;y4<anH;y4++){var b4=y4*anW;for(var x4=0;x4<anW;x4++)colCnt[x4]+=lum[b4+x4];}
  var minX=anW,maxX=-1,minY=anH,maxY=-1;
  for(var x5=0;x5<anW;x5++)if(colCnt[x5]){if(minX>x5)minX=x5;if(maxX<x5)maxX=x5;}
  for(var y5=0;y5<anH;y5++)if(rows[y5]){if(minY>y5)minY=y5;if(maxY<y5)maxY=y5;}
  function countGaps(arr,lo,hi,gapMin){
    var n=0,run=0;
    for(var i=lo;i<=hi;i++){if(arr[i]){if(run>=gapMin)n++;run=0;}else run++;}
    return n;
  }
  /* 竖排判定：
     扫描页四周常有黑色边框线（整列几乎通体有墨），先排除这类边框列；
     竖排：文字只占少数窄列（列墨迹占比低），但几乎每一行都有墨（行墨迹占比高）；
     横排：文字横跨整页宽度，列墨迹占比高，而只有少数几行有墨。 */
  var maxCol=0,inkCols=0,rowsWithInk=0,totalInk=0;
  for(var x8=0;x8<anW;x8++){
    if(colCnt[x8]>anH*0.75)continue; /* 边框列 */
    if(colCnt[x8]>maxCol)maxCol=colCnt[x8];
  }
  for(var x9=0;x9<anW;x9++){
    if(colCnt[x9]>anH*0.75)continue;
    if(maxCol>0&&colCnt[x9]>maxCol*0.25)inkCols++;
  }
  for(var y11=0;y11<anH;y11++){if(rows[y11]){rowsWithInk++;totalInk+=rows[y11];}}
  var colRatio=inkCols/anW,rowRatio=rowsWithInk/anH;
  /* 平滑后统计「列间空白 / 行间空白」数量：竖排页列之间有大量竖缝（每列一条），横排页几乎没有；
     密集竖排页（几十列）colRatio 会偏高，单靠 colRatio 会误判成横排，所以把竖缝数也作为判据。 */
  function smoothGapCount(arr,len,minGap){
    var sm=new Int32Array(len);
    for(var i=0;i<len;i++){var sum=0;for(var k=Math.max(0,i-2);k<=Math.min(len-1,i+2);k++)sum+=arr[k];sm[i]=sum>0?1:0;}
    var gaps=0,run=0;
    for(var i2=0;i2<len;i2++){if(sm[i2]){if(run>=minGap)gaps++;run=0;}else run++;}
    if(run>=minGap)gaps++;
    return gaps;
  }
  var colGaps=smoothGapCount(colCnt,anW,Math.round(anW*0.006)),rowGaps=smoothGapCount(rows,anH,Math.round(anH*0.005));
  var vertical=totalInk>anW*anH*0.002&&((colRatio<0.25&&rowRatio>0.45)||(colGaps>=4&&colGaps>rowGaps+2));
  var gapMinX=Math.max(4,Math.round(anW*0.018)),gapMinY=Math.max(4,Math.round(anH*0.012));
  var gapsX=maxX>=minX?countGaps(colCnt,minX,maxX,gapMinX):0;
  var gapsY=maxY>=minY?countGaps(rows,minY,maxY,gapMinY):0;
  var profile={anW:anW,anH:anH,lum:lum,bands:bands,colCnt:colCnt,vertical:vertical,colRatio:colRatio,rowRatio:rowRatio,gapsX:gapsX,gapsY:gapsY};
  pageEl._libInkCache={canvas:canvas,w:canvas.width,sig:sig,profile:profile};
  return profile;
}
function snapMarkerToTextLine(pageEl,d){
  if(!pageEl||!d||!d.points||!d.points.length)return null;
  var prof=libMarkerAnalyzeInk(pageEl);
  if(!prof||!prof.bands.length)return null;
  var pts=d.points,p0=pts[0],p1=pts[pts.length-1];
  var dxPx=Math.abs(p1[0]-p0[0])*prof.anW,dyPx=Math.abs(p1[1]-p0[1])*prof.anH;
  /* 竖向笔画不强行拉成文字行（保留竖向批注） */
  if(d.axis==='v'||(d.axis!=='h'&&dyPx>dxPx*1.2))return null;
  var uy=0;for(var i=0;i<pts.length;i++)uy+=pts[i][1];uy=uy/pts.length*prof.anH;
  var best=null,bestDist=Infinity;
  for(var bi=0;bi<prof.bands.length;bi++){
    var b=prof.bands[bi],dist=Math.abs(uy-b.mid);
    if(dist<bestDist){bestDist=dist;best=b;}
  }
  if(!best||bestDist>Math.max(best.height*1.6,prof.anH*0.022))return null;
  /* 该行带的逐列墨迹分布，合并字内小空隙得到字符块 */
  var anW=prof.anW,lum=prof.lum,cols=new Uint8Array(anW),yA=best.top+1,yB=Math.max(yA+1,best.bottom-1);
  for(var x=0;x<anW;x++){
    var c=0;
    for(var y=yA;y<=yB;y++)c+=lum[y*anW+x];
    if(c>=Math.max(1,Math.floor(best.height*0.1)))cols[x]=1;
  }
  var runs=[],rs=-1,gapTol=Math.max(3,Math.round(anW*0.006)),lastInk=-1;
  for(var x2=0;x2<anW;x2++){
    if(cols[x2]){if(rs<0)rs=x2;lastInk=x2;}
    else if(rs>=0&&(x2-lastInk)>gapTol){runs.push({l:rs,r:lastInk});rs=-1;}
  }
  if(rs>=0)runs.push({l:rs,r:lastInk});
  var uxMin=1,uxMax=0;
  for(var i2=0;i2<pts.length;i2++){uxMin=Math.min(uxMin,pts[i2][0]);uxMax=Math.max(uxMax,pts[i2][0]);}
  if(uxMax-uxMin<0.018){var mid=(uxMin+uxMax)/2;uxMin=mid-0.018;uxMax=mid+0.018;}
  var x0=uxMin,x1=uxMax,pad=0.004;
  if(runs.length){
    var hitRuns=runs.filter(function(r){return r.r/anW>=uxMin-gapTol*0.5/anW&&r.l/anW<=uxMax+gapTol*0.5/anW;});
    if(hitRuns.length){
      /* 用户范围与字符块相交：向外扩展到完整字符边界，不切断半个字 */
      x0=Math.min(uxMin,hitRuns[0].l/anW)-pad;
      x1=Math.max(uxMax,hitRuns[hitRuns.length-1].r/anW)+pad;
    }else{
      /* 整笔画在文字左右外侧空白处：吸附到最近的一段文字 */
      var cx=(uxMin+uxMax)/2,near=null,nd=Infinity;
      for(var ri=0;ri<runs.length;ri++){
        var rc=(runs[ri].l+runs[ri].r)/2/(anW),d0=Math.abs(rc-cx);
        if(d0<nd){nd=d0;near=runs[ri];}
      }
      if(near){x0=near.l/anW-pad;x1=near.r/anW+pad;}
    }
  }
  x0=Math.max(0.015,Math.min(0.96,x0));x1=Math.min(0.985,Math.max(x0+0.02,x1));
  var lineMidY=((best.top+best.bottom)/2)/prof.anH;
  var sw=Math.round(Math.max(0.013,Math.min(0.046,(best.height*1.32)/anW))*10000)/10000;
  var r4=function(v){return Math.round(v*10000)/10000;};
  return {points:[[r4(x0),r4(lineMidY)],[r4(x1),r4(lineMidY)]],strokeWidth:sw};
}
/* 估算页面上一行文字（横排）或一列文字（竖排）在屏幕上的尺寸，用来判断拖动是否超过一行/一列。 */
function libMarkerTextUnitPx(pageEl){
  var prof=libMarkerAnalyzeInk(pageEl);
  if(!prof)return 0;
  var el=pageEl.getBoundingClientRect();
  var sx=el.width/prof.anW,sy=el.height/prof.anH;
  if(prof.vertical){
    var colW=0;
    for(var x=0;x<prof.anW;x++)if(prof.colCnt[x]>prof.anH*0.05)colW++;
    return colW?colW*sx:0;
  }
  if(!prof.bands.length)return 0;
  var hs=prof.bands.map(function(b){return b.height;}).sort(function(a,b){return a-b;});
  var med=hs[Math.floor(hs.length/2)];
  return med*sy;
}
/* ---------- 文字流选择（Folio / 浏览器式） ----------
   扫描页没有文字层，先用墨迹分析把页面还原成「行 + 字符边界」的排版模型：
     横排：行 = 文字行，字符边界 = 该行墨迹列之间的空隙；
     竖排：行 = 文字列，字符边界 = 该列墨迹行之间的空隙。
   然后像浏览器选文字：按住拖动，选区从起始字符顺着排版流动到结束字符，
   首行/末行只到选中的那个字为止，中间行整行覆盖。 */
function libMarkerTextLayout(pageEl){
  var prof=libMarkerAnalyzeInk(pageEl);
  if(!prof)return null;
  var anW=prof.anW,anH=prof.anH,lum=prof.lum;
  var lines=[],gapTol=Math.max(2,Math.round(anW*0.006));
  function runsFrom(counts,total,minRun){
    var runs=[],start=-1,last=-1;
    for(var i=0;i<total;i++){
      if(counts[i]){if(start<0)start=i;last=i;}
      else if(start>=0&&(i-last)>gapTol){runs.push([start,last]);start=-1;}
    }
    if(start>=0)runs.push([start,last]);
    var out=[];
    for(var r=0;r<runs.length;r++){
      if(runs[r][1]-runs[r][0]+1>=minRun)out.push(runs[r]);
    }
    return out;
  }
  if(!prof.vertical){
    /* 横排：一行 = 一个文字行带 */
    prof.bands.forEach(function(b){
      var yA=b.top+1,yB=Math.max(yA+1,b.bottom-1);
      var counts=new Int32Array(anW);
      for(var x=0;x<anW;x++){
        var c=0;
        for(var y=yA;y<=yB;y++)c+=lum[y*anW+x];
        counts[x]=c>=Math.max(1,Math.floor(b.height*0.1))?1:0;
      }
      var runs=runsFrom(counts,anW,1);
      if(!runs.length)return;
      var cuts=[];
      for(var i=0;i<runs.length;i++){
        cuts.push(runs[i][0]/anW);
        if(i<runs.length-1)cuts.push((runs[i][1]+1)/anW); /* 字符之间的空隙 */
      }
      cuts.push((runs[runs.length-1][1]+1)/anW);
      lines.push({dir:'h',y:(b.top+b.bottom)/2/anH,height:b.height/anH,order:lines.length,cuts:cuts});
    });
  }else{
    /* 竖排：一列 = 一条文字列 */
    var colCounts=new Int32Array(anW);
    for(var x2=0;x2<anW;x2++){
      var c2=0;
      for(var y2=0;y2<anH;y2++)c2+=lum[y2*anW+x2];
      colCounts[x2]=c2>0?1:0;
    }
    var cols=runsFrom(colCounts,anW,2);
    cols.forEach(function(g){
      var counts=new Int32Array(anH);
      for(var y3=0;y3<anH;y3++){
        var c3=0;
        for(var x3=g[0];x3<=g[1];x3++)c3+=lum[y3*anW+x3];
        counts[y3]=c3>=Math.max(1,Math.floor((g[1]-g[0]+1)*0.12))?1:0;
      }
      var runs=runsFrom(counts,anH,1);
      if(!runs.length)return;
      var cuts2=[];
      for(var i2=0;i2<runs.length;i2++){
        cuts2.push(runs[i2][0]/anH);
        if(i2<runs.length-1)cuts2.push((runs[i2][1]+1)/anH);
      }
      cuts2.push((runs[runs.length-1][1]+1)/anH);
      lines.push({dir:'v',x:(g[0]+g[1]+1)/2/anW,width:(g[1]-g[0]+1)/anW,order:lines.length,cuts:cuts2});
    });
    /* 竖排阅读顺序：右列到左列 */
    lines.forEach(function(l){l.order=-l.order;});
  }
  if(!lines.length)return null;
  return {vertical:prof.vertical,lines:lines,anW:anW,anH:anH};
}
/* 命中测试：找到最接近点击位置的行与字符边界（edge = 字符之间的分界序号）。 */
function libMarkerHitTest(layout,nx,ny){
  if(!layout||!layout.lines.length)return null;
  var best=null,bestD=Infinity,lines=layout.lines;
  for(var i=0;i<lines.length;i++){
    var L=lines[i],d;
    if(L.dir==='h')d=(ny>=L.y-L.height/2&&ny<=L.y+L.height/2)?0:Math.min(Math.abs(ny-(L.y-L.height/2)),Math.abs(ny-(L.y+L.height/2)));
    else d=(nx>=L.x-L.width/2&&nx<=L.x+L.width/2)?0:Math.min(Math.abs(nx-(L.x-L.width/2)),Math.abs(nx-(L.x+L.width/2)));
    if(d<bestD){bestD=d;best=i;}
  }
  if(best===null)return null;
  var line=lines[best],cuts=line.cuts,pos=(line.dir==='h')?nx:ny;
  var edge=0;
  for(var c=0;c<cuts.length;c++){
    if(pos>=cuts[c])edge=c;else break;
  }
  /* 靠近字符中部时吸附到该字符边界，不落在字中间 */
  var idx=Math.max(0,Math.min(cuts.length-1,edge));
  var prev=idx>0?cuts[idx-1]:null;
  if(prev!==null&&pos<(prev+cuts[idx])/2)edge=idx-1;
  return {line:best,edge:edge};
}
/* 由起点/终点算出文字流选区对应的笔迹分段。 */
function libMarkerSelectionSegments(layout,a,b){
  if(!layout||!a||!b)return [];
  var lines=layout.lines;
  var la=lines[a.line],lb=lines[b.line];
  if(!la||!lb)return [];
  var first=a,last=b;
  if(la.order>lb.order){first=b;last=a;}
  var fl=lines[first.line],ll=lines[last.line];
  if(fl.order===ll.order){
    var s0=Math.min(first.edge,last.edge),s1=Math.max(first.edge,last.edge);
    if(s1<=s0)s1=s0+1;
    return [libMarkerLineSeg(fl,s0,s1)];
  }
  var segs=[];
  var ordered=lines.slice().sort(function(x,y){return x.order-y.order;});
  var inRange=[];
  for(var i=0;i<ordered.length;i++){
    var L=ordered[i];
    if(L.order<fl.order||L.order>ll.order)continue;
    if(L.order===fl.order)inRange.push({L:L,e0:first.edge,e1:L.cuts.length-1});
    else if(L.order===ll.order)inRange.push({L:L,e0:0,e1:last.edge});
    else inRange.push({L:L,e0:0,e1:L.cuts.length-1});
  }
  for(var k=0;k<inRange.length;k++){
    var it=inRange[k];
    var f0=Math.min(it.e0,it.e1),f1=Math.max(it.e0,it.e1);
    if(f1<=f0)continue;
    segs.push(libMarkerLineSeg(it.L,f0,f1));
  }
  return segs;
}
function libMarkerLineSeg(L,e0,e1){
  var c0=L.cuts[Math.max(0,Math.min(L.cuts.length-1,e0))];
  var c1=L.cuts[Math.max(0,Math.min(L.cuts.length-1,e1))];
  if(L.dir==='h')return [c0,L.y,c1,L.y];
  return [L.x,c0,L.x,c1];
}
function libMarkerSelectionWidth(layout,segs){
  if(!layout||!segs.length)return 0.028;
  var hs=layout.lines.map(function(l){return l.dir==='h'?l.height:l.width;}).sort(function(a,b){return a-b;});
  var med=hs[Math.floor(hs.length/2)]||0.03;
  return Math.max(0.014,Math.min(layout.vertical?0.3:0.06,med));
}
/* 框选：把矩形区域内的文字按行（横排）或按列（竖排）逐条取出来，
   每条裁到该行/该列真实字符边界，并给出该行/列的文字厚度（用作马克笔笔画的粗细）。 */
function libMarkerSnapRectToLines(pageEl,rect){
  var prof=libMarkerAnalyzeInk(pageEl);
  var x0=Math.min(rect.x0,rect.x1),x1=Math.max(rect.x0,rect.x1);
  var y0=Math.min(rect.y0,rect.y1),y1=Math.max(rect.y0,rect.y1);
  var r4=function(v){return Math.round(v*10000)/10000;};
  if(!prof){
    var cy0=(y0+y1)/2;
    return {segments:[[r4(x0),r4(cy0),r4(x1),r4(cy0)]],points:[[r4(x0),r4(cy0)],[r4(x1),r4(cy0)]],strokeWidth:0.028};
  }
  var anW=prof.anW,anH=prof.anH,lum=prof.lum;
  var pxL=Math.max(0,Math.floor(x0*anW)),pxR=Math.min(anW-1,Math.ceil(x1*anW));
  var pyT=Math.max(0,Math.floor(y0*anH)),pyB=Math.min(anH-1,Math.ceil(y1*anH));
  var segments=[],thick=0;
  if(prof.vertical){
    /* 竖排：按列切，每列是一条竖直笔画，笔宽 = 该列文字宽度 */
    var colInk=new Int32Array(anW);
    for(var cx=pxL;cx<=pxR;cx++){
      var c=0;
      for(var cy=pyT;cy<=pyB;cy++)c+=lum[cy*anW+cx];
      colInk[cx]=c;
    }
    var groups=[],gs=-1,lastInk=-1,gapTol=Math.max(3,Math.round(anW*0.011));
    for(var cx2=pxL;cx2<=pxR;cx2++){
      if(colInk[cx2]){if(gs<0)gs=cx2;lastInk=cx2;}
      else if(gs>=0&&(cx2-lastInk)>gapTol){groups.push({l:gs,r:lastInk});gs=-1;}
    }
    if(gs>=0)groups.push({l:gs,r:lastInk});
    for(var gi=0;gi<groups.length;gi++){
      var g=groups[gi];
      /* 该列必须基本落在选区内（与选区横向有足够重叠），避免连带标记相邻列 */
      var colOverlap=Math.min(g.r,pxR)-Math.max(g.l,pxL);
      if(colOverlap<(g.r-g.l+1)*0.6)continue;
      var yTop=-1,yBot=-1;
      for(var yy=pyT;yy<=pyB;yy++){
        var has=0;
        for(var xx=g.l;xx<=g.r;xx++)if(lum[yy*anW+xx]){has=1;break;}
        if(has){if(yTop<0)yTop=yy;yBot=yy;}
      }
      if(yTop<0)continue;
      var center=(g.l+g.r)/2/anW;
      segments.push([r4(center),r4(yTop/anH),r4(center),r4(yBot/anH)]);
      thick=Math.max(thick,(g.r-g.l+1)/anW);
    }
  }else{
    /* 横排：按行切，每行是一条水平笔画，笔宽 = 该行文字高度 */
    for(var bi=0;bi<prof.bands.length;bi++){
      var b=prof.bands[bi],midY=(b.top+b.bottom)/2;
      /* 该行必须基本落在选区内（行中心在选区内，且与选区有足够重叠），避免连带标记相邻行 */
      if(midY<y0*anH||midY>y1*anH)continue;
      var bandTop=b.top,bandBot=b.bottom;
      var overlap=Math.min(bandBot,y1*anH)-Math.max(bandTop,y0*anH);
      if(overlap<(bandBot-bandTop+1)*0.6)continue;
      var yA=b.top+1,yB=Math.max(yA+1,b.bottom-1);
      var firstInk=-1,lastInkRow=-1;
      for(var x=Math.max(0,pxL);x<=Math.min(anW-1,pxR);x++){
        var cnt=0;
        for(var y=yA;y<=yB;y++)cnt+=lum[y*anW+x];
        if(cnt>=Math.max(1,Math.floor(b.height*0.1))){if(firstInk<0)firstInk=x;lastInkRow=x;}
      }
      if(firstInk<0)continue;
      var pad=Math.max(2,Math.round(anW*0.004));
      var sx=Math.max(0,(firstInk-pad)/anW),ex=Math.min(1,(lastInkRow+pad)/anW);
      segments.push([r4(sx),r4(midY/anH),r4(ex),r4(midY/anH)]);
      thick=Math.max(thick,(b.height*1.15)/anW);
    }
  }
  if(!segments.length){
    var cy1=(y0+y1)/2;
    return {segments:[[r4(x0),r4(cy1),r4(x1),r4(cy1)]],points:[[r4(x0),r4(cy1)],[r4(x1),r4(cy1)]],strokeWidth:0.028};
  }
  /* 马克笔笔触：笔宽 = 文字行高（横排）或文字列宽（竖排），画出来是一整条饱满的色带 */
  var cap=prof.vertical?0.34:0.06;
  return {segments:segments,points:[segments[0].slice(0,2),segments[segments.length-1].slice(2,4)],
    strokeWidth:r4(Math.max(0.014,Math.min(cap,thick)))};
}
/* ---------- 橡皮擦：涂鸦式按轨迹擦除 ----------
   擦除笔拖过的地方才被擦掉：把每条高亮按像素采样，与擦除轨迹求交，
   被覆盖的部分从这条高亮里剪掉，剩下的分段再保存回库（整条被盖满才删除）。 */
function libMarkerSegsOf(h){
  if(Array.isArray(h.segments)&&h.segments.length)return h.segments.slice();
  var pts=Array.isArray(h.points)?h.points:[],out=[];
  for(var i=0;i+1<pts.length;i++)out.push([pts[i][0],pts[i][1],pts[i+1][0],pts[i+1][1]]);
  return out;
}
function libPointSegDist(px,py,x0,y0,x1,y1){
  var vx=x1-x0,vy=y1-y0,wx=px-x0,wy=py-y0,len2=vx*vx+vy*vy;
  var t=len2>0?Math.max(0,Math.min(1,(wx*vx+wy*vy)/len2)):0;
  return Math.hypot(wx-t*vx,wy-t*vy);
}
function libDistToErasePath(px,py,erasePts){
  var best=Infinity;
  for(var i=0;i<erasePts.length;i++){
    if(i===0){best=Math.min(best,Math.hypot(px-erasePts[i][0],py-erasePts[i][1]));continue;}
    var d=libPointSegDist(px,py,erasePts[i-1][0],erasePts[i-1][1],erasePts[i][0],erasePts[i][1]);
    if(d<best)best=d;
  }
  return best;
}
/* 用擦除轨迹剪掉一条高亮：返回剩余分段（像素坐标），已被完全擦掉返回空数组。 */
function libEraseHighlightSegs(h,erasePts,rect,tolPx){
  var segs=libMarkerSegsOf(h),kept=[];
  var w=Math.max(1,rect.width),hgt=Math.max(1,rect.height);
  for(var i=0;i<segs.length;i++){
    var g=segs[i];
    var x0=g[0]*w,y0=g[1]*hgt,x1=g[2]*w,y1=g[3]*hgt;
    var len=Math.hypot(x1-x0,y1-y0);
    var samples=Math.max(2,Math.min(240,Math.ceil(len/4)));
    var run=null;
    for(var s2=0;s2<=samples;s2++){
      var t2=s2/samples,sx=x0+(x1-x0)*t2,sy=y0+(y1-y0)*t2;
      var covered=libDistToErasePath(sx,sy,erasePts)<=tolPx;
      if(covered){if(run){kept.push(run);run=null;}continue;}
      if(!run)run=[sx,sy,x1,y1];
      else{run[2]=sx;run[3]=sy;}
    }
    if(run)kept.push(run);
  }
  return kept;
}
/* 把像素剩余分段转回归一化坐标 */
function libEraseKeptToNorm(kept,rect){
  var w=Math.max(1,rect.width),hgt=Math.max(1,rect.height),r4=function(v){return Math.round(v*10000)/10000;};
  return kept.map(function(g){return [r4(g[0]/w),r4(g[1]/hgt),r4(g[2]/w),r4(g[3]/hgt)];});
}
/* 橡皮擦单击（不拖动）：只擦掉光标所在的那一段，多段高亮其余段保留。 */
async function libEraseSegmentAt(pageNum,nx,ny){
  var docId=S.libraryDocId,rect=null;
  var el=document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+pageNum+'"]');
  if(el)rect=el.getBoundingClientRect();
  if(!rect)return false;
  var targets=(S.libraryHighlights||[]).filter(function(h){return h.kind==='pdf-marker'&&Number(h.page)===pageNum;});
  for(var i=0;i<targets.length;i++){
    var h=targets[i],segs=libMarkerSegsOf(h);
    var bestIdx=-1,bestD=Infinity;
    for(var j=0;j<segs.length;j++){
      var g=segs[j];
      var d=libPointSegDist(nx*rect.width,ny*rect.height,g[0]*rect.width,g[1]*rect.height,g[2]*rect.width,g[3]*rect.height);
      var tol=Math.max(6,(Number(h.strokeWidth)||0.028)*rect.width*0.75);
      if(d<=tol&&d<bestD){bestD=d;bestIdx=j;}
    }
    if(bestIdx<0)continue;
    var rest=segs.filter(function(g,k){return k!==bestIdx;});
    if(!rest.length){
      try{await api('/api/library/highlight-delete',{method:'POST',body:JSON.stringify({docId:docId,id:h.id})});}catch(e){}
      S.libraryHighlights=S.libraryHighlights.filter(function(x){return x.id!==h.id;});
    }else{
      var segsRest=libEraseKeptToNorm(rest.map(function(g){return [g[0]*rect.width,g[1]*rect.height,g[2]*rect.width,g[3]*rect.height];}),rect);
      var ptsRest=[[segsRest[0][0],segsRest[0][1]],[segsRest[segsRest.length-1][2],segsRest[segsRest.length-1][3]]];
      try{
        var r=await api('/api/library/highlight-update',{method:'POST',body:JSON.stringify({docId:docId,id:h.id,patch:{segments:segsRest,points:ptsRest}})});
        var local=(S.libraryHighlights||[]).find(function(x){return x.id===h.id;});
        if(local&&r&&r.highlight){local.segments=r.highlight.segments;local.points=r.highlight.points;}
      }catch(e){}
    }
    renderLibPdfMarkerOverlays();renderLibHighlightPanel();syncLibMarkerUi();
    return true;
  }
  return false;
}
async function libApplyEraseStroke(pageNum,erasePts,rect,tolPx){
  var docId=S.libraryDocId;
  /* 擦除轨迹是视口坐标，需换算成页面内坐标，才能和高亮采样对齐 */
  var localPts=erasePts.map(function(p2){return [p2.x-rect.left,p2.y-rect.top];});
  var targets=(S.libraryHighlights||[]).filter(function(h){return h.kind==='pdf-marker'&&Number(h.page)===pageNum;});
  var changed=0,removed=0;
  for(var i=0;i<targets.length;i++){
    var h=targets[i];
    var kept=libEraseHighlightSegs(h,localPts,rect,tolPx);
    var before=libMarkerSegsOf(h).length;
    if(kept.length===before){
      var changedShape=false;
      var normBefore=libEraseKeptToNorm(libMarkerSegsOf(h).map(function(g){return [g[0]*rect.width,g[1]*rect.height,g[2]*rect.width,g[3]*rect.height];}),rect);
      var normAfter=libEraseKeptToNorm(kept,rect);
      for(var k=0;k<normBefore.length;k++){
        for(var m=0;m<4;m++)if(Math.abs(normBefore[k][m]-normAfter[k][m])>0.0005){changedShape=true;break;}
        if(changedShape)break;
      }
      if(!changedShape)continue;
    }
    changed++;
    if(!kept.length){
      try{await api('/api/library/highlight-delete',{method:'POST',body:JSON.stringify({docId:docId,id:h.id})});}catch(e){}
      S.libraryHighlights=S.libraryHighlights.filter(function(x){return x.id!==h.id;});
      removed++;
      continue;
    }
    var segs=libEraseKeptToNorm(kept,rect);
    var pts=[[segs[0][0],segs[0][1]],[segs[segs.length-1][2],segs[segs.length-1][3]]];
    try{
      var r=await api('/api/library/highlight-update',{method:'POST',body:JSON.stringify({docId:docId,id:h.id,patch:{segments:segs,points:pts}})});
      var local=(S.libraryHighlights||[]).find(function(x){return x.id===h.id;});
      if(local&&r&&r.highlight){local.segments=r.highlight.segments;local.points=r.highlight.points;}
    }catch(e){}
  }
  if(changed){
    renderLibPdfMarkerOverlays();
    renderLibHighlightPanel();
    syncLibMarkerUi();
  }
  return {changed:changed,removed:removed};
}
function bindLibMarkerEvents(){
  var bar=$('#libMarkerFloat'),tip=$('#libMarkerTip');
  if(bar){
    bar.addEventListener('mouseenter',function(){
      clearTimeout(libMarkerHoverTimer);if(!libMarkerOn){libMarkerHover=true;syncLibMarkerUi();}
    });
    bar.addEventListener('mouseleave',function(){
      if(tip){tip.classList.remove('show');}
      if(!libMarkerOn){
        clearTimeout(libMarkerHoverTimer);
        libMarkerHoverTimer=setTimeout(function(){libMarkerHover=false;syncLibMarkerUi();},240);
      }
    });
  }
  $$('.lib-mtool').forEach(function(t){
    t.addEventListener('mouseenter',function(){
      if(!tip)return;
      tip.textContent=t.title||t.getAttribute('aria-label')||'';
      tip.classList.add('show');
    });
    t.addEventListener('mouseleave',function(){if(tip)tip.classList.remove('show');});
  });
  $$('.lib-mtool[data-mcolor]').forEach(function(sw){
    sw.onclick=function(){
      libMarkerColor=sw.getAttribute('data-mcolor')||'yellow';libMarkerErase=false;setLibMarkerMode(true);
    };
  });
  var er=$('#libMarkerErase');
  if(er)er.onclick=function(){
    libMarkerErase=true;libMarkerOn=true;syncLibMarkerUi();
  };
  var stBtn=$('#libMarkerStraight');
  if(stBtn)stBtn.onclick=function(){
    libMarkerBlock=false;
    libMarkerFreeHand=!libMarkerFreeHand;syncLibMarkerUi();
    toast(libMarkerFreeHand?'已切换为自由手绘：按住任意拖动即可画笔迹':'已切换为文字选择：按住文字拖动可跨行选择');
  };
  var blBtn=$('#libMarkerBlock');
  if(blBtn)blBtn.onclick=function(){
    libMarkerBlock=!libMarkerBlock;
    if(libMarkerBlock)libMarkerStraight=true;
    syncLibMarkerUi();
    toast(libMarkerBlock?'框选模式：拖出矩形可跨行跨列高亮一段文字':'已返回单行高亮模式');
  };
  var undo=$('#libMarkerUndo');
  if(undo)undo.onclick=async function(){
    var latest=(S.libraryHighlights||[]).find(function(h){return h.kind==='pdf-marker';});
    if(!latest){toast('还没有可撤销的记号笔高亮');return;}
    await deleteLibHighlight(latest.id);
    syncLibMarkerUi();
  };
  var redo=$('#libMarkerRedo');
  if(redo)redo.onclick=function(){redoLibMarker();};
  if(!window.__libMarkerKeyBound){
    window.__libMarkerKeyBound=true;
    document.addEventListener('keydown',function(e){
      if(e.key!=='Escape')return;
      var barEl=$('#libMarkerFloat');
      if(!barEl||barEl.hidden||S.libViewMode!=='pages')return;
      var fb=$('#libFindBar');if(fb&&!fb.hidden)return;
      e.preventDefault();setLibMarkerMode(!libMarkerOn);
    });
  }
  var box=$('#libBlocks');
  if(!box||box._libMarkerBound)return;
  box._libMarkerBound=true;
  function normPoint(svg,e){
    var r=svg.getBoundingClientRect(),w=Math.max(1,r.width),h=Math.max(1,r.height);
    return [Math.max(0,Math.min(1,(e.clientX-r.left)/w)),Math.max(0,Math.min(1,(e.clientY-r.top)/h))];
  }
  /* 横平竖直动态校直：按屏幕像素位移判断主方向并锁定水平线或竖直线（带迟滞防止手抖来回跳轴）。 */
  function straightPoints(d,e){
    var pt=normPoint(d.svg,e);
    var dx=Math.abs(e.clientX-d.sx),dy=Math.abs(e.clientY-d.sy);
    if(!d.axis&&Math.max(dx,dy)>=6)d.axis=dx>=dy?'h':'v';
    else if(d.axis==='h'&&dy>dx*1.35&&dy>12)d.axis='v';
    else if(d.axis==='v'&&dx>dy*1.35&&dx>12)d.axis='h';
    var p0=d.p0;
    if(d.axis==='h')return [[p0[0],p0[1]],[pt[0],p0[1]]];
    if(d.axis==='v')return [[p0[0],p0[1]],[p0[0],pt[1]]];
    return [[p0[0],p0[1]],[pt[0],pt[1]]];
  }
  box.addEventListener('contextmenu',function(e){
    if(libMarkerOn&&e.target.closest&&e.target.closest('.lib-pdf-marker-layer'))e.preventDefault();
  });
  box.addEventListener('pointerdown',async function(e){
    if(!libMarkerOn||!S.libraryDocId)return;
    var svg=e.target&&e.target.closest?e.target.closest('.lib-pdf-marker-layer'):null;
    if(!svg||libMarkerDraft)return;
    e.preventDefault();e.stopPropagation();
    var pageNum=Number(svg.getAttribute('data-marker-page'))||1;
    var pt=normPoint(svg,e);
    if(libMarkerErase||e.button===2||e.altKey){
      /* 橡皮擦：按住并拖动，沿轨迹擦除；右键 / Alt 点击仍是单击即整条擦掉 */
      try{svg.setPointerCapture(e.pointerId);}catch(err){}
      var eraseRect=svg.getBoundingClientRect();
      var trailEl=document.createElementNS('http://www.w3.org/2000/svg','path');
      trailEl.setAttribute('class','lib-marker-erase-trail');
      trailEl.setAttribute('stroke-width',String(Math.round(0.02*LIB_MARKER_VB_W)));
      svg.appendChild(trailEl);
      libMarkerDraft={svg:svg,page:pageNum,erase:true,erasePts:[{x:e.clientX,y:e.clientY}],rect:eraseRect,trailEl:trailEl,hVb:libMarkerViewBoxH(svg.parentElement),
        quick:!!(e.button===2||e.altKey),docId:S.libraryDocId,saving:false};
      if(e.button===2||e.altKey){
        var hitNow=findMarkerStrokeAt(pageNum,pt[0],pt[1]);
        if(hitNow)await deleteLibHighlight(hitNow.id);
        else toast('这一笔附近没有找到记号笔笔迹');
        libMarkerDraft=null;
        syncLibMarkerUi();
      }
      return;
    }
    if(e.button!==0)return;
    try{svg.setPointerCapture(e.pointerId);}catch(err){}
    /* 文字流选择（默认）：按住文字拖动，选区顺着排版流动，首末行只到选中的那个字 */
    if(!libMarkerFreeHand){
      var pageEl=svg.parentElement;
      var layout=libMarkerTextLayout(pageEl);
      var hit=layout?libMarkerHitTest(layout,pt[0],pt[1]):null;
      if(layout&&hit){
        var flowPath=document.createElementNS('http://www.w3.org/2000/svg','path');
        flowPath.setAttribute('class','lib-marker-draft lib-marker-flow');
        flowPath.setAttribute('data-color',libMarkerColor);
        svg.appendChild(flowPath);
        libMarkerDraft={svg:svg,page:pageNum,hVb:libMarkerViewBoxH(pageEl),points:[pt],p0:pt,sx:e.clientX,sy:e.clientY,axis:null,path:flowPath,
          rectEl:null,block:true,flow:true,layout:layout,anchor:hit,focus:hit,segments:[],docId:S.libraryDocId,color:libMarkerColor,saving:false};
        return;
      }
    }
    var draftPath=document.createElementNS('http://www.w3.org/2000/svg','path');
    draftPath.setAttribute('class','lib-marker-draft');
    draftPath.setAttribute('data-color',libMarkerColor);
    draftPath.setAttribute('stroke-width',String(Math.round(0.028*LIB_MARKER_VB_W)));
    svg.appendChild(draftPath);
    var rectEl=document.createElementNS('http://www.w3.org/2000/svg','rect');
    rectEl.setAttribute('class','lib-marker-rect');
    rectEl.setAttribute('fill','rgba(255,212,59,.26)');
    rectEl.setAttribute('opacity','0');
    svg.appendChild(rectEl);
    libMarkerDraft={svg:svg,page:pageNum,hVb:libMarkerViewBoxH(svg.parentElement),points:[pt],rawPts:[pt],p0:pt,sx:e.clientX,sy:e.clientY,axis:null,path:draftPath,rectEl:rectEl,
      rect0:pt,rect:{x0:pt[0],y0:pt[1],x1:pt[0],y1:pt[1]},block:false,docId:S.libraryDocId,color:libMarkerColor,saving:false};
  });
  box.addEventListener('pointermove',function(e){
    var d=libMarkerDraft;if(!d||d.saving)return;
    if(d.erase){
      var lastE=d.erasePts[d.erasePts.length-1];
      if(Math.hypot(e.clientX-lastE.x,e.clientY-lastE.y)>=2)d.erasePts.push({x:e.clientX,y:e.clientY});
      if(d.trailEl){
        var r0=d.rect,hw=d.rect.width/2,hh=d.rect.height/2;
        var ptsN=d.erasePts.map(function(p3){return [(p3.x-r0.left)/hw,(p3.y-r0.top)/hh];});
        d.trailEl.setAttribute('d',libMarkerPathD(ptsN,d.hVb));
      }
      return;
    }
    if(d.flow&&d.layout){
      var ptF=normPoint(d.svg,e);
      var hitF=libMarkerHitTest(d.layout,ptF[0],ptF[1]);
      if(hitF&&(hitF.line!==d.focus.line||hitF.edge!==d.focus.edge)){
        d.focus=hitF;
        d.segments=libMarkerSelectionSegments(d.layout,d.anchor,d.focus);
        d.path.setAttribute('stroke-width',String(Math.round(libMarkerSelectionWidth(d.layout,d.segments)*LIB_MARKER_VB_W)));
        d.path.setAttribute('d',libMarkerSegmentsPathD(d.segments,d.hVb));
      }
      return;
    }
    if(d.block){
      var ptB=normPoint(d.svg,e);
      d.rect={x0:d.rect0[0],y0:d.rect0[1],x1:ptB[0],y1:ptB[1]};
      var rx=Math.min(d.rect.x0,d.rect.x1)*LIB_MARKER_VB_W,ry=Math.min(d.rect.y0,d.rect.y1)*d.hVb;
      var rw=Math.abs(d.rect.x1-d.rect.x0)*LIB_MARKER_VB_W,rh=Math.abs(d.rect.y1-d.rect.y0)*d.hVb;
      d.rectEl.setAttribute('x',String(rx));d.rectEl.setAttribute('y',String(ry));
      d.rectEl.setAttribute('width',String(Math.max(1,rw)));d.rectEl.setAttribute('height',String(Math.max(1,rh)));
      d.rectEl.setAttribute('fill',libMarkerColor==='green'?'rgba(85,214,139,.26)':libMarkerColor==='blue'?'rgba(89,168,255,.26)':libMarkerColor==='pink'?'rgba(255,134,168,.26)':'rgba(255,212,59,.26)');
      return;
    }
    if(libMarkerStraight){
      d.points=straightPoints(d,e);
      d.path.setAttribute('d',libMarkerPathD(d.points,d.hVb));
      return;
    }
    var pt=normPoint(d.svg,e),last=d.points[d.points.length-1];
    var dx=pt[0]-last[0],dy=(pt[1]-last[1]);
    if(Math.sqrt(dx*dx+dy*dy)<0.0035)return;
    if(d.points.length<580)d.points.push(pt);
    d.path.setAttribute('d',libMarkerPathD(d.points,d.hVb));
  });
  async function finishDraft(cancelled){
    var d=libMarkerDraft;if(!d||d.saving)return;
    libMarkerDraft=null;
    if(d.flow){
      if(cancelled){d.path.remove();return;}
      var segs=d.segments&&d.segments.length?d.segments:libMarkerSelectionSegments(d.layout,d.anchor,d.focus);
      if(!segs||!segs.length){d.path.remove();toast('请在文字上按住并拖动选择');return;}
      var flowW=libMarkerSelectionWidth(d.layout,segs);
      d.segments=segs;d.strokeW=flowW;
      d.saving=true;
      if(d.docId!==S.libraryDocId){d.path.remove();return;}
      try{
        var fr=await api('/api/library/highlight',{method:'POST',body:JSON.stringify({
          docId:d.docId,
          highlight:{kind:'pdf-marker',page:d.page,points:[segs[0].slice(0,2),segs[segs.length-1].slice(2,4)],segments:segs,strokeWidth:flowW,color:d.color,blockId:'pdf-p'+d.page,quote:'PDF 第 '+d.page+' 页记号笔'}
        })});
        d.path.remove();
        if(S.libraryDocId===d.docId){
          libMarkerRedoStack=[];
          S.libraryHighlights.unshift(fr.highlight);
          renderLibPdfMarkerOverlays();
          renderLibHighlightPanel();
          syncLibMarkerUi();
          libAutoRecognizeSavedMarker(fr.highlight,d.docId);
        }
      }catch(ferr){
        d.path.remove();
        toast('高亮保存失败：'+ferr.message);
        syncLibMarkerUi();
      }
      return;
    }
    if(d.block){
      if(cancelled){d.rectEl.remove();return;}
      var rw=Math.abs(d.rect.x1-d.rect.x0),rh=Math.abs(d.rect.y1-d.rect.y0);
      if(rw<0.02||rh<0.008){d.rectEl.remove();toast('框选范围太小，请拖出一个矩形区域');return;}
      var snapRect=null;
      try{snapRect=libMarkerSnapRectToLines(d.svg.parentElement,d.rect);}catch(e2){}
      if(!snapRect){d.rectEl.remove();return;}
      d.rectEl.remove();
      d.segments=snapRect.segments;d.points=snapRect.points;d.strokeW=snapRect.strokeWidth;
      d.saving=true;
      if(d.docId!==S.libraryDocId)return;
      try{
        var rr=await api('/api/library/highlight',{method:'POST',body:JSON.stringify({
          docId:d.docId,
          highlight:{kind:'pdf-marker',page:d.page,points:d.points,segments:d.segments,strokeWidth:d.strokeW,color:d.color,blockId:'pdf-p'+d.page,quote:'PDF 第 '+d.page+' 页记号笔'}
        })});
        if(S.libraryDocId===d.docId){
          libMarkerRedoStack=[];
          S.libraryHighlights.unshift(rr.highlight);
          renderLibPdfMarkerOverlays();
          renderLibHighlightPanel();
          syncLibMarkerUi();
          libAutoRecognizeSavedMarker(rr.highlight,d.docId);
        }
      }catch(err2){
        toast('框选高亮保存失败：'+err2.message);
        syncLibMarkerUi();
      }
      return;
    }
    if(cancelled){d.path.remove();if(d.rectEl)d.rectEl.remove();return;}
    if(d.rectEl)d.rectEl.remove();
    var len=0;
    for(var i=1;i<d.points.length;i++)len+=Math.hypot(d.points[i][0]-d.points[i-1][0],d.points[i][1]-d.points[i-1][1]);
    if(d.points.length<2||len<0.004){
      var p=d.p0;
      d.points=[[Math.max(0,p[0]-0.035),p[1]],[Math.min(1,p[0]+0.035),p[1]]];
    }
    d.saving=true;
    /* 画完后自动与文本行对齐（扫描页也能对齐）：吸附到最近文字行中心与字符边界。 */
    var strokeW=0.028;
    if(libMarkerStraight){
      try{
        var snapped=snapMarkerToTextLine(d.svg.parentElement,d);
        if(snapped){d.points=snapped.points;strokeW=snapped.strokeWidth;}
      }catch(snapErr){}
    }
    d.path.setAttribute('stroke-width',String(Math.round(strokeW*LIB_MARKER_VB_W)));
    d.path.setAttribute('d',libMarkerPathD(d.points,d.hVb));
    if(d.docId!==S.libraryDocId){d.path.remove();return;}
    try{
      var r=await api('/api/library/highlight',{method:'POST',body:JSON.stringify({
        docId:d.docId,
        highlight:{kind:'pdf-marker',page:d.page,points:d.points,strokeWidth:strokeW,color:d.color,blockId:'pdf-p'+d.page,quote:'PDF 第 '+d.page+' 页记号笔'}
      })});      d.path.remove();
      if(S.libraryDocId===d.docId){
        libMarkerRedoStack=[]; /* 新的一笔产生后清空重做栈 */
        S.libraryHighlights.unshift(r.highlight);
        renderLibPdfMarkerOverlays();
        renderLibHighlightPanel();
        syncLibMarkerUi();
        libAutoRecognizeSavedMarker(r.highlight,d.docId); /* 异步识别高亮文字回填 quote，不阻塞画下一笔 */
      }
    }catch(err){
      d.path.remove();
      toast('记号笔保存失败：'+err.message);
      syncLibMarkerUi();
    }
  }
  box.addEventListener('pointerup',async function(){
    var d=libMarkerDraft;
    if(d&&d.erase){
      libMarkerDraft=null;
      if(d.trailEl)d.trailEl.remove();
      if(d.erasePts.length<2){
        var r0=d.rect,px=d.erasePts[0].x,py=d.erasePts[0].y;
        var nx=Math.max(0,Math.min(1,(px-r0.left)/Math.max(1,r0.width)));
        var ny=Math.max(0,Math.min(1,(py-r0.top)/Math.max(1,r0.height)));
        var okClick=await libEraseSegmentAt(d.page,nx,ny);
        if(!okClick)toast('这一段附近没有找到记号笔笔迹');
        syncLibMarkerUi();
        return;
      }
      var rect=d.rect,tolPx=Math.max(6,Math.min(28,(Number(d.strokeWidth)||0.028)*rect.width*0.9));
      var res=await libApplyEraseStroke(d.page,d.erasePts,rect,tolPx);
      if(!res.changed)toast('这一段附近没有擦到高亮');
      syncLibMarkerUi();
      return;
    }
    finishDraft(false);
  });
  box.addEventListener('pointercancel',function(){
    var d=libMarkerDraft;
    if(d&&d.erase){libMarkerDraft=null;if(d.trailEl)d.trailEl.remove();return;}
    finishDraft(true);
  });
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
    /* 旧版把正文误判成 h2 的页：即使已经 OCR 过也优先重新识别，替换成干净的段落。 */
    var stale=new Set();
    (doc.blocks||[]).forEach(function(b){if(b.page&&b.type==='h2'&&!libIsRealHeading(b.text))stale.add(Number(b.page));});
    var todo=[];
    for(var n=1;n<=pdf.numPages&&todo.length<maxPages;n++){
      if(stale.has(n)||!finished.has(n))todo.push(n);
    }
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
      /* 渲染倍率 1.6：实测 Windows 离线 OCR 在该倍率下对短行（如段末「意义。」）召回最好，过高反而丢行 */
      var viewport=page.getViewport({scale:1.6});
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
/* 判断一段文字是否真的是标题：避免旧版 OCR 把普通正文行存成 h2 后整段加粗。 */
function libIsRealHeading(line) {
  const s = String(line || '').trim();
  if (!s || s.length > 36) return false;
  const last = s.charAt(s.length - 1);
  if ('。，,；;：:”’）)]'.indexOf(last) >= 0) return false;
  if (/^第[一二三四五六七八九十百\d]+[章节回部篇卷](\s*\S+)?$/.test(s)) return true;
  if (/^[一二三四五六七八九十]+、\S{2,}$/.test(s)) return true;
  if (/^\d+(?:\.\d+)+\s*\S{2,}$/.test(s) || /^\d+[、.]\s*\S{3,}$/.test(s)) return true;
  if (/^(序\s*言|前\s*言|目\s*录|摘\s*要|绪\s*论|结\s*语|后\s*记|Abstract)$/i.test(s)) return true;
  return false;
}
function libJoinCjk(a,b){
  if(!a)return b;
  if(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]$/.test(a)&&/^[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(b))return a+b;
  return a+' '+b;
}
function renderLibBlocks(){
  var box=$('#libBlocks');if(!box)return;
  var doc=S.libraryDoc;
  renderLibHighlightPanel();
  if(doc&&libViewMode(doc)==='pages'){renderLibPdfPages(doc);return;}
  libPdfRenderToken++;
  if(!doc||!Array.isArray(doc.blocks)||!doc.blocks.length){
    box.innerHTML='<div class="lib-empty">'+(doc&&doc.needsOcr?'这是扫描版 PDF，还没有抽取到文字。<br>可以点上方「OCR 识别文字」使用 Windows 离线识别（秒级完成）。':'这篇文献还没有正文段落。')+'</div>';
    return;
  }
  var isPdfText=doc.kind==='pdf';
  /* 把同一页里旧 OCR 产生的碎行在渲染时合并成自然段落（不改数据库；重跑 OCR 后数据库本身就是段落）：
     - 标题单独成块；
     - 非标题行按顺序拼接，在句末（。！？.!?）且长度≥30 时分段，或累计超过 220 字分段；
     - 译文绑定到合并后的第一块（或并置显示），保证原来的翻译内容不丢。 */
  var groups=[];
  var cur=null;
  function flushGroup(){if(cur){groups.push(cur);cur=null;}}
  doc.blocks.forEach(function(block){
    var rawText=String(block.text||'');
    var heading=!isPdfText?(/^(h[1-6])$/.test(block.type||'')):libIsRealHeading(rawText);
    if(!isPdfText){groups.push({items:[block],text:rawText,type:libBlockType(block.type),page:block.page||null,heading:heading});return;}
    if(heading){
      flushGroup();
      groups.push({items:[block],text:rawText.trim(),type:'h2',page:block.page||null,heading:true});
      return;
    }
    if(!cur||cur.page!==(block.page||null)){
      flushGroup();
      cur={items:[],text:'',type:'p',page:block.page||null,heading:false};
    }
    cur.items.push(block);
    cur.text=libJoinCjk(cur.text,rawText.trim());
    var endSentence=/[。！？!?][」』”’）)\]]?$/.test(rawText.trim());
    if((endSentence&&cur.text.length>=30)||cur.text.length>=220)flushGroup();
  });
  flushGroup();

  var lastPage=null,html='';
  groups.forEach(function(g){
    var tag=g.heading?'h2':'p';
    var pageSep='';
    if(g.page&&g.page!==lastPage){
      pageSep='<div class="lib-page-divider" data-page="'+g.page+'" aria-label="第 '+g.page+' 页"><span>第 '+g.page+' 页</span></div>';
      lastPage=g.page;
    }else if(g.page){lastPage=g.page;}
    /* 把组内各块的译文合并展示；划线挂载用第一块作为锚点（所有成员块 id 挂到 data-member-blocks 供查找） */
    var zh=g.items.map(function(b){return S.libraryTranslations[b.id]||'';}).filter(Boolean).join('\n');
    var ids=g.items.map(function(b){return b.id;}).join(',');
    var zhClass=zh?'zh-text':'zh-text empty';
    html+=pageSep+'<div class="lib-block" data-block="'+esc(g.items[0].id)+'" data-blocks="'+esc(ids)+'"'+(g.page?' data-page="'+g.page+'"':'')+'>'+
      '<'+tag+' class="src-text" data-role="src">'+esc(g.text)+'</'+tag+'>'+
      '<div class="'+zhClass+'" data-role="zh">'+esc(zh)+'</div>'+
      '<div class="lib-block-notes" data-role="notes"></div>'+
      '</div>';
  });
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
/* 点击笔记卡片跳转到 PDF 记号笔高亮：把高亮（而不是整页中心）滚到视口中间，
   高亮可能位于页面下半页/多行，整页居中会让高亮跑出屏幕或只露出一部分。 */
function libScrollToMarkerHighlight(item){
  var pageNum=Number(item.page);
  var tries=0;
  function findPage(){return document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+pageNum+'"]');}
  function attempt(){
    var pageEl=findPage();
    if(!pageEl){if(tries++<80)setTimeout(attempt,80);return;}
    requestAnimationFrame(function(){
      var r=pageEl.getBoundingClientRect();
      if(!r.width||!r.height){if(tries++<80)setTimeout(attempt,80);return;}
      var minY=1,maxY=0,has=false;
      libMarkerSegsOf(item).forEach(function(g){
        [g[1],g[3]].forEach(function(y){if(typeof y==='number'&&isFinite(y)){minY=Math.min(minY,y);maxY=Math.max(maxY,y);has=true;}});
      });
      if(!has&&Array.isArray(item.points))item.points.forEach(function(pt){if(pt&&typeof pt[1]==='number'){minY=Math.min(minY,pt[1]);maxY=Math.max(maxY,pt[1]);has=true;}});
      var cy=has?(minY+maxY)/2:0.5;
      var targetY=r.top+cy*r.height;
      var blk=document.getElementById('libBlocks');
      var scroller=(blk&&blk.scrollHeight>blk.clientHeight+4&&/(auto|scroll)/.test(getComputedStyle(blk).overflowY))?blk:libScroller();
      if(scroller){
        var sr=scroller.getBoundingClientRect();
        var top=scroller.scrollTop+(targetY-(sr.top+scroller.clientHeight/2));
        try{scroller.scrollTo({top:Math.max(0,top),behavior:'smooth'});}catch(e){scroller.scrollTop=Math.max(0,top);}
      }else{
        window.scrollTo({top:window.scrollY+targetY-window.innerHeight/2,behavior:'smooth'});
      }
      pageEl.classList.add('lib-marker-flash');
      setTimeout(function(){pageEl.classList.remove('lib-marker-flash');},1400);
    });
  }
  attempt();
}

/* 把划线和笔记按段落挂回对应的块上。 */
function renderLibMarks(){
  var box=$('#libBlocks');if(!box){renderLibHighlightPanel();return;}
  var byBlock={};
  S.libraryHighlights.forEach(function(h){if(h.kind!=='pdf-marker')(byBlock[h.blockId]=byBlock[h.blockId]||[]).push(h);});
  S.libraryNotes.forEach(function(n){(byBlock[n.blockId]=byBlock[n.blockId]||[]).push(Object.assign({kind:'note'},n));});
  Array.from(box.querySelectorAll('.lib-block')).forEach(function(el){
    var id=el.getAttribute('data-block');
    var idsStr=el.getAttribute('data-blocks')||id;
    var memberIds=idsStr.split(',').filter(Boolean);
    var notesEl=el.querySelector('[data-role="notes"]');
    if(!notesEl)return;
    var marks=[];
    memberIds.forEach(function(mid){(byBlock[mid]||[]).forEach(function(m){marks.push(m);});});
    var noteHtml=marks.filter(function(m){return m.kind==='note';}).map(function(n){
      return '<div class="lib-note-card" data-note="'+esc(n.id)+'">📝 '+esc(n.body)+
        '<button class="del" type="button" data-note-del="'+esc(n.id)+'">删除</button></div>';
    }).join('');
    notesEl.innerHTML=noteHtml;
    var srcEl=el.querySelector('[data-role="src"]');
    if(srcEl){
      /* Start from canonical merged text on every redraw so deleted/replaced marks cannot linger or nest. */
      var allBlocks=S.libraryDoc.blocks||[];
      var mergedText='';
      memberIds.forEach(function(mid){
        var b=allBlocks.find(function(x){return x.id===mid;});
        if(b)mergedText=libJoinCjk(mergedText,b.text);
      });
      if(!mergedText){var sb=allBlocks.find(function(b){return b.id===id;});if(sb)mergedText=sb.text;}
      if(mergedText)srcEl.innerHTML=esc(mergedText);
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
  renderLibPdfMarkerOverlays();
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
/* 当前展开备注编辑器的目标高亮 id 与草稿文本：重绘列表时保留未保存输入，避免被后台刷新冲掉。 */
var libOpenHlNoteId='',libOpenHlQuoteId='';
function renderLibHighlightPanel(){
  var list=$('#libHighlightList'),count=$('#libHighlightCount');
  if(!list)return;
  /* 重绘前先保存正在编辑的文本草稿和焦点状态 */
  var draftText=null,hadFocus=false,selStart=null;
  var liveTa=list.querySelector('textarea[data-hl-note-textarea="'+libOpenHlNoteId+'"]');
  if(liveTa){draftText=liveTa.value;hadFocus=(document.activeElement===liveTa);selStart=liveTa.selectionStart;}
  var highlights=Array.isArray(S.libraryHighlights)?S.libraryHighlights:[];
  var notes=Array.isArray(S.libraryNotes)?S.libraryNotes:[];
  var items=highlights.map(function(item){return {kind:'highlight',marker:item.kind==='pdf-marker',page:item.page,id:item.id,blockId:item.blockId,text:item.quote,note:item.note||'',manual:item.manual===true,role:item.role,createdAt:item.createdAt};})
    .concat(notes.map(function(item){return {kind:'note',id:item.id,blockId:item.blockId,text:item.body,createdAt:item.createdAt};}))
    .sort(function(a,b){return Number(b.createdAt||0)-Number(a.createdAt||0);});
  if(count)count.textContent=String(items.length);
  if(libOpenHlNoteId&&!items.some(function(it){return it.id===libOpenHlNoteId&&it.kind==='highlight';}))libOpenHlNoteId='';
  if(!items.length){list.innerHTML='<div class="lib-marks-empty">还没有划线或笔记。文字可划词划线，PDF 原页可开启「记号笔」涂画。</div>';return;}
  list.innerHTML=items.map(function(item){
    var date=item.createdAt?new Date(item.createdAt).toLocaleDateString():'未记录日期';
    var kindLabel=item.kind==='note'?'笔记':item.marker?'记号笔':item.role==='translation'?'译文划线':'划线';
    var delAttr=item.kind==='note'?'data-panel-note-del':'data-panel-hl-del';
    var metaText=item.marker?(kindLabel+' · 第 '+item.page+' 页 · '+date):(kindLabel+' · 段落 '+esc(item.blockId||'?')+' · '+date);
    var html='<div class="lib-highlight-item '+(item.kind==='note'?'is-note':'is-highlight')+'">'+
      '<button class="lib-highlight-jump" type="button" data-lib-mark-jump="'+item.kind+'" data-mark-id="'+esc(item.id)+'">'+
        '<span class="lib-highlight-quote">'+esc(item.text||'（空内容）')+'</span>'+
        '<span class="lib-highlight-meta">'+metaText+'</span>'+
      '</button><div class="lib-hl-actions">';
    if(item.kind==='highlight'){
      if(item.marker){
        html+='<button class="lib-hl-note-btn lib-hl-quote-btn'+(item.manual?' has-note':'')+'" type="button" title="'+(item.manual?'已手动校正，点击继续修改':'修改 OCR 识别错的文字；手动修改后不会被自动识别覆盖')+'" data-hl-quote-edit="'+esc(item.id)+'">'+(item.manual?'✔ 改字':'改字')+'</button>';
      }
      html+='<button class="lib-hl-note-btn'+(item.note?' has-note':'')+'" type="button" title="给这条高亮写备注 / 当时的心得" data-hl-note-edit="'+esc(item.id)+'">'+(item.note?'编辑备注':'备注')+'</button>';
    }
    html+='<button class="lib-highlight-delete" type="button" aria-label="删除这条'+kindLabel+'" '+delAttr+'="'+esc(item.id)+'">删除</button></div>';
    if(item.kind==='highlight'){
      var isEditing=libOpenHlNoteId===item.id;
      if(item.note&&!isEditing){
        html+='<div class="lib-hl-comment" title="点击编辑备注" data-hl-note-edit="'+esc(item.id)+'">'+esc(item.note)+'</div>';
      }
      if(isEditing){
        var val=draftText!==null?draftText:item.note;
        html+='<div class="lib-hl-editor">'+
          '<textarea rows="3" maxlength="2000" placeholder="写下你当时的想法、为什么喜欢这句，或要提醒自己的点…" data-hl-note-textarea="'+esc(item.id)+'">'+esc(val)+'</textarea>'+
          '<div class="lib-hl-editor-actions"><span class="lib-hl-editor-tip">Ctrl+Enter 保存 · Esc 取消</span>'+
          '<span class="btns">'+
          '<button class="btn lib-marker-mini" type="button" data-hl-note-cancel="'+esc(item.id)+'">取消</button>'+
          '<button class="btn lib-marker-mini primary" type="button" data-hl-note-save="'+esc(item.id)+'">保存</button>'+
          '</span></div></div>';
      }
      if(item.marker&&libOpenHlQuoteId===item.id){
        html+='<div class="lib-hl-editor lib-hl-quote-editor">'+
          '<textarea rows="3" maxlength="600" placeholder="修正 OCR 识别错的文字…" data-hl-quote-textarea="'+esc(item.id)+'">'+esc(item.text||'')+'</textarea>'+
          '<div class="lib-hl-editor-actions"><span class="lib-hl-editor-tip">手动修改后不会被自动识别覆盖 · Ctrl+Enter 保存 · Esc 取消</span>'+
          '<span class="btns">'+
          '<button class="btn lib-marker-mini" type="button" data-hl-quote-cancel="'+esc(item.id)+'">取消</button>'+
          '<button class="btn lib-marker-mini primary" type="button" data-hl-quote-save="'+esc(item.id)+'">保存</button>'+
          '</span></div></div>';
      }
    }
    html+='</div>';
    return html;
  }).join('');
  if(libOpenHlNoteId){
    var ta=list.querySelector('textarea[data-hl-note-textarea="'+libOpenHlNoteId+'"]');
    if(ta&&(!liveTa||hadFocus)){
      try{ta.focus();var pos=ta.value.length;ta.setSelectionRange(pos,pos);}catch(e){}
    }else if(ta&&selStart!==null){
      try{ta.focus();ta.setSelectionRange(Math.min(selStart,ta.value.length),Math.min(selStart,ta.value.length));}catch(e){}
    }
  }
}
function openLibHighlightNoteEditor(id){
  libOpenHlNoteId=(libOpenHlNoteId===id)?'':id;
  renderLibHighlightPanel();
}
function closeLibHighlightNoteEditor(){
  libOpenHlNoteId='';
  renderLibHighlightPanel();
}
async function saveLibHighlightNote(id){
  var list=$('#libHighlightList');
  var ta=list&&list.querySelector('textarea[data-hl-note-textarea="'+id+'"]');
  var text=ta?ta.value.trim():'';
  var h=(S.libraryHighlights||[]).find(function(x){return x.id===id;});
  if(!h){closeLibHighlightNoteEditor();return;}
  var docId=S.libraryDocId;
  try{
    var r=await api('/api/library/highlight-update',{method:'POST',body:JSON.stringify({docId:docId,id:id,patch:{note:text}})});
    if(S.libraryDocId!==docId)return;
    h.note=(r&&r.highlight&&r.highlight.note!==undefined)?r.highlight.note:text;
    libOpenHlNoteId='';
    renderLibHighlightPanel();
    toast(text?'已保存备注':'已清空备注');
  }catch(e){
    toast('备注保存失败：'+e.message);
  }
}
function openLibHighlightQuoteEditor(id){
  libOpenHlQuoteId=(libOpenHlQuoteId===id)?'':id;
  libOpenHlNoteId='';
  renderLibHighlightPanel();
}
function closeLibHighlightQuoteEditor(){
  libOpenHlQuoteId='';
  renderLibHighlightPanel();
}
async function saveLibHighlightQuote(id){
  var list=$('#libHighlightList');
  var ta=list&&list.querySelector('textarea[data-hl-quote-textarea="'+id+'"]');
  var text=ta?ta.value.trim():'';
  if(!text){toast('识别文字不能为空');return;}
  var h=(S.libraryHighlights||[]).find(function(x){return x.id===id;});
  if(!h){closeLibHighlightQuoteEditor();return;}
  var docId=S.libraryDocId;
  try{
    var r=await api('/api/library/highlight-update',{method:'POST',body:JSON.stringify({docId:docId,id:id,patch:{quote:text,manual:true}})});
    if(S.libraryDocId!==docId)return;
    h.quote=text;h.manual=true;
    libOpenHlQuoteId='';
    renderLibHighlightPanel();
    toast('已保存修改（之后自动识别不会覆盖这条文字）');
  }catch(e){
    toast('文字保存失败：'+e.message);
  }
}
/* ---------- 记号笔高亮文字识别 ----------
   优先用 PDF 文字层按笔迹包围盒提取（零延迟、不占模型额度）；扫描版无文字层时裁剪高亮那一小条图走 /api/library/ocr-snippet。 */
function libEnsurePageCanvas(pageNum,scrollToPage){
  return new Promise(function(resolve){
    var t0=Date.now();
    function poll(){
      var pageEl=document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+pageNum+'"]');
      if(pageEl){
        if(scrollToPage){
          var blk=document.getElementById('libBlocks'),sc=libScroller();
          var target=(blk&&blk.scrollHeight>blk.clientHeight+4)?blk:sc;
          if(target)target.scrollTop+=(pageEl.getBoundingClientRect().top-target.getBoundingClientRect().top)-6;
          scrollToPage=false; /* 滚一次触发 IntersectionObserver 渲染 */
        }
        var cv=pageEl.querySelector('canvas');
        if(cv&&cv.width>0&&cv.height>0)return resolve(pageEl);
      }
      if(Date.now()-t0>9000)return resolve(pageEl&&pageEl.querySelector('canvas')?pageEl:null);
      setTimeout(poll,250);
    }
    poll();
  });
}
/* PDF 记号笔文字识别：按每一段笔迹单独裁图送 OCR。
   扫描页没有文字层，只能靠视觉模型读裁剪出来的小图。
   竖排笔迹（列）会旋转 90° 让模型横向读；多段笔迹（跨行选择）逐段识别后按顺序拼接。 */
var libMarkerPdfDoc=null,libMarkerPdfDocId='';
async function libMarkerEnsurePdfDoc(){
  var doc=S.libraryDoc;
  if(!doc||!libCanShowPages(doc))return null;
  if(libPdfDocRef&&libPdfDocId===doc.id)return libPdfDocRef;
  if(libMarkerPdfDoc&&libMarkerPdfDocId===doc.id)return libMarkerPdfDoc;
  try{
    var runtime=window.__RSS_READER__||{},headers={};
    if(runtime.token)headers['x-pandora-rss-reader-token']=runtime.token;
    var r=await fetch((runtime.base||'')+'/api/library/file?id='+encodeURIComponent(doc.id),{headers:headers});
    if(!r.ok)return null;
    var pdfjs=await libLoadPdfJs();
    var pdf=await pdfjs.getDocument({data:new Uint8Array(await r.arrayBuffer())}).promise;
    libMarkerPdfDoc=pdf;libMarkerPdfDocId=doc.id;
    return pdf;
  }catch(e){return null;}
}
async function libMarkerRenderPageCanvas(pageNum){
  var pdf=await libMarkerEnsurePdfDoc();
  if(!pdf)return null;
  try{
    var pg=await pdf.getPage(pageNum);
    var base=pg.getViewport({scale:1});
    var scale=Math.min(2.4,Math.max(1.4,1600/base.width));
    var vp=pg.getViewport({scale:scale});
    var c=document.createElement('canvas');c.width=Math.round(vp.width);c.height=Math.round(vp.height);
    var g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
    await pg.render({canvasContext:g,viewport:vp}).promise;
    return c;
  }catch(e){return null;}
}
/* 把一条高亮拆成若干裁剪区域（像素坐标）+ 是否竖排 */
function libMarkerSegmentRegions(h,canvas){
  var cw=canvas.width,ch=canvas.height;
  var swPx=(Number(h.strokeWidth)||0.028)*cw;
  var segs=libMarkerSegsOf(h);
  if(!segs.length)return [];
  var regions=[];
  for(var i=0;i<segs.length;i++){
    var g=segs[i];
    var x0=g[0]*cw,x1=g[2]*cw,y0=g[1]*ch,y1=g[3]*ch;
    var vertical=Math.abs(x1-x0)<Math.abs(y1-y0)*0.2;
    var r;
    if(vertical){
      var half=Math.max(swPx*0.75,4);
      r={x0:Math.max(0,x0-half),x1:Math.min(cw,x1+half),y0:Math.max(0,Math.min(y0,y1)),y1:Math.min(ch,Math.max(y0,y1)),vertical:true};
    }else{
      var half2=Math.max(swPx*0.75,4);
      r={x0:Math.max(0,Math.min(x0,x1)-half2),x1:Math.min(cw,Math.max(x0,x1)+half2),y0:Math.max(0,y0-half2),y1:Math.min(ch,y1+half2),vertical:false};
    }
    if(r.x1-r.x0<6||r.y1-r.y0<6)continue;
    regions.push(r);
  }
  return regions;
}
function libMarkerCropRegion(canvas,region){
  var w=region.x1-region.x0,h=region.y1-region.y0;
  var scale=Math.min(3,Math.max(1,1200/Math.max(w,h)));
  var c=document.createElement('canvas');
  c.width=Math.round((region.vertical?h:w)*scale);
  c.height=Math.round((region.vertical?w:h)*scale);
  var g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
  g.save();
  if(region.vertical){
    /* 竖排：逆时针旋转 90°，让这一列变成从左到右的一行文字 */
    g.translate(0,c.height);g.rotate(-Math.PI/2);
    g.drawImage(canvas,region.x0,region.y0,w,h,0,0,w*scale,h*scale);
  }else{
    g.drawImage(canvas,region.x0,region.y0,w,h,0,0,w*scale,h*scale);
  }
  g.restore();
  return String(c.toDataURL('image/png')||'').split(',')[1]||'';
}
async function libRecognizeMarkerItem(h){
  var pageNum=Number(h.page)||1;
  var canvas=await libMarkerRenderPageCanvas(pageNum);
  if(!canvas)return '';
  var regions=libMarkerSegmentRegions(h,canvas);
  if(!regions.length)return '';
  var texts=[];
  for(var i=0;i<regions.length&&i<4;i++){
    var reg=regions[i];
    var t=await tryRegion(reg);
    /* 片段太窄可能切断上下文导致模型认不出：放宽范围重试一次 */
    if(!t){
      var pad=(reg.x1-reg.x0)*0.6+canvas.width*0.03;
      var reg2=reg.vertical
        ?{x0:Math.max(0,reg.x0-canvas.width*0.015),x1:Math.min(canvas.width,reg.x1+canvas.width*0.015),y0:Math.max(0,reg.y0-pad*0.5),y1:Math.min(canvas.height,reg.y1+pad*0.5),vertical:reg.vertical}
        :{x0:Math.max(0,reg.x0-pad),x1:Math.min(canvas.width,reg.x1+pad),y0:Math.max(0,reg.y0-reg.y1*0+0)+0,y1:reg.y1,vertical:false};
      if(!reg.vertical)reg2={x0:Math.max(0,reg.x0-pad),x1:Math.min(canvas.width,reg.x1+pad),y0:Math.max(0,reg.y0),y1:Math.min(canvas.height,reg.y1),vertical:false};
      t=await tryRegion(reg2);
    }
    if(t)texts.push(t);
  }
  return texts.join(' ').replace(/\s+/g,' ').trim().slice(0,600);

  async function tryRegion(region){
    var b64=libMarkerCropRegion(canvas,region);
    if(!b64)return '';
    try{
      var res=await api('/api/library/ocr-snippet',{method:'POST',timeout:90000,body:JSON.stringify({page:pageNum,imageBase64:b64})});
      return String((res&&res.text)||'').replace(/^["'「]+|["'」]+$/g,'').trim();
    }catch(e){return '';}
  }
}
async function libWriteBackMarkerQuote(docId,h,text){
  if(!text||!h||h.manual===true)return false;
  if(h.quote===text&&Number(h.ocrVersion||0)>=LIB_MARKER_OCR_VERSION)return false;
  try{
    await api('/api/library/highlight-update',{method:'POST',body:JSON.stringify({docId:docId,id:h.id,patch:{quote:text,ocrVersion:LIB_MARKER_OCR_VERSION}})});
    var local=(S.libraryHighlights||[]).find(function(x){return x.id===h.id;});
    if(local&&S.libraryDocId===docId){
      local.quote=text;local.ocrVersion=LIB_MARKER_OCR_VERSION;
      /* 只更新原文文本节点，不整表重绘，避免打断正在写的备注草稿 */
      var qEl=document.querySelector('#libHighlightList [data-mark-id="'+h.id+'"] .lib-highlight-quote');
      if(qEl)qEl.textContent=text;else renderLibHighlightPanel();
    }
    h.quote=text;
    return true;
  }catch(e){return false;}
}
var libMarkerOcrBusy={};
/* 识别算法版本：升级后旧版本识别过的笔迹会被自动重跑一次（旧算法对竖排和跨行选择裁错图）。 */
var LIB_MARKER_OCR_VERSION=2;
function libMarkerNeedsText(h){
  if(!h||h.kind!=='pdf-marker'||h.manual===true)return false;
  var q=String(h.quote||'').trim();
  if(!q||/^PDF 第 \d+ 页记号笔$/.test(q))return true;
  /* 已经识别过但用的是旧算法：重跑一次 */
  return Number(h.ocrVersion||0)<LIB_MARKER_OCR_VERSION;
}
function libAutoRecognizeSavedMarker(h,docId){
  if(!h||libMarkerOcrBusy[h.id]||!libMarkerNeedsText(h))return;
  libMarkerOcrBusy[h.id]=true;
  libRecognizeMarkerItem(h)
    .then(function(text){if(text&&S.libraryDocId===docId)libWriteBackMarkerQuote(docId,h,text);})
    .catch(function(){})
    .finally(function(){delete libMarkerOcrBusy[h.id];});
}
/* 打开文献时：把还没有识别出原文的笔迹排队逐条自动识别（串行，不打断阅读也不触发限流） */
function libAutoRecognizePendingMarkers(list,docId){
  var pending=(list||[]).filter(libMarkerNeedsText);
  if(!pending.length)return;
  (async function(){
    for(var i=0;i<pending.length;i++){
      if(S.libraryDocId!==docId)return;
      var h=pending[i];
      if(libMarkerOcrBusy[h.id])continue;
      libMarkerOcrBusy[h.id]=true;
      try{
        var text=await libRecognizeMarkerItem(h);
        if(text&&S.libraryDocId===docId)await libWriteBackMarkerQuote(docId,h,text);
      }catch(e){}
      finally{delete libMarkerOcrBusy[h.id];}
      if(S.libraryDocId!==docId)return;
      await new Promise(function(r){setTimeout(r,350);});
    }
  })();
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
