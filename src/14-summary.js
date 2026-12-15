/* ===== AI 总结（独立服务端模式）：调用后端的 OpenAI 兼容模型，结果显示在正文上方 ===== */
var summaryState={busy:false,articleKey:'',text:'',model:''};
function summaryArticleKey(it){return String(it&&(it.itemKey||it.id||it.url||it.title||''));}
function renderSummaryPanel(){
  var panel=$('#summaryPanel');if(!panel)return;
  var meta=$('#summaryMeta'),body=$('#summaryContent');
  if(!summaryState.articleKey){panel.hidden=true;return;}
  panel.hidden=false;
  if(meta)meta.textContent=summaryState.busy?'正在生成…':(summaryState.model?('模型：'+summaryState.model):'已生成');
  if(body){
    if(summaryState.busy){body.innerHTML='<div class="empty" style="padding:16px 0">正在调用模型生成总结…</div>';return;}
    body.innerHTML=summaryState.text?renderSummaryMarkdown(summaryState.text):'<div class="empty" style="padding:16px 0">没有总结内容</div>';
  }
}
/* The model answers in Markdown; render it with the same renderer the reader uses
   for README, so lists and headings look native. */
function renderSummaryMarkdown(text){
  var raw=String(text||'');
  try{
    if(window.marked&&window.DOMPurify)return window.DOMPurify.sanitize(window.marked.parse(raw));
  }catch(e){}
  return esc(raw).replace(/\n/g,'<br>');
}
function closeSummaryPanel(){
  summaryState.articleKey='';summaryState.text='';summaryState.model='';
  renderSummaryPanel();
}
async function runStandaloneSummary(){
  if(summaryState.busy)return;
  var current=S.tools&&S.tools.it;
  if(!current){toast('请先选择一篇文章');return;}
  var key=summaryArticleKey(current);
  summaryState.busy=true;summaryState.articleKey=key;summaryState.text='';
  renderSummaryPanel();
  try{
    var res=await api('/api/summarize',{method:'POST',body:JSON.stringify({article:current})});
    summaryState.text=String((res&&res.text)||'');
    summaryState.model=String((res&&res.model)||'');
    if(!summaryState.text)throw new Error('模型没有返回总结内容');
    toast('AI 总结已生成');
  }catch(e){
    summaryState.text='';
    toast('AI 总结失败：'+e.message);
  }finally{
    summaryState.busy=false;
    renderSummaryPanel();
  }
}
function scopeLabel(){
  var base=S.feed==='all'?(curSrc()?curSrc().name:'全部订阅'):(S.feed==='starred'?'收藏':'未读');
  var parts=[base];
  if(S.query)parts.push('搜索「'+S.query+'」');
  if(S.expanded)parts.push('逐项浏览');
  return parts.join(' · ');
}
function syncMarkAllReadLabel(){
  var btn=$('#markAllReadBtn');if(!btn)return;
  var scope=scopeLabel(),count=visible().filter(function(it){var key=keyOf(it);return key&&!S.read.has(key);}).length;
  btn.title=count?'将当前列表「'+scope+'」中的 '+count+' 篇未读文章标为已读':'当前列表「'+scope+'」没有未读文章';
  btn.disabled=!count;
}
function markAllVisibleRead(){
  var list=visible(),keys=[],scope=scopeLabel();
  list.forEach(function(it){var key=keyOf(it);if(key&&!S.read.has(key)){S.read.add(key);keys.push(String(key));}});
  if(keys.length)persistSharedItems('read',keys,true);
  save();renderNav();renderList();renderReader();
  toast(keys.length?'已将「'+scope+'」中的 '+keys.length+' 篇文章标为已读':'「'+scope+'」没有未读文章');
}
function toggleStar(i){var a=visible(),it=a[i];if(!it)return;var k=keyOf(it),enabled=!S.starred.has(k);
  if(enabled){S.starred.add(k);toast('已收藏');}else{S.starred.delete(k);toast('已取消收藏');}
  persistSharedItem('starred',k,enabled);save();renderNav();renderList();fitTools();}
