'use strict';
const $ = id=>document.getElementById(id);
const send = cmd=>window.vxchat.command(cmd);
let en=false, data, choosing=false, busy=false;
let original, fullData, fullMode=false, scanning=false;
const selected=new Set(), rows=[];
const tr=(vi,english)=>en?english:vi;
const closeWindow=()=>send({action:'window_close'});
function labels(pref) {
  en=pref.language==='en';
  document.documentElement.lang=en?'en':'vi';
  document.documentElement.dataset.theme=pref.theme;
  $('loaded').textContent=tr('Tin đã tải','Loaded messages');
  $('full').textContent=tr('Toàn bộ hội thoại','Full conversation');
  $('select').textContent=tr('Chọn tin nhắn','Select messages');
  $('allLabel').textContent=tr('Chọn tất cả','Select all');
  $('copy').textContent=tr('Sao chép Markdown','Copy as Markdown');
  $('cancel').textContent=tr('Đóng','Close');
  $('save').textContent=tr('Lưu tệp…','Save file…');
  $('format').setAttribute('aria-label',tr('Định dạng','Format'));
  if (data) buildList();
}
function refresh() {
  const items=data?.items.filter(i=>!choosing || selected.has(i.index)) || [];
  const users=items.filter(i=>i.role==='user').length;
  $('counts').textContent=items.length+tr(' tin',' messages')+' · User '+users+' · Assistant '+(items.length-users);
  $('save').disabled=$('copy').disabled=busy || !items.length;
  $('allRow').hidden=!choosing || !data;
  $('loaded').setAttribute('aria-pressed',String(!choosing && !fullMode));
  $('full').setAttribute('aria-pressed',String(fullMode));
  $('full').disabled=busy || !data;
  $('scan').hidden=!fullMode;
  $('scan').classList.toggle('working',scanning);
  $('scanAction').disabled=busy && !scanning;
  $('scanAction').textContent=scanning?tr('Hủy quét','Stop'):fullData?tr('Thử lại','Retry'):tr('Bắt đầu','Start');
  if (fullMode && !fullData) $('save').disabled=$('copy').disabled=true;
  if (fullMode && !scanning) {
    $('scanText').textContent=fullData ? (fullData.issue ||
      (fullData.reason==='verified'?tr('Đã xác minh đủ các lượt tin.','All turns verified.'):
        tr('Đã quét từ đầu đến cuối','Scanned from start to end'))+' · '+items.length+tr(' tin',' messages')) :
      tr('Có thể cần tải lại cuộc chat trong cửa sổ ẩn cùng phiên. Tab hiện tại không cuộn.','May reload this chat in a hidden window using your session. Your tab will not scroll.');
  }
  $('select').setAttribute('aria-pressed',String(choosing));
  $('select').disabled=!data || busy;
  $('loaded').disabled=!data || busy;
  $('format').disabled=busy;
  $('list').inert=busy;
  $('all').disabled=busy;
  if (!data) return;
  $('all').checked=items.length===data.items.length;
  $('all').indeterminate=!!items.length && !$('all').checked;
  for (const {box,parts,group} of rows) {
    const count=group.filter(i=>selected.has(i)).length;
    box.hidden=!choosing;
    box.checked=count===group.length;
    box.indeterminate=count>0 && count<group.length;
    for (const [i,input] of parts) {
      input.hidden=!choosing;
      input.checked=selected.has(i);
    }
  }
  $('note').textContent=(fullMode ? (fullData && !fullData.issue?'':
    fullData?tr('Có thể thiếu tin. Chỉ xuất phần đã đọc.','Some messages may be missing. Only collected messages will be exported.'):tr('Xem trước các tin đã tải.','Preview of loaded messages.')) : tr('Chỉ gồm tin còn trong trang. Có thể thiếu tin cũ.','Only messages still on this page. Older messages may be missing.'))+
    (data.streaming || data.gaps ? tr(' Có tin chưa hoàn tất hoặc chưa đọc được.',' Some messages may be incomplete.'):'')+
    (items.some(i=>i.flags.includes('attachment'))?tr(' Không kèm tệp đính kèm.',' Attachments excluded.'):'')+
    (items.some(i=>i.flags.some(f=>f!=='attachment'))?tr(' Một số định dạng có thể thay đổi.',' Some formatting may differ.'):'');
  $('note').hidden=!$('note').textContent.trim() && !!data;
}
function toggle(indices,state) {
  for (const i of indices) if (state) selected.add(i); else selected.delete(i);
  refresh();
}
function element(tag,text) {
  const el=document.createElement(tag);
  if (text!==undefined) el.textContent=text;
  return el;
}
function checkbox(indices) {
  const input=element('input');
  input.type='checkbox';
  input.onchange=()=>toggle(indices,input.checked);
  return input;
}
function buildList() {
  rows.length=0;
  $('list').replaceChildren();
  data.groups.forEach((group,n)=>{
    const article=element('article'), row=element('div'), label=element('label'), parts=new Map();
    row.className='row';
    const first=data.items[group[0]], box=checkbox(group);
    const display=(first.role==='assistant'?'Assistant · ':'')+first.label;
    label.append(box,element('b',String(n+1).padStart(2,'0')),element('span',display));
    label.title=display;
    const expand=element('button',group.length+tr(' tin',group.length===1?' message':' messages'));
    const detail=element('div');
    detail.hidden=true;
    expand.setAttribute('aria-expanded','false');
    expand.onclick=()=>{
      detail.hidden=!detail.hidden;
      expand.setAttribute('aria-expanded',String(!detail.hidden));
    };
    for (const i of group) {
      const part=element('label'), input=checkbox([i]), item=data.items[i];
      part.className='part';
      part.append(input,element('b',item.role==='user'?'User':'Assistant'),element('span',item.label));
      part.title=item.label;
      parts.set(i,input);
      detail.append(part);
    }
    row.append(label,expand);article.append(row,detail);$('list').append(article);
    rows.push({box,parts,group});
  });
  refresh();
}
function problem(key) {
  const errors={
    empty:tr('Không đọc được hội thoại. Hãy mở một đoạn chat có tin nhắn.','No readable conversation. Open a chat with messages.'),
    changed:tr('Hội thoại đã thay đổi. Đóng và mở lại cửa sổ xuất.','Conversation changed. Close and reopen export.'),
    clipboard:tr('Không xác nhận được nội dung clipboard. Hãy thử sao chép lại.','Could not verify the clipboard. Try copying again.'),
    extension:tr('Đuôi tệp không đúng định dạng.','File extension does not match the format.'),
    failed:tr('Không thể xuất. Vui lòng thử lại.','Export failed. Please try again.')
  };
  $('status').textContent=errors[key] || errors.failed;
}
async function write(format) {
  if (busy || !data) return;
  busy=true;refresh();
  $('status').textContent=tr('Đang kiểm tra…','Checking…');
  try {
    const r=await send({action:fullMode?'export_full_write':'export_write',format,indices:choosing?[...selected]:null});
    if (r.completed) {
      $('status').textContent=format==='copy'?tr('Đã sao chép','Copied'):tr('Đã lưu','Saved');
      await closeWindow();
    } else if (r.cancelled) $('status').textContent='';
    else problem(r.problem);
  } catch { problem('failed'); }
  finally { busy=false;refresh(); }
}
function mode(name) {
  if (busy) return;
  choosing=name==='select';
  fullMode=name==='full';
  data=fullMode && fullData?fullData:original;
  $('status').textContent='';
  buildList();
}
$('loaded').onclick=()=>mode('loaded');
$('select').onclick=()=>mode('select');
$('full').onclick=()=>mode('full');
$('scanAction').onclick=async()=>{
  if (scanning) {await send({action:'export_cancel'});return;}
  if (busy) return;
  busy=scanning=true;
  fullData=null;
  data=original;
  $('status').textContent='';
  $('scanText').textContent=tr('Đang kiểm tra…','Checking…');
  buildList();
  const started=performance.now();
  const stages={
    check:tr('Đang kiểm tra tab','Checking tab'),
    load:tr('Đang tải hội thoại','Loading conversation'),
    top:tr('Đang tìm tin đầu tiên','Finding first message'),
    read:tr('Đang đọc lịch sử','Reading history'),
    verify:tr('Đang đối chiếu','Checking results')
  };
  const timer=setInterval(async()=>{
    const r=await send({action:'export_progress'}).catch(()=>null);
    if (scanning && r?.ok) {
      const elapsed=Math.floor((performance.now()-started)/1000);
      $('scanText').textContent=[stages[r.stage] || stages.check,r.count?r.count+tr(' tin',' messages'):'',elapsed+'s'].filter(Boolean).join(' · ');
    }
  },500);
  try {
    const r=await send({action:'export_full'});
    if (r.preview) data=fullData=r.preview;
    else if (!r.cancelled) problem(r.problem);
  } catch { problem('failed'); }
  finally { clearInterval(timer);busy=scanning=false;buildList(); }
};
$('all').onchange=()=>toggle(data.items.map(i=>i.index),$('all').checked);
$('save').onclick=()=>write($('format').value);
$('copy').onclick=()=>write('copy');
$('cancel').onclick=closeWindow;
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeWindow();});
async function start() {
  refresh();
  labels((await send({action:'preferences_get'})).preferences);
  $('title').textContent=tr('Đang đọc hội thoại…','Reading conversation…');
  const r=await send({action:'export_read'});
  original=data=r.preview;
  $('platform').textContent=data?.platform || r.platform || 'VXChat';
  $('title').textContent=data?.title || $('platform').textContent;
  if (!data) {
    problem(r.problem);
    if (r.diagnostic) $('note').textContent=tr('Số vai / tiêu đề / lượt nhận diện được','Detected roles / headings / turns')+' · '+[r.diagnostic.roles,r.diagnostic.headings,r.diagnostic.turns].join(' / ')+' · '+(r.diagnostic.counts||[]).join(',');
    return;
  }
  buildList();
}
window.vxchat.preferences(labels);
start().catch(()=>problem('failed'));
