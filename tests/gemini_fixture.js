'use strict';
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {readScript}=require('../src/adapters/export_dom');
const {readGemini}=require('../src/adapters/gemini_export');
const {prepare,output}=require('../src/core/conversation_export');
async function geminiFixture(shell,wc,nextPage) {
  const hidden=()=>shell.executeJavaScript('document.getElementById("export-btn").hidden');
  assert.ok(await hidden());
  const url='https://gemini.google.com/u/1/app/0123456789abcdef?pli=1';
  const page='<title>Example - Gemini</title><aside>private sidebar</aside><main>'+Array.from({length:100},(_,i)=>
    '<user-query><div class="query-text"><span class="cdk-visually-hidden">You said</span>Question '+i+'</div></user-query>'+
    '<model-response><model-thoughts>excluded thoughts</model-thoughts><message-content><div class="markdown"><p>Answer '+i+'</p><pre><code>sample</code></pre><button>Copy</button></div></message-content></model-response>').join('')+'</main><textarea>private draft</textarea>';
  wc.session.protocol.unhandle('https');
  await wc.session.protocol.handle('https',req=>new Response(req.url===url?page:'<p>Other page</p>',{headers:{'content-type':'text/html'}}));
  await wc.loadURL(url);
  const read=()=>wc.executeJavaScriptInIsolatedWorld(1025,[{code:readScript(readGemini)}]);
  const original=await read();
  assert.equal(original.messages.length,200);
  const text=output(prepare({...original,platform:'Gemini'}),null,'md',true).text;
  assert.doesNotMatch(text,/private|excluded|Copy|You said/);
  assert.match(text,/Question 0[\s\S]*Answer 99/);
  await wc.executeJavaScript('document.querySelectorAll("user-query,model-response").forEach((el,i)=>{if(i<196)el.remove()})');
  assert.equal(await hidden(),false);
  const ready=nextPage();
  await shell.executeJavaScript('document.getElementById("export-btn").click()');
  const panel=await ready;
  const ui=code=>panel.executeJavaScript(code);
  const wait=async expr=>{
    for(let i=0;i<150;i++){
      if(await ui(expr)) return;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.fail(await ui('document.body.innerText.slice(0,300)'));
  };
  await wait('document.querySelectorAll("article").length===2');
  assert.equal(await ui('document.getElementById("platform").innerText'),'Gemini');
  await ui('document.getElementById("select").click();document.querySelector(".row input").click()');
  assert.match(await ui('document.getElementById("counts").innerText'),/User 1.*Assistant 1/);
  await ui('document.getElementById("full").click();document.getElementById("scanAction").click()');
  await wait('document.querySelectorAll("article").length===100');
  assert.equal((await read()).messages.length,4);
  const done=once(panel,'destroyed');
  await wc.loadURL(url.replace('/u/1','/u/2'));
  await done;
  console.log('Gemini PASS saved route, selection, 4 to 200, account navigation');
}
module.exports={geminiFixture};
