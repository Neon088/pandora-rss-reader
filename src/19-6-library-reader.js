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

