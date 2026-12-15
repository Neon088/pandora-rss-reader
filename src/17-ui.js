/* ===== UI：resizer/theme/typo/focus/fullscreen ===== */
function makeResizer(handleId,targetId,opt){
  var h=$('#'+handleId),t=$('#'+targetId);if(!h||!t)return;
  var MIN=opt.min,MAX=opt.max,vn=opt.varName,sk=opt.key;
  function apply(w){w=Math.max(MIN,Math.min(MAX,Math.round(w)));t.style.width=w+'px';t.style.flexBasis=w+'px';t.style.setProperty(vn,w+'px');if(typeof opt.onResize==='function')opt.onResize(w);return w;}
  function persist(w){try{store.setItem(sk,String(w));}catch(e){}}
  var saved=0;try{saved=parseInt(store.getItem(sk),10)||0;}catch(e){}
  if(saved>=MIN&&saved<=MAX)apply(saved);
  function maxNow(){var b=$('.body');var avail=b?b.getBoundingClientRect().width:window.innerWidth;return Math.max(MIN,Math.min(MAX,avail-220));}
  var dragging=false,startX=0,startW=0,pid=null;
  function down(e){if(e.button!==undefined&&e.button!==0)return;dragging=true;pid=e.pointerId;startX=e.clientX;startW=t.getBoundingClientRect().width;h.classList.add('drag');document.body.style.cursor='col-resize';document.body.style.userSelect='none';try{h.setPointerCapture(e.pointerId);}catch(err){}e.preventDefault();}
  function move(e){
    if(!dragging)return;
    var delta=opt.invert?(startX-e.clientX):(e.clientX-startX);
    apply(Math.min(startW+delta,maxNow()));e.preventDefault();
  }
  function up(e){if(!dragging)return;dragging=false;h.classList.remove('drag');document.body.style.cursor='';document.body.style.userSelect='';try{if(pid!==null)h.releasePointerCapture(pid);}catch(err){}pid=null;persist(Math.round(t.getBoundingClientRect().width));}
  h.addEventListener('pointerdown',down);h.addEventListener('mousedown',down);
  h.addEventListener('pointermove',move);h.addEventListener('pointerup',up);
  h.addEventListener('pointercancel',up);h.addEventListener('lostpointercapture',up);
  document.addEventListener('mousemove',move);document.addEventListener('mouseup',up);
  document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);
  h.addEventListener('dblclick',function(){t.style.width='';t.style.flexBasis='';t.style.removeProperty('width');t.style.removeProperty('flex-basis');t.style.removeProperty(vn);try{store.removeItem(sk);}catch(e){}});
}
function applyTheme(){
  var resolved=S.theme==='auto'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':(S.theme==='auto'?'light':S.theme);
  document.documentElement.dataset.theme=resolved;
  $$('#themeSeg button').forEach(function(b){b.classList.toggle('active',b.dataset.theme===S.theme);});
  var themeBtn=$('#themeBtn');if(themeBtn){themeBtn.classList.toggle('on',resolved==='dark');themeBtn.setAttribute('aria-pressed',String(resolved==='dark'));}
}
function applyTypo(){var r=document.documentElement.style;r.setProperty('--font-size',S.fs+'px');r.setProperty('--list-font-size',S.lfs+'px');r.setProperty('--line-height',S.lh);r.setProperty('--measure',S.mw+'px');syncReaderScale();}
/* One scale factor for the whole reading experience.
   The DSH conversation pane takes width away from the reader, and the translation
   pane takes more. Instead of letting the type stay the same size while the
   measure shrinks (which squeezes the text and makes the article and its
   translation look unrelated), the reading column and the translation pane are
   scaled by the SAME factor: the number of characters per line stays constant
   and both keep their relative size. The factor is derived from the space the
   reader column actually has. */
var READER_SCALE_MIN=0.6;
function syncReaderScale(){
  var reader=$('#reader'),inner=$('#readerInner');
  if(!reader||!inner)return;
  var avail=reader.getBoundingClientRect().width||0;
  if(!avail)return;
  /* The width the reading column wants at full size: the measure plus its
     horizontal padding. */
  var want=(S.mw||760)+96;
  var scale=avail>=want?1:Math.max(READER_SCALE_MIN,avail/want);
  document.documentElement.style.setProperty('--reader-scale',String(Math.round(scale*1000)/1000));
}
/* Place the top-bar search field on the vertical line of the source sidebar's right
   border, so the divider running down the body continues straight up into the search
   box. The offset comes from the sidebar's DEFAULT width, not its current one: the
   user can drag the sidebar freely and the field stays exactly where it was put
   instead of sliding along with the divider. */
function syncSearchLead(){
  var wrap=$('#searchWrap'),brand=$('.brand'),side=$('#sidebar'),bar=$('.topbar');
  if(!wrap||!brand||!side||!bar)return;
  var brandR=brand.getBoundingClientRect().right;
  /* Measure the sidebar's default (undragged) right edge by briefly dropping the
     drag overrides. The default comes from the stylesheet, so it is the same before
     and after the user resizes the column — which is what keeps the field still. */
  var inlineWidth=side.style.width,inlineBasis=side.style.flexBasis,inlineVar=side.style.getPropertyValue('--side-w');
  side.style.width='';side.style.flexBasis='';side.style.removeProperty('--side-w');
  var sideR=side.getBoundingClientRect().right;
  if(inlineWidth)side.style.width=inlineWidth;
  if(inlineBasis)side.style.flexBasis=inlineBasis;
  if(inlineVar)side.style.setProperty('--side-w',inlineVar);
  /* The brand already sits inside the top bar's left padding, so what is left is the
     gap between the brand and the divider. The flex gap between the brand and this
     wrapper is not included in brandR, hence the subtraction. */
  var gap=parseFloat(getComputedStyle(bar).columnGap)||0;
  var want=Math.round(sideR-brandR-gap);
  if(want<=0)return;
  /* Set the custom property, not the inline margin: the narrow-viewport media
     queries reset margin-left on .search-wrap and must still be able to win. */
  wrap.style.setProperty('--search-lead',want+'px');
}
/* The reading-settings popover lives outside the top bar, because the bar clips
   its own overflow (the search field must not widen it) and that clip used to
   cut the popover away entirely — the button appeared to do nothing. It is
   fixed positioned and placed from the button's rectangle here. */
function placeFontPopover(){
  var pop=$('#fontPopover'),btn=$('#settingBtn');if(!pop||!btn)return;
  var r=btn.getBoundingClientRect();
  var w=pop.offsetWidth||280,h=pop.offsetHeight||180;
  var left=Math.round(r.right-w);
  var maxLeft=Math.max(8,window.innerWidth-w-8);
  if(left>maxLeft)left=maxLeft;
  if(left<8)left=8;
  var top=Math.round(r.bottom+8);
  if(top+h>window.innerHeight-8)top=Math.max(8,window.innerHeight-h-8);
  pop.style.left=left+'px';
  pop.style.top=top+'px';
}
function toggleFontPopover(force){
  var pop=$('#fontPopover'),btn=$('#settingBtn');if(!pop||!btn)return;
  var show=typeof force==='boolean'?force:!pop.classList.contains('show');
  pop.classList.toggle('show',show);btn.classList.toggle('on',show);btn.setAttribute('aria-expanded',String(show));
  if(show)placeFontPopover();
}
/* Focus mode: cover the whole workbench, not just hide our own side panes.
   Try the browser Fullscreen API first (escapes an embedding iframe), and
   always apply a fixed full-viewport overlay as a guaranteed fallback. */
function fsActive(){
  return !!(document.fullscreenElement||document.webkitFullscreenElement||
            document.msFullscreenElement||document.mozFullScreenElement);
}
function requestFS(el){
  var r=el.requestFullscreen||el.webkitRequestFullscreen||el.msRequestFullscreen||el.mozRequestFullScreen;
  if(!r)return false;
  try{var p=r.call(el);if(p&&p.catch)p.catch(function(){});return true;}catch(e){return false;}
}
function exitFS(){
  var r=document.exitFullscreen||document.webkitExitFullscreen||document.msExitFullscreen||document.mozCancelFullScreen;
  if(!r)return;
  try{var p=r.call(document);if(p&&p.catch)p.catch(function(){});}catch(e){}
}
function applyFocus(){
  var app=$('#app');if(app)app.classList.toggle('focus',S.focus);
  if(document.documentElement.classList)document.documentElement.classList.toggle('focus-full',S.focus);
  var fb=$('#focusBtn');if(fb)fb.classList.toggle('on',S.focus);
  fitTools();
}
function enterFocus(){
  S.focus=true;applyFocus();
  var ok=requestFS(document.documentElement);
  if(!ok)toast('已覆盖整个工作台；浏览器全屏被当前环境限制');
}
function leaveFocus(){
  S.focus=false;applyFocus();
  if(fsActive())exitFS();
}
function toggleFocus(){if(S.focus)leaveFocus();else enterFocus();}

