'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);
const {readJSON,writeJSON}=require('../core/atomic_json');
const DAY=86400000;
const defaults=since=>({limit:2000,days:14,since,last:{}});
const validPolicy=({limit,days})=>[0,250,500,1000,2000,5000,10000].includes(limit)&&[0,1,7,14,30].includes(days);
const validPartition=p=>/^persist:service-[a-z0-9_-]+$/i.test(p);

function services(state,profiles) {
  const names=new Map(profiles.map(p=>[p.partition,p.label]));
  const active=new Set(state.tabs.map(t=>t.instance_id));
  const entries=new Map();
  for(const i of state.instances) {
    const p=i.partition;
    if(!validPartition(p)) continue;
    const label=p.startsWith('persist:service-google')?'Google':i.label;
    if(!entries.has(p)) entries.set(p,{partition:p,id:i.id,label,profile:names.get(p)||'',open:false});
    if(active.has(i.id)) entries.get(p).open=true;
  }
  for(const profile of profiles) {
    const p=profile.partition;
    if(!validPartition(p)||entries.has(p)) continue;
    const scope=profile.scope_key;
    const label=scope==='google'?'Google':scope==='chatgpt'?'ChatGPT':scope[0].toUpperCase()+scope.slice(1);
    entries.set(p,{partition:p,id:profile.id,label,profile:profile.label,open:false});
  }
  return [...entries.values()];
}

// Read allocated blocks without opening inactive Chromium sessions or walking
// cookie databases. du never receives a path from the renderer.
async function measure(root,partition) {
  if(!validPartition(partition)) throw Error('invalid_partition');
  const base=path.join(root,'Partitions',partition.slice(8));
  for(const p of [path.dirname(base),base]) {
    const stat=await fs.lstat(p).catch(e=>{if(e.code!=='ENOENT') throw e;});
    if(!stat) return 0;
    if(!stat.isDirectory()) throw Error('unexpected_path');
  }
  let bytes=0;
  for(const folder of ['Cache','Code Cache']) {
    const dir=path.join(base,folder);
    const stat=await fs.lstat(dir).catch(e=>{if(e.code!=='ENOENT') throw e;});
    if(!stat) continue;
    if(!stat.isDirectory()) throw Error('unexpected_path');
    const {stdout}=await execFile('/usr/bin/du',['-sk',dir],{timeout:15000});
    const kb=Number(stdout.split(/\s/)[0]);
    if(!Number.isSafeInteger(kb)||kb<0) throw Error('invalid_size');
    bytes+=kb*1024;
  }
  return bytes;
}

class Storage {
  constructor({root,list,session,size=measure,now=Date.now}) {
    Object.assign(this,{root,list,session,size,now});
    this.file=path.join(root,'cache_policy_v1.json');
    this.queue=Promise.resolve();
    this.policy={limit:0,days:0,since:0,last:{}};
    try {
      const p=readJSON(this.file);
      if(!validPolicy(p)||!Number.isSafeInteger(p.since)||!p.last||typeof p.last!=='object') throw Error('bad_policy');
      this.policy={limit:p.limit,days:p.days,since:p.since,last:Object.fromEntries(Object.entries(p.last).filter(([k,v])=>validPartition(k)&&Number.isSafeInteger(v)))};
    } catch(e) {
      if(e.code==='ENOENT') {
        // Anchor the first interval once, even for users who quit every day.
        try {this.save(defaults(this.now()));} catch {this.invalid=true;}
      } else this.invalid=true;
    }
  }
  start() {
    const tick=()=>this.run({action:'auto'}).catch(()=>{this.autoFailed=true;});
    this.initial=setTimeout(tick,15000);
    this.interval=setInterval(tick,15*60000);
    this.initial.unref();this.interval.unref();
  }
  dispose() {
    this.closed=true;
    clearTimeout(this.initial);clearInterval(this.interval);
  }
  run(command) {
    const task=this.queue.then(()=>this.execute(command));
    this.queue=task.catch(()=>{});
    return task;
  }
  save(policy) {
    writeJSON(this.file,policy);
    this.policy=policy;
    this.invalid=false;
  }
  async inventory() {
    const rows=[...this.list()];
    const folder=path.join(this.root,'Partitions');
    const parent=await fs.lstat(folder).catch(e=>{if(e.code!=='ENOENT') throw e;});
    if(!parent) return rows;
    if(!parent.isDirectory()) throw Error('unexpected_path');
    const folders=await fs.readdir(folder,{withFileTypes:true}).catch(e=>{
      if(e.code==='ENOENT') return [];
      throw e;
    });
    for(const dir of folders) {
      if(!dir.isDirectory()) continue;
      const match=/^service-(google|messenger|chatgpt|slack|zalo|whatsapp|telegram|discord)-profile_[a-f0-9]{10}$/.exec(dir.name);
      if(!match&&!/^service-custom_[a-f0-9]{32}$/.test(dir.name)) continue;
      const partition='persist:'+dir.name;
      if(rows.some(e=>e.partition===partition)) continue;
      const key=match?.[1];
      const label=key==='chatgpt'?'ChatGPT':key?key[0].toUpperCase()+key.slice(1):'';
      rows.push({partition,id:dir.name,label,legacy:true,open:false});
    }
    return rows;
  }
  async execute({action,id,limit,days}) {
    if(this.closed) return;
    if(action==='storage_reset') {
      this.save(defaults(this.now()));
      this.autoFailed=false;
      return;
    }
    if(action==='storage_save') {
      if(!validPolicy({limit,days})) throw Error('invalid_policy');
      this.save(days===this.policy.days?{...this.policy,limit}:{limit,days,since:this.now(),last:{}});
      if(!limit&&!days) this.autoFailed=false;
    }
    const auto=action==='auto'||action==='storage_save';
    const policy=this.policy;
    const due=p=>policy.days>0&&this.now()-(policy.last[p]??policy.since)>=policy.days*DAY;
    if(action==='auto'&&!policy.limit&&!policy.days) return;
    const entries=await this.inventory();
    if(this.closed) return;
    if(action==='auto'&&(!policy.limit&&!entries.some(e=>due(e.partition)&&!e.open))) return;
    const rows=[];
    for(const e of entries) {
      if(this.closed) return;
      try {rows.push({...e,bytes:await this.size(this.root,e.partition)});}
      catch {rows.push({...e,bytes:null});}
    }
    rows.sort((a,b)=>b.bytes-a.bytes);
    const before=rows.reduce((n,r)=>n+(r.bytes||0),0);
    let total=before,failed=0,cleared=0,dirty=false;
    for(const row of rows) {
      if(this.closed) return;
      const p=row.partition;
      const current=this.list().find(e=>e.partition===p);
      if(!current&&!row.legacy) continue;
      row.open=current?.open??false;
      const requested=action==='storage_clear'&&(id==='all'||id===row.id);
      const over=policy.limit>0&&total>policy.limit*1000000;
      if(!requested&&!(auto&&!row.open&&(over||due(p)))) continue;
      if(row.bytes===null) {failed++;continue;}
      try {
        if(row.bytes>0) {
          const ses=this.session.fromPartition(p);
          // Only HTTP and generated code. Never clear site storage or reload.
          await Promise.allSettled([ses.clearCache(),ses.clearCodeCaches({})]).then(results=>{
            if(results.some(r=>r.status==='rejected')) throw Error('incomplete');
          });
          cleared++;
        }
        if(policy.days) {policy.last[p]=this.now();dirty=true;}
      } catch {failed++;}
      if(row.bytes>0) {
        const old=row.bytes;
        try {row.bytes=await this.size(this.root,p);total+=row.bytes-old;}
        catch {row.bytes=null;}
      }
    }
    if(!this.closed && dirty) this.save(policy);
    if(auto) this.autoFailed=failed>0;
    return {limit:policy.limit,days:policy.days,total,freed:Math.max(0,before-total),failed,cleared,
      warning:!!(this.invalid||this.autoFailed||rows.some(r=>r.bytes===null)),
      rows:rows.filter(r=>!r.legacy||r.bytes!==0).map(({partition,...row})=>row)};
  }
}
module.exports={Storage,measure,services,validPolicy};
