/* ===== 翻译正文 ===== */
/* Render translated markdown to safe HTML. marked handles GFM; DOMPurify strips
   anything dangerous. Both are UMD globals from /static/vendor. */
function markdownToSafeHTML(src){
  var text=String(src==null?'':src);
  if(typeof window!=='undefined'&&window.marked&&typeof window.marked.parse==='function'){
    var raw=window.marked.parse(text,{gfm:true,breaks:false});
    if(typeof window.DOMPurify!=='undefined'&&window.DOMPurify&&typeof window.DOMPurify.sanitize==='function'){
      return window.DOMPurify.sanitize(raw,{ADD_ATTR:['align','colspan','rowspan'],ADD_TAGS:[],FORBID_TAGS:['style','form','input','button']});
    }
    return raw;
  }
  return '<pre class="readme-pre">'+esc(text)+'</pre>';
}
async function translateCurrentArticle(){
  var current=S.tools&&S.tools.it;
  if(!current)return;
  var panel=$('#translationPanel');
  if(!panel||!$('#translationContent')){toast('当前条目没有可翻译的正文区域');return;}
  var providerSelect=$('#toolTranslateProvider');
  var provider=providerSelect?providerSelect.value:($('#cfgTranslationProvider').value||'openai');
  var sourceLanguage=toolSourceLanguage();
  var targetLanguage=toolTargetLanguage();
  setTranslationPanelOpen(true);panel.dataset.articleKey=translationArticleKey(current);
  renderTranslationMarkdown('正在获取正文…');
  var button=$('#toolTranslate'),openButton=$('#toolOpenTranslation');
  if(button)button.disabled=true;if(openButton)openButton.disabled=true;
  try{
    var source=await getCurrentTranslationSource(current);
    if(!source){closeTranslationPanel();toast('当前条目没有正文或摘要可翻译');return;}
    if(S.tools&&S.tools.it!==current)return;
    var requestText=source.slice(0,30000);
    var cacheKey=translationCacheKeyFor(current,provider,sourceLanguage,targetLanguage,requestText);
    var cached=translationCacheClient.get(cacheKey);
    if(!cached){
      renderTranslationMarkdown('正在检查本地译文库…');
      try{
        var stored=await api('/api/translate',{method:'POST',body:JSON.stringify({text:requestText,provider:provider,sourceLanguage:sourceLanguage,targetLanguage:targetLanguage,articleKey:String(keyOf(current)||''),articleTitle:String(current.title||current.name||''),cacheOnly:true})});
        if(stored.cached&&stored.text){cached={source:source,text:stored.text,cacheKey:stored.cacheKey};translationCacheClient.set(cacheKey,cached);}
      }catch(e){}
    }
    if(S.tools&&S.tools.it!==current)return;
    if(cached){
      showTranslationResult(current,source,cached.text,provider,sourceLanguage,targetLanguage,true,cached.cacheKey);
      toast('已从本地译文库载入，不会重复翻译');
      return;
    }
    renderTranslationMarkdown('本地没有该版本译文，正在请求翻译接口…');
    var result=await api('/api/translate',{method:'POST',body:JSON.stringify({text:requestText,provider:provider,sourceLanguage:sourceLanguage,targetLanguage:targetLanguage,articleKey:String(keyOf(current)||''),articleTitle:String(current.title||current.name||'')})});
    if(S.tools&&S.tools.it!==current)return;
    var translated=result.text||'翻译接口没有返回译文';
    translationCacheClient.set(cacheKey,{source:source,text:translated,cacheKey:result.cacheKey});
    showTranslationResult(current,source,translated,provider,sourceLanguage,targetLanguage,result.cached,result.cacheKey);
    toast(result.markupWarnings?'译文已生成，但部分网页格式未能恢复':(result.cached?'已载入本地译文':'翻译完成并已保存到本地译文库'));
  }catch(e){
    if(/HTML 保护标记/.test(String(e&&e.message||''))){
      try{
        var plainFallbackText=translationPlainTextFallback(source);
        if(plainFallbackText&&plainFallbackText!==requestText){
          var fallbackResult=await api('/api/translate',{method:'POST',body:JSON.stringify({text:plainFallbackText.slice(0,30000),provider:provider,sourceLanguage:sourceLanguage,targetLanguage:targetLanguage,articleKey:String(keyOf(current)||''),articleTitle:String(current.title||current.name||'')})});
          if(!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
          var fallbackTranslation=fallbackResult.text||'翻译接口没有返回译文';
          translationCacheClient.set(cacheKey,{source:source,text:fallbackTranslation,cacheKey:fallbackResult.cacheKey,plainFallback:true});
          showTranslationResult(current,source,fallbackTranslation,provider,sourceLanguage,targetLanguage,fallbackResult.cached,fallbackResult.cacheKey);
          markTranslationVariantPlainFallback(fallbackResult.cacheKey);
          toast('已完成纯文本兜底翻译；图片和网页排版未保留');
          return;
        }
      }catch(fallbackError){e=fallbackError;}
    }
    renderTranslationMarkdown('翻译失败：'+e.message);
    var meta=$('#translationMeta');if(meta)meta.textContent=(TRANSLATION_PROVIDER_NAMES[provider]||provider)+' · 翻译失败';
    toast('翻译失败：'+e.message);
  }finally{if(button)button.disabled=false;if(openButton)openButton.disabled=false;}
}
async function restoreCachedTranslation(current){
  if(!current)return;
  var providerSelect=$('#toolTranslateProvider');
  var provider=providerSelect?providerSelect.value:($('#cfgTranslationProvider').value||'openai');
  var sourceLanguage=toolSourceLanguage();
  var targetLanguage=toolTargetLanguage();
  var restoreKey=[translationArticleKey(current),provider,sourceLanguage,targetLanguage].join('|');
  var shouldRestore=!translationRestoreTried.has(restoreKey);
  translationRestoreTried.add(restoreKey);
  try{
    var source=await getCurrentTranslationSource(current);
    if(!source||!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    var requestText=source.slice(0,30000);
    await refreshTranslationVariants(current,requestText,targetLanguage,'');
    if(!shouldRestore||!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    var cacheKey=translationCacheKeyFor(current,provider,sourceLanguage,targetLanguage,requestText);
    var result=await api('/api/translate',{method:'POST',body:JSON.stringify({text:requestText,provider:provider,sourceLanguage:sourceLanguage,targetLanguage:targetLanguage,articleKey:String(keyOf(current)||''),articleTitle:String(current.title||current.name||''),cacheOnly:true})});
    if(!result.cached||!result.text||!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    var cached={source:source,text:result.text,cacheKey:result.cacheKey};
    translationCacheClient.set(cacheKey,cached);
    showTranslationResult(current,source,result.text,provider,sourceLanguage,targetLanguage,true,result.cacheKey);
  }catch(e){}
}
async function openCachedTranslation(){
  var current=S.tools&&S.tools.it;if(!current){toast('请先选择一篇文章');return;}
  var panel=$('#translationPanel');
  if(panel)panel.dataset.articleKey=translationArticleKey(current);
  setTranslationPanelOpen(true);
  renderTranslationMarkdown('正在查找已保存译本…');
  var meta=$('#translationMeta');if(meta)meta.textContent='正在查找本地译文';
  toast('正在查找已有译本…');
  var providerSelect=$('#toolTranslateProvider');
  var provider=providerSelect?providerSelect.value:($('#cfgTranslationProvider').value||'openai');
  var sourceLanguage=toolSourceLanguage();
  var targetLanguage=toolTargetLanguage();
  var button=$('#toolOpenTranslation');if(button)button.disabled=true;
  try{
    var source=await getCurrentTranslationSource(current);
    if(!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    if(!source){renderTranslationMarkdown('当前条目没有可读取的正文。');toast('当前条目没有可读取的正文');return;}
    var requestText=source.slice(0,30000);
    var cacheKey=translationCacheKeyFor(current,provider,sourceLanguage,targetLanguage,requestText);
    var cached=translationCacheClient.get(cacheKey);
    if(!cached){
      var result=await api('/api/translate',{method:'POST',body:JSON.stringify({text:requestText,provider:provider,sourceLanguage:sourceLanguage,targetLanguage:targetLanguage,articleKey:String(keyOf(current)||''),articleTitle:String(current.title||current.name||''),cacheOnly:true})});
      if(!result.cached||!result.text){
        var available=await api('/api/translation-variants',{method:'POST',body:JSON.stringify({articleKey:String(keyOf(current)||''),source:requestText,targetLanguage:targetLanguage})});
        if(available.variants&&available.variants.length){setTranslationPanelOpen(true);$('#translationPanel').dataset.articleKey=translationArticleKey(current);await selectTranslationVariant(available.variants[0]);return;}
        renderTranslationMarkdown('这篇文章还没有本地译本。选择引擎后点「翻译正文」即可生成。');
        if(meta)meta.textContent='暂无已保存译本';
        toast('这篇文章还没有本地译本；请选择引擎后点「翻译正文」');return;
      }
      cached={source:source,text:result.text,cacheKey:result.cacheKey};translationCacheClient.set(cacheKey,cached);
    }
    if(!S.tools||translationArticleKey(S.tools.it)!==translationArticleKey(current))return;
    showTranslationResult(current,cached.source,cached.text,provider,sourceLanguage,targetLanguage,true,cached.cacheKey);
    if(cached.plainFallback){markTranslationVariantPlainFallback(cached.cacheKey);toast('已打开纯文本兜底译本；图片和网页排版未保留');}
    else toast('已打开缓存译文');
  }catch(e){
    renderTranslationMarkdown('打开译本失败：'+e.message);
    if(meta)meta.textContent='读取译本失败';
    toast('打开缓存译文失败：'+e.message);
  }finally{if(button)button.disabled=false;}
}
