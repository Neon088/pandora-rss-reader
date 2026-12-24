/* ===== 列表渲染：visible/renderNav/renderList/rowHTML ===== */
function visible(){
  var a=(S.expanded?S.expandedItems:S.items).slice();
  if(S.feed==='starred')a=a.filter(function(x){return S.starred.has(keyOf(x));});
  if(S.feed==='unread')a=a.filter(function(x){return !S.read.has(keyOf(x));});
  if(S.feed==='recommended'){
    /* Keep every article in the list (do NOT drop read/starred ones): marking an item read must not
       reshuffle the list under the reader's feet or shift S.idx onto a different article. Rank puts
       unread/recommended items first and pushes already-read ones to the bottom, but nothing is removed.
       The ranking is computed once per view session and cached, so clicking through articles does not
       re-shuffle the list on every render; it refreshes when the view is switched or data reloaded. */
    if(!S.recoCache||S.recoCacheFor!==S.items){
      S.recoCache=rankRecommendations(S.items,S.read,S.starred);
      S.recoCacheFor=S.items;
    }
    var ranked=S.recoCache;
    var rankPos={};ranked.forEach(function(x,i){rankPos[keyOf(x)]=i;});
    /* Unread items follow the cached recommendation order. Items not in the ranking (already read, or
       starred) are placed after them in their original S.items order — stable across re-renders, so the
       article under the reader never shifts when it gets marked read. */
    var basePos={};a.forEach(function(x,i){basePos[keyOf(x)]=i;});
    a.sort(function(x,y){
      var rx=rankPos[keyOf(x)],ry=rankPos[keyOf(y)];
      if(rx!==undefined&&ry!==undefined)return rx-ry;
      if(rx!==undefined)return -1;
      if(ry!==undefined)return 1;
      return basePos[keyOf(x)]-basePos[keyOf(y)];
    });
  }
  if(S.query){var q=S.query.toLowerCase();a=a.filter(function(x){return ((x.title||'')+' '+(x.desc||'')+' '+(x.descZh||'')+' '+(x.lang||'')+' '+(x.group||'')+' '+(x.sourceName||'')).toLowerCase().indexOf(q)>=0;});}
  if(S.feed==='recommended')return a; /* keep the recommendation order (search filter already applied) */
  if(S.expanded){
    if(S.sort==='title')a.sort(function(x,y){return (x.title||'').localeCompare(y.title||'');});
    else if(S.sort==='new')a.sort(function(x,y){return (y.date||'').localeCompare(x.date||'')||((x.rank||0)-(y.rank||0));});
    else a.sort(function(x,y){return (y.stars||0)-(x.stars||0)||((x.rank||0)-(y.rank||0));});
  } else if(S.sort==='new'){
    /* Newest by publish date; undated lists fall back to the source's own order. */
    a.sort(function(x,y){var dx=x.date||'',dy=y.date||'';if(dx&&dy)return dy.localeCompare(dx);if(dx)return -1;if(dy)return 1;return (x.rank||0)-(y.rank||0);});
  } else if(S.sort==='title'){
    a.sort(function(x,y){return (x.title||'').localeCompare(y.title||'');});
  } else {
    /* Heat = overall popularity (stars / clicks), independent of the source's own order. */
    a.sort(function(x,y){var hx=Number(x.stars)||Number(x.clicks)||0,hy=Number(y.stars)||Number(y.clicks)||0;return (hy-hx)||((y.today||0)-(x.today||0))||((x.rank||0)-(y.rank||0));});
  }
  return a;
}
function expandedFrom(it){
  var out=[];
  (it.sections||[]).forEach(function(s){
    (s.projects||[]).forEach(function(p){
      var repo=parseGithubRepo(p.url);
      out.push({id:p.url||p.name,sourceId:it.sourceId||S.activeId||'',itemKey:'v2:'+JSON.stringify([String(it.sourceId||S.activeId||''),String(p.url||p.name||'')]),title:p.name,name:p.name,url:p.url,desc:p.desc,descZh:'',
        owner:repo.owner,name2:repo.repo,repo:repo.repo,
        group:s.title,lang:String(s.title||'').replace(/\s*项目$/,''),
        stars:p.stars||0,forks:p.forks||0,watch:p.watch||0,today:0,
        color:'#CC785C',
        date:'',author:repo.owner||'',rank:out.length+1});
    });
  });
  return out;
}
/* "https://github.com/owner/repo" -> {owner, repo}; anything else -> empty. */
function parseGithubRepo(url){
  try{
    var u=new URL(String(url||''));
    var h=u.hostname.toLowerCase().replace(/^www\./,'');
    if(h!=='github.com')return {owner:'',repo:''};
    var parts=u.pathname.split('/').filter(Boolean);
    if(parts.length<2)return {owner:'',repo:''};
    return {owner:parts[0],repo:parts[1]};
  }catch(e){return {owner:'',repo:''};}
}
/* Open a project of a structured issue inside the reader: the list column turns
   into the issue's project directory and the reader shows the project itself,
   with a back button to the issue. Ctrl/Cmd/middle click still opens the source URL. */
function openFlowProject(issue,project){
  if(!issue||!issue.sections||!issue.sections.length||!project)return;
  setExpanded(true,issue);
  var url=String(project.url||'');
  for(var i=0;i<S.expandedItems.length;i++){
    if(String(S.expandedItems[i].url||'')===url){S.idx=i;break;}
  }
  renderAll();
  var r=$('#reader');if(r)r.scrollTop=0;
}
function setExpanded(on,it){
  if(on&&it&&it.sections&&it.sections.length){
    S.expanded=true;S.expandedItems=expandedFrom(it);S.parentTitle=it.title||'';
    S.parentSections=it.sections;
  }else{S.expanded=false;S.expandedItems=[];S.parentTitle='';S.parentSections=[];}
  S.idx=0;S.query='';var se=$('#search');if(se)se.value='';
  renderAll();
}

/* Sidebar source tree. Sources with a `folderId` render nested under their folder; the rest stay at
   the top level so existing installs are unaffected. Folder open/closed state lives in localStorage. */
var FOLDER_OPEN_KEY='rr_folder_open';
function folderOpenMap(){
  try{var m=JSON.parse(localStorage.getItem(FOLDER_OPEN_KEY)||'{}');return (m&&typeof m==='object')?m:{};}catch(e){return {};}
}
function folderIsOpen(id){var m=folderOpenMap();return m[id]!==false;}
function setFolderOpen(id,open){var m=folderOpenMap();m[id]=!!open;try{localStorage.setItem(FOLDER_OPEN_KEY,JSON.stringify(m));}catch(e){}}
function sourceRowHTML(s){
  /* Clicking the name in the sidebar edits it in place; clicking elsewhere switches source. */
  return '<div class="src-item'+(s.id===S.activeId?' active':'')+'" data-src="'+esc(s.id)+'">'+
    '<span class="src-ic" style="background:'+esc(sourceColor(s.color))+'">'+esc(s.icon||'S')+'</span>'+
    '<span class="src-name">'+esc(s.name)+'</span>'+
    '<span class="src-del" data-del="'+esc(s.id)+'" title="删除该源">×</span></div>';
}
function folderRowHTML(f,count){
  var open=folderIsOpen(f.id);
  return '<div draggable="true" class="folder-item'+(open?' open':'')+'" data-folder="'+esc(f.id)+'" title="单击折叠/展开，双击重命名">'+
    '<span class="folder-caret">▶</span><span class="folder-icon">📁</span>'+
    '<span class="folder-name">'+esc(f.name)+'</span><span class="folder-count">'+count+'</span>'+
    '<span class="folder-del" data-folder-del="'+esc(f.id)+'" title="删除文件夹（源保留）">×</span></div>';
}
function renderNav(){
  $$('#sidebar .side-item[data-feed]').forEach(function(el){el.classList.toggle('active',el.dataset.feed===S.feed);});
  var nav=$('#sourceNav'); if(!nav)return;
  var folders=Array.isArray(S.folders)?S.folders:[];
  var html='';
  /* Top-level sources first (those without a folderId, or whose folder no longer exists). */
  var folderIds={};folders.forEach(function(f){folderIds[f.id]=1;});
  var top=S.sources.filter(function(s){return !s.folderId||!folderIds[s.folderId];});
  mixedOrder(top,folders).forEach(function(entry){
    if(!entry.folder){html+=sourceRowHTML(entry.item);return;}
    var f=entry.folder;
    var kids=S.sources.filter(function(s){return s.folderId===f.id;});
    html+=folderRowHTML(f,kids.length);
    html+='<div class="folder-children'+(folderIsOpen(f.id)?'':' collapsed')+'" data-folder-children="'+esc(f.id)+'">'+kids.map(sourceRowHTML).join('')+'</div>';
  });
  nav.innerHTML=html;
  /* Delegated once on the container: clicks keep working no matter how often innerHTML is rebuilt. */
  if(!nav._delegated){
    nav._delegated=true;
    nav.addEventListener('click',function(e){
      var del=e.target.closest&&e.target.closest('[data-del]');
      if(del){e.preventDefault();e.stopPropagation();delSource(del.getAttribute('data-del'));return;}
      var fdel=e.target.closest&&e.target.closest('[data-folder-del]');
      if(fdel){e.preventDefault();e.stopPropagation();deleteFolder(fdel.getAttribute('data-folder-del'));return;}
      var folder=e.target.closest&&e.target.closest('.folder-item');
      if(folder){e.preventDefault();var fid=folder.getAttribute('data-folder');setFolderOpen(fid,!folderIsOpen(fid));renderNav();return;}
      /* Single click on a row switches source. Renaming lives only in the settings dialog
         (⚙ → 订阅源 → 重命名), so the sidebar stays a pure switch/drag surface. */
      var item=e.target.closest&&e.target.closest('.src-item');
      if(item&&item.getAttribute('data-src')){
        var id=item.getAttribute('data-src');
        switchSource(id);
      }
    });
    /* Folders rename on double click; sources are handled by the click-pair detection above. */
    nav.addEventListener('dblclick',function(e){
      var folder=e.target.closest&&e.target.closest('.folder-item');
      if(folder){e.preventDefault();renameFolderInline(folder.getAttribute('data-folder'));}
    });
    bindNavDragAndDrop(nav);
    bindFolderDrag(nav,{url:'/api/folders/order',items:topSources,get:function(){return S.folders;},set:function(v){S.folders=v;},render:function(){save();renderNav();}});
  }
  if(nav._makeDraggable)nav._makeDraggable();
}
/* Apply the server's updated source to the local list.
   Object.assign alone is NOT enough: when a source leaves a folder the server drops the
   `folderId` key entirely, and Object.assign keeps keys that are absent from the source
   object — the stale folderId would survive and the item would keep rendering inside the
   folder until a full reload. Folder membership is therefore applied explicitly. */
function applySourceUpdate(updated){
  var i=S.sources.findIndex(function(x){return x.id===updated.id;});
  if(i<0)return;
  var merged=Object.assign({},S.sources[i],updated);
  merged.folderId=updated.folderId||'';
  S.sources[i]=merged;
  loadFolders().then(renderNav);
}
/* Drag & drop: reorder within a level, move a source into a folder, or back to the top level.
   The listeners sit on the whole sidebar (not just the source list) so that dropping a source on
   any free space of the sidebar — below the list, next to the "视图" section — moves it back to
   the top level. Dragging onto the source list itself is handled by the same handlers. */
function bindNavDragAndDrop(nav){
  var root=nav.closest('#sidebar')||nav;
  var dragSrcId=null;
  function clearMarks(){$$('#sourceNav .src-item, #sourceNav .folder-item').forEach(function(el){el.classList.remove('dragging','drop-before','drop-after','drop-into');});}
  root.addEventListener('dragstart',function(e){
    var item=e.target.closest&&e.target.closest('.src-item');
    if(!item)return;
    dragSrcId=item.getAttribute('data-src');
    item.classList.add('dragging');
    try{e.dataTransfer.setData('text/plain',dragSrcId);e.dataTransfer.effectAllowed='move';}catch(err){}
  });
  root.addEventListener('dragend',function(){dragSrcId=null;clearMarks();});
  root.addEventListener('dragover',function(e){
    if(!dragSrcId)return;
    var folder=e.target.closest&&e.target.closest('.folder-item');
    var inFolder=e.target.closest&&e.target.closest('.folder-children');
    var item=e.target.closest&&e.target.closest('.src-item');
    if(!folder&&!inFolder&&!item){
      /* Free space of the sidebar: allowed, and it means "move back to the top level". */
      e.preventDefault();
      try{e.dataTransfer.dropEffect='move';}catch(err){}
      clearMarks();
      return;
    }
    e.preventDefault();
    try{e.dataTransfer.dropEffect='move';}catch(err){}
    clearMarks();
    if(folder){folder.classList.add('drop-into');return;}
    if(inFolder&&!item)return; /* free space inside a folder: stays where it is */
    var rect=item.getBoundingClientRect();
    var before=(e.clientY-rect.top)<rect.height/2;
    item.classList.add(before?'drop-before':'drop-after');
  });
  root.addEventListener('drop',function(e){
    if(!dragSrcId)return;
    var folder=e.target.closest&&e.target.closest('.folder-item');
    var inFolder=e.target.closest&&e.target.closest('.folder-children');
    var item=e.target.closest&&e.target.closest('.src-item');
    var src=srcById(dragSrcId);
    if(!src){dragSrcId=null;return;}
    /* Dropped on free space of the sidebar -> move back to the top level. Free space INSIDE a folder
       keeps the source where it is (only its order changes, which the reorder branch handles). */
    if(!folder&&!item){
      e.preventDefault();
      clearMarks();
      if(inFolder||!src.folderId){dragSrcId=null;return;}
      api('/api/sources/move',{method:'POST',body:JSON.stringify({id:src.id,folderId:''})}).then(function(r){
        applySourceUpdate(r.source);
        save();renderNav();toast('已移出文件夹');
      }).catch(function(err){toast('移动失败：'+err.message);});
      dragSrcId=null;return;
    }
    e.preventDefault();
    clearMarks();
    /* 1) Dropped on a folder -> move into it. */
    if(folder){
      var fid=folder.getAttribute('data-folder');
      api('/api/sources/move',{method:'POST',body:JSON.stringify({id:src.id,folderId:fid})}).then(function(r){
        applySourceUpdate(r.source);
        save();renderNav();toast('已移入文件夹');
      }).catch(function(err){toast('移动失败：'+err.message);});
      dragSrcId=null;return;
    }
    /* 2) Dropped on a source row -> reorder next to it. If that source sits at the top level, the
          dragged one moves out of its folder too (the folder would otherwise be left empty). */
    var targetId=item.getAttribute('data-src');
    var target=srcById(targetId);
    if(!target||targetId===dragSrcId){dragSrcId=null;return;}
    var rect=item.getBoundingClientRect();
    var before=(e.clientY-rect.top)<rect.height/2;
    var targetFolder=target.folderId||'';
    if(!targetFolder){
      var order=mixedOrder(topSources().filter(function(x){return x.id!==dragSrcId;}),S.folders||[]);
      var at=order.map(function(x){return x.item&&x.item.id;}).indexOf(targetId);
      if(at>=0){
        order.splice(before?at:at+1,0,{item:src});
        S.folders=anchorFolders(order);
        if(S.folders.length)saveFolderOrder('/api/folders/order',S.folders);
      }
    }
    var ids=S.sources.map(function(s){return s.id;}).filter(function(id){return id!==dragSrcId;});
    var idx=ids.indexOf(targetId);
    if(idx<0){dragSrcId=null;return;}
    ids.splice(before?idx:idx+1,0,dragSrcId);
    S.sources=ids.map(function(id){return srcById(id);}).filter(Boolean);
    save();renderNav();renderChannelPop();
    api('/api/sources/order',{method:'PUT',body:JSON.stringify({ids:ids})}).catch(function(err){toast('排序保存失败：'+err.message);});
    if((src.folderId||'')!==targetFolder){
      api('/api/sources/move',{method:'POST',body:JSON.stringify({id:src.id,folderId:targetFolder})}).then(function(r){
        applySourceUpdate(r.source);
        save();renderNav();
        toast(targetFolder?'已移入文件夹':'已移出文件夹');
      }).catch(function(err){toast('移动失败：'+err.message);});
    }
    dragSrcId=null;
  });
  nav._makeDraggable=function(){$$('#sourceNav .src-item').forEach(function(el){el.draggable=true;});};
}
/* 顶层顺序：条目和文件夹混排。文件夹的 before 是它后面那个顶层条目的 id，没有则排在末尾。 */
function mixedOrder(items,folders){
  var known={},out=[];
  items.forEach(function(i){known[i.id]=1;});
  items.forEach(function(i){
    folders.forEach(function(f){if(f.before===i.id)out.push({folder:f});});
    out.push({item:i});
  });
  folders.forEach(function(f){if(!f.before||!known[f.before])out.push({folder:f});});
  return out;
}
/* 由混排结果反推每个文件夹的 before，返回按新顺序排列的文件夹。 */
function anchorFolders(order){
  var next='',out=[];
  for(var i=order.length-1;i>=0;i--){
    if(order[i].item)next=order[i].item.id;
    else{order[i].folder.before=next;out.unshift(order[i].folder);}
  }
  return out;
}
function saveFolderOrder(url,folders){
  var before={};folders.forEach(function(f){before[f.id]=f.before||'';});
  api(url,{method:'PUT',body:JSON.stringify({ids:folders.map(function(f){return f.id;}),before:before})}).catch(function(err){toast('排序保存失败：'+err.message);});
}
/* 文件夹拖拽：订阅源和文献分组共用。可放在任意顶层条目或文件夹之间，插入线标出落点。 */
function bindFolderDrag(nav,opt){
  var dragId=null,line=null,attr=opt.attr||'data-folder';
  function clear(){
    if(line){line.remove();line=null;}
    Array.prototype.forEach.call(nav.querySelectorAll('.folder-item'),function(el){el.classList.remove('dragging');});
  }
  /* 顶层的每一行（文件夹连同展开的内容）是一块；指针过了某块的中线，就排到它后面。 */
  function slot(y){
    var blocks=[];
    Array.prototype.forEach.call(nav.children,function(el){
      if(el.classList.contains('folder-children'))return;
      var isFolder=el.classList.contains('folder-item');
      if(isFolder&&el.getAttribute(attr)===dragId)return;
      var r=el.getBoundingClientRect(),bottom=r.bottom,kids=el.nextElementSibling;
      if(isFolder&&kids&&kids.classList.contains('folder-children')&&!kids.classList.contains('collapsed'))bottom=kids.getBoundingClientRect().bottom;
      blocks.push({top:r.top,bottom:bottom,left:r.left,width:r.width});
    });
    if(!blocks.length)return null;
    var at=blocks.filter(function(k){return y>(k.top+k.bottom)/2;}).length;
    var ref=at<blocks.length?blocks[at]:blocks[blocks.length-1];
    return {at:at,y:at<blocks.length?ref.top-1:ref.bottom+1,left:ref.left,width:ref.width};
  }
  nav.addEventListener('dragstart',function(e){
    var el=e.target.closest&&e.target.closest('.folder-item');
    if(!el)return;
    dragId=el.getAttribute(attr);el.classList.add('dragging');
    try{e.dataTransfer.setData('text/plain','folder:'+dragId);e.dataTransfer.effectAllowed='move';}catch(err){}
  });
  nav.addEventListener('dragend',function(){dragId=null;clear();});
  nav.addEventListener('dragover',function(e){
    if(!dragId)return;
    e.stopPropagation();
    var t=slot(e.clientY);if(!t)return;
    e.preventDefault();
    if(!line){line=document.createElement('div');line.className='drop-line';document.body.appendChild(line);}
    line.style.top=(t.y-1)+'px';line.style.left=t.left+'px';line.style.width=t.width+'px';
  });
  nav.addEventListener('dragleave',function(e){
    if(line&&!nav.contains(e.relatedTarget)){line.remove();line=null;}
  });
  nav.addEventListener('drop',function(e){
    if(!dragId)return;
    e.preventDefault();e.stopPropagation();
    var t=slot(e.clientY),id=dragId;dragId=null;clear();
    if(!t)return;
    var order=mixedOrder(opt.items(),opt.get());
    var moved=order.filter(function(x){return x.folder&&x.folder.id===id;})[0];
    if(!moved)return;
    order.splice(order.indexOf(moved),1);
    order.splice(t.at,0,moved);
    var folders=anchorFolders(order);
    opt.set(folders);opt.render();
    saveFolderOrder(opt.url,folders);
  });
}
function topSources(){
  var ids={};(S.folders||[]).forEach(function(f){ids[f.id]=1;});
  return S.sources.filter(function(s){return !s.folderId||!ids[s.folderId];});
}
/* Folder management: create / inline rename / delete (sources are kept, moved to top level). */
async function loadFolders(){
  try{var r=await api('/api/folders');S.folders=r.folders||[];}catch(e){S.folders=[];}
}
async function createFolder(){
  /* Create immediately with a placeholder, then let the user rename it inline. */
  try{
    var r=await api('/api/folders',{method:'POST',body:JSON.stringify({name:'新文件夹'})});
    S.folders.push(r.folder);setFolderOpen(r.folder.id,true);renderNav();
    renameFolderInline(r.folder.id);
  }catch(e){
    /* Name clash on the placeholder: fall back to a timestamped name. */
    try{var r2=await api('/api/folders',{method:'POST',body:JSON.stringify({name:'新文件夹 '+new Date().toISOString().slice(11,19)})});S.folders.push(r2.folder);setFolderOpen(r2.folder.id,true);renderNav();renameFolderInline(r2.folder.id);}
    catch(err){toast('新建文件夹失败：'+err.message);}
  }
}
function renameFolderInline(id){
  var item=document.querySelector('#sourceNav .folder-item[data-folder="'+(window.CSS&&CSS.escape?CSS.escape(id):id)+'"]');
  var nameEl=item&&item.querySelector('.folder-name');
  var folder=(S.folders||[]).find(function(f){return f.id===id;});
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
    api('/api/folders',{method:'PUT',body:JSON.stringify({id:id,name:name})}).then(function(r){
      var i=S.folders.findIndex(function(f){return f.id===id;});if(i>=0)S.folders[i]=r.folder;
      renderNav();toast('文件夹已重命名');
    }).catch(function(e){toast('重命名失败：'+e.message);});
  }
  input.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.preventDefault();finish(false);}});
  input.addEventListener('blur',function(){finish(true);});
  input.addEventListener('click',function(e){e.stopPropagation();});
  input.addEventListener('dblclick',function(e){e.stopPropagation();});
}
async function deleteFolder(id){
  var folder=(S.folders||[]).find(function(f){return f.id===id;});
  if(!folder)return;
  try{
    await api('/api/folders/'+encodeURIComponent(id),{method:'DELETE'});
    S.folders=S.folders.filter(function(f){return f.id!==id;});
    S.sources.forEach(function(s){if(s.folderId===id)delete s.folderId;});
    save();renderNav();toast('已删除文件夹「'+folder.name+'」，其中的源已移到顶层');
  }catch(e){toast('删除失败：'+e.message);}
}
/* Channel switcher popup removed; source switching lives in the sidebar. */
function renderChannelPop(){}
function rowHTML(it,i,a){
  var c=colorOf(it), zh=zhOf(it), en=itemDesc(it);
  var title;
  if(it.name)title='<span class="owner">'+esc(it.owner||'')+(it.owner?'/':'')+'</span>'+esc(it.name);
  else title=esc(it.title||'');
  var sub='';
  if(it.titleZh&&it.titleZh!==it.name)sub='<div class="rt-sub">'+esc(it.titleZh)+'</div>';
  var meta='<span class="rank">#'+(i+1)+'</span>';
  if(it.lang)meta+='<span class="lang"><span class="lang-dot" style="background:'+c+'"></span>'+esc(it.lang)+'</span>';
  if(it.metrics==='clicks'){
    if(it.clicks)meta+='<span class="star">⊙ '+fmt(it.clicks)+'</span>';
    if(it.comments)meta+='<span class="star">💬 '+fmt(it.comments)+'</span>';
  }else if(it.storyId){
    if(it.score)meta+='<span class="star">▲ '+fmt(it.score)+'</span>';
    if(it.commentsCount)meta+='<span class="star">💬 '+fmt(it.commentsCount)+'</span>';
  }else{
    if(it.stars)meta+='<span class="star">★ '+fmt(it.stars)+'</span>';
    if(it.forks&&S.expanded)meta+='<span class="star">⑂ '+fmt(it.forks)+'</span>';
    if(it.today)meta+='<span class="today">▲ '+fmt(it.today)+'</span>';
  }
  var dlabel=dateLabel(it,true);
  if(dlabel)meta+='<span class="date-txt date-'+dlabel.kind+'"'+(dlabel.full?(' title="'+esc(dlabel.full)+'"'):'')+'>'+esc(dlabel.text)+'</span>';
  if(it.group)meta+='<span class="src-tag category-tag">'+esc(it.group)+'</span>';
  if(it.sourceName)meta+='<span class="src-tag">'+esc(it.sourceName)+'</span>';
  if(S.translated.has(String(keyOf(it))))meta+='<span class="translated-tag">已译</span>';
  if(S.offline)meta+='<span class="src-tag state-tag">快照</span>';
  var isStarred=S.starred.has(keyOf(it));
  meta+='<button type="button" class="star-btn'+(isStarred?' on':'')+'" data-star="'+i+'" aria-label="'+(isStarred?'取消收藏':'收藏')+'" title="'+(isStarred?'取消收藏':'收藏')+'">'+(isStarred?'★':'☆')+'</button>';
  var secs=(it.sections&&it.sections.length)?it.sections:null;
  var descHTML=secs
    ? '<div class="rd">'+esc('本期 '+secs.reduce(function(n,s){return n+(s.projects?s.projects.length:0);},0)+' 个开源项目')+'</div>'
    : S.expanded
      ? '<div class="rd">'+esc(it.desc||'')+'</div>'
      : listDesc(it);
  return '<div class="row'+(i===S.idx?' active':'')+(S.read.has(keyOf(it))?'':' unread')+'" data-i="'+i+'">'+
    '<div class="rmain"><div class="rt">'+title+'</div>'+sub+descHTML+'<div class="rmeta">'+meta+'</div></div></div>';
}
function renderList(){
  if(S.libraryDocId)return; /* 读文献时中间栏是目录（或隐藏），后台刷新不能覆盖它 */
  var a=visible(), box=$('#list'); if(!box)return;
  $('#listCount').textContent=a.length+(S.expanded?' 个项目':' 条')+(S.offline?'（离线快照）':'');
  var countItems=S.expanded?S.expandedItems:allFeedItemsForCounts();
  $('#cntAll').textContent=countItems.length;
  $('#cntStar').textContent=countItems.filter(function(x){return S.starred.has(keyOf(x));}).length;
  $('#cntUnread').textContent=countItems.filter(function(x){return !S.read.has(keyOf(x));}).length;
  $('#cntReco').textContent=rankRecommendations(countItems,S.read,S.starred).length;
  if(!a.length){
    if(!S.sources.length){
      box.innerHTML='<div class="empty"><b>还没有订阅源</b><br>添加一个 RSS 地址或 RSSHub 路由，就可以开始阅读。<br><button class="btn primary" id="emptyAddSource">添加订阅源</button></div>';
      var addButton=$('#emptyAddSource');if(addButton)addButton.onclick=openModal;
      return;
    }
    var msg=(S.warning&&!S.offline)
      ? '<b>该源暂时无法加载</b>'+esc(S.warning)+'<br>点顶栏 ⟳ 重试，或换一个源'
      : (S.feed==='recommended'?'<b>暂无推荐</b>推荐根据你的阅读习惯生成，先在「全部」里读几篇文章吧':'<b>没有匹配的条目</b>试试清空搜索或切换筛选');
    box.innerHTML='<div class="empty">'+msg+'</div>';return;
  }
  if(S.idx<0)S.idx=0;
  if(S.idx>=a.length)S.idx=a.length-1;
  if(S.pendingScrollTo!=null){var target=$('#proj-'+S.pendingScrollTo);S.pendingScrollTo=null;if(target&&target.scrollIntoView)target.scrollIntoView({behavior:'smooth',block:'center'});}
  if(S.expanded&&S.idx>=a.length)S.idx=a.length-1;
  box.innerHTML=a.map(rowHTML).join('');
  /* One delegated handler on the stable list node is more reliable than assigning onclick to every
     rebuilt row. It also survives text wrappers injected by browser translation extensions. */
  if(!box._rowClickBound){
    box._rowClickBound=true;
    box.addEventListener('click',function(e){
      var target=e.target&&e.target.nodeType===1?e.target:e.target&&e.target.parentElement;
      if(!target)return;
      var star=target.closest&&target.closest('[data-star]');
      if(star&&box.contains(star)){e.preventDefault();e.stopPropagation();toggleStar(+star.getAttribute('data-star'));return;}
      var row=target.closest&&target.closest('.row');
      if(!row||!box.contains(row))return;
      var index=Number(row.getAttribute('data-i'));
      if(!Number.isInteger(index)||index<0)return;
      var current=visible();if(index>=current.length)return;
      S.idx=index;
      if(current[index]&&current[index].sourceName)S.itemSource=current[index].sourceName;
      markRead();renderList();syncMarkAllReadLabel();renderReader();$('#reader').scrollTop=0;
      if(window.matchMedia&&window.matchMedia('(max-width: 600px)').matches){S.mobileReading=true;$('#app .body').classList.add('reading');}
    });
  }
  $$('#list .row').forEach(function(el){el.onclick=null;});

}
