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
    /* 标题与第二行元信息（PDF · 459 页 · 扫描版，待 OCR）合并到同一行 */
    head.innerHTML='<div class="lib-head-line"><h2>'+esc(doc.title)+'</h2>'+
      '<div class="meta">'+meta+
      (doc.url?' · <a href="'+esc(doc.url)+'" target="_blank" rel="noopener">原文链接 ↗</a>':'')+
      (doc.needsOcr?' · <span class="lib-tag ocr">扫描版，待 OCR</span>':'')+'</div></div>';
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
