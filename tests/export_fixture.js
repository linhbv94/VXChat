'use strict';
const assert = require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {readChatGPT}=require('../src/adapters/chatgpt_export');
const {prepare,output}=require('../src/core/conversation_export');

async function exportFixture({shell,remote,electron,nextPage,temporary}) {
  const read=()=>remote.executeJavaScriptInIsolatedWorld(1025,[{code:require('../src/adapters/export_dom').readScript(readChatGPT)}]);
  await remote.executeJavaScript(`(()=>{
    const main=document.createElement('main'); document.body.append(main);
    for(let i=0;i<200;i++){
      const turn=document.createElement('article');turn.dataset.testid='conversation-turn-'+i;
      turn.style.minHeight='120px';
      const message=document.createElement('div');
      message.dataset.messageId='node'+i;
      message.dataset.messageAuthorRole=i%2?'assistant':'user';
      const block=document.createElement('div');
      block.className=i%2?'markdown':'whitespace-pre-wrap';
      block.textContent=i%2?'Reply '+i:'Câu hỏi '+i;
      if(i===1)block.innerHTML='<h2>Reply 1</h2><ol><li>Item</li></ol><table><tr><th>Head</th></tr><tr><td>A|B</td></tr></table><pre><code class="language-js">const a = 1;</code></pre><a href="https://example.org/">Reference</a><button>Never include</button>';
      message.append(block);turn.append(message);main.append(turn);
    }
    const area=document.querySelector('textarea');area.value='private draft';area.focus();scrollTo(0,document.body.scrollHeight);
  })()`);
  const state=()=>remote.executeJavaScript('[scrollY,document.activeElement.tagName,document.querySelector("textarea").value]');
  const before=await state();
  const full=prepare(await read());
  assert.equal(full.messages.length,200);
  assert.deepEqual(await state(),before);
  const expected=output(full,null,'md',false).text;
  for(const s of ['## Reply 1','1. Item','| Head |','const a = 1;','https://example.org/','Reply 199']) assert.ok(expected.includes(s),s);
  assert.doesNotMatch(expected,/private draft|Never include/);
  assert.ok(await shell.executeJavaScript('!document.querySelector("#export-btn").hidden'));
  const ready=nextPage();
  await shell.executeJavaScript('document.querySelector("#export-btn").click()');
  const view=await ready;
  const run=code=>view.executeJavaScript(code);
  for(let i=0;i<80 && !await run('document.querySelectorAll("article").length');i++) await new Promise(r=>setTimeout(r,25));
  assert.equal(await run('document.querySelectorAll("article").length'),100,await run('document.body.innerText.slice(0,250)'));
  assert.equal((await shell.executeJavaScript('window.vxchat.command({action:"export_read"})')).ok,false);
  const file=path.join(temporary,'fixture.md');
  const original=electron.dialog.showSaveDialog;
  electron.dialog.showSaveDialog=async()=>({filePath:file});
  try {
    const write=(indices,format)=>run('window.vxchat.command('+JSON.stringify({action:'export_write',indices,format})+')');
    assert.ok((await write(null,'md')).completed);
    assert.equal(fs.readFileSync(file,'utf8'),expected);
    await run('document.getElementById("select").click()');
    assert.ok(await run('document.getElementById("save").disabled'));
    await run('document.querySelectorAll(".row input")[1].click();document.querySelector(".row button").click();document.querySelectorAll(".part input")[1].click()');
    assert.ok(await run('document.querySelector(".row input").indeterminate'));
    assert.match(await run('document.getElementById("counts").innerText'),/User 1.*Assistant 2/);
    if(process.env.VXCHAT_QA_OUTPUT){
      const host=electron.BaseWindow.getAllWindows().find(w=>w.getTitle().includes('hội thoại'));
      host?.showInactive();
      await new Promise(r=>setTimeout(r,200));
      fs.writeFileSync(path.join(process.env.VXCHAT_QA_OUTPUT,'export.png'),(await view.capturePage()).toPNG());
    }
    electron.dialog.showSaveDialog=async()=>({filePath:file+'.txt'});
    const closed=once(view,'destroyed');
    await run('document.getElementById("format").value="txt";document.getElementById("save").click()');
    await closed;
    assert.equal(fs.readFileSync(file+'.txt','utf8'),output(full,[1,2,3],'txt',false).text);
  } finally {electron.dialog.showSaveDialog=original;}
  await remote.executeJavaScript('document.querySelectorAll("article").forEach((el,i)=>{if(i<180)el.remove()})');
  const tail=prepare(await read());
  assert.equal(tail.messages.length,20);
  assert.match(tail.messages[0].plain,/180/);
  await remote.executeJavaScript('document.querySelector("main").remove()');
  assert.equal((await read()).diagnostic.roles,0);
  await remote.executeJavaScript(`document.body.innerHTML='<div><div><h4 class="sr-only">You&nbsp;said:&#8203;</h4><div>First</div><button>Copy</button><h4 class="sr-only">ChatGPT said:</h4><div class="markdown"><p>Second</p></div><h4 class="sr-only">You said:</h4><div>Third</div><h4 class="sr-only">ChatGPT said:</h4><div>Fourth</div></div><form><textarea>Draft</textarea></form></div>';void 0`);
  const flattened=prepare(await read());
  assert.deepEqual(flattened.messages.map(m=>m.plain),['First','Second','Third','Fourth']);
  const history='<main>'+Array.from({length:200},(_,i)=>
    '<article aria-posinset="'+(i+1)+'" aria-setsize="200" data-message-id="m'+i+'" data-message-author-role="'+
    (i%2?'assistant':'user')+'"><div class="'+(i%2?'markdown':'whitespace-pre-wrap')+'">Turn '+i+'</div></article>').join('')+'</main>';
  remote.session.protocol.unhandle('https');
  await remote.session.protocol.handle('https',()=>new Response(history,{headers:{'content-type':'text/html'}}));
  await remote.loadURL('https://chatgpt.com/c/history-test');
  await remote.executeJavaScript('document.querySelectorAll("article").forEach((el,i)=>{if(i<180)el.remove()})');
  const opened=nextPage();
  await shell.executeJavaScript('document.querySelector("#export-btn").click()');
  const panel=await opened;
  const ui=code=>panel.executeJavaScript(code);
  const wait=async expr=>{
    for(let i=0;i<200;i++){
      if(await ui(expr)) return;
      await new Promise(r=>setTimeout(r,30));
    }
    assert.fail(await ui('document.body.innerText.slice(0,400)'));
  };
  await wait('!document.getElementById("full").disabled && document.querySelectorAll("article").length===10');
  const windows=()=>electron.BrowserWindow.getAllWindows().length;
  const baseline=windows();
  await ui('document.getElementById("full").click();document.getElementById("scanAction").click()');
  await new Promise(r=>setTimeout(r,160));
  assert.equal(windows(),baseline+1);
  await ui('document.getElementById("scanAction").click()');
  await wait('!document.getElementById("loaded").disabled');
  assert.equal(windows(),baseline);
  await ui('document.getElementById("scanAction").click()');
  await wait('document.querySelectorAll("article").length===100 && !document.getElementById("save").disabled');
  assert.match(await ui('document.getElementById("scanText").innerText'),/xác minh đủ|All turns verified/);
  assert.equal((await read()).messages.length,20);
  assert.equal(windows(),baseline);
  if(process.env.VXCHAT_QA_OUTPUT) {electron.BaseWindow.getAllWindows().find(w=>w.getTitle().includes("hội thoại"))?.showInactive(); await new Promise(r=>setTimeout(r,250)); fs.writeFileSync(path.join(process.env.VXCHAT_QA_OUTPUT,'history.png'),(await panel.capturePage()).toPNG());}
  const done=once(panel,'destroyed');
  await ui('void window.vxchat.command({action:"window_close"})');
  await done;
  console.log('History PASS cancel, retry, 20 to 200 and cleanup');
  console.log('Export fixture PASS 200 loaded, 20 mounted, selection and native window');
}
module.exports={exportFixture};
