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
/* 重叠高亮合并：新笔画与同页旧高亮在几何上重叠时，吸收旧笔迹（保留新笔迹的颜色/备注），
   避免出现「一个字一条高亮 + 整句一条高亮」两条重复记录。 */
function libMarkerSegOverlapPx(a,b,rect,tolPx){
  var w=Math.max(1,rect.width),h=Math.max(1,rect.height),n=24,m=24;
  for(var i=0;i<=n;i++){
    var ax=(a[0]+(a[2]-a[0])*i/n)*w,ay=(a[1]+(a[3]-a[1])*i/n)*h;
    for(var j=0;j<=m;j++){
      var bx=(b[0]+(b[2]-b[0])*j/m)*w,by=(b[1]+(b[3]-b[1])*j/m)*h;
      if(Math.hypot(ax-bx,ay-by)<=tolPx)return true;
    }
  }
  /* 线段交叉也要算重叠 */
  function cross(p,q,r){
    return (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  }
  var p1=[a[0]*w,a[1]*h],p2=[a[2]*w,a[3]*h],p3=[b[0]*w,b[1]*h],p4=[b[2]*w,b[3]*h];
  var d1=cross(p3,p4,p1),d2=cross(p3,p4,p2),d3=cross(p1,p2,p3),d4=cross(p1,p2,p4);
  return ((d1>0&&d2<0)||(d1<0&&d2>0))&&((d3>0&&d4<0)||(d3<0&&d4>0));
}
/* 返回被新笔迹覆盖的旧高亮 id 列表（同页、几何重叠），并清掉这些旧条目；
   若旧笔迹只与新笔迹部分重合，则只裁剪旧笔迹重合的部分，剩余部分保留。 */
/* 覆盖添加：新笔画与同页旧高亮几何重叠时，整条吸收旧高亮（旧记录直接删除），只保留新画的一条；
   这样先高亮一个字、再高亮整句时不会同时留下两条重复高亮。 */
async function libAbsorbOverlappingMarkers(pageNum,newSegs,strokeW,newId){
  var box=document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+pageNum+'"]');
  if(!box)return [];
  var rect=box.getBoundingClientRect(),tolPx=Math.max(6,(Number(strokeW)||0.028)*rect.width*0.75);
  var absorbed=[];
  var items=(S.libraryHighlights||[]).slice();
  for(var i=0;i<items.length;i++){
    var old=items[i];
    if(old.kind!=='pdf-marker'||Number(old.page)!==pageNum||old.id===newId||old.manual===true)continue;
    var oldSegs=libMarkerSegsOf(old);
    var hit=false;
    for(var a=0;a<newSegs.length&&!hit;a++){
      for(var b=0;b<oldSegs.length&&!hit;b++){
        if(libMarkerSegOverlapPx(newSegs[a],oldSegs[b],rect,tolPx))hit=true;
      }
    }
    if(!hit)continue;
    absorbed.push(old.id);
    try{await api('/api/library/highlight-delete',{method:'POST',body:JSON.stringify({docId:S.libraryDocId,id:old.id})});}catch(e){}
    S.libraryHighlights=S.libraryHighlights.filter(function(x){return x.id!==old.id;});
  }
  return absorbed;
}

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
/* 擦除过程中实时预览：把所有命中的高亮按当前擦除轨迹裁剪后的剩余分段画在 SVG 上，
   数据库仍等松手后再写，保证拖动时立刻看到效果、且中断/取消不会留下误删。 */
function libRenderLiveErasePreview(pageNum,erasePts,rect,tolPx){
  var svg=document.querySelector('#libBlocks .lib-pdf-page[data-pdf-page="'+pageNum+'"] svg.lib-pdf-marker-layer');
  if(!svg)return;
  Array.from(svg.querySelectorAll('path.lib-marker-stroke')).forEach(function(el){el.remove();});
  var localPts=erasePts.map(function(p2){return [p2.x-rect.left,p2.y-rect.top];});
  var hVb=libMarkerViewBoxH(svg.parentElement);
  var targets=(S.libraryHighlights||[]).filter(function(h){return h.kind==='pdf-marker'&&Number(h.page)===pageNum;});
  targets.forEach(function(h){
    var kept=libEraseHighlightSegs(h,localPts,rect,tolPx);
    if(!kept.length)return;
    var norm=libEraseKeptToNorm(kept,rect);
    var path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('class','lib-marker-stroke'+(norm.length>1?' lib-marker-band':''));
    path.setAttribute('data-color',h.color||'yellow');
    path.setAttribute('data-hl',h.id);
    path.setAttribute('stroke-width',String(Math.round((Number(h.strokeWidth)||0.028)*LIB_MARKER_VB_W)));
    path.setAttribute('d',libMarkerSegmentsPathD(norm,hVb));
    svg.appendChild(path);
  });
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
      libMarkerDraft={svg:svg,page:pageNum,erase:true,erasePts:[{x:e.clientX,y:e.clientY}],rect:eraseRect,hVb:libMarkerViewBoxH(svg.parentElement),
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
      var tolPx=Math.max(6,Math.min(28,(Number(d.strokeWidth)||0.028)*d.rect.width*0.9));
      libRenderLiveErasePreview(d.page,d.erasePts,d.rect,tolPx);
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
          try{await libAbsorbOverlappingMarkers(d.page,segs,flowW,fr.highlight.id);}catch(e){}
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
          try{await libAbsorbOverlappingMarkers(d.page,d.segments,d.strokeW,rr.highlight.id);}catch(e){}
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
        highlight:{kind:'pdf-marker',page:d.page,points:d.points,segments:[d.points[0].concat(d.points[1])],strokeWidth:strokeW,color:d.color,blockId:'pdf-p'+d.page,quote:'PDF 第 '+d.page+' 页记号笔'}
      })});
      d.path.remove();
      if(S.libraryDocId===d.docId){
        libMarkerRedoStack=[]; /* 新的一笔产生后清空重做栈 */
        S.libraryHighlights.unshift(r.highlight);
        try{await libAbsorbOverlappingMarkers(d.page,[d.points[0].concat(d.points[1])],strokeW,r.highlight.id);}catch(e){}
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
      renderLibPdfMarkerOverlays();
      if(!res.changed)toast('这一段附近没有擦到高亮');
      syncLibMarkerUi();
      return;
    }
    finishDraft(false);
  });
  box.addEventListener('pointercancel',function(){
    var d=libMarkerDraft;
    if(d&&d.erase){libMarkerDraft=null;renderLibPdfMarkerOverlays();return;}
    finishDraft(true);
  });
}
