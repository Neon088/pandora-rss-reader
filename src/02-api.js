/* ===== API 网络层 ===== */
function updateTodayDate(){
  var label=$('#todayDateText');if(!label)return;
  var now=new Date();
  label.textContent=(now.getMonth()+1)+'月'+now.getDate()+'日';
  if(todayDateTimer)clearTimeout(todayDateTimer);
  var nextMidnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,0,0,1);
  todayDateTimer=setTimeout(updateTodayDate,Math.max(1000,nextMidnight.getTime()-now.getTime()));
}

async function api(p,opt){
  var runtime=window.__RSS_READER__||{};
  var options=Object.assign({},opt||{});
  var timeoutMs=options.timeout;delete options.timeout;
  options.headers=Object.assign({'Content-Type':'application/json'},options.headers||{});
  if(runtime.token)options.headers['x-pandora-rss-reader-token']=runtime.token;
  var controller=null,timer=null;
  if(timeoutMs&&typeof AbortController!=='undefined'){
    controller=new AbortController();options.signal=controller.signal;
    timer=setTimeout(function(){controller.abort();},timeoutMs);
  }
  var r;
  try{r=await fetch((runtime.base||'')+p,options);}
  finally{if(timer)clearTimeout(timer);}
  if(r.status===401){
    /* The Host token rotates whenever DSH restarts: refresh the page to pick up a new one. */
    if(!api._reloaded&&!api._probing){
      api._probing=true;
      try{
        var probe=await fetch((runtime.base||'')+'/token',{cache:'no-store'});
        if(probe.ok){
          var fresh=await probe.json().catch(function(){return {};});
          if(fresh&&fresh.token&&fresh.token!==runtime.token){api._reloaded=true;toast('连接受限，正在重新加载面板…');location.reload();await new Promise(function(){});}
        }
      }catch(e){}
      finally{api._probing=false;}
    }
    return Promise.reject(new Error('面板凭证已失效，请重新打开 Pandora RSS Reader'));
  }
  var j=await r.json().catch(function(){return {};});
  if(!r.ok)throw new Error(j.error||('HTTP '+r.status));
  return j;
}
