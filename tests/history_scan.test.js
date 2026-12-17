'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {collector,proof}=require('../src/core/history_scan');
const {savedChat,scanHistory}=require('../src/main/history_scan');
const rows=Array.from({length:8},(_,i)=>({id:'m'+i,position:i+1,total:8,role:i%2?'assistant':'user',blocks:[i%2?String(i):'repeat']}));
const page=(messages=rows)=>({messages});
test('full history needs complete continuous unique turns and settled data',()=>{
  assert.ok(proof(page()));
  for(const messages of [rows.slice(1),rows.slice(0,-1),rows.filter(r=>r.position!==4),rows.with(1,rows[0]),rows.with(1,{...rows[1],id:'m0'})])
    assert.ok(!proof(page(messages)));
  for(const key of ['loading','streaming','gaps']) assert.ok(!proof({...page(),[key]:true}));
});
test('overlapping windows preserve repeated prompts and reject gaps or edits',()=>{
  const scan=collector(page(rows.slice(-2)));
  scan.append(page(rows.slice(0,4)));
  assert.throws(()=>scan.append(page(rows.slice(5))),/gap/);
  assert.throws(()=>scan.append(page([{...rows[3],blocks:['edited']}])),/changed/);
  scan.append(page(rows.slice(3)));
  assert.equal(scan.finish().reason,'verified');
  assert.deepEqual(scan.finish().page.messages,rows);
});
test('without IDs only a unique anchored single read is usable, never verified',()=>{
  const all=rows.map(r=>({...r,id:null}));
  const scan=collector(page(all.slice(-2)));
  scan.append(page(all));
  assert.equal(scan.finish().reason,'unknown');
  assert.equal(scan.finish().page.messages.length,8);
  const repeated=collector(page(all.slice(-2)));
  repeated.append(page([...all,...all]));
  assert.equal(repeated.finish().reason,'identity');
  assert.equal(repeated.finish().page.messages.length,2);
});
test('temporary or ambiguous URLs never trigger a network read',async()=>{
  for(const url of ['https://chatgpt.com/','https://chatgpt.com/c/a?temporary=true','https://example.org/c/test']){
    assert.ok(!savedChat(url));
    assert.equal((await scanHistory({source:page(rows.slice(2)),url})).reason,'temporary');
  }
});
test('virtual headings survive moving windows and a temporarily empty reply',()=>{
  const list=rows.map((r,i)=>({...r,id:null,marker:i+1}));
  const scan=collector(page(list.slice(-4)));
  scan.append(page(list.slice(0,4).with(3,{...list[3],blocks:[]})));
  scan.append(page(list.slice(2,6)));
  scan.append(page(list.slice(-4)));
  assert.equal(scan.count(),8);
  assert.deepEqual(scan.finish().page.messages,list);
  assert.equal(scan.finish().reason,'unknown');
});
test('only a clean traversal earns scanned status without provider totals',()=>{
  const {traversed}=require('../src/core/history_scan');
  const list=rows.map(({role,blocks})=>({role,blocks}));
  const result={page:page(list),reason:'unknown'};
  assert.equal(traversed(result).reason,'scanned');
  for(const invalid of [rows.slice(2),rows.slice(0,-1),list.slice(1),list.filter((_,i)=>i!==2)])
    assert.equal(traversed({...result,page:page(invalid)}).reason,'gap');
  assert.equal(traversed({...result,reason:'identity'}).reason,'identity');
});
