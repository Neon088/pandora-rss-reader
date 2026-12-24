/* ===== 端侧本地推荐（Backendless，纯前端计算） =====
   按已读/收藏文章的标题与描述建画像，对当前汇总的文章重排：内容相似度 + 信源亲和度 +
   新鲜度，再对同一信源做贪心打散防止刷屏。所有数据都是本地已有的，不联网、不上传。 */
var RECO_MIN_READ=5, RECO_LIMIT=120, RECO_SUMMARY_CLIP=240;
var RECO_W_CONTENT=0.55, RECO_W_SOURCE=0.2, RECO_W_FRESH=0.25, RECO_FRESH_TAU=36*3600*1000, RECO_SPREAD=0.82;
function recoTokens(text){
  var s=String(text||'').toLowerCase();
  var out=[];
  var cjk=s.match(/[\u3400-\u9fff]+/g)||[];
  cjk.forEach(function(run){
    if(run.length===1){out.push(run);}
    else{for(var i=0;i<run.length-1;i++)out.push(run.slice(i,i+2));}
  });
  var words=s.match(/[a-z][a-z0-9]+/g)||[];
  words.forEach(function(w){out.push(w.slice(0,24));});
  return out;
}
function recoOpened(){try{return JSON.parse(localStorage.getItem('rr_opened'))||[];}catch(e){return [];}}
function recoRemember(item){
  var k=keyOf(item),list=recoOpened().filter(function(x){return x.k!==k;});
  list.push({k:k,title:String(item.title||'').slice(0,300),desc:String(item.desc||'').slice(0,240),sourceId:item.sourceId||S.activeId||''});
  try{localStorage.setItem('rr_opened',JSON.stringify(list.slice(-300)));}catch(e){}
}
function recoBuildProfile(docs){
  var termWeights={},sourceAffinity={},n=0;
  (docs||[]).slice(-200).forEach(function(d){
    n++;
    var sid=String(d.sourceId||''),weight=d._later?1.5:1;
    var toks=recoTokens((d.title||'')+' '+(d.desc||''));
    var counts={};
    toks.forEach(function(t){counts[t]=(counts[t]||0)+1;});
    var total=toks.length||1;
    Object.keys(counts).forEach(function(t){termWeights[t]=(termWeights[t]||0)+(counts[t]/total)*weight;});
    if(sid)sourceAffinity[sid]=(sourceAffinity[sid]||0)+weight;
  });
  var maxAff=Math.max(1,Object.keys(sourceAffinity).reduce(function(m,k){return Math.max(m,sourceAffinity[k]);},0));
  Object.keys(sourceAffinity).forEach(function(k){sourceAffinity[k]=sourceAffinity[k]/maxAff;});
  var maxTerm=Math.max(1,Object.keys(termWeights).reduce(function(m,k){return Math.max(m,termWeights[k]);},0));
  Object.keys(termWeights).forEach(function(k){termWeights[k]=termWeights[k]/maxTerm;});
  return {terms:termWeights,sources:sourceAffinity,readCount:n};
}
function rankRecommendations(articles,readKeys,starredKeys){
  var byKey={};
  (articles||[]).forEach(function(a){byKey[keyOf(a)]=a;});
  var readSet={},starSet={};
  (readKeys||[]).forEach(function(k){readSet[k]=1;});
  (starredKeys||[]).forEach(function(k){starSet[k]=1;});
  /* 画像来源：真正点开过的文章（不够 5 篇时退回已读记录）+ 收藏（权重更高）。 */
  var history=typeof recoOpened==='function'?recoOpened():[];
  if(history.length<RECO_MIN_READ){
    history=[];
    Object.keys(readSet).forEach(function(k){var a=byKey[k];if(a)history.push(Object.assign({},a,{_later:false}));});
  }
  var saved={};
  ((typeof S==='object'&&S&&S.savedStars)||[]).forEach(function(x){saved[x.itemKey]=x;});
  Object.keys(starSet).forEach(function(k){var a=byKey[k]||saved[k];if(a)history.push(Object.assign({},a,{_later:true}));});
  var profile=recoBuildProfile(history);
  var candidates=(articles||[]).filter(function(a){var k=keyOf(a);return !readSet[k]&&!starSet[k];});
  if(profile.readCount<RECO_MIN_READ||!candidates.length){
    return recoSpread(candidates.map(function(a){var ts=Date.parse(a.date||'');return {a:a,sid:String(a.sourceId||''),score:isFinite(ts)?Math.exp(-(Date.now()-ts)/RECO_FRESH_TAU):1e-9};}));
  }
  var N=candidates.length,df={};
  candidates.forEach(function(a){
    var seen={};
    recoTokens((a.title||'')+' '+String(a.desc||'').slice(0,RECO_SUMMARY_CLIP)).forEach(function(t){seen[t]=1;});
    Object.keys(seen).forEach(function(t){df[t]=(df[t]||0)+1;});
  });
  var scored=candidates.map(function(a){
    var toks=recoTokens((a.title||'')+' '+String(a.desc||'').slice(0,RECO_SUMMARY_CLIP));
    var seen={};toks.forEach(function(t){seen[t]=1;});
    var dot=0,na=0,nb=0;
    Object.keys(seen).forEach(function(t){
      var idf=Math.log(1+N/(1+(df[t]||0)));
      var w=(profile.terms[t]||0)*idf;dot+=w;na+=idf*idf;
    });
    Object.keys(profile.terms).forEach(function(t){nb+=(profile.terms[t]||0)*(profile.terms[t]||0);});
    var content=(dot&&na&&nb)?dot/(Math.sqrt(na)*Math.sqrt(nb)):0;
    var aff=profile.sources[String(a.sourceId||'')]||0;
    var ts=Date.parse(a.date||'');
    var fresh=isFinite(ts)?Math.exp(-(Date.now()-ts)/RECO_FRESH_TAU):0;
    return {a:a,score:RECO_W_CONTENT*content+RECO_W_SOURCE*aff+RECO_W_FRESH*fresh,sid:String(a.sourceId||'')};
  });
  return recoSpread(scored);
}
/* 打散：每选中一篇，同一来源剩下的分数打折，避免一个源刷屏。 */
function recoSpread(scored){
  var groups={},out=[];
  scored.forEach(function(s){(groups[s.sid]=groups[s.sid]||[]).push(s);});
  Object.keys(groups).forEach(function(k){groups[k].sort(function(x,y){return y.score-x.score;});});
  var used={},next={};
  while(out.length<RECO_LIMIT){
    var best=null,bestScore=-1;
    Object.keys(groups).forEach(function(k){
      var s=groups[k][next[k]||0];if(!s)return;
      var score=(s.score+1e-6)*Math.pow(RECO_SPREAD,used[k]||0);
      if(score>bestScore){bestScore=score;best=k;}
    });
    if(best===null)break;
    out.push(groups[best][next[best]||0].a);
    next[best]=(next[best]||0)+1;used[best]=(used[best]||0)+1;
  }
  return out;
}
