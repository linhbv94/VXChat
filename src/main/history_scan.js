'use strict';
const {readScript}=require('../adapters/export_dom');
const {geminiChat,readGemini}=require('../adapters/gemini_export');
const {proof,collector,traversed}=require('../core/history_scan');
const {readChatGPT,moveHistory}=require('../adapters/chatgpt_export');
const {setTimeout:delay}=require('node:timers/promises');

function savedChat(value,gemini=false) {
  if(gemini) {
    if(!geminiChat(value)) return false;
    const u=new URL(value);
    return !u.hash && [...u.searchParams].every(([key,v])=>
      (key==='authuser' && /^\d+$/.test(v)) || (key==='pli' && v==='1')) &&
      u.searchParams.getAll('pli').length<=1 &&
      u.searchParams.getAll('authuser').length<=1;
  }
  const url=new URL(value);
  return url.origin==='https://chatgpt.com' && /^\/(?:g\/[\w-]+\/)?c\/[\w-]+\/?$/.test(url.pathname) &&
    !url.search && !url.hash && !url.username && !url.password;
}

async function scanHistory({source,gemini=false,url,wc,electron,valid,signal,progress}) {
  const partial=reason=>({page:source,reason});
  if (proof(source)) return {page:source,reason:'verified'};
  if (source.streaming || source.loading) return partial('streaming');
  if (!savedChat(url,gemini)) return partial('temporary');

  let merge=collector(source);
  let firstMarker, restarts=0;
  // Gemini may discard pli after landing. Keep the account and thread exact.
  const entry=new URL(url);
  if(gemini) entry.searchParams.delete('pli');
  const matches=target=>target===url || (gemini && target===entry.href);
  let stopped=false, timer, win;
  function close() {
    if (win && !win.isDestroyed()) win.destroy();
  }
  function check() {
    if (signal.aborted) throw Error('cancelled');
    if (stopped) throw Error('limit');
    if (!valid()) throw Error('changed');
  }
  try {
    check();
    win=new electron.BrowserWindow({show:false,focusable:false,width:1152,height:900,
      webPreferences:{session:wc.session,contextIsolation:true,sandbox:true,nodeIntegration:false,
        webviewTag:false,webSecurity:true,backgroundThrottling:false,disableDialogs:true}});
    const view=win.webContents;
    view.setAudioMuted(true);
    view.setWindowOpenHandler(()=>({action:'deny'}));
    const block=(event,target)=>{if(!matches(target)) event.preventDefault();};
    view.on('will-navigate',block);
    view.on('will-redirect',block);
    signal.addEventListener('abort',close,{once:true});
    timer=setTimeout(()=>{stopped=true;close();},45000);
    const evaluate=async code=>{
      check();
      if(!matches(view.getURL())) throw Error('changed');
      const result=await view.executeJavaScriptInIsolatedWorld(1026,[{code}]);
      check();
      if(!matches(view.getURL())) throw Error('changed');
      return result;
    };
    const move=d=>evaluate('('+moveHistory.toString()+')('+d+','+gemini+')');
    const read=()=>evaluate(readScript(gemini?readGemini:readChatGPT,true));
    progress(0,'load');
    await view.loadURL(url);
    progress(0,'top');
    let lastHeight, stable=0, direction=-1;
    for(let step=0;step<480;step++) {
      await delay(direction<0 || stable?220:90,undefined,{signal});
      const pos=await move(0);
      if(!pos) {if(step>45) return partial('unavailable');continue;}
      const edge=direction===-1?pos.top:pos.bottom;
      stable=edge && lastHeight===pos.scrollHeight ? stable+1 : 0;
      lastHeight=pos.scrollHeight;
      if(direction===-1 && stable<(gemini?9:3)) {
        await move(-1);
        continue;
      }
      const atStart=direction===-1;
      const page=await read();
      if (!page?.messages || page.loading) {stable=0;continue;}
      if(atStart) {
        const start=await move(0);
        if(!start?.top || start.scrollHeight!==pos.scrollHeight) {stable=0;continue;}
        firstMarker=page.messages[0].marker;
        direction=1;
        stable=0;
      }
      // Gemini prepends older batches asynchronously, even after scrolling
      // has reversed. Restart at the new top instead of joining backwards.
      if(gemini && firstMarker && page.messages.findIndex(m=>m.marker===firstMarker)>0) {
        if(++restarts>8) return partial('gap');
        merge=collector(source);
        direction=-1;
        stable=0;
        progress(0,'top');
        await move(-1);
        continue;
      }
      merge.append(page);
      progress(merge.count(),'read');
      if(proof(page) && merge.count()===page.messages.length && source.messages.every(m=>m.id)) return merge.finish();
      if(pos.bottom && stable>=3) {
        const end=await move(0);
        if(end?.bottom && end.scrollHeight===pos.scrollHeight) return traversed(merge.finish());
        stable=0;
      }
      if(!pos.bottom) await move(1);
    }
    return partial('limit');
  } catch(e) {
    if(stopped && valid() && !signal.aborted) return partial('limit');
    check();
    if (e.message==='changed') throw e;
    return partial(['gap','identity','streaming','limit'].includes(e.message)?e.message:'unavailable');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',close);
    close();
  }
}
module.exports={savedChat,scanHistory};
