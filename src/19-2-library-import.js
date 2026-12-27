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

