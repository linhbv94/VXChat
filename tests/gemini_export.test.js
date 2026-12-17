'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {geminiChat}=require('../src/adapters/gemini_export');
const {savedChat}=require('../src/main/history_scan');
const {prepare,output}=require('../src/core/conversation_export');
test('Gemini requires an actual thread and keeps account routing',()=>{
  const base='https://gemini.google.com';
  for(const url of [base+'/app',base+'/u/1/app',base+'/app/settings',base+'/share/abcdef123456','https://meet.google.com/app/abcdef1234','https://gemini.google.com.evil.org/app/abcdef1234','https://accounts.google.com/app/abcdef1234'])
    assert.equal(geminiChat(url),false);
  const thread=base+'/app/abcdef123456';
  for(const query of ['?pli=1','?authuser=2&pli=1']) assert.ok(savedChat(thread+query,true));
  for(const query of ['?pli=1&pli=1','?pli=x','?pli=1&next=x','?pli=1#fragment']) assert.ok(!savedChat(thread+query,true));
  assert.ok(savedChat(base+'/u/1/app/0123456789abcdef',true));
  assert.ok(savedChat(base+'/app/abcdef123456?authuser=1',true));
  assert.ok(!savedChat(base+'/app/abcdef123456?authuser=1&authuser=2',true));
});
test('Gemini output carries the correct platform in every mode',()=>{
  const snapshot=prepare({platform:'Gemini',title:'A test - Gemini',messages:[{role:'user',blocks:['hello'],flags:[]}]});
  for(const fmt of ['md','txt','copy']){
    const result=output(snapshot,null,fmt,true);
    assert.match(result.filename,/^a_test_gemini_/);
    assert.match(result.text,/Gemini · /);
    assert.doesNotMatch(result.text,/ChatGPT/);
  }
});
