'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Storage,services,measure}=require('../src/main/storage');
const {validCommand}=require('../src/main/ipc');
function setup(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vx-storage-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rows=['a','b','c'].map((id,i)=>({id,partition:'persist:service-'+id,open:i===0}));
  const sizes=[300,200,100].map(n=>n*1e6),calls=[];
  let now=100;
  const index=p=>rows.findIndex(e=>e.partition===p);
  const opts={root,now:()=>now,list:()=>rows,size:async(_,p)=>sizes[index(p)],
    session:{fromPartition:p=>({clearCache:async()=>{calls.push(p);sizes[index(p)]=0;},clearCodeCaches:async()=>calls.push('code')})}};
  return {storage:new Storage(opts),root,rows,calls,opts,week:()=>{now+=7*86400000;}};
}
test('Settings storage validates policy, groups shared Google sessions and rejects paths',()=>{
  assert.equal(validCommand({action:'storage_save',limit:500,days:7}),true);
  assert.equal(validCommand({action:'storage_save',limit:1,days:7}),false);
  assert.equal(validCommand({action:'storage_clear',id:'../Cookies'}),false);
  assert.equal(validCommand({action:'storage_clear',id:'all',path:'/'}),false);
  const instances=['gmail','meet','gemini'].map(id=>({id,partition:'persist:service-google'}));
  const result=services({instances,tabs:[{instance_id:'meet'}]},[]);
  assert.equal(result.length,1);assert.equal(result[0].open,true);
});
test('soft threshold clears largest inactive first, skips open tabs',async t=>{
  const {storage,calls,rows}=setup(t);
  await storage.run({action:'auto'});assert.deepEqual(calls,[]);
  const result=await storage.run({action:'storage_save',limit:500,days:0});
  assert.equal(result.total,400e6);assert.equal(result.freed,200e6);
  assert.deepEqual(calls,['persist:service-b','code']);
  await storage.run({action:'storage_save',limit:250,days:0});
  assert.equal(calls.length,4);
  rows[0].open=false;await storage.run({action:'auto'});
  assert.equal(calls.length,6);
});
test('scheduled per partition, persisted over restart, reset does not clear',async t=>{
  const {storage,opts,week,calls,rows}=setup(t);
  await storage.run({action:'storage_save',limit:0,days:7});
  assert.deepEqual(calls,[]);week();
  const reopened=new Storage(opts);
  await reopened.run({action:'auto'});
  assert.equal(calls.length,4);
  rows[0].open=false;
  await reopened.run({action:'auto'});
  assert.equal(calls.length,6);
  await reopened.run({action:'storage_reset'});
  const reset=new Storage(opts).policy;
  assert.equal(reset.days,14);
  assert.equal(reset.limit,2000);
  assert.equal(reset.since,opts.now());
  assert.equal(calls.length,6);
});
test('manual scope and failures, only HTTP and code cache APIs',async t=>{
  const {storage,calls}=setup(t);
  const res=await storage.run({action:'storage_clear',id:'a'});
  assert.equal(res.total,300e6);assert.deepEqual(calls,['persist:service-a','code']);
  storage.session.fromPartition=()=>({clearCache:async()=>{throw Error();},clearCodeCaches:async()=>{}});
  assert.equal((await storage.run({action:'storage_clear',id:'all'})).failed,2);
});
test('measurement ignores login databases and rejects symlink cache',async t=>{
  const {root}=setup(t);
  const dir=path.join(root,'Partitions/service-test');
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'Cookies'),'private');
  assert.equal(await measure(root,'persist:service-test'),0);
  fs.symlinkSync(root,path.join(dir,'Cache'));
  await assert.rejects(measure(root,'persist:service-test'));
});
test('old profiles appear once, never include app shell, and cannot be supplied by renderer',async t=>{
  const {root,storage}=setup(t);
  for(const name of ['service-google-profile_0123456789','vxchat_shell','service-unknown'])
    fs.mkdirSync(path.join(root,'Partitions',name),{recursive:true});
  const rows=await storage.inventory();
  assert.equal(rows.length,4);
  assert.equal(rows.at(-1).legacy,true);
  assert.equal(rows.at(-1).label,'Google');
});

test('first use persists 2 GB / 14 days, honors elapsed weeks and explicit opt-out',async t=>{
  const {storage,opts,week,calls}=setup(t);
  assert.deepEqual(storage.policy,{limit:2000,days:14,since:100,last:{}});
  week();
  const next=new Storage(opts);
  await next.run({action:'auto'});
  assert.deepEqual(calls,[]);
  week();
  await new Storage(opts).run({action:'auto'});
  assert.equal(calls.length,4);
  await next.run({action:'storage_save',limit:0,days:0});
  const off=new Storage(opts);
  assert.equal(off.policy.limit,0);
  assert.equal(off.policy.days,0);
});
test('default threshold applies before the first scheduled date',async t=>{
  const {storage,calls}=setup(t);
  storage.size=async(_,p)=>calls.includes(p)?0:900000000;
  const status=await storage.run({action:'auto'});
  assert.equal(status.total,1800000000);
  assert.deepEqual(calls,['persist:service-b','code']);
});
