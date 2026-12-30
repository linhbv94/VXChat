'use strict';
// A private loopback origin survives both Electron processes.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const {Storage}=require('../src/main/storage');
async function parent() {
  const http=require('node:http');
  const server=http.createServer((req,res)=>{
    if(req.url==='/asset') {
      res.writeHead(200,{'Cache-Control':'public, max-age=86400','Content-Type':'application/octet-stream'});
      res.end(Buffer.alloc(2e6,23));
    } else res.end('<!doctype html>test');
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vx-storage-test-'));
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    for(const stage of ['clear','verify']) {
      const child=spawn(require('electron'),[__filename,dir,'http://127.0.0.1:'+server.address().port+'/',stage],
        {stdio:'inherit',timeout:30000});
      assert.equal(await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);}),0);
    }
  } finally {server.close();fs.rmSync(dir,{recursive:true,force:true});}
}
async function run() {
  const {app,session,WebContentsView}=require('electron');
  const [root,url,stage]=process.argv.slice(2);
  assert.ok(path.basename(root).startsWith('vx-storage-test-') && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(url));
  app.setPath('userData',root);app.setPath('sessionData',root);
  await app.whenReady();
  const partition='persist:service-test';
  const ses=session.fromPartition(partition);
  const view=new WebContentsView({webPreferences:{session:ses,sandbox:true}});
  const wc=view.webContents;
  await wc.loadURL(url);
  const store=new Storage({root,session,list:()=>[{partition,id:'test',open:true}]});
  if(stage==='clear') {
    await ses.cookies.set({url,name:'example',value:'preserved',httpOnly:true,expirationDate:Date.now()/1000+86400});
    await ses.cookies.set({url,name:'temporary',value:'live',httpOnly:true});
    await wc.executeJavaScript(`(async()=>{
      localStorage.test='ok';
      await new Promise((resolve,reject)=>{
        const r=indexedDB.open('example',1);
        r.onupgradeneeded=()=>r.result.createObjectStore('records').put('ok',1);
        r.onsuccess=()=>{r.result.close();resolve();};r.onerror=reject;
      });
      await (await caches.open('offline')).put('/offline',new Response('ok'));
      await (await fetch('/asset')).arrayBuffer();
    })()`);
    await ses.cookies.flushStore();ses.flushStorageData();
    await new Promise(resolve=>setTimeout(resolve,500));
    const result=await store.run({action:'storage_clear',id:'all'});
    console.log('Cache bytes freed',result.freed,'remaining',result.total,'failures',result.failed);
    assert.equal(result.failed,0);
    assert.ok(result.freed>1e6);
    assert.equal((await ses.cookies.get({url,name:'temporary'}))[0].value,'live');
  }
  assert.equal((await ses.cookies.get({url,name:'example'}))[0].value,'preserved');
  const values=await wc.executeJavaScript(`(async()=>{
    const record=await new Promise((resolve,reject)=>{
      const r=indexedDB.open('example');
      r.onsuccess=()=>{const q=r.result.transaction('records').objectStore('records').get(1);q.onsuccess=()=>resolve(q.result);};
      r.onerror=reject;
    });
    return [localStorage.test,record,await (await caches.match('/offline')).text()];
  })()`);
  assert.deepEqual(values,['ok','ok','ok']);
  console.log(stage,'PASS cookie, localStorage, IndexedDB, CacheStorage');
  wc.close();app.quit();
}
if(process.versions.electron) run().catch(e=>{console.error(e);require('electron').app.exit(1);});
else parent().catch(e=>{console.error(e);process.exitCode=1;});
