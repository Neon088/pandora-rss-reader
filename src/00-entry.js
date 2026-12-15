/* ===== 入口：IIFE、全局命名空间、runtime config ===== */
(function(){
'use strict';
/* Runtime config comes from <body data-rss-runtime='...'> (set by the host /ui route in plugin
   mode, empty in standalone mode). Reading it from a data attribute instead of an inline
   <script> lets CSP drop 'unsafe-inline' from script-src. */
var runtime=(function(){
  var el=document.body&&document.body.getAttribute('data-rss-runtime');
  if(!el)return {};
  try{return JSON.parse(el)||{};}catch(e){return {};}
})();
window.__RSS_READER__=runtime;
/* Host mode = the DSH plugin injected a runtime config (base URL + token). In
   standalone mode <body data-rss-runtime> is empty, so the object is {} — and an
   empty object is still truthy in JavaScript, which made every `if(!runtime)`
   check useless. Test the field that actually distinguishes the two. */
var HAS_HOST_RUNTIME=!!(runtime&&runtime.base);
var $ = s=>document.querySelector(s);
var $$ = s=>Array.prototype.slice.call(document.querySelectorAll(s));
var store = (function(){
  try{var t='__probe__';localStorage.setItem(t,'1');localStorage.removeItem(t);return localStorage;}
  catch(e){var d={};return{getItem:function(k){return (k in d)?d[k]:null;},setItem:function(k,v){d[k]=String(v);},removeItem:function(k){delete d[k];}};}
})();
var esc = s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* Build stamp + visible error surface: a broken script must say so, never look like dead buttons. */
var RR_BUILD='20261215-48';
try{window.RR_BUILD=RR_BUILD;console.log('[rss-reader] build '+RR_BUILD);}catch(e){}
window.addEventListener('error',function(e){
  try{
    var msg='脚本出错：'+((e&&e.message)||'未知错误')+(e&&e.lineno?(' @'+e.lineno):'');
    var t=$('#toast');if(t){t.textContent=msg;t.classList.add('show');}
    var b=$('#list');if(b&&!String(b.textContent||'').trim())b.innerHTML='<div class="empty"><b>页面脚本异常</b>'+esc(msg)+'</div>';
  }catch(_){}
});
var fmt = n=>n>=1000?(n/1000).toFixed(1).replace('.0','')+'k':''+n;
var LC = {Python:'#3572A5',TypeScript:'#3178c6',Shell:'#89e051',C:'#555555','C++':'#f34b7d',HTML:'#e34c26',JavaScript:'#f1e05a',Rust:'#dea584',Go:'#00ADD8',Ruby:'#701516',Java:'#b07219',Jupyter:'#DA5B0B',Swift:'#F05138',Kotlin:'#A97BFF','C#':'#178600',Unknown:'#888'};
var ZH = {
 'Claude-BugHunter':'面向 Claude Code 的漏洞挖掘与外部红队技能包 —— 85 个技能、16 个斜杠命令、覆盖 24 类核心漏洞的 681 条已公开报告模式，另附企业身份与基础设施攻击矩阵。',
 'superpowers':'一套真正能落地的智能体技能框架与软件开发方法论。',
 'diagram-design':'为 Claude Code、Codex、GitHub Copilot、Cursor 等打造的编辑级示意图设计：54 种图表类型，纯 HTML + SVG 自包含。',
 'last30days-skill':'一个 AI 智能体技能：围绕任意主题检索 Reddit、X、YouTube、Hacker News 与全网，再综合成有据可查的摘要。',
 'CLI-Anything':'让所有软件都变成智能体原生，附带 CLI-Hub 命令行工具集散地。',
 'minimind':'🧠 两小时从零训练出你的 64M 大模型。',
 'stitch-skills':'配合 Stitch MCP 服务器使用的 Agent Skills 技能库，兼容主流编码智能体。',
 'app-store-compliance':'避开 App Store 与 Google Play 的常见审核驳回：128 种驳回模式及修复方案。',
 'opensre':'面向 CI/CD 稳定性的开源智能体。',
 'plugins':'Cursor 插件规范与官方插件集。',
 'openvino':'用于优化并部署 AI 推理的开源工具套件。',
 'nginx':'NGINX 开源版官方仓库。',
 'firecrawl':'让智能体更聪明的知识基础设施：把智能体接入网页与万物知识库。',
 'AFFiNE':'新一代知识库，把规划、整理与创作合而为一 —— 隐私优先、开源、可定制。'
};
/* Offline snapshot — used only when the backend is unreachable (e.g. file:// open). */
var FALLBACK = [
 ['elementalsouls','Claude-BugHunter','Python',33063,3303,1593,'A Claude Code skill bundle for bug hunting and external red-team work.'],
 ['obra','superpowers','Shell',331364,29652,975,'An agentic skills framework and software development methodology that works.'],
 ['cathrynlavery','diagram-design','HTML',77833,5423,807,'Editorial diagram design for coding agents. 54 diagram types, HTML + SVG.'],
 ['mvanhorn','last30days-skill','Python',79522,7253,691,'AI agent skill that researches any topic across the web, then synthesizes a summary.'],
 ['HKUDS','CLI-Anything','Python',69922,6558,578,'Making ALL software agent-native. Includes CLI-Hub.'],
 ['jingyaogong','minimind','Python',74774,9910,557,'Train your own 64M LLM from scratch in 2 hours.'],
 ['google-labs-code','stitch-skills','TypeScript',15666,1854,399,'Agent Skills designed for the Stitch MCP server.'],
 ['mjmirza','app-store-compliance','Shell',10568,876,395,'Avoid common App Store and Google Play rejections.'],
 ['Tracer-Cloud','opensre','Python',17571,2392,303,'The open-source agent for CI/CD reliability.'],
 ['cursor','plugins','TypeScript',21058,2505,232,'Cursor plugin specification and official plugins.'],
 ['openvinotoolkit','openvino','C++',13598,4040,157,'Open source toolkit for optimizing and deploying AI inference.'],
 ['nginx','nginx','C',34257,8691,130,'The official NGINX Open Source repository.'],
 ['firecrawl','firecrawl','TypeScript',215327,11480,842,'Knowledge infrastructure that connects agents to the web.'],
 ['toeverything','AFFiNE','TypeScript',81710,6130,286,'A next-gen knowledge base: planning, sorting and creating in one.']
].map(function(a,i){return {id:a[0]+'/'+a[1],rank:i+1,owner:a[0],name:a[1],title:a[0]+' / '+a[1],url:'https://github.com/'+a[0]+'/'+a[1],lang:a[2],stars:a[3],forks:a[4],today:a[5],desc:a[6],descZh:ZH[a[1]]||'',color:LC[a[2]]||'#888',date:'',author:a[0],meta:''};});

var S = {
  sources:[], folders:[], cfgRenamingId:null, activeId:null, itemSource:'', items:[], globalItems:[], idx:0,
  feed:'all', sort:'hot', query:'',
  starred:new Set(JSON.parse(store.getItem('rr_star')||'[]')),
  read:new Set(JSON.parse(store.getItem('rr_read')||'[]')),
  translated:new Set(),
  focus:false, outline:false, fs:15, lfs:13, lh:1.75, mw:1000,
  theme:store.getItem('rr_theme')||'auto', offline:false, warning:'',
  expanded:false, expandedItems:[], parentTitle:'', parentSections:[], tools:null, flowItems:[], mobileReading:false,
  fetchedAt:{}, openFresh:false
};
S.fs=Number(store.getItem('rr_fs'))||S.fs;
S.lfs=Number(store.getItem('rr_lfs'))||S.lfs;
S.lh=Number(store.getItem('rr_lh'))||S.lh;
S.mw=Number(store.getItem('rr_mw'))||S.mw;
