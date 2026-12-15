/* ===== 阅读器装配 ===== */
function renderReader(){
  var a=visible(), it=a[S.idx], box=$('#readerInner'); if(!box)return;
  var translationPanel=$('#translationPanel');
  if(translationPanel&&!translationPanel.hidden&&translationPanel.dataset.articleKey&&translationPanel.dataset.articleKey!==translationArticleKey(it))closeTranslationPanel();
  /* The summary belongs to one article: hide it when the reader moves on. */
  if(summaryState.articleKey&&(!it||summaryState.articleKey!==summaryArticleKey(it)))closeSummaryPanel();
  if(!it){box.innerHTML='<div class="empty">选择左侧条目开始阅读</div>';updateTools(null);return;}
  if(S.expanded){renderSingle(it,a,box);return;}
  var src=curSrc(); var zh=zhOf(it), en=itemDesc(it);
  var secs=(it.sections&&it.sections.length)?it.sections:null;
  var title=it.name||it.title||'';
  var ownerLine=it.owner?'by <b>'+esc(it.owner)+'</b> · ':'';
  ownerLine+=esc(S.itemSource||(src?src.name:'')+' 第 '+((it.rank)||(S.idx+1))+' 条');
  if(it.date)ownerLine+=' · '+esc(dateOf(it));
  var stats='';
  if(it.metrics==='clicks'){
    stats='<div class="stats">'+statBlock('点击','Clicks',fmt(it.clicks||0))+statBlock('评论','Comments',fmt(it.comments||0))+statBlock('语言','Language',it.lang||'-',true)+'</div>';
  }else if(it.storyId){
    stats='<div class="stats">'+statBlock('HN 分数','HN score',fmt(it.score||0))+statBlock('讨论数','Comments',fmt(it.commentsCount||0))+statBlock('作者','Author',it.author||'-',true)+'</div>';
  }else if(it.stars){
    stats='<div class="stats">'+statBlock('★ 总星数','★ Stars',fmt(it.stars))+statBlock('⑂ Forks','⑂ Forks',fmt(it.forks||0))+statBlock('近期新增','Period gain','▲ '+fmt(it.today||0),true)+'</div>';
  }
  var meta='';
  if(!secs){
    if(it.lang)meta+='<span class="lang-pill"><span class="lang-dot" style="background:'+colorOf(it)+'"></span>'+esc(it.lang)+'</span>';
    if(it.author)meta+='<span class="src-tag">'+esc(it.author)+'</span>';
    var dlabel2=dateLabel(it);
    if(dlabel2)meta+='<span class="date-txt date-'+dlabel2.kind+'">'+esc(dlabel2.text)+'</span>';
    if(!zh)meta+='<span class="src-tag warning-tag">该源暂无中文译文</span>';
  }
  var facts=[];
  if(it.rank)facts.push(['榜单位置：第 '+it.rank+' 位','Rank: #'+it.rank]);
  if(it.today)facts.push(['近期增长：+'+fmt(it.today),'Growth: +'+fmt(it.today)]);
  if(it.stars)facts.push(['社区规模：'+fmt(it.stars)+' stars · '+fmt(it.forks||0)+' forks','Community: '+fmt(it.stars)+' stars · '+fmt(it.forks||0)+' forks']);
  if(it.lang)facts.push(['主要语言：'+it.lang,'Primary language: '+it.lang]);
  facts.push(['来源：'+esc(S.itemSource||(src?src.name:'')),'Source: '+esc(S.itemSource||(src?src.name:''))]);
  var factsHTML=facts.map(function(f){
    return '<li><span class="bi-zh">'+esc(f[0])+'</span><span class="li-en">'+esc(f[1])+'</span></li>';
  }).join('');
  var first=bi((it.owner?it.owner+'/':'')+title+' 收录于 '+esc(S.itemSource||''),'收录于 '+esc(S.itemSource||''));
  var second=bi('定位：'+(zh||en),'Description: '+en);
  var secTotal=secs?secs.reduce(function(n,s){return n+(s.projects?s.projects.length:0);},0):0;
  var plan=contentPlan(it,!!secs);
  var descBlock;
  if(plan==='structured'||plan==='fetch-article'){
    descBlock='';
  }else if(plan==='hn'&&!en){
    /* The body below already says what happens ("正在读取 HN 故事链接…") and the
       fetch replaces it with the article or a link, so a separate explainer
       paragraph on top was just noise. */
    descBlock='';
  }else if(plan==='feed-html'){
    var richHtml='';
    try{richHtml=sanitizeArticleHtml(it.descHtml||'',it.url||'');}catch(e){richHtml='';}
    descBlock=(richHtml&&richHtml.replace(/<[^>]+>/g,'').replace(/\s+/g,'').length>=CONTENT_RULES.RICH_MIN_HTML_TEXT)
      ? '<div class="readme article-body">'+richHtml+'</div>'
      : renderPlainDesc(en,zh);
  }else{
    descBlock=renderPlainDesc(en,zh);
  }
  var bodyHTML='';
  if(plan==='structured'){
    bodyHTML=structuredHTML(secs);
  }else if(plan==='hn'){
    bodyHTML='<div class="section-h">文章正文 · Hacker News <span class="ver-tag" id="hnArticleTag">加载中…</span></div>'+
      '<div class="readme hn-article" id="hnArticleBody"><div class="empty">正在读取 HN 故事链接…</div></div>';
  }else if(plan==='readme'){
    bodyHTML='<div class="section-h" id="readmeHead">项目说明 · README <span class="ver-tag" id="readmeTag">加载中…</span></div>'+
             '<div class="readme" id="readmeBody"><div class="empty">正在获取原始 README…</div></div>';
  }else if(plan==='fetch-article'){
    bodyHTML='<div class="section-h">文章正文 · 全文 <span class="ver-tag" id="fullArticleTag">加载中…</span></div>'+
             '<div class="readme article-body" id="fullArticleBody"><div class="empty">正在从原文抓取全文…</div></div>';
  }
  box.innerHTML=
    '<div class="crumb">'+esc(S.itemSource||(src?src.name:'订阅源'))+' <span>›</span> <b>'+esc(title)+'</b></div>'+
    '<div class="repo-title">'+esc(it.titleZh||title)+'</div>'+
    (it.titleZh&&it.titleZh!==it.name?'<div class="repo-sub">'+esc(it.name)+'</div>':'')+
    (secs?'':'<div class="repo-owner">'+ownerLine+'</div>')+
    descBlock+stats+
    '<div class="meta-line">'+meta+'</div>'+
    bodyHTML+
    '<div class="nav-row">'+
      '<button class="btn" id="prevBtn"'+(S.idx<=0?' disabled':'')+'><span class="sub">← 上一个</span>'+esc(S.idx>0?(a[S.idx-1].name||a[S.idx-1].title||''):'—')+'</button>'+
      '<button class="btn" id="nextBtn"'+(S.idx>=a.length-1?' disabled':'')+'><span class="sub">下一个 →</span>'+esc(S.idx<a.length-1?(a[S.idx+1].name||a[S.idx+1].title||''):'—')+'</button></div>';
  bindImageFallback(box);
  if(plan==='hn')loadHackerNewsArticle(it);
  else if(plan==='readme')loadReadme(it);
  else if(plan==='fetch-article')loadFullArticle(it);
  layoutFlow();
  var fl=$('#projFlow');
  if(fl)fl.onclick=function(e){
    /* Ctrl/Cmd/middle click keeps the browser's own "open in a new tab". */
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||(e.button!==undefined&&e.button!==0))return;
    var card=e.target.closest?e.target.closest('.flow-item'):null;
    if(!card)return;
    var idx=Number(card.getAttribute('data-index'));
    if(!Number.isInteger(idx)||idx<0)return;
    var project=(S.flowItems||[])[idx];if(!project)return;
    /* Open the project inside the reader instead of jumping to GitHub. */
    e.preventDefault();
    openFlowProject(it,project);
  };
  var p=$('#prevBtn'),n=$('#nextBtn');
  if(p)p.onclick=function(){if(S.idx>0){S.idx--;markRead();renderList();renderReader();$('#reader').scrollTop=0;}};
  if(n)n.onclick=function(){if(S.idx<a.length-1){S.idx++;markRead();renderList();renderReader();$('#reader').scrollTop=0;}};
  updateTools(it,secs?'打开本期原文 ↗':'打开原文 ↗',false);
  renderOutline(secs,-1);
}
function renderAll(){try{renderNav();}catch(e){}try{renderList();}catch(e){}try{syncMarkAllReadLabel();}catch(e){}try{renderReader();}catch(e){}}
