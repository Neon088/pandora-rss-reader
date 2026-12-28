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
    /* 从订阅文章切到文献/电子书时，收起 RSS 文章的「目录」侧栏：它的关闭按钮在 #reader 里，
       进入文献模式后 #reader 会被隐藏，不收起的话目录会留在页面上且无法关闭。 */
    var rssOutline=$('.outline');
    if(rssOutline)rssOutline.classList.remove('show');
    var rssOutlineBtn=$('#outlineBtn');
    if(rssOutlineBtn)rssOutlineBtn.setAttribute('aria-expanded','false');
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
