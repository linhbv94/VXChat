'use strict';

// Only bounded counters and wall clock times cross the persistence boundary.
// No request identifiers, hostnames, headers, account or connection details.
const {startupNetwork,cookieChange}=require('./messenger_startup');
const counters=['sent','reply','ws','auth','http','reset','closed','timeout','offline','changed','aborted','other'];
const powerEvents=['suspend','resume'];
const bucketMs=300000;
function restoreActivity(data) {
  if(!Array.isArray(data)) return [];
  return data.slice(-180).flatMap(row=>{
    if(!Number.isSafeInteger(row?.time) || row.time<0 || row.time>8640000000000000) return [];
    if(powerEvents.includes(row.event)) return [{time:row.time,event:row.event,online:typeof row.online==='boolean'?row.online:null}];
    if(row.event!=='network' || !Number.isSafeInteger(row.last) || row.last<row.time || row.last-row.time>=bucketMs) return [];
    const out={time:row.time,event:'network',last:row.last};
    for(const key of counters) if(Number.isInteger(row[key]) && row[key]>0 && row[key]<=999999) out[key]=row[key];
    for(const field of ['firstError','firstSent','firstReply','firstWs','firstAuth'])
      if(Number.isSafeInteger(row[field]) && row[field]>=row.time && row[field]<=row.last) out[field]=row[field];
    return [out];
  });
}
const errors=new Map([
  ['net::ERR_CONNECTION_RESET','reset'],['net::ERR_CONNECTION_CLOSED','closed'],
  ['net::ERR_CONNECTION_TIMED_OUT','timeout'],['net::ERR_TIMED_OUT','timeout'],
  ['net::ERR_INTERNET_DISCONNECTED','offline'],['net::ERR_NETWORK_CHANGED','changed'],
  ['net::ERR_ABORTED','aborted']
]);
function observeMessenger(log,electron,webSessions) {
  const sessions=new Map();
  let listening=false;
  function record(event) {
    if(!log.enabled || !sessions.size) return;
    try {log.activityEvent(event,electron.net.isOnline());} catch {log.failed=true;}
  }
  const suspend=()=>record('suspend'), resume=()=>record('resume');
  function sync() {
    const active=log.enabled && sessions.size>0;
    if(active!==listening) {
      for(const [name,fn] of [['suspend',suspend],['resume',resume]])
        electron.powerMonitor[active?'on':'removeListener'](name,fn);
      listening=active;
    }
    for(const [ses,entry] of sessions) {
      const wanted=active && entry.ids.size>0;
      if(wanted===entry.attached) continue;
      if(wanted) {
        for(const [wc,owner] of entry.primary) log.begin(wc,owner,true);
        entry.changed=(_event,cookie,cause,removed)=>{
          if(!log.enabled || !/(^|\.)(facebook|messenger)\.com$/i.test(cookie?.domain||'')) return;
          for(const wc of entry.primary.keys()) {
            const run=log.runs.get(wc);
            if(run) cookieChange(run,cause,removed,Date.now());
          }
        };
        ses.cookies?.on('changed',entry.changed);
      } else ses.cookies?.removeListener('changed',entry.changed);
      const api=ses.webRequest;
      // Electron has a single subscriber per hook. This is the sole owner
      // of these three non-blocking hooks on dedicated Messenger sessions.
      const filter={urls:['https://*.facebook.com/*','https://*.messenger.com/*','wss://*.facebook.com/*','wss://*.messenger.com/*']};
      for(const hook of ['onSendHeaders','onResponseStarted','onErrorOccurred']) {
        if(!wanted) {api[hook](null);continue;}
        api[hook](filter,d=>{
          if(!log.enabled || !entry.ids.has(d.webContentsId) || d.fromCache) return;
          if(!['mainFrame','xhr','webSocket','ping'].includes(d.resourceType)) return;
          if(hook==='onErrorOccurred' && webSessions?.wasCancelled(ses,d.id)) return;
          const key=hook==='onSendHeaders'?(d.resourceType==='webSocket'?'ws':'sent'):
            hook==='onErrorOccurred'?(errors.get(d.error)||'other'):
            [401,403].includes(d.statusCode)?'auth':d.statusCode>=400?'http':'reply';
          log.network(key);
          const wc=entry.ids.get(d.webContentsId);
          const run=log.runs.get(wc);
          if(run) {
            try { startupNetwork(run,wc,d,hook,key,Date.now()); }
            catch { run.invalid=true; }
          }
        });
      }
      entry.attached=wanted;
    }
  }
  function register(wc,owner) {
    if(owner.instance.service_id!=='messenger' || owner.permissionDeniedContents?.has(wc)) return;
    const ses=wc.session;
    if(!sessions.has(ses)) sessions.set(ses,{ids:new Map(),primary:new Map(),attached:false});
    const entry=sessions.get(ses), id=wc.id;
    entry.ids.set(id,wc);
    if(owner.view?.webContents===wc) {
      entry.primary.set(wc,owner);
      log.begin(wc,owner);
    }
    sync();
    wc.once('destroyed',()=>{
      entry.ids.delete(id);
      if(entry.primary.delete(wc)) log.end(wc);
      if(!entry.ids.size) {
        sync();
        sessions.delete(ses);
        sync();
        if(!sessions.size) log.flush();
      }
    });
  }
  function dispose() {
    for(const entry of sessions.values()) entry.ids.clear();
    sync();
    log.resetRuns();
    sessions.clear();
    sync();
    log.flush();
  }
  return {sync,register,dispose};
}
module.exports={observeMessenger,restoreActivity,bucketMs,counters};
