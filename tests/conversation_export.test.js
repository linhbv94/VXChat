'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {validCommand}=require('../src/main/ipc');
const {prepare,output}=require('../src/core/conversation_export');
const {supported,createExport}=require('../src/main/conversation_export');
const messages=['same','one','same','two'].map((s,index)=>({role:index%2?'assistant':'user',blocks:[s],flags:[]}));
const data={title:'Private title',messages};
test('export selection uses stable order, excludes unselected content and matches clipboard',()=>{
  const snapshot=prepare(data);
  assert.deepEqual(snapshot.groups,[[0,1],[2,3]]);
  const md=output(snapshot,[3,1],'md',true);
  assert.equal(md.text,output(snapshot,[1,3],'copy',true).text);
  assert.match(md.text,/one[\s\S]*two/);
  assert.doesNotMatch(md.text,/Private|same/);
  assert.doesNotMatch(md.filename,/Private/i);
  assert.throws(()=>output(snapshot,[],'txt',true));
  assert.throws(()=>output(snapshot,[4],'txt',true));
  assert.equal(output(prepare({...data,streaming:true}),null,'md',true).warnings.length,1);
});
test('source and IPC reject unsafe routes, arbitrary paths, invalid scopes',()=>{
  for (const url of ['http://chatgpt.com/','https://chatgpt.com.evil.test/c/a','https://chatgpt.com/auth/login','https://chatgpt.com:444/c/b','https://gemini.google.com/app']) assert.equal(supported(url),false);
  assert.ok(supported('https://chatgpt.com/g/g-test/c/abc'));
  const cmd={action:'export_write',format:'md',indices:[0]};
  for(const payload of [{path:'/tmp/file'},{indices:[1,1]},{indices:[-1]},{indices:[]},{format:'html'}])assert.equal(validCommand({...cmd,...payload}),false);
});
test('changed snapshot, cancellation and tab switch cannot write or replace clipboard',async()=>{
  const wc=Object.assign(new EventEmitter(),{mainFrame:{},isLoadingMainFrame:()=>false,isDestroyed:()=>false,getURL:()=> 'https://chatgpt.com/c/1',executeJavaScriptInIsolatedWorld:async()=>data});
  const engine={state:{active_tab_id:'a'},owners:new Map([['a',{instance:{service_id:'chatgpt'},live:()=>true,view:{webContents:wc}}]])};
  const electron={dialog:{showSaveDialog:async()=>({canceled:true})}};
  const job=createExport(engine,'a',electron,()=> 'en');
  const cmd={action:'export_write',format:'md',indices:null};
  assert.ok((await job.run({action:'export_read'})).preview);
  assert.ok((await job.run(cmd)).cancelled);
  wc.executeJavaScriptInIsolatedWorld=async()=>({...data,messages:messages.slice(1)});
  assert.equal((await job.run({...cmd,format:'copy'})).problem,'changed');
  wc.executeJavaScriptInIsolatedWorld=async()=>data;
  electron.dialog.showSaveDialog=async()=>{engine.state.active_tab_id='b';return {filePath:'disabled.md'};};
  assert.equal((await job.run(cmd)).problem,'changed');
  job.dispose();
  assert.equal(wc.listenerCount('did-start-navigation'),0);
});

test('copy writes only the selected reply and never copies the question or page title',async()=>{
  const wc=Object.assign(new EventEmitter(),{mainFrame:{},isLoadingMainFrame:()=>false,isDestroyed:()=>false,getURL:()=> 'https://chatgpt.com/c/1',executeJavaScriptInIsolatedWorld:async()=>data});
  const engine={state:{active_tab_id:'a'},owners:new Map([['a',{instance:{service_id:'chatgpt'},live:()=>true,view:{webContents:wc}}]])};
  let clipboard='';
  const api={
    async writeText(s) { await new Promise(resolve=>setImmediate(resolve)); clipboard=s; },
    async readText() { return clipboard; }
  };
  const job=createExport(engine,'a',{clipboard:api},()=> 'en');
  await job.run({action:'export_read'});
  assert.ok((await job.run({action:'export_write',format:'copy',indices:[1]})).completed);
  assert.match(clipboard,/## Assistant\n\none/);
  assert.doesNotMatch(clipboard,/Private|same|two/);
  const cmd={action:'export_write',format:'copy',indices:null};
  assert.ok((await job.run(cmd)).completed);
  assert.equal(clipboard,output(prepare(data),null,'md',true).text);
  api.readText=async()=> 'replaced';
  assert.equal((await job.run(cmd)).problem,'clipboard');
  api.writeText=async()=>{throw Error('denied');};
  assert.equal((await job.run(cmd)).problem,'clipboard');
  job.dispose();
});
test('clean scan is nonblocking, partial export preserves its specific reason',()=>{
  const snapshot=prepare(data);
  snapshot.messages[0].flags=['format','attachment'];
  for(const format of ['copy','md','txt']){
    const clean=output({...snapshot,reason:'scanned'},null,format,false);
    assert.deepEqual(clean.warnings,[]);
    assert.match(clean.text,/Đã quét từ đầu đến cuối/);
    assert.match(clean.text,/Không kèm tệp/);
    const limited=output({...snapshot,reason:'limit'},null,format,false);
    assert.match(limited.warnings[0],/giới hạn quét/);
    assert.ok(limited.text.includes(limited.warnings[0]));
  }
});
