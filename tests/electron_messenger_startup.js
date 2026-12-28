'use strict';
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {app,session,WebContentsView}=require('electron');
const {probeStore,startupNetwork}=require('../src/main/messenger_startup');
const temp=process.env.VXCHAT_FIXTURE_DIR;
app.setPath('userData',temp);
app.setPath('sessionData',temp);
app.whenReady().then(async()=>{
  const ses=session.fromPartition('persist:local-test');
  const view=new WebContentsView({webPreferences:{session:ses,sandbox:true}});
  const wc=view.webContents;
  let received;
  const server=http.createServer((req,res)=>{
    if(req.url==='/') received={cookie:!!req.headers.cookie,ua:req.headers['user-agent']===wc.getUserAgent()};
    res.end('ok');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/';
  let run;
  for(const hook of ['onSendHeaders','onResponseStarted']) {
    ses.webRequest[hook]({urls:['http://127.0.0.1/*']},d=>{
      if(d.resourceType==='mainFrame') startupNetwork(run,wc,d,hook,hook==='onSendHeaders'?'sent':'reply',Date.now());
    });
  }
  for(const present of [false,true]) {
    if(present) await ses.cookies.set({url,name:'sample',value:'private-fixture',httpOnly:true});
    run={data:{time:Date.now(),seconds:[],ua:{}}};
    probeStore(run,ses,url);
    await wc.loadURL(url);
    assert.deepEqual(received,{cookie:present,ua:true});
    assert.equal(run.data.storePresent,present);
    assert.ok(run.data.hasCookie===null || (present && run.data.hasCookie===true));
    console.log('loopback', {present,observedHeader:run.data.hasCookie,store:run.data.storePresent});
    assert.equal(run.data.mainStatus,200);
    assert.deepEqual(run.data.ua.mainFrame,{session:true,view:true});
    assert.doesNotMatch(JSON.stringify(run.data),/private-fixture|127\.0/);
  }
  wc.close();server.close();
  console.log(JSON.stringify({result:'PASS',loopback:true,headersMatch:true}));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
