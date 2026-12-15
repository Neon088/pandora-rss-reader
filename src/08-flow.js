/* ===== 结构化内容（HelloGitHub 月刊瀑布流） ===== */
function statBlock(zh,en,n,hl){return '<div class="stat'+(hl?' hl':'')+'"><div class="n">'+esc(n)+'</div><div class="l">'+esc(zh)+'<span class="l-en">'+esc(en)+'</span>'+'</div></div>';}
/* Masonry flow — like the original HelloGitHub page: unequal-height items
   with screenshots flowing down into the shortest column, not a rigid grid. */
function flowItemHTML(p,i){
  var h='<div class="flow-item" id="proj-'+i+'" data-url="'+esc(p.url||'')+'" data-index="'+i+'">';
  if(p.image)h+='<img class="flow-img" src="'+esc(p.image)+'" alt="" loading="lazy" onerror="this.style.display=\'none\'">';
  h+='<div class="flow-body">';
  h+='<h4><a href="'+esc(p.url||'#')+'" target="_blank" rel="noopener"><span class="n">'+(i+1)+'</span> '+esc(p.name)+' ↗</a></h4>';
  h+='<div class="nums"><span>★ <b>'+fmt(p.stars||0)+'</b></span><span>⑂ <b>'+fmt(p.forks||0)+'</b></span>'+
     (p.watch?'<span>◉ <b>'+fmt(p.watch)+'</b></span>':'')+'</div>';
  h+='<div class="pd">'+esc(p.desc||'')+'</div>';
  if(p.descEn)h+='<div class="pd-en">'+esc(p.descEn)+'</div>';
  h+='</div></div>';
  return h;
}
function structuredHTML(secs){
  var list=[];
  secs.forEach(function(s){(s.projects||[]).forEach(function(p){list.push(p);});});
  S.flowItems=list;
  return '<div class="proj-flow" id="projFlow"></div>';
}
function layoutFlow(){
  var flow=$('#projFlow');if(!flow)return;
  var items=S.flowItems||[];
  if(!items.length)return;
  /* No cap on the column count: the card width follows --reader-scale (CSS), so
     the column width is measured from the actual card instead of a hard-coded
     294px. A wider 正文宽度 therefore fills with more columns instead of
     stretching three cards across the whole width. */
  var w=flow.clientWidth||flow.getBoundingClientRect().width||700;
  var first=flow.querySelector('.flow-col');
  var colW=first?first.getBoundingClientRect().width:0;
  if(!colW){
    var scale=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--reader-scale'))||1;
    colW=280*scale;
  }
  var n=Math.max(1,Math.floor((w+14)/(colW+14)));
  if(flow._cols===n&&flow._built)return;
  flow._cols=n;flow._built=true;
  flow.innerHTML='';
  var cols=[];
  for(var i=0;i<n;i++){
    var c=document.createElement('div');c.className='flow-col';
    flow.appendChild(c);cols.push(c);
  }
  items.forEach(function(p,i){
    var wrap=document.createElement('div');
    wrap.className='flow-wrap';
    wrap.innerHTML=flowItemHTML(p,i);
    var best=0;
    for(var k=1;k<n;k++){if(cols[k].offsetHeight<cols[best].offsetHeight)best=k;}
    cols[best].appendChild(wrap);
  });
}
function outlineNames(secs){
  if(!secs)return null;
  var out=[];secs.forEach(function(s){(s.projects||[]).forEach(function(p){out.push(p.name);});});
  return out;
}
function renderOutline(secs,activeIdx){
  var oi=$('#outlineItems'),title=$('#outlineTitle');if(!oi)return;
  var names=outlineNames(secs);
  if(title)title.textContent=names?'本期目录':'目录';
  if(names){
    oi.innerHTML=names.map(function(n,i){
      return '<a data-proj="'+i+'"'+(i===activeIdx?' class="active"':'')+' title="'+esc(n)+'"><span class="n">'+(i+1)+'</span>'+esc(n)+'</a>';
    }).join('');
    $$('#outlineItems [data-proj]').forEach(function(el){
      el.onclick=function(){
        var n=+el.dataset.proj;
        var t=$('#proj-'+n);
        if(t)t.scrollIntoView({behavior:'smooth',block:'center'});
        else{S.pendingScrollTo=n;if(S.feed!=='all')S.feed='all';S.idx=n;markRead();renderList();renderReader();}
        $$('#outlineItems a').forEach(function(x){x.classList.remove('active');});
        el.classList.add('active');
      };
    });
  }else{
    oi.innerHTML=['内容速览 · Overview','热度指标','条目信息']
      .map(function(t,i){return '<a data-o="'+i+'" class="'+(i>0?'sub':'')+'">'+esc(t)+'</a>';}).join('');
    if(activeIdx>=0){var cur=oi.querySelector('[data-o="1"]');if(cur)cur.classList.add('active');}
    $$('#outlineItems [data-o]').forEach(function(el){el.onclick=function(){
      var targets=['.repo-desc','.stats','.meta-line'];
      var target=$(targets[Number(el.dataset.o)]);
      if(target&&target.scrollIntoView)target.scrollIntoView({behavior:'smooth',block:'start'});
      $$('#outlineItems a').forEach(function(x){x.classList.remove('active');});
      el.classList.add('active');
    };});
  }
}
function updateTranslationStatus(it){
  var badge=$('#translationStatus');if(!badge)return;
  var target=toolTargetLanguage();
  var count=!!it&&translationVariantsArticleKey===translationArticleKey(it)?translationVariants.filter(function(v){return v.targetLanguage===target;}).length:0;
  var translated=count>0;
  badge.classList.toggle('is-translated',translated);
  var label=badge.querySelector('span');if(label)label.textContent=translated?'已译 · '+count+'版':'未译';
  badge.setAttribute('aria-label',translated?'该文章已有 '+count+' 个'+target+'译本':'该文章尚无'+target+'译本');
}
/* Top sticky toolbar: keeps the actions visible while the long article scrolls.
   Labels shrink with the reader width so zooming / a narrow window never
   crushes the buttons or pushes the outline toggle off-screen. */
function applyTools(){
  var bar=$('#readerTools');if(!bar)return;
  var t=S.tools;
  if(!t||!t.it){bar.style.display='none';return;}
  bar.style.display='';
  var w=bar.clientWidth||bar.getBoundingClientRect().width||600;
  var small=w<700, tiny=w<450;
  bar.classList.toggle('compact',small);
  bar.classList.toggle('tiny',tiny);
  var it=t.it;
  updateTranslationStatus(it);
  var open=$('#toolOpen'),star=$('#toolStar');
  if(open){
    open.href=it.url||'#';
    open.textContent=tiny?'↗':(small?'打开 ↗':(t.label||'打开原文 ↗'));
  }
  if(star)star.textContent=tiny
    ? (S.starred.has(keyOf(it))?'★':'☆')
    : (small?(S.starred.has(keyOf(it))?'★ 已收藏':'收藏'):(S.starred.has(keyOf(it))?'★ 已收藏':'☆ 收藏'));
  var translate=$('#toolTranslate');if(translate)translate.textContent=tiny?'译':(small?'翻译':'翻译正文');
  var openTranslation=$('#toolOpenTranslation');
  if(openTranslation){
    var trOpen=!!(document.querySelector('#translationPanel')&&!document.querySelector('#translationPanel').hidden);
    openTranslation.textContent=trOpen?(tiny?'关':(small?'关闭':'关闭译本')):(tiny?'译本':(small?'已有译本':'打开已有译本'));
    openTranslation.setAttribute('aria-pressed',trOpen?'true':'false');
  }
  var push=$('#pushToAiBtn');if(push)push.textContent=tiny?'AI':(small?'总结':'AI 总结');
}
