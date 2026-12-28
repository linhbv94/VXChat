'use strict';
const {restoreActivity,bucketMs,counters}=require('./messenger_activity');
const {probeStore,cleanStartup,restoreStarts,sources}=require('./messenger_startup');
const fs = require('node:fs');
const { readJSON, writeJSON, MAX_BYTES } = require('../core/atomic_json');
const { messengerRoute } = require('../core/service_scope');

const events = ['start','open','request','redirect','popup','popup_closed','loaded','spa','confirmed','layout','failed','crash','closed','marked'];
const decisions = ['allow','block','deny','owned','external','failed','loop'];
const routes = ['auth','checkpoint','chat','call','outside','other'];
function classify(url) {
  if (!url) return 'other';
  const route = messengerRoute(url);
  if (route === 'auth' && /\/checkpoint(?:\.php)?(?:\/|$)/i.test(new URL(url).pathname)) return 'checkpoint';
  return route;
}
function clean(row) {
  if (!events.includes(row?.event) || !Number.isSafeInteger(row.time)) return null;
  return {
    time:row.time, event:row.event, ...(sources.includes(row.source)?{source:row.source}:{}), route:routes.includes(row.route) ? row.route : 'other',
    decision:decisions.includes(row.decision) ? row.decision : null,
    popup:row.popup === true, confirmed:row.confirmed === true, css:row.css === true,
    ua_match:row.popup === true && typeof row.ua_match === 'boolean' ? row.ua_match : null,
    session_match:row.popup === true && typeof row.session_match === 'boolean' ? row.session_match : null,
    call:row.event === 'popup_closed' && typeof row.call === 'boolean' ? row.call : null,
    code:Number.isInteger(row.code) && row.code < 0 && row.code >= -999 ? row.code : null
  };
}
class MessengerLog {
  constructor(file, version) {
    this.activity=[];
    this.checkpointActivity=[];
    this.runs=new Map();
    this.history=new WeakMap();
    this.normalStarts=[];
    this.checkpointStart=null;
    this.locked=new WeakSet();
    this.file = file;
    this.version = version;
    this.enabled = false;
    this.rows = [];
    this.incident = [];
    try {
      const saved = readJSON(file);
      const restore = rows => rows.slice(-180).map(clean).filter(Boolean);
      this.rows = restore(saved.rows);
      this.incident = restore(saved.incident);
      this.activity=restoreActivity(saved.activity);
      this.checkpointActivity=restoreActivity(saved.checkpointActivity);
      this.normalStarts=restoreStarts(saved.normalStarts);
      this.checkpointStart=cleanStartup(saved.checkpointStart);
      this.enabled = saved.enabled === true;
    } catch (e) { this.failed = e.code !== 'ENOENT'; }
  }
  begin(wc,owner,partial=false) {
    if(!this.enabled || this.runs.has(wc)) return;
    const time=Date.now();
    const previous=this.history.get(wc.session);
    const gap=previous?.closed==null?null:time-previous.closed;
    const data=cleanStartup({time,partial,complete:false,chatLoaded:false,
      persistent:wc.session.isPersistent?.(),sessionMatch:wc.session===owner.session,
      sessionReused:previous!=null,gap:gap===null?null:gap<60000?'under_minute':gap<3600000?'under_hour':'longer'});
    this.history.set(wc.session,{});
    const run={data,session:wc.session};
    this.runs.set(wc,run);
    if(!partial) probeStore(run,wc.session,'https://www.facebook.com/messages/t');
    run.timer=setTimeout(()=>{
      if(this.runs.get(wc)!==run || !this.enabled || data.firstCheckpoint!=null) return;
      data.complete=true;
      if(!partial && data.chatLoaded && !run.invalid) {
        this.normalStarts.push(cleanStartup(data));
        this.normalStarts=this.normalStarts.slice(-10);
      }
      this.save();
    },30000);
    run.timer.unref();
  }
  end(wc) {
    const run=this.runs.get(wc);
    if(!run) return;
    run.ended=true;
    clearTimeout(run.timer);
    this.history.set(run.session,{closed:Date.now()});

    this.runs.delete(wc);

  }
  resetRuns() {
    for(const wc of this.runs.keys()) this.end(wc);
    this.history=new WeakMap();
    this.locked=new WeakSet();
    this.snapshotOwner=null;
  }
  activityEvent(event,online) {
    if(!this.enabled || !['suspend','resume'].includes(event)) return;
    this.activity.push({time:Date.now(),event,online:typeof online==='boolean'?online:null});
    this.activity=this.activity.slice(-180);
    this.save();
  }
  network(key) {
    if(!this.enabled || !counters.includes(key)) return;
    const now=Date.now();
    let row=this.activity.at(-1);
    if(row?.event!=='network' || now<row.last || now-row.time>=bucketMs || now-row.last>60000) {
      row={time:now,last:now,event:'network'};
      this.activity.push(row);
      if(this.activity.length>180) this.activity.shift();
    }
    row.last=now;
    row[key]=Math.min(999999,(row[key]||0)+1);
    const field={sent:'firstSent',reply:'firstReply',ws:'firstWs',auth:'firstAuth'}[key];
    if(field) row[field]??=now;
    if(!['sent','reply','ws'].includes(key)) row.firstError??=now;
    if(!this.timer) {
      this.timer=setTimeout(()=>this.save(),30000);
      this.timer.unref();
    }
  }
  flush() { if(this.timer) this.save(); }
  save() {
    clearTimeout(this.timer);
    this.timer=null;
    try {
      const payload={normalStarts:this.normalStarts,checkpointStart:this.checkpointStart,
        activeStarts:[...this.runs.values()].slice(-10).map(r=>cleanStartup(r.data)),version:this.version, electron:process.versions.electron, enabled:this.enabled, rows:this.rows, incident:this.incident, activity:this.activity, checkpointActivity:this.checkpointActivity };
      // Drop oldest comparison samples before touching incident evidence.
      let size=Buffer.byteLength(JSON.stringify(payload,null,2));
      for(const field of ['normalStarts','activeStarts','activity','rows']) {
        while(payload[field].length && size>=MAX_BYTES) {
          payload[field]=payload[field].slice(Math.ceil(payload[field].length/5));
          size=Buffer.byteLength(JSON.stringify(payload,null,2));
        }
      }
      writeJSON(this.file,payload);
      this.failed = false;
    } catch { this.failed = true; }
  }
  record(event, url, meta = {}) {
    if (!this.enabled) return;
    try {
      const row = clean({ ...meta, event, time:Date.now(), route:classify(url) });
      if (!row) return;
      const run=this.runs.get(meta.primary);
      const key=run?.session??this;
      const committed=['loaded','spa'].includes(event);
      if(!row.popup && committed && row.route==='chat') {
        if(!this.locked.has(key) || (this.snapshotOwner===key && this.checkpointStart?.checkpointLoaded) || event==='loaded') this.locked.delete(key);
        if(run && !run.data.complete && run.data.firstCheckpoint==null && row.time-run.data.time<30000) {run.data.firstChat??=row.time;run.data.chatLoaded=true;}
      }
      if(run && !row.popup && (['failed','crash'].includes(event)||row.route==='auth')) run.invalid=true;
      const checkpoint=row.route==='checkpoint' && (committed || (['request','redirect'].includes(event) && row.decision==='allow'));
      const first=checkpoint && !this.locked.has(key);
      if(first) {
        this.locked.add(key);
        this.checkpointActivity=this.activity.slice(-60).map(r=>({...r}));
        const data=run?.data.firstCheckpoint==null?run?.data:null;
        if(run) {clearTimeout(run.timer);run.invalid=true;}
        this.checkpointStart=cleanStartup({...data,time:data?.time??row.time,partial:data?.partial??true,
          firstCheckpoint:row.time,source:row.source,popup:row.popup});
        if(data) data.firstCheckpoint=row.time;
        this.snapshotOwner=key;
      }
      if(checkpoint && committed && this.snapshotOwner===key && this.checkpointStart)
        this.checkpointStart.checkpointLoaded??=row.time;
      this.rows.push(row);
      if (this.rows.length > 180) this.rows.shift();
      if (event === 'marked' || first) this.incident = this.rows.slice();
      this.save();
    } catch { this.failed = true; }
  }
  control(action) {
    if (action === 'clear') {
      clearTimeout(this.timer);this.timer=null;
      this.resetRuns();this.normalStarts=[];this.checkpointStart=null;
      this.activity=[];this.checkpointActivity=[];
      if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
      this.rows = []; this.incident = []; this.enabled = false; this.failed = false;
    } else if (action === 'start' || action === 'stop') {
      const previous = this.enabled;
      this.enabled = action === 'start';
      if (this.enabled) this.record('start'); else this.save();
      if (this.failed) this.enabled = previous;
      if(!this.enabled) this.resetRuns();
    } else if (action === 'mark' && this.enabled) this.record('marked');
    return { enabled:this.enabled, failed:!!this.failed, count:this.rows.length };
  }
}
module.exports = { MessengerLog, clean };
