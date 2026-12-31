'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {serviceSessions}=require('../src/main/service_sleep');

test('all web partitions pause together, including shared, custom and late sessions',()=>{
  const power=new EventEmitter(), all=new Map();
  const manager=serviceSessions({fromPartition(id){
    if(!all.has(id)) all.set(id,{webRequest:{onBeforeRequest(filter,handler){
      if(handler) assert.deepEqual(filter.urls,['http://*/*','https://*/*','ws://*/*','wss://*/*']);
      this.handler=handler;
    }}});
    return all.get(id);
  }},power);
  const get=id=>manager.fromPartition('persist:service-'+id).webRequest;
  const services=['messenger','google','google-profile_a','zalo','slack','chatgpt','discord','telegram','whatsapp','custom_test'].map(get);
  const shell=manager.fromPartition('persist:vxchat_shell').webRequest;
  power.emit('lock-screen');
  assert.ok(services.every(s=>!s.handler));
  power.emit('suspend');power.emit('suspend');
  services.push(get('messenger-profile_b'));
  assert.equal(get('google'),services[1]);
  for(const s of services) s.handler({},r=>assert.equal(r.cancel,true));
  assert.equal(shell.handler,undefined);
  const delayed=services[0].handler;
  power.emit('resume');power.emit('resume');
  delayed({},r=>assert.equal(r.cancel,false));
  assert.ok(services.every(s=>!s.handler));
  power.emit('suspend');power.emit('unlock-screen');
  assert.ok(services.every(s=>!s.handler));
  power.emit('suspend');manager.dispose();
  assert.ok(services.every(s=>!s.handler));
  assert.deepEqual(power.eventNames(),[]);
});
