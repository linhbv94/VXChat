'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MessengerLog } = require('../src/main/messenger_log');
const { validCommand } = require('../src/main/ipc');

test('Messenger log requires opt-in, keeps a bounded sanitized incident across reopen and clears', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vxchat_log_'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'log.json');
  const log = new MessengerLog(file, '1.3.2');
  log.record('open');
  assert.equal(fs.existsSync(file), false);
  log.control('start');
  log.record('loaded', 'https://www.facebook.com/checkpoint/secret?token=abc', {decision:'secret', cookie:'secret'});
  log.record('secret');
  for (let i=0;i<185;i++) log.record('spa','https://www.facebook.com/messages/t/secret');
  log.control('stop');
  const reopened = new MessengerLog(file, '1.3.2');
  assert.equal(reopened.enabled, false);
  assert.equal(reopened.rows.length, 180);
  assert.equal(reopened.incident.at(-1).route, 'checkpoint');
  assert.doesNotMatch(fs.readFileSync(file,'utf8'), /secret|facebook|token|cookie/);
  reopened.control('start');
  reopened.control('mark');
  assert.equal(reopened.incident.at(-1).event, 'marked');
  reopened.control('clear');
  reopened.record('closed');
  assert.equal(fs.existsSync(file), false);
  assert.equal(validCommand({action:'messenger_log',operation:'read'}), false);
  assert.equal(validCommand({action:'messenger_log',operation:'reveal',path:'/tmp'}), false);
});

test('popup diagnostics preserve mismatches, reject raw strings and leave old rows unknown', () => {
  const { clean } = require('../src/main/messenger_log');
  const row = {event:'loaded', time:1, popup:true};
  assert.equal(clean(row).ua_match, null);
  assert.equal(clean(row).session_match, null);
  assert.equal(clean({...row,ua_match:false}).ua_match,false);
  assert.equal(clean({...row,session_match:false}).session_match,false);
  assert.doesNotMatch(JSON.stringify(clean({...row,ua_match:'secret',session_match:'secret',call:'secret'})), /secret/);
});

test('Messenger activity is opt-in, scoped to registered contents, frozen at checkpoint and removable',t=>{
  const {EventEmitter}=require('node:events');
  const {observeMessenger}=require('../src/main/messenger_activity');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vxchat_activity_'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'log.json');
  const log=new MessengerLog(file,'1.4.0');
  const powerMonitor=new EventEmitter();
  const observer=observeMessenger(log,{powerMonitor,net:{isOnline:()=>true}});
  const hooks={},webRequest={};
  for(const name of ['onSendHeaders','onResponseStarted','onErrorOccurred'])
    webRequest[name]=(filter,fn)=>{hooks[name]=fn;};
  const wc=Object.assign(new EventEmitter(),{session:{webRequest},id:4});
  observer.register(wc,{instance:{service_id:'gmail'}});
  log.control('start');observer.sync();
  assert.equal(Object.keys(hooks).length,0);
  log.control('stop');observer.register(wc,{instance:{service_id:'messenger'}});
  assert.equal(powerMonitor.listenerCount('resume'),0);
  log.control('start');observer.sync();
  powerMonitor.emit('suspend');
  const request={webContentsId:4,resourceType:'xhr',url:'https://facebook.com/secret',requestHeaders:{cookie:'secret'}};
  hooks.onSendHeaders({...request,webContentsId:7});
  hooks.onSendHeaders({...request,resourceType:'image'});
  hooks.onSendHeaders(request);
  hooks.onResponseStarted({...request,statusCode:403});
  hooks.onErrorOccurred({...request,error:'net::ERR_CONNECTION_RESET'});
  hooks.onErrorOccurred({...request,error:'secret'});
  hooks.onSendHeaders({...request,resourceType:'webSocket'});
  log.record('loaded','https://www.facebook.com/checkpoint/');
  hooks.onSendHeaders(request);
  powerMonitor.emit('resume');
  log.control('mark');
  const saved=new MessengerLog(file,'1.4.0');
  assert.equal(saved.activity[1].sent,2);
  assert.equal(saved.activity[2].online,true);
  const frozen=saved.checkpointActivity.at(-1);
  assert.ok(frozen.firstSent<=frozen.firstAuth && frozen.firstAuth<=frozen.firstWs);
  for(const key of ['sent','auth','reset','other','ws']) assert.equal(frozen[key],1);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/cookie|secret|facebook|webContentsId/);
  log.control('stop');observer.sync();
  assert.equal(hooks.onSendHeaders,undefined);
  assert.equal(powerMonitor.listenerCount('resume'),0);
  log.control('start');observer.sync();hooks.onSendHeaders(request);
  log.control('clear');observer.sync();wc.emit('destroyed');observer.dispose();
  assert.ok(!fs.existsSync(file));
});
test('activity stays within atomic JSON limits with both snapshots full',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vxchat_activity_'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const log=new MessengerLog(path.join(dir,'log.json'),'1.4.0');
  log.control('start');
  log.rows=Array(180).fill({...log.rows[0],event:'popup_closed',route:'checkpoint',decision:'external',code:-999});
  const {counters}=require('../src/main/messenger_activity');
  log.activity=Array(180).fill({event:'network',time:Date.now(),last:Date.now(),firstError:Date.now(),firstSent:Date.now(),firstReply:Date.now(),firstAuth:Date.now(),firstWs:Date.now(),...Object.fromEntries(counters.map(k=>[k,999999]))});
  log.record('loaded','https://www.facebook.com/checkpoint/');
  assert.equal(log.failed,false);
});

test('startup diagnostics isolate profiles, freeze before redirects, and discard all sensitive values',t=>{
  const {EventEmitter}=require('node:events');
  const {observeMessenger}=require('../src/main/messenger_activity');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vxchat_start_'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'log.json');
  const log=new MessengerLog(file,'1.4.2');
  const observer=observeMessenger(log,{powerMonitor:new EventEmitter()});
  t.after(()=>observer.dispose());
  log.control('start');
  function open(id) {
    const hooks={},webRequest={};
    for(const hook of ['onSendHeaders','onResponseStarted','onErrorOccurred'])
      webRequest[hook]=(filter,fn)=>{hooks[hook]=fn;};
    const session={isPersistent:()=>true,getUserAgent:()=>'secret',webRequest,cookies:new EventEmitter()};
    const wc=Object.assign(new EventEmitter(),{session,id,getUserAgent:()=>'secret'});
    observer.register(wc,{instance:{service_id:'messenger'},view:{webContents:wc},session});
    return {wc,hooks};
  }
  const {wc,hooks}=open(10),other=open(11);
  const req={id:111,webContentsId:10,resourceType:'mainFrame',requestHeaders:{Cookie:'secret','User-Agent':'secret'}};
  hooks.onSendHeaders(req);
  hooks.onResponseStarted({...req,id:112,statusCode:403});
  assert.equal(log.runs.get(wc).data.mainStatus,null);
  hooks.onResponseStarted({...req,statusCode:200});
  hooks.onSendHeaders({...req,resourceType:'xhr',requestHeaders:{'user-agent':'secret2'}});
  for(const domain of ['.facebook.com','notfacebook.com'])
    wc.session.cookies.emit('changed',{}, {domain,name:'secret',value:'secret'},'overwrite',true);
  assert.deepEqual(log.runs.get(other.wc).data.seconds,[]);
  const cp='https://www.facebook.com/checkpoint/secret';
  log.record('request',cp,{primary:wc,decision:'allow',source:'will_navigate'});
  hooks.onErrorOccurred({...req,error:'net::ERR_ABORTED'});
  log.record('redirect',cp,{primary:wc,decision:'allow',source:'server_redirect'});
  log.record('loaded',cp,{primary:wc});
  log.record('spa',cp,{primary:wc});
  log.control('mark');
  const saved=new MessengerLog(file,'1.4.2');
  const s=saved.checkpointStart;
  assert.equal(s.source,'will_navigate');
  assert.ok(s.checkpointLoaded>=s.firstCheckpoint);
  assert.equal(s.hasCookie,true);
  assert.equal(s.mainStatus,200);
  assert.deepEqual(s.ua.mainFrame,{view:true,session:true});
  assert.deepEqual(s.ua.xhr,{view:false,session:false});
  assert.deepEqual(s.changes,{overwrite:1});
  assert.equal(saved.checkpointActivity.at(-1).aborted,undefined);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/secret|facebook|user-agent|webContentsId/i);
  log.control('stop');observer.sync();
  assert.equal(wc.session.cookies.listenerCount('changed'),0);
  assert.equal(log.runs.size,0);
  log.control('start');observer.sync();
  assert.equal(log.runs.get(wc).data.partial,true);
  log.control('clear');observer.sync();
  assert.equal(log.checkpointStart,null);
  assert.equal(wc.session.cookies.listenerCount('changed'),0);
});

test('only completed chat starts enter the ten-sample comparison window',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:10000});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vxchat_starts_'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const log=new MessengerLog(path.join(dir,'log.json'),'1.4.2');
  const session={isPersistent:()=>true};
  log.control('start');
  for(let i=0;i<13;i++) {
    const wc={session};
    log.begin(wc,{session});
    log.record('loaded','https://www.facebook.com/messages/',{primary:wc});
    if(i===12) log.record('redirect','https://www.facebook.com/checkpoint/',{primary:wc,source:'server_redirect',decision:'allow'});
    t.mock.timers.tick(30000);
    log.end(wc);
  }
  assert.equal(log.normalStarts.length,10);
  assert.equal(log.normalStarts[0].time,70000);
  assert.equal(log.normalStarts.at(-1).sessionReused,true);
  assert.equal(log.normalStarts.at(-1).gap,'under_minute');
  assert.equal(log.checkpointStart.source,'server_redirect');
  assert.equal(log.checkpointStart.firstCheckpoint,370000);
});
