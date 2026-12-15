/* ===== 翻译面板 ===== */
function setTranslationPanelOpen(open){
  var panel=$('#translationPanel'),handle=$('#translationResizer'),body=$('.body');
  if(panel)panel.hidden=!open;
  if(handle)handle.hidden=!open;
  if(body)body.classList.toggle('translation-open',!!open);
  /* The panel takes width away from the reading column, so the shared scale
     factor has to be recomputed. */
  try{syncReaderScale();}catch(e){}
  try{applyTools();}catch(e){}
}
function closeTranslationPanel(){setTranslationPanelOpen(false);}
/* Translation APIs return one long line; without newlines marked emits a single <p>, which made
   the panel look like an unformatted wall of text. Split on sentence ends so each becomes its own
   paragraph, matching the structured layout used for READMEs and HN articles. */
function splitFlatParagraphs(text){
  var source=String(text||'').trim();
  if(!source||/\n/.test(source)||/\]\s*[（(]/.test(source)||/https?:\/\//i.test(source)||/<(?:p|h[1-6]|ul|ol|div|blockquote|pre|table)[\s>]/i.test(source))return source;
  var sentences=source.match(/[^。！？!?\.]+[。！？!?\.]?/g);
  if(!sentences||sentences.length<3)return source;
  var chunks=[],current='';
  for(var i=0;i<sentences.length;i++){
    current+=sentences[i];
    if(current.length>=120||/[。！？!?]$/.test(current.trim())){chunks.push(current.trim());current='';}
  }
  if(current.trim())chunks.push(current.trim());
  return chunks.length>1?chunks.join('\n\n'):source;
}
function isDiffHeavyText(text){
  var t=String(text||'');
  var hunks=(t.match(/@@\s*-\d+(?:,\d+)?\s*\+\d+(?:,\d+)?\s*@@/g)||[]).length;
  var code=(t.match(/#define|\$OpenBSD:|Original file line number|Diff line number|\+\+\+|---\s|#include/g)||[]).length;
  return hunks>=3&&code>=3;
}
function renderTranslationMarkdown(text){
  var root=$('#translationContent');if(!root)return;
  var source=splitFlatParagraphs(String(text||'')).trim();
  /* Translation services (Baidu, DeepL, Google) often insert spaces inside Markdown
     syntax when translating mixed CJK/Latin text: '! [alt](url)' instead of '![alt](url)',
     or '] (' instead of ']('. They also convert half-width parentheses in link syntax
     to full-width （）: '[text](url)' becomes '[text]（url）', and '!' in '![' becomes
     full-width '！'. These break marked's image/link parsers. Repair the common
     cases before rendering — only inside non-code regions. */
  source=source.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g,function(code){return code;})
    .replace(/!\s+\[/g,'![')
    .replace(/\]\s+\(/g,'](')
    .replace(/^(#{1,6})([^\s#])/gm,'$1 $2')
    /* Baidu translates 'Security →' keeping the arrow, then duplicates the closing
       bracket: '[安全]→]（url）'. Merge the label and arrow, keep one bracket. */
    .replace(/([^[\n]+)\]\s*→\s*\]\s*（([^）\n]+)）/g,'$1→]($2)')
    /* Full-width parens in link context: ]（url） → ](url). The ] before （ is the
       markdown label closer, so normal prose （） is untouched. Allow spaces inside
       the url (translated paths like 'grill me/SKILL.md') but not newlines. */
    .replace(/\]（([^）]{1,200})）/g, function(_,url){
      /* CommonMark link destinations cannot contain raw whitespace; encode it.
         Baidu sometimes splits a long URL across a newline before the ） closer;
         allow the match to span newlines (capped) and encode all whitespace. */
      return ']('+url.replace(/\s/g,'%20')+')';
    })
    /* Full-width ！ before a link/image bracket → half-width ! */
    .replace(/！\s*\[/g,'![')
    /* Baidu rewrites [label](url) into 【label】（url） (CJK title brackets).
       Convert back when followed by a （url） closer, i.e. only in link context. */
    .replace(/【([^】\n]+)】\s*（([^）\s]+)）/g,'[$1]($2)')
    /* CJK translation strips the blank line between a heading and the list that follows
       it, and the space after the list dash ('-item' instead of '- item'). marked then
       renders both as one run-on paragraph. Repair: insert a blank line after a fixed
       heading when a list item follows, and a space after a leading list dash. */
    .replace(/^(#{1,6} [^\n]+)\n(?=-)/gm,'$1\n\n')
    .replace(/^(\s*-|\s*\*|\s*\d+[.)])([^\s])/gm,'$1 $2')
    .replace(/\((https?:[^)\s]+)）/g,'($1)')
    /* HTML entities get full-width semicolons: '&nbsp；' → '&nbsp;'. */
    .replace(/&(nbsp|lt|gt|amp|quot|mdash|ndash|hellip|larr|rarr|uarr|darr)；/g,'&$1;');
  var htmlProbe=source.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g,'');
  var isHtmlFragment=/<(?:!doctype\s+html|html|body|head|h[1-6]|p|div|section|article|main|ul|ol|li|table|thead|tbody|tr|th|td|blockquote|pre|figure|figcaption|center|hr|br|a|img)(?:\s|\/?>)/i.test(htmlProbe);
  var html=isHtmlFragment?source:markdownToSafeHTML(source);
  var doc=new DOMParser().parseFromString(html,'text/html');
  var allowed={P:1,BR:1,HR:1,DIV:1,SPAN:1,SECTION:1,ARTICLE:1,HEADER:1,FOOTER:1,MAIN:1,FIGURE:1,FIGCAPTION:1,DETAILS:1,SUMMARY:1,ABBR:1,SUB:1,SUP:1,MARK:1,KBD:1,S:1,U:1,B:1,I:1,SMALL:1,DL:1,DT:1,DD:1,H1:1,H2:1,H3:1,H4:1,H5:1,H6:1,UL:1,OL:1,LI:1,BLOCKQUOTE:1,PRE:1,CODE:1,STRONG:1,EM:1,DEL:1,A:1,IMG:1,TABLE:1,CAPTION:1,COLGROUP:1,COL:1,THEAD:1,TBODY:1,TFOOT:1,TR:1,TH:1,TD:1};
  var blocked={SCRIPT:1,STYLE:1,IFRAME:1,OBJECT:1,EMBED:1,SVG:1,MATH:1,FORM:1,INPUT:1,TEXTAREA:1,SELECT:1,BUTTON:1,VIDEO:1,AUDIO:1,LINK:1,META:1,BASE:1};
  Array.from(doc.body.querySelectorAll('*')).forEach(function(el){
    if(blocked[el.tagName]){el.remove();return;}
    if(!allowed[el.tagName]){
      var parent=el.parentNode;if(!parent)return;
      while(el.firstChild)parent.insertBefore(el.firstChild,el);
      el.remove();return;
    }
    Array.from(el.attributes).forEach(function(attr){
      var name=attr.name.toLowerCase();
      if(name==='class'&&el.tagName==='CODE'&&/^lang-[a-z0-9_+-]{1,24}$/i.test(attr.value))return;
      if(['href','src','alt','title','width','height','align','target','rel','colspan','rowspan'].indexOf(name)<0)el.removeAttribute(attr.name);
    });
    if(el.tagName==='A'||el.tagName==='IMG'){
      var attrName=el.tagName==='A'?'href':'src',url=String(el.getAttribute(attrName)||'').trim();
      if(!/^(https?:|mailto:|#|\/|\.\.?\/)/i.test(url))el.removeAttribute(attrName);
      if(el.tagName==='A'&&el.hasAttribute('href')){el.setAttribute('target','_blank');el.setAttribute('rel','noopener noreferrer');}
    }
  });
  root.innerHTML=doc.body.innerHTML;
  if(isDiffHeavyText(source)){
    var hint=document.createElement('div');
    hint.className='translation-code-hint';
    hint.textContent='这是代码差异（diff）页面：行号、代码符号与注释混在一起，机器翻译结果不可靠，仅供参考。建议点「打开原文」查看实际改动。';
    root.insertBefore(hint,root.firstChild);
  }
  if(!root.innerHTML.trim()&&source)root.textContent=source;
}
function toggleTranslationSource(){
  var button=$('#translationSourceToggle');if(!button)return;
  translationShowingOriginal=!translationShowingOriginal;
  renderTranslationMarkdown(translationShowingOriginal?translationOriginalText:translationResultText);
  button.textContent=translationShowingOriginal?'看译文':'看原文';
  button.setAttribute('aria-pressed',translationShowingOriginal?'true':'false');
}
