'use strict';
const {readScript}=require('../adapters/export_dom');
const {geminiChat,readGemini}=require('../adapters/gemini_export');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {scanHistory}=require('./history_scan');
const {prepare,output,scanIssue} = require('../core/conversation_export');
const {readChatGPT} = require('../adapters/chatgpt_export');

function supported(value) {
  try {
    const u = new URL(value);
    return u.origin === 'https://chatgpt.com' && !u.username && !u.password &&
      (u.pathname === '/' || /^\/(?:g\/[\w-]+\/)?c\/[\w-]+\/?$/.test(u.pathname) || /^\/g\/[\w-]+\/?$/.test(u.pathname));
  } catch { return false; }
}
function atomicSave(file, text) {
  const temporary=path.join(path.dirname(file),'.vxchat_'+randomUUID());
  let fd;
  try {
    fd=fs.openSync(temporary,'wx',0o600);
    fs.writeFileSync(fd,text,'utf8');
    fs.closeSync(fd);
    fd=null;
    fs.renameSync(temporary,file);
  } finally {
    if (fd!==undefined) {
      if (fd!==null) try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(temporary); } catch {}
    }
  }
}
function createExport(engine, tabID, electron, language) {
  const owner=engine.owners.get(tabID);
  if (!owner?.live() || !['chatgpt','gemini'].includes(owner.instance.service_id) || engine.state.active_tab_id!==tabID) throw Error('source');
  const wc=owner.view.webContents, url=wc.getURL(), frame=wc.mainFrame;
  const gemini=owner.instance.service_id==='gemini';
  const platform=gemini?'Gemini':'ChatGPT';
  if (!(gemini?geminiChat(url):supported(url))) throw Error('unsupported');
  let scan, full, stage, count=0;
  let disposed=false, busy=false, snapshot, fingerprint;
  const valid=()=> !disposed && owner.live() && engine.state.active_tab_id===tabID &&
    !wc.isDestroyed() && wc.mainFrame===frame && wc.getURL()===url && !wc.isLoadingMainFrame();
  const dispose=()=>{disposed=true; scan?.abort(); full=null; snapshot=null; wc.removeListener('did-start-navigation',navigate);};
  function navigate(_event,_url,_inPlace,main) { if (main) dispose(); }
  wc.on('did-start-navigation',navigate);
  async function read() {
    if (!valid()) throw Error('changed');
    const data=await wc.executeJavaScriptInIsolatedWorld(1025,[{code:readScript(gemini?readGemini:readChatGPT)}]);
    if (!valid()) throw Error('changed');
    if (!data?.messages) {
      if (fingerprint) throw Error('changed');
      return data || {};
    }
    const json=JSON.stringify(data.messages);
    if (!data || json.length>16000000) throw Error('empty');
    const hash=createHash('sha256').update(json).digest('hex');
    if (fingerprint && fingerprint!==hash) throw Error('changed');
    fingerprint=hash;
    return {...data,platform};
  }
  function preview(value) {
    const items=value.messages.map(m=>({role:m.role,index:m.index,
      label:Array.from(m.plain.split(/\r?\n/)[0]).slice(0,80).join(''),flags:m.flags}));
    return {preview:{platform,title:value.title,items,groups:value.groups,gaps:value.gaps,streaming:value.streaming,reason:value.reason,issue:scanIssue(value.reason,language()==='en')}};
  }
  async function run(cmd,parent) {
    if (cmd.action==='export_progress') return {count,stage};
    if (cmd.action==='export_cancel') {scan?.abort();return {cancelled:true};}
    if (busy) return {problem:'busy'};
    busy=true;
    try {
      if (cmd.action==='export_read') {
        const data=await read();
        try { snapshot=prepare(data); }
        catch { return {problem:'empty',platform,diagnostic:data.diagnostic}; }
        full=null;
        return preview(snapshot);
      }
      if (!snapshot || !valid()) return {problem:'changed'};
      if (cmd.action==='export_full') {
        full=null;
        stage='check';count=0;
        scan=new AbortController();
        const source=await read();
        const result=await scanHistory({source,gemini,url,wc,electron,valid,signal:scan.signal,progress:(n,s)=>{count=n;stage=s;}});
        if (scan.signal.aborted) return {cancelled:true};
        await read();
        if (scan.signal.aborted || !valid()) return {cancelled:true};
        stage='verify';
        full={...prepare(result.page),reason:result.reason};
        return preview(full);
      }
      const target=cmd.action==='export_full_write'?full:snapshot;
      if (!target || (target===full && cmd.indices!==null)) return {problem:'changed'};
      const en=language()==='en';
      const result=output(target,cmd.indices,cmd.format,en);
      if (result.warnings.length) {
        const choice=await electron.dialog.showMessageBox(parent,{type:'warning',message:result.warnings.join('\n'),
          buttons:en?['Cancel','Continue with warning']:['Hủy','Tiếp tục kèm cảnh báo'],cancelId:0,defaultId:0});
        if (!choice.response) return {cancelled:true};
      }
      if (!valid()) return {problem:'changed'};
      let file;
      if (cmd.format!=='copy') {
        const pick=await electron.dialog.showSaveDialog(parent,{defaultPath:result.filename,
          filters:[{name:cmd.format==='md'?'Markdown':'Text',extensions:[cmd.format]}]});
        if (pick.canceled || !pick.filePath) return {cancelled:true};
        file=pick.filePath;
        if (path.extname(file).toLowerCase()!=='.'+cmd.format) return {problem:'extension'};
      }
      await read();
      if (!valid()) return {problem:'changed'};
      if (file) atomicSave(file,result.text);
      else {
        try {
          await electron.clipboard.writeText(result.text);
          if (await electron.clipboard.readText() !== result.text) return {problem:'clipboard'};
        } catch { return {problem:'clipboard'}; }
      }
      return {completed:true};
    } catch (e) {
      if (scan?.signal.aborted) return {cancelled:true};
      return {problem:!valid() || e.message==='changed'?'changed':e.message==='empty'?'empty':'failed'};
    } finally { scan=null; busy=false; }
  }
  return {valid,dispose,run};
}
module.exports={createExport,supported,atomicSave};
