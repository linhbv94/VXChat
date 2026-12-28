'use strict';
// Runtime keys are WebContents objects. Never serialize these or request IDs.
const kinds=['mainFrame','xhr','ping','webSocket'];
const sources=['app_load','will_navigate','server_redirect','same_document','document_loaded'];
const causes=['explicit','overwrite','expired','evicted','expired-overwrite','other'];
const counts=['sent','ws','reply','error','auth','http','changed','removed'];
const bool=v=>typeof v==='boolean'?v:null;
const num=v=>Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000?v:null;
const pick=(v,list)=>list.includes(v)?v:null;
function cleanStartup(s) {
  if(num(s?.time)===null) return null;
  const out={time:s.time,seconds:[],ua:{},changes:{}};
  for(const k of ['persistent','sessionMatch','sessionReused','hasCookie','storePresent','partial','chatLoaded','complete'])
    out[k]=bool(s[k]);
  for(const k of ['storeChecked','firstReply','firstWs','firstError','firstAuth','firstChat','firstChange','firstCheckpoint','checkpointLoaded','mainMs'])
    out[k]=num(s[k]);
  out.source=pick(s.source,sources);
  out.popup=bool(s.popup);
  out.gap=pick(s.gap,['under_minute','under_hour','longer']);
  out.mainStatus=num(s.mainStatus)<=599?num(s.mainStatus):null;
  for(const kind of kinds) if(s.ua?.[kind])
    out.ua[kind]={session:bool(s.ua[kind].session),view:bool(s.ua[kind].view)};
  for(const cause of causes) if(num(s.changes?.[cause])) out.changes[cause]=s.changes[cause];
  for(const row of Array.isArray(s.seconds)?s.seconds.slice(0,30):[]) {
    if(num(row?.second)===null||row.second>=30) continue;
    const item={second:row.second};
    for(const k of counts) if(num(row[k])) item[k]=row[k];
    out.seconds.push(item);
  }
  return out;
}
function restoreStarts(rows) {
  return Array.isArray(rows)?rows.slice(-10).map(cleanStartup).filter(Boolean):[];
}
function count(s,key,now) {
  const elapsed=now-s.time;
  if(elapsed<0||elapsed>=30000||s.firstCheckpoint!=null||s.complete) return;
  const second=Math.floor(elapsed/1000);
  let row=s.seconds.at(-1);
  if(row?.second!==second) {row={second};s.seconds.push(row);}
  row[key]=Math.min(99999,(row[key]||0)+1);
  if(key==='ws') s.firstWs??=now;
  if(key==='reply') s.firstReply??=now;
  if(key==='auth') s.firstAuth??=now;
  if(['auth','error','http'].includes(key)) s.firstError??=now;
}
// Electron may omit Cookie even when the server receives it. The jar probe
// is asynchronous and reports availability only, never delivery or validity.
function probeStore(run,session,url) {
  if(!session.cookies?.get) return;
  session.cookies.get({url}).then(items=>{
    const s=run.data;
    if(!run.ended && !s.complete && s.firstCheckpoint==null && Date.now()-s.time<30000) {
      s.storePresent=items.length>0;
      s.storeChecked=Date.now();
    }
  }).catch(()=>{});
}
function startupNetwork(run,wc,d,hook,key,now) {
  const s=run.data;
  if(s.complete||s.firstCheckpoint!=null||now-s.time>=30000) return;
  count(s,counts.includes(key)?key:'error',now);
  if(hook==='onSendHeaders') {
    const headers=d.requestHeaders||{};
    const ua=headers['User-Agent']||headers['user-agent'];
    if(ua) {
      const flags=s.ua[d.resourceType]??={};
      // A mismatch stays visible even if a subsequent request matches.
      if(wc.session.getUserAgent) flags.session=flags.session!==false && ua===wc.session.getUserAgent();
      if(wc.getUserAgent) flags.view=flags.view!==false && ua===wc.getUserAgent();
    }
    if(d.resourceType==='mainFrame' && !run.mainSeen) {
      run.mainSeen=true;
      s.hasCookie=Object.keys(headers).some(k=>k.toLowerCase()==='cookie'&&!!headers[k])?true:null;
      run.mainId=d.id;
      run.mainTime=now;
    }
  } else if(d.resourceType==='mainFrame' && d.id!=null && d.id===run.mainId && s.mainMs==null) {
    s.mainMs=now-run.mainTime;
    s.mainStatus=d.statusCode??null;
    delete run.mainId;
  }
}
function cookieChange(run,cause,removed,now) {
  const s=run.data;
  if(s.complete||s.firstCheckpoint!=null||now-s.time>=30000) return;
  s.firstChange??=now;
  count(s,removed?'removed':'changed',now);
  const k=pick(cause,causes)||'other';
  s.changes[k]=(s.changes[k]||0)+1;
}
module.exports={probeStore,cleanStartup,restoreStarts,startupNetwork,cookieChange,sources};
