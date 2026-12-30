'use strict';
const storagePanel=(()=>{
  const el=id=>document.getElementById('storage-'+id);
  let en=false,data=null,busy=false,message='',problem=false;
  const tr=(vi,eng)=>en?eng:vi;
  const format=n=>n===null?'—':new Intl.NumberFormat(en?'en-US':'vi-VN',{maximumFractionDigits:2}).format(
    n>=1e9?n/1e9:n>=1e6?n/1e6:Math.ceil(n/1000))+(n>=1e9?' GB':n>=1e6?' MB':' KB');
  function select(id,values,value) {
    const node=el(id);
    node.replaceChildren(...values.map(n=>new Option(!n?tr('Tắt','Off'):id==='limit'?format(n*1e6):
      n===1?tr('Hằng ngày','Daily'):tr('Mỗi '+n+' ngày','Every '+n+' days'),String(n))));
    node.value=String(value||0);
  }
  function render() {
    document.getElementById('tab-nav-storage').textContent=tr('Dung lượng','Storage');
    el('title').textContent=tr('Bộ nhớ đệm','Cache storage');
    el('total').textContent=data?format(data.total):'…';
    el('refresh').textContent=tr('Đo lại','Refresh');
    el('clear').textContent=tr('Dọn tất cả','Clear all');
    el('auto').textContent=tr('Tự động dọn','Automatic cleanup');
    el('limit-label').textContent=tr('Ngưỡng tổng bộ nhớ đệm','Total cache threshold');
    el('days-label').textContent=tr('Dọn định kỳ','Cleanup interval');
    el('services').textContent=tr('Theo dịch vụ và tài khoản','By service and account');
    el('note').textContent=tr('Chỉ tính và dọn cache HTTP và mã đã biên dịch. Giữ cookie, dữ liệu đăng nhập và dữ liệu ngoại tuyến. Trang có thể tải chậm hơn lần đầu sau khi dọn.',
      'Only HTTP and compiled code caches are measured and cleared. Cookies, sign-in and offline data stay intact. The next load may be slower.');
    el('hint').textContent=tr('Kiểm tra khi mở VXChat và mỗi 15 phút. Khi vượt ngưỡng, dọn dịch vụ lớn nhất trước. Đến kỳ, dọn từng dịch vụ. Tự động dọn sẽ chờ đóng các tab liên quan nên dung lượng có thể tạm vượt ngưỡng.',
      'Checked at startup and every 15 minutes. Above the threshold, the largest caches go first. Scheduled cleanup runs per service. Automatic cleanup waits for related tabs to close, so usage can exceed the threshold.');
    select('limit',[0,250,500,1000,2000,5000,10000],data?.limit);
    select('days',[0,1,7,14,30],data?.days);
    el('list').replaceChildren();
    for(const row of data?.rows||[]) {
      const line=document.createElement('div');
      line.className='storage-line';
      const name=document.createElement('span');
      name.textContent=row.label||tr('Dịch vụ tùy chỉnh','Custom service');
      const detail=document.createElement('small');
      detail.textContent=[row.legacy?tr('Hồ sơ cũ','Previous profile'):row.profile,row.open?tr('Đang mở','Open'):''].filter(Boolean).join(' · ');
      name.append(detail);
      const size=document.createElement('span');
      size.textContent=format(row.bytes);
      const clear=document.createElement('button');
      clear.type='button';
      clear.textContent=tr('Dọn','Clear');
      clear.setAttribute('aria-label',[clear.textContent,name.textContent].join(' '));
      clear.disabled=busy||!row.bytes;
      clear.onclick=()=>run({action:'storage_clear',id:row.id});
      line.append(name,size,clear);el('list').append(line);
    }
    el('refresh').disabled=busy;
    el('clear').disabled=busy||!data?.total;
    el('limit').disabled=el('days').disabled=busy||!data;
    const lines=[];
    if(problem) lines.push(tr('Không thực hiện được. Hãy đo lại.','Operation failed. Refresh to retry.'));
    else if(busy) lines.push(tr('Đang xử lý…','Working…'));
    else if(data) {
      if(message==='storage_save') lines.push(tr('Đã lưu.','Saved.'));
      if(message==='storage_clear'||data.cleared) lines.push(tr('Đã giải phóng ','Freed ')+format(data.freed)+'.');
      if(data.failed||data.warning) lines.push(tr('Một số mục chưa đo, dọn hoặc đọc được. Hãy đo lại.','Some items could not be measured, cleared or read. Refresh to retry.'));
      if(data.limit&&data.total>data.limit*1e6) lines.push(tr('Đang vượt ngưỡng.','Above threshold.'));
    }
    el('status').textContent=lines.join(' ');
  }
  async function run(command) {
    if(busy) return;
    busy=true;problem=false;
    for(const control of document.querySelectorAll('#panel-storage button,#panel-storage select')) control.disabled=true;
    el('status').textContent=tr('Đang xử lý…','Working…');
    try {
      const result=await window.vxchat.command(command);
      if(!result?.ok||!result.storage) throw Error('storage_failed');
      data=result.storage;message=command.action;
    } catch {problem=true;}
    finally {busy=false;render();}
  }
  const refresh=()=>run({action:'storage_get'});
  el('refresh').onclick=refresh;
  el('clear').onclick=()=>run({action:'storage_clear',id:'all'});
  el('days').onchange=el('limit').onchange=()=>run({action:'storage_save',limit:Number(el('limit').value),days:Number(el('days').value)});
  return {refresh,language(lang){en=lang==='en';render();}};
})();
