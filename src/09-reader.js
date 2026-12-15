/* ===== 阅读器主渲染：renderReader/contentPlan ===== */
    var trOpen=!!(document.querySelector('#translationPanel')&&!document.querySelector('#translationPanel').hidden);
    openTranslation.textContent=trOpen?(tiny?'关':(small?'关闭':'关闭译本')):(tiny?'译本':(small?'已有译本':'打开已有译本'));
    openTranslation.setAttribute('aria-pressed',trOpen?'true':'false');
  }
  var push=$('#pushToAiBtn');if(push)push.textContent=tiny?'AI':(small?'总结':'AI 总结');
}
function fitTools(){try{applyTools();layoutFlow();}catch(e){}}
function updateTools(it,label,isSingle){
  S.tools=it?{it:it,label:label,isSingle:isSingle}:null;
  if(it)restoreCachedTranslation(it);
  var bar=$('#readerTools');if(!bar)return;
  if(!bar._bound){
    bar._bound=true;
    var star=$('#toolStar'),push=$('#pushToAiBtn'),translate=$('#toolTranslate'),openTranslation=$('#toolOpenTranslation');
    var providerSelect=$('#toolTranslateProvider'),closeTranslation=$('#translationClose'),sourceToggle=$('#translationSourceToggle'),deleteTranslation=$('#translationDelete');
    if(providerSelect){providerSelect.onchange=async function(){
      var chosen=providerSelect.value,settingsProvider=$('#cfgTranslationProvider'),previous=settingsProvider?settingsProvider.value:'openai';
      providerSelect.disabled=true;
      try{
        var saved=await api('/api/translation-provider',{method:'POST',body:JSON.stringify({translationProvider:chosen})});
        var provider=saved.translationProvider||chosen;
        store.setItem('rr_translation_provider',provider);
        if(settingsProvider){settingsProvider.value=provider;syncTranslationProvider();}
        providerSelect.value=provider;
        toast('已记住翻译引擎：'+(TRANSLATION_PROVIDER_NAMES[provider]||provider));
      }catch(e){providerSelect.value=previous;store.setItem('rr_translation_provider',previous);toast('保存翻译引擎失败：'+e.message);}
      finally{providerSelect.disabled=false;}
    };}
    if(closeTranslation)closeTranslation.onclick=closeTranslationPanel;
    var toolSrcLang=$('#toolTranslateSourceLang'),toolTgtLang=$('#toolTranslateTargetLang');
    if(toolSrcLang){
      toolSrcLang.value=toolSrcLang.value||store.getItem('rr_translation_source')||'auto';
      toolSrcLang.onchange=function(){store.setItem('rr_translation_source',toolSrcLang.value);updateTranslationStatus(S.tools&&S.tools.it);};
    }
    if(toolTgtLang){
      toolTgtLang.value=toolTgtLang.value||store.getItem('rr_translation_target')||'zh-CN';
      toolTgtLang.onchange=function(){store.setItem('rr_translation_target',toolTgtLang.value);updateTranslationStatus(S.tools&&S.tools.it);};
    }
    if(sourceToggle)sourceToggle.onclick=toggleTranslationSource;
    if(deleteTranslation)deleteTranslation.onclick=deleteCurrentTranslationVariant;
    if(push){
      /* Host mode hands the prompt to the DSH conversation; standalone mode has no
         host, so it asks the backend to summarize with the configured model. */
      if(HAS_HOST_RUNTIME){
      push.onclick=async function(){
        var current=S.tools&&S.tools.it;if(!current||push.disabled)return;
        push.disabled=true;
        var synced=await syncCurrentItem(current);
        if(!synced){push.disabled=false;toast('文章发送失败，请检查 DSH 连接后重试');return;}
        var requestId='rss-summary-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
        push._summaryRequestId=requestId;
        push._summaryTimer=setTimeout(function(){if(push._summaryRequestId!==requestId)return;push._summaryRequestId='';push.disabled=false;toast('等待对话输入框响应超时，请重试');},22000);
        try{
          /* The feed's own text is often just one line; fetch the richer
             material (README / article body) before building the prompt. */
          var material=await fetchSummaryMaterial(current);
          window.parent.postMessage({type:'pandora-rss-reader:submit-summary',requestId:requestId,text:summaryPrompt(current,material)},window.location.origin);
        }
        catch(e){clearTimeout(push._summaryTimer);push._summaryRequestId='';push.disabled=false;toast('无法发送总结请求：'+e.message);}
      };
      window.addEventListener('message',function(e){
        var data=e.data;if(e.source!==window.parent||e.origin!==window.location.origin||!data||data.type!=='pandora-rss-reader:summary-result'||data.requestId!==push._summaryRequestId)return;
        clearTimeout(push._summaryTimer);push._summaryRequestId='';push.disabled=false;
        toast(data.ok?'总结内容已填入当前对话，请检查后发送':('AI 总结准备失败：'+(data.message||'未知错误')));
      });
      }else{
        /* Standalone mode: the backend calls the configured OpenAI-compatible model. */
        push.title='用「设置 → AI 总结」里配置的模型生成摘要，显示在正文上方';
        push.onclick=function(){runStandaloneSummary();};
      }
    }
    if(translate)translate.onclick=translateCurrentArticle;
    if(openTranslation)openTranslation.onclick=function(){
      var panel=document.querySelector('#translationPanel');
      if(panel&&!panel.hidden)closeTranslationPanel();
      else openCachedTranslation();
    };
    if(star)star.onclick=function(){toggleStar(S.idx);renderReader();};
  }
  applyTools();
}
/* Expanded view: one row per project, with a prominent per-project link.
   The project's own README is read inside the reader, so the issue can be browsed
   without leaving it; the back button returns to the issue. */
function renderSingle(it,a,box){
  var prev=a[S.idx-1],next=a[S.idx+1];
  var repo=parseGithubRepo(it.url);
  var owner=it.owner||repo.owner,repoName=it.repo||repo.repo||it.name;
  var readmeHTML='';
  if(owner&&repoName){
    readmeHTML='<div class="section-h" id="readmeHead">项目说明 · README <span class="ver-tag" id="readmeTag">加载中…</span></div>'+
               '<div class="readme" id="readmeBody"><div class="empty">正在获取原始 README…</div></div>';
  }
  box.innerHTML=
    '<button class="back-group" id="backGroup">← 返回瀑布流 · '+esc(S.parentTitle||'')+'</button>'+
    '<div class="single-proj">'+
      '<div class="crumb">'+esc(S.parentTitle||'本期')+' <span>›</span> '+esc(it.group||'')+' <span>›</span> <b>'+esc(it.name||it.title)+'</b></div>'+
      '<div class="repo-title"><a href="'+esc(it.url||'#')+'" target="_blank" rel="noopener" style="color:var(--accent-text);text-decoration:none">'+esc(it.name||it.title)+' ↗</a></div>'+
      '<div class="repo-owner">'+esc(it.group||'')+' · 第 '+(S.idx+1)+' / '+a.length+' 个项目</div>'+
      '<div class="stats">'+
        statBlock('★ Stars','Stars',fmt(it.stars||0))+
        statBlock('⑂ Forks','Forks',fmt(it.forks||0))+
        statBlock('◉ Watch','Watch',fmt(it.watch||0),true)+
      '</div>'+
      '<div class="section-h">项目简介 · About</div>'+
      '<div class="prose"><p>'+esc(it.desc||'暂无简介')+'</p></div>'+
      readmeHTML+
      '<div class="nav-row">'+
        '<button class="btn" id="prevBtn"'+(S.idx<=0?' disabled':'')+'><span class="sub">← 上一个</span>'+esc(prev?(prev.name||prev.title||''):'—')+'</button>'+
        '<button class="btn" id="nextBtn"'+(S.idx>=a.length-1?' disabled':'')+'><span class="sub">下一个 →</span>'+esc(next?(next.name||next.title||''):'—')+'</button>'+
      '</div>'+
    '</div>';
  var bg=$('#backGroup');if(bg)bg.onclick=function(){setExpanded(false);};
  var p=$('#prevBtn'),n=$('#nextBtn');
  if(p)p.onclick=function(){if(S.idx>0){S.idx--;markRead();renderList();renderReader();$('#reader').scrollTop=0;}};
  if(n)n.onclick=function(){if(S.idx<a.length-1){S.idx++;markRead();renderList();renderReader();$('#reader').scrollTop=0;}};
  if(owner&&repoName)loadReadme({owner:owner,name:repoName,url:it.url});
  updateTools(it,'在 GitHub 打开 ↗',true);
  renderOutline(S.parentSections.length?S.parentSections:null,S.idx);
}
var readmeClientCache={};
var readmeNavContext={owner:'',repo:'',branch:'',file:'',history:[]};
var hnArticleCache={};
var hnArticleRequestSeq=0;
/* Whitelist used to re-sanitize article HTML coming from the backend. */
var ARTICLE_SAFE_TAGS={P:1,BR:1,HR:1,H1:1,H2:1,H3:1,H4:1,H5:1,H6:1,UL:1,OL:1,LI:1,BLOCKQUOTE:1,PRE:1,CODE:1,STRONG:1,EM:1,B:1,I:1,A:1,IMG:1,FIGURE:1,FIGCAPTION:1,TABLE:1,THEAD:1,TBODY:1,TR:1,TH:1,TD:1,SUP:1,SUB:1,DIV:1,SECTION:1};
var ARTICLE_DROP_TAGS={SCRIPT:1,STYLE:1,NOSCRIPT:1,IFRAME:1,OBJECT:1,EMBED:1,SVG:1,MATH:1,FORM:1,INPUT:1,TEXTAREA:1,SELECT:1,BUTTON:1,VIDEO:1,AUDIO:1,LINK:1,META:1,BASE:1,TEMPLATE:1};
function sanitizeArticleHtml(html, baseUrl){
  var doc=new DOMParser().parseFromString(String(html||''),'text/html');
  Array.from(doc.body.querySelectorAll('*')).forEach(function(el){
    if(ARTICLE_DROP_TAGS[el.tagName]){el.remove();return;}
    if(!ARTICLE_SAFE_TAGS[el.tagName]){
      var parent=el.parentNode;if(!parent)return;
      while(el.firstChild)parent.insertBefore(el.firstChild,el);
      el.remove();return;
    }
    Array.from(el.attributes).forEach(function(attr){
      var name=attr.name.toLowerCase(),value=String(attr.value||'');
      if(name==='src'||name==='href'){
        var v=value.trim();
        if(/^(javascript|vbscript):/i.test(v)){el.removeAttribute(attr.name);return;}
        if(baseUrl&&v&&!/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(v)){try{el.setAttribute(attr.name,new URL(v,baseUrl).href);}catch(e){}}
        return;
      }
      if(name!=='alt'&&name!=='loading')el.removeAttribute(attr.name);
    });
    if(el.tagName==='A'){el.setAttribute('target','_blank');el.setAttribute('rel','noopener');}
    if(el.tagName==='IMG')el.setAttribute('loading','lazy');
  });
  return doc.body.innerHTML;
}
function isHackerNewsItem(it){
  var source=String(it&&(it.sourceName||S.itemSource)||'').toLowerCase();
  return !!(it&&(it.discussionUrl||it.storyId))||source.indexOf('hacker news')>=0;
}
/* Excerpt feeds (e.g. 少数派) only ship a teaser ending in "查看全文". Detect those so the reader
   can fetch the full article HTML from the original URL instead of showing a truncated blurb. */
var fullArticleCache={};
var fullArticleSeq=0;
function isExcerptItem(it){
  var d=itemDesc(it)||'';
  if(!it||!it.url||!/^https?:/i.test(it.url))return false;
  if(it.owner&&it.name)return false;
  /* Enough rich HTML already in the feed -> render it, don't re-fetch the page. */
  if(it.descHtml&&d.length>=300&&/<(p|h[1-6]|ul|ol|img|figure|table)\b/i.test(it.descHtml))return false;
  if(/查看全文|阅读全文|阅读原文|read more|continue reading/i.test(d)&&d.length<1500)return true;
  return d.length>0&&d.length<500;
}
/* ---- Unified content plan: ONE deterministic decision for how an item's body is shown ----
   Order matters and is fixed (not user-configurable):
     structured  : HelloGitHub 月刊（sections）→ 结构化卡片
     readme      : GitHub 仓库 → 抓 README
     hn          : Hacker News → 抓讨论里的原始文章
     feed-html   : feed 自带足够 HTML（正文文本≥RICH_MIN_TEXT）→ 白名单渲染原 HTML
     fetch-article: 摘要型 feed（含“查看全文”或正文过短）→ 抓原文全文
     text        : 仅摘要文本 → 纯文本分段
   Thresholds are constants here so the rule is fixed; users never configure them. */
var CONTENT_RULES = { RICH_MIN_TEXT: 300, RICH_MIN_HTML_TEXT: 60, EXCERPT_MAX_TEXT: 500, EXCERPT_MARK_MAX_TEXT: 1500 };
function contentPlan(it, hasSections) {
  if (hasSections) return 'structured';
  var isGh = false;
  if (it && it.owner && it.name && it.url) {
    try { var u = new URL(it.url), h = u.hostname.toLowerCase(); isGh = (h === 'github.com' || h === 'www.github.com') && u.pathname.split('/').filter(Boolean).length >= 2; } catch (e) {}
  }
  if (isGh) return 'readme';
  if (isHackerNewsItem(it)) return 'hn';
  var d = itemDesc(it) || '';
  if (it && it.descHtml && d.length >= CONTENT_RULES.RICH_MIN_TEXT && /<(p|h[1-6]|ul|ol|li|blockquote|pre|img|figure|table)\b/i.test(it.descHtml)) return 'feed-html';
  if (isExcerptItem(it)) return 'fetch-article';
  return 'text';
}
function renderPlainDesc(en, zh) {
  if (en) {
    var dparts = [];
    if (zh) dparts.push(descParagraphs(zh));
    if (!zh || zh !== en) dparts.push(descParagraphs(en));
    if (!dparts.length) dparts.push(descParagraphs(en));
    return '<div class="repo-desc">' + dparts.join('') + '</div>';
  }
  return '<div class="repo-desc"><p><span class="bi-zh">该订阅源没有提供文章正文。点击「打开原文」可查看完整内容。</span></p></div>';
}
function loadFullArticle(it){
  var box=$('#fullArticleBody');if(!box||!it)return;
  var tag=$('#fullArticleTag');var url=String(it.url||'');var key=url;
  var excerptFallback=function(){
    var ex=itemDesc(it);
    if(ex){box.innerHTML='<div class="repo-desc">'+descParagraphs(ex)+'</div>'+(/^https?:/i.test(url)?'<p><a href="'+esc(url)+'" target="_blank" rel="noopener">打开原文 ↗</a></p>':'');}
  };
  var show=function(d){
    if(!box.isConnected)return;
    if(d&&(d.html||d.text)){
      var safe=d.html?sanitizeArticleHtml(d.html, d.url||url):'<div class="hn-article-text">'+esc(d.text)+'</div>';
      box.innerHTML='<div class="article-text">'+safe+'</div>';
      bindImageFallback(box);
      if(tag)tag.textContent='全文';
    }else{
      /* Never leave the "正在抓取全文…" placeholder on screen: if extraction failed, explain why
         and always offer a direct link, even when the feed entry has no description to fall back to. */
      var ex=itemDesc(it);
      var note=(d&&d.message)?'<div class="empty">'+esc(d.message)+'</div>':'';
      var link=(/^https?:/i.test(url))?'<p><a href="'+esc(url)+'" target="_blank" rel="noopener">打开原文 ↗</a></p>':'';
      box.innerHTML=note+(ex?'<div class="repo-desc">'+descParagraphs(ex)+'</div>':'')+link;
      if(!ex&&!note&&!link)box.innerHTML='<div class="empty">该文章没有可提取的正文。</div>';
      if(tag)tag.textContent=d&&d.message?'抓取失败':'原文摘要';
    }
  };
  if(fullArticleCache[key]){show(fullArticleCache[key]);return;}
  var seq=++fullArticleSeq;
  box.innerHTML='<div class="empty">正在从原文抓取全文…</div>';
  /* Hard client-side timeout via api(): even if the host/backend never answers, the loading
     placeholder must not spin forever. 20s comfortably covers the backend's own 12s fetch timeout. */
  api('/api/article?url='+encodeURIComponent(url),{timeout:20000})
    .then(function(d){fullArticleCache[key]=d;if(seq!==fullArticleSeq)return;show(d);})
    .catch(function(e){if(seq!==fullArticleSeq)return;show({message:'无法获取全文：'+(/abort/i.test(e&&e.message)?'抓取超时':e.message)+'，请点击「打开原文」查看。'});});
}
function loadHackerNewsArticle(it){
  var box=$('#hnArticleBody');if(!box||!it)return;
  var storyUrl=String(it.storyUrl||((it.discussionUrl||it.url||'').indexOf('news.ycombinator.com/item')<0?(it.url||''):''));
  var discussionUrl=String(it.discussionUrl||(/news\.ycombinator\.com\/item/.test(it.url||'')?it.url:''));
  var heading=$('#hnArticleTag');
  if(!storyUrl){
    box.innerHTML='<div class="empty">'+esc(itemDesc(it)||'这条 HN 讨论没有附带外部文章正文。')+'</div>'+(discussionUrl?'<p><a href="'+esc(discussionUrl)+'" target="_blank" rel="noopener">打开 Hacker News 讨论 ↗</a></p>':'');
    if(heading)heading.textContent='HN 讨论';
    return;
  }
  const key=String(it.storyId||storyUrl);
  /* Guard on the article being rendered, not on S.tools: S.tools is only set by updateTools()
     after renderReader finishes, so comparing it here silently dropped every HN body. */
  const show=function(data){
    if(!box.isConnected)return;
    if(data.html||data.text){
      /* The backend already whitelists tags and resolves image/link URLs; sanitize again here so a
         hostile page cannot inject scripts through the article body. */
      var safe=data.html?sanitizeArticleHtml(data.html, data.url||storyUrl):'<div class="hn-article-text">'+esc(data.text)+'</div>';
      box.innerHTML='<div class="hn-article-text">'+safe+'</div>';
      bindImageFallback(box);
      if(heading)heading.textContent='原文正文';
    }
    else {box.innerHTML='<div class="empty">'+esc(data.message||'原文网站没有提供可提取的正文。')+'</div>'+(storyUrl?'<p><a href="'+esc(storyUrl)+'" target="_blank" rel="noopener">打开原文 ↗</a></p>':'')+(discussionUrl?'<p><a href="'+esc(discussionUrl)+'" target="_blank" rel="noopener">打开 Hacker News 讨论 ↗</a></p>':'');if(heading)heading.textContent='原文链接';}
  };
  const cached=hnArticleCache[key];if(cached){show(cached);return;}
  const requestId=++hnArticleRequestSeq;
  if(heading)heading.textContent='正在提取…';
  box.innerHTML='<div class="empty">正在从原文页面提取正文…</div>';
  api('/api/article?url='+encodeURIComponent(storyUrl)).then(function(data){
    if(requestId!==hnArticleRequestSeq)return;
    hnArticleCache[key]=data;show(data);
  }).catch(function(error){
    if(requestId!==hnArticleRequestSeq)return;
    show({text:'',message:'无法提取原文正文：'+String(error.message||error)});
  });
}
var currentReadmeText='';
var translationOriginalText='';
var translationResultText='';
var translationCacheClient=new Map();
var translationRestoreTried=new Set();
var translationShowingOriginal=false;
var translationVariants=[];
var translationVariantsArticleKey='';
var translationActiveCacheKey='';
var TRANSLATION_PROVIDER_NAMES={openai:'OpenAI',anthropic:'Anthropic',baidu:'百度',deepl:'DeepL',google:'Google',generic:'其他'};
/* 工具栏的源/目标语言下拉框优先，其次设置面板，最后 localStorage / 默认值。 */
function toolSourceLanguage(){
  var s=$('#toolTranslateSourceLang');if(s&&s.value)return s.value;
  var c=$('#cfgTranslationSourceLanguage');if(c&&c.value)return c.value;
  return store.getItem('rr_translation_source')||'auto';
}
function toolTargetLanguage(){
  var s=$('#toolTranslateTargetLang');if(s&&s.value)return s.value;
  var c=$('#cfgTranslationTargetLanguage');if(c&&c.value)return c.value;
  return store.getItem('rr_translation_target')||'zh-CN';
}
function translationArticleKey(it){return String(it&&(it.id||it.url||(String(it.owner||'')+'/'+String(it.name||it.title||'')))||'');}
function translationCacheKeyFor(it,provider,sourceLanguage,targetLanguage,source){
  var hash=2166136261,text=String(source||'');
  for(var i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  var keyParts=[translationArticleKey(it),provider,sourceLanguage,targetLanguage];
  if(/<!--[\s\S]*?-->|<!doctype[^>]*>|<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s+[^<>]*?)?\s*\/?>/i.test(text))keyParts.push('html-tags-protected-v2');
  keyParts.push(text.length,(hash>>>0).toString(36));
  return keyParts.join('|');
}
function translationPlainTextFallback(source){
  var prepared=String(source||'').replace(/<br\b[^>]*>/gi,String.fromCharCode(10)).replace(/<\/(?:p|div|h[1-6]|li|section|article|blockquote|pre|tr|table|figure)\s*>/gi,String.fromCharCode(10,10));
  try{
    var doc=new DOMParser().parseFromString(prepared,'text/html');
    doc.querySelectorAll('script,style,noscript,template').forEach(function(el){el.remove();});
    var text=doc.body.innerText||doc.body.textContent||'';
    return String(text).trim();
  }catch(e){return prepared.replace(/<[^>]*>/g,' ').trim();}
}
function markTranslationVariantPlainFallback(cacheKey){
  var variant=translationVariants.find(function(item){return item.cacheKey===cacheKey;});
  if(variant){variant.plainFallback=true;renderTranslationVariants(translationVariants,translationActiveCacheKey);}
}
async function getCurrentTranslationSource(current){
  var source='',isReadme=false;
  if(current&&isHackerNewsItem(current)){
    var storyUrl=String(current.storyUrl||current.url||'');
    var storyKey=String(current.storyId||storyUrl);
    var hn=hnArticleCache[storyKey];
    /* Prefer the rich HTML: the flat text collapses every paragraph into one line, which is why
       the translation panel used to render a wall of text. */
    if(hn&&(hn.html||hn.text))source=String(hn.html||hn.text);
    else if(current.desc&&itemDesc(current))source=String(itemDesc(current));
    else if(storyUrl&&/^https?:\/\//i.test(storyUrl)){
      try{
        hn=await api('/api/article?url='+encodeURIComponent(storyUrl));
        hnArticleCache[storyKey]=hn;
        source=String(hn.html||hn.text||'');
      }catch(e){source='';}
    }
    /* Never fall through to title or URL as if it were article prose. */
    if(!source)return '';
  }
  /* README markdown embeds <a>/<img>/<table>; the translator protects those tokens and often
     fails to restore them, which is why the panel showed raw markup. Send plain markdown text. */
  var stripHtmlForTranslation=function(text){return String(text||'').replace(/<[^>]+>/g,' ').replace(/[ \t]{2,}/g,' ').trim();};
  if(!source&&current&&current.owner&&current.name&&currentReadmeText){source=currentReadmeText;isReadme=true;}
  if(!source&&current&&current.owner&&current.name){
    try{var readme=await api('/api/readme?owner='+encodeURIComponent(current.owner)+'&repo='+encodeURIComponent(current.name));source=String(readme.text||'');currentReadmeText=source;isReadme=!!source;}
    catch(e){source='';}
  }
  /* Prefer the fetched full article over the feed's short description: most RSS feeds only carry a
     one-line summary in `desc`, so translating that yielded a single sentence while the reader showed
     the full body. Use the already-fetched full text when available, else fetch it once. */
  if(!source&&current&&!isHackerNewsItem(current)){
    var artUrl=String(current.url||current.link||'');
    if(/^https?:\/\//i.test(artUrl)){
      var cachedArt=fullArticleCache[artUrl];
      if(cachedArt&&(cachedArt.html||cachedArt.text))source=String(cachedArt.html||cachedArt.text);
      else{
        try{
          var fetched=await api('/api/article?url='+encodeURIComponent(artUrl));
          fullArticleCache[artUrl]=fetched;
          if(fetched&&(fetched.html||fetched.text))source=String(fetched.html||fetched.text);
        }catch(e){}
      }
    }
  }
  if(!source)source=current.content||current['content:encoded']||current.desc||current.description||current.summary||current.descEn||'';
  if(!source)source=current.title||current.name||'';
  if(isReadme)source=stripHtmlForTranslation(source);
  else{try{source=new DOMParser().parseFromString(String(source),'text/html').body.textContent||String(source);}catch(e){source=String(source);}}
  return String(source||'');
}
function showTranslationResult(current,source,text,provider,sourceLanguage,targetLanguage,cached,cacheKey){
  var panel=$('#translationPanel'),meta=$('#translationMeta'),toggle=$('#translationSourceToggle');if(!panel)return;
  translationOriginalText=String(source||'');translationResultText=String(text||'');translationShowingOriginal=false;
  translationActiveCacheKey=String(cacheKey||'');
  var articleId=translationArticleKey(current);
  if(translationVariantsArticleKey!==articleId)translationVariants=[];
  else translationVariants=translationVariants.filter(function(v){return v.targetLanguage===targetLanguage;});
  translationVariantsArticleKey=articleId;
  if(translationActiveCacheKey&&!translationVariants.some(function(v){return v.cacheKey===translationActiveCacheKey;})){
    translationVariants.unshift({cacheKey:translationActiveCacheKey,provider:provider,model:provider==='openai'?($('#cfgTranslationModel')&&$('#cfgTranslationModel').value||''):provider,sourceLanguage:sourceLanguage,targetLanguage:targetLanguage,createdAt:Date.now(),sourceHash:''});
  }
  renderTranslationVariants(translationVariants,translationActiveCacheKey);
  S.translated.add(String(keyOf(current)));
  updateTranslationStatus(current);
  renderList();
  setTranslationPanelOpen(true);panel.dataset.articleKey=translationArticleKey(current);
  if(toggle){toggle.hidden=false;toggle.textContent='看原文';toggle.setAttribute('aria-pressed','false');}
  if(meta)meta.textContent=(TRANSLATION_PROVIDER_NAMES[provider]||provider)+' · '+sourceLanguage+' → '+targetLanguage+(cached?' · 本地译本':' · 已保存');
  renderTranslationMarkdown(translationResultText);
  refreshTranslationVariants(current,source,targetLanguage,translationActiveCacheKey);
}
var translationVariantLoadId=0;
function renderTranslationVariants(variants,activeCacheKey){
  var nav=$('#translationVariants');if(!nav)return;
  nav.innerHTML='';
  var deleteButton=$('#translationDelete');
  if(deleteButton)deleteButton.hidden=!variants.some(function(v){return v.cacheKey===activeCacheKey;});
  if(!variants.length){var hint=document.createElement('span');hint.className='translation-variant-hint';hint.textContent='还没有这个目标语言的译本。选择引擎后点「翻译正文」；已有结果会直接载入。';nav.appendChild(hint);return;}
  variants.forEach(function(variant){
    var button=document.createElement('button');button.type='button';button.className='translation-variant-tab';
    button.setAttribute('role','tab');button.setAttribute('aria-selected',String(variant.cacheKey===activeCacheKey));button.setAttribute('aria-controls','translationContent');
    if(variant.plainFallback){button.disabled=true;button.title='纯文本兜底译本：图片和 HTML 排版未保留';}
    if(variant.cacheKey===activeCacheKey)button.classList.add('active');
    var engine=TRANSLATION_PROVIDER_NAMES[variant.provider]||variant.provider;
    button.textContent=engine+' · '+(variant.targetLanguage||'译文');
    button.title=engine+(variant.model?' · '+variant.model:'')+' · '+(variant.sourceLanguage||'auto')+'→'+(variant.targetLanguage||'译文')+' · 生成于 '+new Date(variant.createdAt||Date.now()).toLocaleString();
    button.onclick=function(){selectTranslationVariant(variant,button);};nav.appendChild(button);
  });
  var selected=variants.find(function(v){return v.cacheKey===activeCacheKey;});
  var meta=$('#translationMeta');
  if(selected&&meta){
    var selectedEngine=TRANSLATION_PROVIDER_NAMES[selected.provider]||selected.provider;
    meta.textContent=selectedEngine+(selected.model?' · '+selected.model:'')+' · 生成于 '+new Date(selected.createdAt||Date.now()).toLocaleString();
  }
}
async function refreshTranslationVariants(current,source,targetLanguage,activeCacheKey){
  if(!current||!source)return;
  var articleId=translationArticleKey(current);
  if(translationVariantsArticleKey!==articleId){
    translationVariants=[];translationVariantsArticleKey=articleId;translationActiveCacheKey='';
    renderTranslationVariants([], '');updateTranslationStatus(current);
  }
  var loadId=++translationVariantLoadId;
  try{
    var result=await api('/api/translation-variants',{method:'POST',body:JSON.stringify({articleKey:String(keyOf(current)||''),source:String(source).slice(0,30000),targetLanguage:targetLanguage||'zh-CN'})});
    if(loadId!==translationVariantLoadId||!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    var fetchedVariants=result.variants||[];
    var selectedKey=activeCacheKey||translationActiveCacheKey;
    var activeVariant=translationVariants.find(function(v){return v.cacheKey===selectedKey;});
    translationVariants=fetchedVariants.slice();
    if(activeVariant&&!translationVariants.some(function(v){return v.cacheKey===selectedKey;}))translationVariants.unshift(activeVariant);
    translationVariantsArticleKey=translationArticleKey(current);
    renderTranslationVariants(translationVariants,selectedKey);
    var itemKey=String(keyOf(current)||'');
    if(translationVariants.some(function(v){return v.targetLanguage===(targetLanguage||'zh-CN');}))S.translated.add(itemKey);
    else S.translated.delete(itemKey);
    updateTranslationStatus(current);
    renderList();
  }catch(e){}
}
async function deleteCurrentTranslationVariant(){
  var current=S.tools&&S.tools.it,cacheKey=translationActiveCacheKey,button=$('#translationDelete');
  if(!current||!cacheKey)return;
  if(button)button.disabled=true;
  toast('正在删除当前译本…');
  try{
    var source=translationOriginalText||await getCurrentTranslationSource(current);
    var result=await api('/api/translation-variant-delete',{method:'POST',body:JSON.stringify({cacheKey:cacheKey,articleKey:String(keyOf(current)||'')})});
    if(!result.deleted)throw new Error('译本不存在或已被删除');
    translationCacheClient.forEach(function(value,key){if(value&&value.cacheKey===cacheKey)translationCacheClient.delete(key);});
    translationVariants=translationVariants.filter(function(variant){return variant.cacheKey!==cacheKey;});
    translationActiveCacheKey='';translationResultText='';translationShowingOriginal=false;
    var toggle=$('#translationSourceToggle');if(toggle)toggle.hidden=true;
    var target=($('#cfgTranslationTargetLanguage')&&$('#cfgTranslationTargetLanguage').value)||'zh-CN';
    await refreshTranslationVariants(current,source,target,'');
    if(!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    var remaining=translationVariants.filter(function(variant){return variant.targetLanguage===target;});
    if(remaining.length)await selectTranslationVariant(remaining[0]);
    else{
      var meta=$('#translationMeta');if(meta)meta.textContent='暂无已保存译本';
      renderTranslationMarkdown('当前文章没有已保存译本。选择引擎后可以重新翻译。');
    }
    toast('已删除当前文章的该译本');
  }catch(e){toast('删除译本失败：'+e.message);}
  finally{if(button)button.disabled=false;}
}
async function selectTranslationVariant(variant,button){
  var current=S.tools&&S.tools.it;if(!current)return;
  if(variant.plainFallback){toast('这是纯文本兜底译本，当前不支持再次切换到它');return;}
  if(variant.cacheKey===translationActiveCacheKey&&translationVariantsArticleKey===translationArticleKey(current))return;
  if(button)button.disabled=true;
  try{
    var source=await getCurrentTranslationSource(current);
    var result=await api('/api/translation-variant',{method:'POST',body:JSON.stringify({cacheKey:variant.cacheKey,articleKey:String(keyOf(current)||''),sourceHash:variant.sourceHash,targetLanguage:variant.targetLanguage})});
    if(!S.tools||S.tools.it!==current)return;
    var providerSelect=$('#toolTranslateProvider');
    if(providerSelect)providerSelect.value=variant.provider;
    var clientKey=translationCacheKeyFor(current,variant.provider,result.sourceLanguage,variant.targetLanguage,source.slice(0,30000));
    translationCacheClient.set(clientKey,{source:source,text:result.text});
    showTranslationResult(current,source,result.text,variant.provider,result.sourceLanguage,variant.targetLanguage,true,variant.cacheKey);
    toast('已切换到'+(TRANSLATION_PROVIDER_NAMES[variant.provider]||variant.provider)+'译本');
  }catch(e){toast('读取译本失败：'+e.message);}
  finally{if(button)button.disabled=false;}
}
