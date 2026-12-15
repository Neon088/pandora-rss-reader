/* ===== 条目工具：keyOf/zhOf/itemDesc/color/date/stamp ===== */
function keyOf(it){
  if(it&&it.itemKey)return String(it.itemKey);
  var raw=String(it&&(it.id||it.url||it.title)||'');
  return raw?'v2:'+JSON.stringify([String(it&&it.sourceId||S.activeId||''),raw]):'';
}
function migrateLegacyKeys(items){
  var reads=[],stars=[];
  (items||[]).forEach(function(it){
    var legacy=String(it&&(it.id||it.url||it.title)||''),key=keyOf(it);
    if(!legacy||!key||legacy===key)return;
    if(S.read.has(legacy)&&!S.read.has(key)){S.read.add(key);reads.push(key);}
    if(S.starred.has(legacy)&&!S.starred.has(key)){S.starred.add(key);stars.push(key);}
  });
  for(var i=0;i<reads.length;i+=1000)persistSharedItems('read',reads.slice(i,i+1000),true);
  for(var j=0;j<stars.length;j+=1000)persistSharedItems('starred',stars.slice(j,j+1000),true);
  if(reads.length||stars.length)save();
}
function zhOf(it){return it.descZh||ZH[it.name]||'';}
/* Some feeds (Hacker News in particular) put only a "Comments" link in description.
   Treat it as "no summary" here too, so stale server payloads render correctly. */
function itemDesc(it){
  var d=String(it&&(it.desc||it.description||it.summary)||'').trim();
  return /^comments?$/i.test(d)?'':d;
}
/* Hide broken images (badge/avatar URLs that 404) instead of showing the browser's broken-image icon.
   Covers README, HN articles and rich RSS bodies. Also drops an emptied <figure>. */
function bindImageFallback(root){
  if(!root||!root.querySelectorAll)return;
  Array.prototype.forEach.call(root.querySelectorAll('img'),function(img){
    if(img._fbBound)return; img._fbBound=true;
    var hide=function(){img.style.display='none';var f=img.closest&&img.closest('figure');if(f&&!String(f.textContent||'').replace(/\s+/g,'').trim())f.style.display='none';};
    if(img.complete&&img.naturalWidth===0){hide();return;}
    img.addEventListener('error',hide);
  });
}
/* Full-text RSS feeds ship one big blob whose paragraph breaks become \n\n after tag stripping.
   Split it into real paragraphs (and tidy the spaces left where inline links were) so a long
   article does not render as a single collapsed run of text. */
function descParagraphs(text){
  var s=String(text||'').replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ')
    .replace(/\s+([，。；：！？、）】》」』])/g,'$1').replace(/([（【《「『])\s+/g,'$1');
  var parts=s.split(/\n\s*\n/).map(function(p){return p.trim();}).filter(Boolean);
  if(!parts.length)return '';
  return parts.map(function(p){return '<p>'+esc(p.replace(/\n/g,' '))+'</p>';}).join('');
}
/* For a source that cannot supply a translation (plain RSS), fall back to a
   clear note instead of silently showing English in 双语 mode. */
function isUntranslated(it){return !zhOf(it)&&!!itemDesc(it);}
function brandColor(value){var c=String(value||'').trim();return !c||c.toLowerCase()==='#5566e8'?'#CC785C':c;}
function sourceColor(value){var c=brandColor(value);return c.toLowerCase()==='#cc785c'?'#A9583E':c;}
function colorOf(it){return brandColor(it.color||LC[it.lang]||'#CC785C');}
function dateOf(it){
  if(!it.date)return '';
  var d=new Date(it.date); if(isNaN(d.getTime()))return String(it.date);
  return (d.getMonth()+1)+'/'+d.getDate();
}
/* 榜单类源（GitHub 趋势等）本身没有发布日期字段，只有「抓取快照」的时间。
   用 fetchStamp = {ts, stale} 记下这份快照是什么时候、从哪儿来的。 */
function fetchStampOf(it){
  if(!it)return null;
  if(it._fetchTs)return it;
  var own=S.fetchedAt&&S.fetchedAt[it.sourceId];
  if(own)return {_fetchTs:own.ts,_fetchStale:!!own.stale};
  return null;
}
function stampText(ts){
  var d=new Date(ts); if(isNaN(d.getTime()))return '';
  function p2(n){return (n<10?'0':'')+n;}
  return p2(d.getMonth()+1)+'-'+p2(d.getDate())+' '+p2(d.getHours())+':'+p2(d.getMinutes());
}
/* 发布日期 → 显示发布时间；没有发布日期 → 显示「榜单更新于 MM-DD HH:mm」。
   stale = 这次是回退到内置快照/旧数据，要显式标出来，不能冒充最新。
   compact = 列表用的短写法：榜单源里每行的抓取时间都一样，写全前缀会挤成两行，
   所以列表只留「MM-DD HH:mm」，完整说法放进 title 悬停提示里。 */
function dateLabel(it,compact){
  if(it.date){
    var rel=dateOf(it);
    if(!rel)return null;
    return compact
      ?{text:rel,kind:'published',full:'发布 '+rel}
      :{text:'发布 '+rel,kind:'published'};
  }
  var stamp=fetchStampOf(it);
  if(!stamp)return null;
  var when=stampText(stamp._fetchTs);
  if(!when)return null;
  if(stamp._fetchStale){
    return compact
      ?{text:when+'（未更新）',kind:'stale',full:'榜单快照 '+when+'（未更新）'}
      :{text:'榜单快照 '+when+'（未更新）',kind:'stale'};
  }
  return compact
    ?{text:when,kind:'stamp',full:'榜单更新于 '+when}
    :{text:'榜单更新于 '+when,kind:'stamp'};
}
function bi(zh,en){
  if(!zh)return '<span class="bi-zh">'+esc(en)+'</span>';
  return '<span class="bi-zh">'+esc(zh)+'</span><span class="bi-en">'+esc(en)+'</span>';
}
function listDesc(it){
  var zh=zhOf(it), en=itemDesc(it);
  if(!en&&!zh)return '';
  if(!zh)return '<div class="rd">'+esc(en)+'</div>';
  return '<div class="rd zh">'+esc(zh)+'</div><div class="rd en">'+esc(en)+'</div>';
}
