'use strict';
const {restoreActivity,bucketMs,counters}=require('./messenger_activity');
const fs = require('node:fs');
const { readJSON, writeJSON } = require('../core/atomic_json');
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
    time:row.time, event:row.event, route:routes.includes(row.route) ? row.route : 'other',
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
      this.enabled = saved.enabled === true;
    } catch (e) { this.failed = e.code !== 'ENOENT'; }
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
      writeJSON(this.file, { version:this.version, electron:process.versions.electron, enabled:this.enabled, rows:this.rows, incident:this.incident, activity:this.activity, checkpointActivity:this.checkpointActivity });
      this.failed = false;
    } catch { this.failed = true; }
  }
  record(event, url, meta = {}) {
    if (!this.enabled) return;
    try {
      const row = clean({ ...meta, event, time:Date.now(), route:classify(url) });
      if (!row) return;
      if(row.route==='checkpoint' && ['loaded','spa'].includes(event))
        this.checkpointActivity=this.activity.slice(-60).map(r=>({...r}));
      this.rows.push(row);
      if (this.rows.length > 180) this.rows.shift();
      if (event === 'marked' || (row.route === 'checkpoint' && ['loaded','spa'].includes(event))) this.incident = this.rows.slice();
      this.save();
    } catch { this.failed = true; }
  }
  control(action) {
    if (action === 'clear') {
      clearTimeout(this.timer);this.timer=null;
      this.activity=[];this.checkpointActivity=[];
      if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
      this.rows = []; this.incident = []; this.enabled = false; this.failed = false;
    } else if (action === 'start' || action === 'stop') {
      const previous = this.enabled;
      this.enabled = action === 'start';
      if (this.enabled) this.record('start'); else this.save();
      if (this.failed) this.enabled = previous;
    } else if (action === 'mark' && this.enabled) this.record('marked');
    return { enabled:this.enabled, failed:!!this.failed, count:this.rows.length };
  }
}
module.exports = { MessengerLog, clean };
