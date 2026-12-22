/* ===== 文献库（Library）：导入 PDF / arXiv / 博客，中英对照阅读，划线批注，AI 问答 =====
   视图状态挂在 S 上（见 00-entry.js）：libraryDocs / libraryDocId / libraryDoc /
   libraryTranslations / libraryHighlights / libraryNotes / libraryQaHistory。
   后端接口在 lib/library.cjs、lib/library-search.cjs、lib/library-chat.cjs。 */

/* ---------- 列表 ---------- */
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
  renderLibraryList();
}
function renderLibraryList(){
  var box=$('#list');if(!box)return;
  var q=(S.query||'').toLowerCase();
  var docs=S.libraryDocs.filter(function(d){
    if(!q)return true;
    return ((d.title||'')+' '+(d.author||'')+' '+(d.source||'')+' '+(d.url||'')).toLowerCase().indexOf(q)>=0;
  });
  var cnt=$('#cntLibrary');if(cnt)cnt.textContent=S.libraryDocs.length;
  $('#listCount').textContent=docs.length+' 篇文献';
  if(!docs.length){
    box.innerHTML='<div class="lib-empty"><b>文献库还是空的</b><br>点左侧「导入文献」加入 PDF、arXiv 论文或博客链接，<br>就能中英对照阅读、划线批注、问 AI 了。</div>';
    var btn=$('#libEmptyImport');if(btn)btn.onclick=openLibImport;
    return;
  }
  box.innerHTML=docs.map(function(d){
    var kindIcon=d.kind==='pdf'?'📄':d.kind==='arxiv'?'🎓':'🌐';
    var tags='<span class="lib-tag">'+esc(d.kind==='pdf'?'PDF':d.kind==='arxiv'?'arXiv':'网页')+'</span>';
    if(d.needsOcr)tags+='<span class="lib-tag ocr" title="扫描版 PDF，尚未 OCR，暂无正文">待 OCR</span>';
    if(d.noteCount)tags+='<span class="lib-tag">'+d.noteCount+' 条批注</span>';
    var meta=(d.author?esc(d.author)+' · ':'')+(d.blocks||0)+' 段'+(d.pages?' · '+d.pages+' 页':'');
    return '<div class="lib-doc'+(S.libraryDocId===d.id?' active':'')+'" data-lib="'+esc(d.id)+'">'+
      '<span class="ic">'+kindIcon+'</span>'+
      '<span class="main"><span class="t">'+esc(d.title)+'</span>'+
      '<span class="m">'+tags+meta+'</span></span>'+
      '<span class="acts"><button class="btn" data-lib-open="'+esc(d.id)+'">阅读</button>'+
      '<button class="btn" data-lib-del="'+esc(d.id)+'">删除</button></span></div>';
  }).join('');
}
async function removeLibraryDoc(id){
  var d=S.libraryDocs.find(function(x){return x.id===id;});
  if(!d)return;
  try{
    await api('/api/library/'+encodeURIComponent(id),{method:'DELETE'});
    toast('已删除文献：'+d.title);
    if(S.libraryDocId===id)closeLibraryDoc();
    await loadLibrary(true);
  }catch(e){toast('删除失败：'+e.message);}
}

/* ---------- 导入 ---------- */
function openLibImport(){
  var m=$('#libImportModal');if(!m)return;
  m.classList.add('show');
  $('#libImportErr').textContent='';
  $('#libImportTitle').value='';
  $('#libImportUrl').value='';
  syncLibImportKind();
}
function closeLibImport(){var m=$('#libImportModal');if(m)m.classList.remove('show');}
function syncLibImportKind(){
  var kind=$('#libImportKind')?$('#libImportKind').value:'pdf';
  var pdfBox=$('#libImportPdfBox'),urlBox=$('#libImportUrlBox'),url=$('#libImportUrl');
  if(pdfBox)pdfBox.hidden=kind!=='pdf';
  if(urlBox)urlBox.hidden=kind==='pdf';
  if(url)url.placeholder=kind==='arxiv'?'arXiv 编号或链接，例如 2301.12345':'博客 / 网页链接，例如 https://example.com/post';
}
function readPdfAsBase64(file){
  return new Promise(function(resolve,reject){
    var reader=new FileReader();
    reader.onload=function(){resolve(String(reader.result||'').split(',')[1]||'');};
    reader.onerror=function(){reject(new Error('读取文件失败'));};
    reader.readAsDataURL(file);
  });
}
/* 用 pdf.js 在浏览器里抽取 PDF 文字，切成段落块后回传后端入库。
   扫描版（抽不出文字）标记 needsOcr，入库后显示「待 OCR」。 */
async function extractPdfBlocks(file){
  var pdfjs=await libLoadPdfJs();
  var buffer=await file.arrayBuffer();
  var pdf=await pdfjs.getDocument({data:new Uint8Array(buffer)}).promise;
  var blocks=[],pageCount=pdf.numPages;
  for(var p=1;p<=pageCount;p++){
    var page=await pdf.getPage(p);
    var content=await page.getTextContent();
    /* 按 y 坐标分组：pdf.js 的 item 顺序不一定按行，同一行的字块 y 接近。 */
    var lines=[];
    for(var i=0;i<content.items.length;i++){
      var item=content.items[i];
      if(!item.str||!item.str.trim())continue;
      var y=item.transform?item.transform[5]:0;
      var line=null;
      for(var k=0;k<lines.length;k++){if(Math.abs(lines[k].y-y)<2.5){line=lines[k];break;}}
      if(!line){line={y:y,text:''};lines.push(line);}
      line.text+=(line.text?' ':'')+item.str;
    }
    for(var j=0;j<lines.length;j++){
      var text=lines[j].text.replace(/\s+/g,' ').trim();
      if(!text)continue;
      /* 过短的行多半是页眉页脚或孤字，跳过；标题行（整行较短且无句号）标为 h2。 */
      if(text.length<3)continue;
      var type=/^(abstract|introduction|related work|method|conclusion|references|摘要|引言|相关工作|方法|结论|参考文献)/i.test(text)?'h2':'p';
      blocks.push({type:type,text:text,page:p});
    }
    if(pageCount>400)break;
  }
  try{await pdf.destroy();}catch(e){}
  return {blocks:blocks,pages:pageCount};
}
var libPdfJsPromise=null;
function libLoadPdfJs(){
  if(libPdfJsPromise)return libPdfJsPromise;
  libPdfJsPromise=new Promise(function(resolve,reject){
    var runtime=window.__RSS_READER__||{};
    var base=runtime.base||'';
    var script=document.createElement('script');
    script.type='module';
    script.textContent='import * as pdfjsLib from "'+base+'/static/vendor/pdf.min.mjs";'+
      'pdfjsLib.GlobalWorkerOptions.workerSrc="'+base+'/static/vendor/pdf.worker.min.mjs";'+
      'window.__PDFJS__=pdfjsLib;window.__PDFJS_READY__=true;';
    /* CSP 是 script-src 'self'，inline module 脚本会被拦；改用 blob URL 加载。 */
    var code='import * as pdfjsLib from "'+base+'/static/vendor/pdf.min.mjs";'+
      'pdfjsLib.GlobalWorkerOptions.workerSrc="'+base+'/static/vendor/pdf.worker.min.mjs";'+
      'window.__PDFJS__=pdfjsLib;window.__PDFJS_READY__=true;';
    var blob=new Blob([code],{type:'text/javascript'});
    script.src=URL.createObjectURL(blob);
    script.onload=function(){
      var wait=setInterval(function(){
        if(window.__PDFJS_READY__){clearInterval(wait);URL.revokeObjectURL(script.src);resolve(window.__PDFJS__);}
      },50);
      setTimeout(function(){clearInterval(wait);reject(new Error('pdf.js 加载超时'));},15000);
    };
    script.onerror=function(){reject(new Error('pdf.js 脚本加载失败'));};
    document.head.appendChild(script);
  });
  return libPdfJsPromise;
}
async function submitLibImport(){
  var err=$('#libImportErr');if(err)err.textContent='';
  var kind=$('#libImportKind')?$('#libImportKind').value:'pdf';
  var title=$('#libImportTitle')?$('#libImportTitle').value.trim():'';
  var url=$('#libImportUrl')?$('#libImportUrl').value.trim():'';
  var go=$('#libImportGo');
  if(go){go.disabled=true;go.textContent='导入中…';}
  try{
    var payload={kind:kind,title:title,url:url};
    if(kind==='pdf'){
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
async function openLibraryDoc(id){
  try{
    var r=await api('/api/library/doc?id='+encodeURIComponent(id));
    S.libraryDoc=r;S.libraryDocId=r.id;
    S.libraryTranslations={};
    S.libraryHighlights=Array.isArray(r.highlights)?r.highlights:[];
    S.libraryNotes=Array.isArray(r.notes)?r.notes:[];
    S.feed='library';
    document.body.classList.add('library-open');
    $('.body').classList.add('library-open');
    renderNav();renderLibraryList();renderLibraryReader();
    /* 有未翻译的段落时自动补译（逐段，带缓存）。 */
    translateLibraryDoc(false);
  }catch(e){toast('打开文献失败：'+e.message);}
}
function closeLibraryDoc(){
  S.libraryDocId='';S.libraryDoc=null;
  S.libraryTranslations={};S.libraryHighlights=[];S.libraryNotes=[];
  document.body.classList.remove('library-open');
  var b=$('.body');if(b)b.classList.remove('library-open');
  renderNav();renderLibraryList();
  var lr=$('#libReader');if(lr)lr.hidden=true;
}
function libBlockType(tag){return /^(h[1-6])$/.test(tag)?tag:'p';}
function renderLibraryReader(){
  var lr=$('#libReader');if(!lr)return;
  var doc=S.libraryDoc;
  if(!doc){lr.hidden=true;return;}
  lr.hidden=false;
  var head=$('#libHead');
  if(head){
    var meta=(doc.author?esc(doc.author):'')+(doc.source?' · '+esc(doc.source):'')+(doc.pages?' · '+doc.pages+' 页':'');
    head.innerHTML='<h2>'+esc(doc.title)+'</h2><div class="meta">'+meta+
      (doc.url?' · <a href="'+esc(doc.url)+'" target="_blank" rel="noopener">原文链接 ↗</a>':'')+
      (doc.needsOcr?' · <span class="lib-tag ocr">扫描版，待 OCR</span>':'')+'</div>';
  }
  var metaEl=$('#libDocMeta');
  if(metaEl)metaEl.textContent=(doc.blocks||[]).length+' 段';
  renderLibBlocks();
  syncLibOcrButton();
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
    var count=Math.min(pdf.numPages,maxPages);
    var pages=[];
    for(var p=1;p<=count;p++){
      if(btn)btn.textContent='渲染 '+p+'/'+count+'…';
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
    }
    try{await pdf.destroy();}catch(e){}
    if(pdf.numPages>maxPages)toast('只处理前 '+maxPages+' 页（共 '+pdf.numPages+' 页），其余请调高设置里的 OCR 页数上限');
    if(btn)btn.textContent='识别中 0/'+pages.length+'…';
    var result=await api('/api/library/ocr',{method:'POST',body:JSON.stringify({docId:doc.id,pages:pages}),timeout:600000});
    toast('OCR 完成：识别出 '+result.blocks+' 个段落');
    if(result.errors&&result.errors.length)toast('部分页失败：'+result.errors.join('；'));
    /* 重新拉取文献，刷新阅读页。 */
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
/* 把划线和笔记按段落挂回对应的块上。 */
function renderLibMarks(){
  var box=$('#libBlocks');if(!box)return;
  var byBlock={};
  S.libraryHighlights.forEach(function(h){(byBlock[h.blockId]=byBlock[h.blockId]||[]).push(h);});
  S.libraryNotes.forEach(function(n){(byBlock[n.blockId]=byBlock[n.blockId]||[]).push(n);});
  Array.from(box.querySelectorAll('.lib-block')).forEach(function(el){
    var id=el.getAttribute('data-block');
    var notesEl=el.querySelector('[data-role="notes"]');
    if(!notesEl)return;
    var marks=(byBlock[id]||[]);
    var hlHtml=marks.filter(function(m){return m.kind!=='note';}).map(function(m){
      return '<div class="lib-note-card" data-hl="'+esc(m.id)+'">'+
        '<span class="lib-tag" style="background:'+(m.color==='green'?'rgba(126,211,152,.3)':m.color==='blue'?'rgba(126,180,255,.3)':m.color==='pink'?'rgba(255,150,170,.3)':'rgba(255,214,102,.35)')+'">'+
        (m.color==='green'?'绿':m.color==='blue'?'蓝':m.color==='pink'?'红':'黄')+'</span>'+
        esc(m.quote)+(m.note?'<br>'+esc(m.note):'')+
        '<span class="del" data-hl-del="'+esc(m.id)+'">删除</span></div>';
    }).join('');
    var noteHtml=marks.filter(function(m){return m.kind==='note';}).map(function(n){
      return '<div class="lib-note-card" data-note="'+esc(n.id)+'">📝 '+esc(n.body)+
        '<span class="del" data-note-del="'+esc(n.id)+'">删除</span></div>';
    }).join('');
    notesEl.innerHTML=hlHtml+noteHtml;
    /* 在原文里把划线原文包成 <mark>，方便点击定位。 */
    var srcEl=el.querySelector('[data-role="src"]');
    if(srcEl){
      marks.filter(function(m){return m.kind!=='note'&&m.quote;}).forEach(function(m){
        try{
          var walker=document.createTreeWalker(srcEl,NodeFilter.SHOW_TEXT,null);
          var node;
          while((node=walker.nextNode())){
            var idx=node.data.indexOf(m.quote);
            if(idx<0)continue;
            var range=document.createRange();
            range.setStart(node,idx);range.setEnd(node,idx+m.quote.length);
            var mark=document.createElement('mark');
            mark.className='lib-hl '+(m.color||'yellow');
            mark.setAttribute('data-hl',m.id);
            try{range.surroundContents(mark);}catch(e2){}
            break;
          }
        }catch(e){}
      });
    }
  });
}

/* ---------- 翻译（逐段，走现有翻译引擎） ---------- */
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
  for(var i=0;i<pending.length;i++){
    var block=pending[i];
    try{
      var r=await api('/api/translate',{method:'POST',body:JSON.stringify({
        text:block.text,provider:provider,targetLanguage:target,articleKey:'lib:'+doc.id+':'+block.id
      }),timeout:60000});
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
  if(btn){btn.disabled=false;btn.textContent='翻译全文';}
  toast(done?('已翻译 '+done+' 段'):'没有需要翻译的段落');
}

/* ---------- 划线 / 笔记 ---------- */
var libSelection=null;
function libHideSelectBar(){var bar=$('#libSelectBar');if(bar)bar.classList.remove('show');libSelection=null;}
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
  /* 记录锚点：原话 + 前后 32 字，重渲染后靠前后文重新定位（TextQuote 思路）。 */
  var srcEl=block.querySelector('[data-role="src"]');
  var full=srcEl?String(srcEl.textContent||''):'';
  var idx=full.indexOf(text);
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
  }catch(e){toast('笔记保存失败：'+e.message);}
}
async function deleteLibHighlight(id){
  try{
    await api('/api/library/highlight-delete',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,id:id})});
    S.libraryHighlights=S.libraryHighlights.filter(function(h){return h.id!==id;});
    renderLibMarks();
  }catch(e){toast('删除划线失败：'+e.message);}
}
async function deleteLibNote(id){
  try{
    await api('/api/library/note-delete',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,id:id})});
    S.libraryNotes=S.libraryNotes.filter(function(n){return n.id!==id;});
    renderLibMarks();
  }catch(e){toast('删除笔记失败：'+e.message);}
}
function clearLibHighlights(){
  if(!S.libraryDocId||!S.libraryHighlights.length){toast('当前文献没有划线');return;}
  S.libraryHighlights.forEach(function(h){deleteLibHighlight(h.id);});
  toast('已清除划线');
}
function exportLibNotes(){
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
  var a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=(doc.title||'文献笔记').replace(/[\\/:*?"<>|]/g,'_')+'.md';
  a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);},1000);
  toast('笔记已导出为 Markdown');
}

/* ---------- AI 问答 ---------- */
function openLibQa(){
  var m=$('#libQaModal');if(!m)return;
  m.classList.add('show');
  $('#libQaErr').textContent='';
  var inLibrary=$('#libQaLibrary');
  if(inLibrary)inLibrary.checked=false;
  renderLibQaHistory();
  var input=$('#libQaInput');if(input)input.focus();
}
function closeLibQa(){var m=$('#libQaModal');if(m)m.classList.remove('show');}
function renderLibQaHistory(){
  var box=$('#libQaHistory');if(!box)return;
  if(!S.libraryQaHistory.length){
    box.innerHTML='<div class="lib-empty" style="padding:14px 0">还没有提问。可以问当前文献，或勾选「跨整个文献库提问」。</div>';
    return;
  }
  box.innerHTML=S.libraryQaHistory.map(function(turn){
    var sources=Array.isArray(turn.sources)?turn.sources:[];
    var srcHtml=sources.length?'<div class="lib-qa-src">'+sources.slice(0,6).map(function(s,i){
      return '<a data-lib-jump="'+esc(s.docId||'')+'|'+esc(s.blockId||'')+'">[S'+(i+1)+'] '+esc((s.title||'').slice(0,18))+(s.blockId?' · '+esc(s.blockId):'')+'</a>';
    }).join('')+'</div>':'';
    return '<div class="lib-qa-msg"><div class="lib-qa-q">问：'+esc(turn.question)+'</div>'+
      '<div class="lib-qa-a">'+libRenderAnswer(turn.answer)+'</div>'+srcHtml+'</div>';
  }).join('');
  box.scrollTop=box.scrollHeight;
}
/* 回答里的 [S1]/[b3] 标记变成可点击的跳转链接。 */
function libRenderAnswer(text){
  var html=esc(String(text||'')).replace(/\n/g,'<br>');
  html=html.replace(/\[S(\d+)\]/g,function(m,n){
    return '<span class="lib-cite" data-cite="'+esc(n)+'">[S'+n+']</span>';
  });
  html=html.replace(/\[(b\d+)\]/g,function(m,id){
    return '<span class="lib-cite" data-blockjump="'+esc(id)+'">'+m+'</span>';
  });
  return html;
}
async function sendLibQa(){
  var input=$('#libQaInput');
  var question=String((input&&input.value)||'').trim();
  if(!question)return;
  var err=$('#libQaErr');if(err)err.textContent='';
  var inLibrary=$('#libQaLibrary')&&$('#libQaLibrary').checked;
  var send=$('#libQaSend');
  if(send){send.disabled=true;send.textContent='思考中…';}
  S.libraryQaHistory.push({question:question,answer:'',sources:[],pending:true});
  renderLibQaHistory();
  try{
    var path=inLibrary?'/api/library/ask':'/api/library/chat-doc';
    var body=inLibrary?{question:question,history:S.libraryQaHistory.slice(0,-1).map(function(t){return {role:'user',content:t.question};})}
      :{docId:S.libraryDocId,question:question,history:S.libraryQaHistory.slice(0,-1).map(function(t){return {role:'user',content:t.question};})};
    var r=await api(path,{method:'POST',body:JSON.stringify(body),timeout:120000});
    var last=S.libraryQaHistory[S.libraryQaHistory.length-1];
    last.answer=String(r.text||'');
    last.model=r.model||'';
    last.sources=Array.isArray(r.sources)?r.sources:[];
    last.pending=false;
    renderLibQaHistory();
  }catch(e){
    S.libraryQaHistory.pop();
    if(err)err.textContent=e.message;
    toast('AI 问答失败：'+e.message);
  }finally{
    if(send){send.disabled=false;send.textContent='提问';}
  }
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
  var kindSel=$('#libImportKind');if(kindSel)kindSel.onchange=syncLibImportKind;
  var qaSend=$('#libQaSend');if(qaSend)qaSend.onclick=sendLibQa;
  var qaClose=$('#libQaClose');if(qaClose)qaClose.onclick=closeLibQa;
  var qaInput=$('#libQaInput');
  if(qaInput)qaInput.onkeydown=function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendLibQa();}};
  var backBtn=$('#libBackBtn');if(backBtn)backBtn.onclick=closeLibraryDoc;
  var translateAll=$('#libTranslateAll');if(translateAll)translateAll.onclick=function(){translateLibraryDoc(true);};
  var clearHl=$('#libClearHl');if(clearHl)clearHl.onclick=clearLibHighlights;
  var exportBtn=$('#libExportBtn');if(exportBtn)exportBtn.onclick=exportLibNotes;
  var askBtn=$('#libAskBtn');if(askBtn)askBtn.onclick=openLibQa;

  /* 列表点击（委托）：阅读 / 删除。 */
  var list=$('#list');
  if(list&&!list._libBound){
    list._libBound=true;
    list.addEventListener('click',function(e){
      var target=e.target&&e.target.nodeType===1?e.target:e.target&&e.target.parentElement;
      if(!target)return;
      var del=target.closest&&target.closest('[data-lib-del]');
      if(del&&list.contains(del)){e.preventDefault();e.stopPropagation();removeLibraryDoc(del.getAttribute('data-lib-del'));return;}
      var open=target.closest&&target.closest('[data-lib-open]');
      if(open&&list.contains(open)){e.preventDefault();e.stopPropagation();openLibraryDoc(open.getAttribute('data-lib-open'));return;}
      var row=target.closest&&target.closest('.lib-doc');
      if(row&&list.contains(row))openLibraryDoc(row.getAttribute('data-lib'));
    });
  }

  /* 选词浮动条。 */
  document.addEventListener('selectionchange',function(){
    if(!S.libraryDocId)return;
    clearTimeout(libSelection._t);
    libSelection._t=setTimeout(libOnSelection,180);
  });
  var bar=$('#libSelectBar');
  if(bar){
    bar.addEventListener('click',function(e){
      var sw=e.target.closest&&e.target.closest('.swatch');
      if(sw){saveLibHighlight(sw.getAttribute('data-color'),'');return;}
      if(e.target.id==='libSelectNote'){
        var note=prompt('给这段划线写批注（可留空）：','');
        if(note===null)return;
        saveLibHighlight('yellow',note);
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
  var qaHistory=$('#libQaHistory');
  if(qaHistory){
    qaHistory.addEventListener('click',function(e){
      var jump=e.target.closest&&e.target.closest('[data-lib-jump]');
      if(!jump)return;
      var parts=String(jump.getAttribute('data-lib-jump')||'').split('|');
      if(parts.length===2&&parts[0])libJumpTo(parts[0],parts[1]);
    });
  }
}
