'use strict';
const assert=require('node:assert/strict');
const {app,session,WebContentsView,powerMonitor}=require('electron');
const {serviceSessions}=require('../src/main/service_sleep');
const http=require('node:http');
const {once}=require('node:events');
const {createHash}=require('node:crypto');
const root=process.env.VXCHAT_FIXTURE_DIR;
if(!root) throw Error('fixture profile required');
app.setPath('userData',root);app.setPath('sessionData',root);
app.whenReady().then(async()=>{
  let hits=0;
  const server=http.createServer((req,res)=>{
    hits++;
    res.setHeader('Content-Type','text/html');res.setHeader('Cache-Control','no-store');
    res.end('<textarea></textarea>');
  });
  server.on('upgrade',(req,socket)=>{
    hits++;
    const key=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.on('error',()=>{});
    socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+key+'\r\n\r\n');
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/';
  const manager=serviceSessions(session,powerMonitor);
  const views=[];
  let intentional=0;
  for(const id of ['service-messenger','service-google','service-slack','vxchat_shell']){
    const ses=manager.fromPartition('persist:'+id);
    ses.webRequest.onErrorOccurred(d=>{
      if(manager.wasCancelled(ses,d.id)) intentional++;
    });
    const v=new WebContentsView({webPreferences:{session:ses,sandbox:true}});
    views.push(v);
    await v.webContents.loadURL(url);
    await v.webContents.executeJavaScript("document.querySelector('textarea').value='draft';document.cookie='test=ok'");
  }
  async function verify(view,allowed){
    const values=await view.webContents.executeJavaScript(`(async()=>{
      const http=await fetch('/probe').then(r=>r.ok,()=>false);
      const ws=await new Promise(resolve=>{
        const s=new WebSocket(location.origin.replace('http:','ws:')+'/socket');
        s.onopen=()=>resolve(true);s.onerror=()=>resolve(false);
      });
      return [http,ws,document.cookie,document.querySelector('textarea').value];
    })()`);
    assert.deepEqual(values,[allowed,allowed,'test=ok','draft']);
  }
  for(const v of views) await verify(v,true);
  for(const wake of ['resume','unlock-screen']){
    powerMonitor.emit('suspend');
    const baseline=hits;
    for(const v of views.slice(0,3)) await verify(v,false);
    assert.equal(hits,baseline);
    await verify(views[3],true);
    powerMonitor.emit(wake);
    for(const v of views) await verify(v,true);
  }
  console.log('Matched sleep cancellations',intentional);
  assert.equal(intentional,12);
  manager.dispose();server.close();
  console.log(JSON.stringify({result:'PASS',profiles:3,cycles:2,blockedRequests:12,draft:true,cookie:true,shell:true}));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
