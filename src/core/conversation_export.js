'use strict';

function render(node, md, lines = false) {
  if (typeof node === 'string') {
    const text = lines ? node : node.replace(/[\t\n\r ]+/g,' ');
    return md ? text.replace(/([\\`*_[\]<>~])/g,'\\$1') : text;
  }
  const {tag,children=[],value=''} = node;
  const block = s => '\n\n'+s.trim()+'\n\n';
  if (tag === 'attachment') return '[Attachment]';
  if (tag === 'math') return value;
  if (tag === 'br') return '\n';
  if (tag === 'hr') return '\n\n---\n\n';
  if (tag === 'pre' || tag === 'code') {
    const fence = '`'.repeat((value.match(/`+/g)||[]).reduce((n,s)=>Math.max(n,s.length+1),tag === 'pre'?3:1));
    if (tag === 'code') return md ? fence+' '+value+' '+fence : value;
    return '\n\n'+(md?fence+node.language+'\n':'')+value+(value.endsWith('\n')?'':'\n')+(md?fence:'')+'\n\n';
  }
  if (tag === 'table') {
    const rows = children.flatMap(x=>['thead','tbody','tfoot'].includes(x.tag)?x.children:[x])
      .filter(x=>x.tag==='tr').map(row=>row.children.filter(x=>['th','td'].includes(x.tag))
      .map(c=>render(c,md).trim().replace(/\n+/g,' ').replace(/\|/g,md?'\\|':'|')));
    if (!rows.length) return '';
    if (!md) return block(rows.map(r=>r.join('\t')).join('\n'));
    rows.splice(1,0,rows[0].map(()=>'---'));
    return block(rows.map(r=>'| '+r.join(' | ')+' |').join('\n'));
  }
  if (tag === 'ul' || tag === 'ol') {
    const items = children.filter(c=>c.tag==='li').map((li,i)=>{
      const prefix = tag==='ul'?'- ':(node.start+i)+'. ';
      return prefix+render(li,md).trim().replace(/\n/g,'\n'+' '.repeat(prefix.length));
    });
    return '\n'+items.join('\n')+'\n';
  }
  const text = children.map(n=>render(n,md,lines || node.lines)).join('');
  if (tag === 'a' && node.href) return md?'['+text+'](<'+node.href+'>)':text+' ('+node.href+')';
  if (/^h[1-6]$/.test(tag)) return block((md?'#'.repeat(+tag[1])+' ':'')+text);
  if (tag === 'blockquote') return block(text.trim().replace(/^/gm,'> '));
  if (md && ['strong','b','em','i','del','s'].includes(tag)) {
    const marker = ['strong','b'].includes(tag)?'**':['s','del'].includes(tag)?'~~':'*';
    return marker+text+marker;
  }
  if (tag === 'p') return block(text);
  return text;
}
function prepare(data) {
  if (!data?.messages?.length) throw Error('empty');
  const messages = data.messages.map((m,index)=>{
    const plain=m.blocks.map(b=>render(b,false,true)).join('\n').trim();
    const markdown=m.blocks.map(b=>render(b,true,true)).join('\n').trim();
    if (!plain || !markdown) throw Error('empty');
    return {index,role:m.role,flags:m.flags,plain,markdown};
  });
  const groups=[];
  for (const m of messages) {
    if (m.role==='user' || !groups.length) groups.push([]);
    groups.at(-1).push(m.index);
  }
  const platform=data.platform==='Gemini'?'Gemini':'ChatGPT';
  return {platform,messages,groups,streaming:data.streaming || data.loading,gaps:data.gaps,
    title:data.title.replace(new RegExp('\\s*[-–—|]\\s*'+platform+'$','i'),'').trim() || platform};
}
function day(d) {
  return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(x=>String(x).padStart(2,'0')).join('_');
}
function scanIssue(reason,en) {
  const reasons={
    temporary:['Địa chỉ này không cho phép tải lại lịch sử an toàn.','Cannot safely reload history at this address.'],
    identity:['Không đối chiếu được kết quả quét với tab gốc.','Could not match the scan to the original tab.'],
    streaming:['Hội thoại vẫn đang tải hoặc tạo câu trả lời.','The conversation is still loading or generating a reply.'],
    gap:['Không xác nhận được các lượt tin nối tiếp nhau.','Could not confirm consecutive turns.'],
    limit:['Đã chạm giới hạn quét trước khi đọc xong.','Scan limit reached before completion.'],
    unavailable:['Không tải được lịch sử bổ sung.','Could not load earlier messages.']
  };
  if(!reason || ['verified','scanned'].includes(reason)) return '';
  return (reasons[reason] || ['Chưa xác định được đầu hoặc cuối hội thoại.','Could not locate both conversation boundaries.'])[en?1:0];
}
function output(snapshot, indices, format, en, date = new Date()) {
  const selected = indices !== null;
  const set = new Set(indices || []);
  const msgs = snapshot.messages.filter(m=>!selected || set.has(m.index));
  if (!msgs.length || (selected && (set.size!==indices.length || set.size!==msgs.length))) throw Error('selection');
  const md = format!=='txt';
  const title = selected ? (en?'Selected messages':'Trích đoạn đã chọn') : snapshot.title;
  const slug = title.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase()
    .replace(/[^a-z0-9]+/g,'_').slice(0,72).replace(/^_+|_+$/g,'') || 'conversation';
  const filename = slug+'_'+snapshot.platform.toLowerCase()+'_'+day(date)+(md?'.md':'.txt');
  const heading = title.replace(/[\r\n]+/g,' ').replace(/[<>\[\]`]/g,'');
  const warnings = [];
  const issue=scanIssue(snapshot.reason,en);
  if(issue) warnings.push(issue+(en?' Only collected messages will be exported.':' Chỉ xuất phần đã đọc.'));
  else if (snapshot.gaps || (snapshot.streaming && msgs.includes(snapshot.messages.at(-1))))
    warnings.push(en?'Some messages may be incomplete.':'Một số tin có thể chưa đầy đủ.');
  const notes=[];
  if(msgs.some(m=>m.flags.includes('attachment'))) notes.push(en?'Attachments excluded.':'Không kèm tệp đính kèm.');
  if(msgs.some(m=>m.flags.some(f=>f!=='attachment'))) notes.push(en?'Some formatting may differ.':'Một số định dạng có thể thay đổi.');
  const scope = snapshot.reason==='scanned' ? (en?'Scanned from start to end':'Đã quét từ đầu đến cuối') :
    snapshot.reason==='verified' ? (en?'Full conversation':'Toàn bộ hội thoại') :
    issue ? (en?'Partial export':'Trích đoạn') : selected ? (en?'Selection':'Trích đoạn') : (en?'Loaded messages only. Earlier messages may be missing.':'Chỉ gồm tin đã tải. Có thể thiếu tin cũ.');
  const counts = ['user','assistant'].map(r=>msgs.filter(m=>m.role===r).length);
  const header = [(md?'# ':'')+heading,snapshot.platform+' · '+day(date).replaceAll('_','-')+' · '+scope,
    'User '+counts[0]+' · Assistant '+counts[1],...warnings,...notes];
  const body = msgs.map(m=>(md?'## ':'')+(m.role==='user'?'User':'Assistant')+'\n\n'+(md?m.markdown:m.plain));
  return {filename,text:[...header,...body].join('\n\n')+'\n',warnings};
}
module.exports={prepare,output,scanIssue};
