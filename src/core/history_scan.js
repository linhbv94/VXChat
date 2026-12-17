'use strict';
const {createHash}=require('node:crypto');

function proof(page) {
  const rows=page?.messages;
  if (!rows?.length || page.streaming || page.gaps || page.loading) return false;
  const total=rows[0].total;
  return total===rows.length && rows.every((row,i)=>row.position===i+1 && row.total===total &&
    ['user','assistant'].includes(row.role)) &&
    new Set(rows.map(r=>r.id).filter(Boolean)).size===total;
}

function signature(row) {
  return createHash('sha256').update(JSON.stringify([row.role,row.blocks])).digest('hex');
}

// Virtualized pages may reuse the list container and unload individual replies.
// Track the heading objects in the disposable isolated world, never in the DOM.
function virtualCollector(source) {
  const {prepare}=require('./conversation_export');
  const rows=[], positions=new Map();
  let bytes=0, ambiguous=false;
  function text(row) {
    try {return prepare({title:'',messages:[row]}).messages[0].plain.replace(/\s+/g,' ').trim();}
    catch {return '';}
  }
  function append(page) {
    if(page.streaming) throw Error('streaming');
    const incoming=page.messages;
    if(!incoming?.length || page.loading) return false;
    const matches=new Set();
    incoming.forEach((row,i)=>{
      if(row.marker && positions.has(row.marker)) matches.add(positions.get(row.marker)-i);
    });
    if(matches.size>1) throw Error('gap');
    let offset=matches.values().next().value;
    if(!rows.length) offset=0;
    if(offset===undefined) {
      const options=[];
      for(let n=2;n<=Math.min(rows.length,incoming.length);n++){
        const suffix=rows.slice(-n);
        if(suffix.every((row,i)=>row.role===incoming[i].role && text(row) && text(row)===text(incoming[i])) &&
          new Set(suffix.map(text)).size>=2) options.push(rows.length-n);
      }
      if(options.length!==1) throw Error('gap');
      offset=options[0];
    }
    if(offset<0) throw Error('gap');
    for(const [i,row] of incoming.entries()){
      const idx=offset+i, prev=rows[idx];
      if(prev && (prev.role!==row.role || (row.role==='user' && text(prev) && text(row) && text(prev)!==text(row)))) throw Error('changed');
      if(row.marker) positions.set(row.marker,idx);
      if(prev && text(prev).length>=text(row).length) continue;
      bytes+=Buffer.byteLength(JSON.stringify(row))-(prev?Buffer.byteLength(JSON.stringify(prev)):0);
      if(bytes>12000000 || idx>=4000) throw Error('limit');
      rows[idx]=row;
    }
    ambiguous ||= !!page.gaps;
    return true;
  }
  function finish(){
    const anchor=source.messages;
    const starts=[];
    for(let i=0;i<=rows.length-anchor.length;i++){
      let exact=0;
      if(anchor.every((r,j)=>{
        const other=rows[i+j];
        if(r.role!==other.role) return false;
        const a=text(r), b=text(other);
        if(a && a===b) {exact++;return true;}
        return r.role==='assistant' && (!a || !b || (a.length>=48 && b.startsWith(a.slice(0,48))));
      }) && exact>=2) starts.push(i);
    }
    if(ambiguous || source.gaps || starts.length!==1 || starts[0]+anchor.length!==rows.length)
      return {page:source,reason:'identity'};
    if(rows.some(r=>!text(r))) return {page:source,reason:'gap'};
    return {page:{...source,messages:rows},reason:'unknown'};
  }
  return {append,finish,count:()=>rows.length};
}

function collector(source) {
  if (!source.messages.every(m=>m.id)) return virtualCollector(source);
  const keys=new Map(), hashes=new Map();
  let messages=[], bytes=0, gaps=false;
  function append(page) {
    const rows=page.messages;
    if (!rows?.length || page.loading) return false;
    if (page.streaming) throw Error('streaming');
    if (rows.some(r=>!r.id) || new Set(rows.map(r=>r.id)).size!==rows.length) throw Error('identity');
    const start=messages.length?keys.get(rows[0].id):0;
    if (start===undefined) throw Error('gap');
    for (const [i,row] of rows.entries()) {
      const index=start+i;
      const hash=signature(row);
      if (index<messages.length) {
        if (messages[index].id!==row.id || hashes.get(row.id)!==hash || messages[index].position!==row.position || messages[index].total!==row.total) throw Error('changed');
      } else {
        if (keys.has(row.id)) throw Error('changed');
        bytes+=Buffer.byteLength(JSON.stringify(row));
        if (bytes>12000000 || index>=4000) throw Error('limit');
        keys.set(row.id,index);
        hashes.set(row.id,hash);
        messages.push(row);
      }
    }
    gaps ||= !!page.gaps;
    return true;
  }
  function finish() {
    // Corroborate the original tab against the second view before disclosing
    // even a partial result. Same URL alone doesn't establish the same branch.

    const first=keys.get(source.messages[0].id);
    if (first===undefined) throw Error('gap');
    for (const [i,row] of source.messages.entries()) {
      if (messages[first+i]?.id!==row.id || hashes.get(row.id)!==signature(row)) throw Error('changed');
    }
    const page={...source,messages,gaps,loading:false,streaming:false};
    return {page,reason:proof(page)?'verified':'unknown'};
  }
  return {append,finish,count:()=>messages.length};
}
// Traversal evidence is distinct from a provider-supplied total.
function traversed(result) {
  if(result.reason!=='unknown') return result;
  const {page}=result;
  const rows=page.messages;
  const indexed=rows.some(r=>r.position || r.total);
  if(page.gaps || page.loading || page.streaming || !rows.length || rows[0].role!=='user' ||
    rows.some((r,i)=>(r.position && r.position!==i+1) || (r.total && r.total!==rows.length) ||
      (indexed && !r.position) || (i && rows[i-1].role===r.role)))
    return {page,reason:'gap'};
  return {page,reason:'scanned'};
}
module.exports={proof,collector,traversed};
