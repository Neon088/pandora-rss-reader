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
function libConfirm(message){
  return new Promise(function(resolve){
    var mask=document.createElement('div');mask.className='modal-mask show';
    mask.innerHTML='<div class="modal"><h3>请确认</h3><p class="hint">'+esc(message)+'</p>'+
      '<button class="btn" type="button" data-no>取消</button> <button class="btn" type="button" data-yes>确认删除</button></div>';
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
  clearTimeout(libPositionTimer);
  libPositionTimer=setTimeout(function(){libSavePosition(id);},250);
  requestAnimationFrame(libUpdateTocActive);
}
function libRestorePosition(id){
  var pos=libReadPositions()[id],sc=libScroller();
  if(!sc)return;
  if(!pos){sc.scrollTop=0;return;}
  var el=pos.block&&$('#libBlocks [data-block="'+pos.block+'"]');
  if(el)sc.scrollTop+=el.getBoundingClientRect().top-sc.getBoundingClientRect().top-pos.offset;
  else sc.scrollTop=pos.ratio*(sc.scrollHeight-sc.clientHeight);
}
async function openLibraryDoc(id){
  try{
    var sameDoc=S.libraryDocId===id;
    var r=await api('/api/library/doc?id='+encodeURIComponent(id));
    if(!sameDoc)S.libViewMode='pages'; /* 每打开一篇新文献都先按原页显示 */
    S.libraryDoc=r;S.libraryDocId=r.id;
    if(!sameDoc){S.libraryQaHistory=Array.isArray(r.qa)?r.qa:[];libShowTab('marks');}
    renderLibQaHistory();
    S.libraryTranslations={};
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
    /* 有未翻译的段落时自动补译（逐段，带缓存）。 */
    /* 整本书动辄上千段，逐段调用翻译接口既慢又费额度：超过 60 段就不自动翻译，
       等主人点「翻译全文」或选中段落再翻。 */
    if((r.blocks||[]).length<=60)translateLibraryDoc(false);
  }catch(e){toast('打开文献失败：'+e.message);}
}
/* 关掉文献阅读区。restore=false 表示调用方马上要切到别的订阅视图，这里就不必再恢复上一个视图
   （否则会把上一个视图白白加载一遍）。 */
function closeLibraryDoc(restore){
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
  lr.hidden=false;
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
      marks.filter(function(m){return m.kind!=='note'&&m.quote;}).forEach(function(m){
        try{
          var walker=document.createTreeWalker(srcEl,NodeFilter.SHOW_TEXT,null);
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
  });
  renderLibHighlightPanel();
}
function renderLibHighlightPanel(){
  var list=$('#libHighlightList'),count=$('#libHighlightCount');
  if(!list)return;
  var highlights=Array.isArray(S.libraryHighlights)?S.libraryHighlights:[];
  var notes=Array.isArray(S.libraryNotes)?S.libraryNotes:[];
  var items=highlights.map(function(item){return {kind:'highlight',id:item.id,blockId:item.blockId,text:item.quote,createdAt:item.createdAt};})
    .concat(notes.map(function(item){return {kind:'note',id:item.id,blockId:item.blockId,text:item.body,createdAt:item.createdAt};}))
    .sort(function(a,b){return Number(b.createdAt||0)-Number(a.createdAt||0);});
  if(count)count.textContent=String(items.length);
  if(!items.length){list.innerHTML='<div class="lib-marks-empty">还没有划线或笔记。选中文字后可添加。</div>';return;}
  list.innerHTML=items.map(function(item){
    var date=item.createdAt?new Date(item.createdAt).toLocaleDateString():'未记录日期';
    var kindLabel=item.kind==='note'?'笔记':'划线';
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
  var text=String(sel.toString()||'').trim();
  if(text.length<2){libHideSelectBar();return;}
  if(closestBlock(sel.focusNode)!==block){libHideSelectBar();return;}
  /* 记录锚点：原话 + 前后 32 字，重渲染后靠前后文重新定位（TextQuote 思路）。 */
  var srcEl=block.querySelector('[data-role="src"]');
  var full=srcEl?String(srcEl.textContent||''):'';
  var idx=full.indexOf(text);
  try{
    var before=document.createRange();before.selectNodeContents(srcEl);before.setEnd(sel.getRangeAt(0).startContainer,sel.getRangeAt(0).startOffset);
    idx=before.toString().length;
  }catch(e){}
  libSelection={
    blockId:block.getAttribute('data-block'),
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
      highlight:{blockId:libSelection.blockId,quote:libSelection.quote,prefix:libSelection.prefix,suffix:libSelection.suffix,color:color,note:note||''}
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
    var r=await api('/api/library/note',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,note:{blockId:libSelection.blockId,body:body}})});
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
  if(S.libraryHighlights.length){
    lines.push('## 划线');
    S.libraryHighlights.forEach(function(h){
      lines.push('- ['+(h.blockId||'?')+']「'+h.quote+'」'+(h.note?' — '+h.note:''));
    });
    lines.push('');
  }
  if(S.libraryNotes.length){
    lines.push('## 笔记');
    S.libraryNotes.forEach(function(n){lines.push('- ['+(n.blockId||'?')+'] '+n.body);});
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
  var qa=name==='qa';
  panel.classList.toggle('qa',qa);
  $('#libHighlightList').hidden=qa;
  $('#libQaPane').hidden=!qa;
  $$('#libMarksPanel .lib-tab').forEach(function(b){
    var on=b.getAttribute('data-lib-tab')===name;
    b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));
  });
  if(qa){var box=$('#libQaHistory');if(box)box.scrollTop=box.scrollHeight;}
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
    var jump=s&&s.docId?(esc(s.docId)+'|'+esc(s.blockId||'')):'';
    return '<span class="lib-cite" data-lib-jump="'+jump+'">'+m+'</span>';
  });
  html=html.replace(/\[((?:p\d+-)?b\d+)\]/g,function(m,id){
    var docId=(sources&&sources.length&&sources[0].docId)||S.libraryDocId||'';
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
function libJumpTo(docId,blockId){
  function jump(){
    var el=$('#libBlocks [data-block="'+blockId+'"]');
    if(!el)return;
    el.scrollIntoView({behavior:'smooth',block:'center'});
    el.classList.add('hl-active');
    setTimeout(function(){el.classList.remove('hl-active');},2200);
  }
  if(S.libraryDoc&&S.libraryDoc.id===docId){jump();return;}
  openLibraryDoc(docId).then(function(){setTimeout(jump,350);});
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
function bindLibrary(){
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
  var clearHl=$('#libClearHl');if(clearHl)clearHl.onclick=clearLibHighlights;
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
  var askBtn=$('#libAskBtn');if(askBtn)askBtn.onclick=openLibQa;
  var vm=$('#libViewMode');
  if(vm)vm.onclick=function(){
    S.libViewMode=(libViewMode(S.libraryDoc)==='pages')?'text':'pages';
    renderLibraryReader();
  };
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
    highlightList.addEventListener('click',function(e){
      var delHl=e.target.closest&&e.target.closest('[data-panel-hl-del]');
      if(delHl){deleteLibHighlight(delHl.getAttribute('data-panel-hl-del'));return;}
      var delNote=e.target.closest&&e.target.closest('[data-panel-note-del]');
      if(delNote){deleteLibNote(delNote.getAttribute('data-panel-note-del'));return;}
      var jump=e.target.closest&&e.target.closest('[data-lib-mark-jump]');
      if(!jump)return;
      var id=jump.getAttribute('data-mark-id'),kind=jump.getAttribute('data-lib-mark-jump');
      var item=(kind==='note'?S.libraryNotes:S.libraryHighlights).find(function(x){return x.id===id;});
      if(!item)return;
      var block=Array.from(document.querySelectorAll('#libBlocks .lib-block')).find(function(el){return el.getAttribute('data-block')===item.blockId;});
      var mark=kind==='note'?null:Array.from(document.querySelectorAll('#libBlocks mark.lib-hl')).find(function(el){return el.getAttribute('data-hl')===id;});
      var target=mark||block;
      if(!target)return;
      target.scrollIntoView({behavior:'smooth',block:'center'});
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
