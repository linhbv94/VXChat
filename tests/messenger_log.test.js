'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MessengerLog } = require('../src/main/messenger_log');
const { validCommand } = require('../src/main/ipc');

test('Messenger log requires opt-in, keeps a bounded sanitized incident across reopen and clears', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vxchat_log_'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'log.json');
  const log = new MessengerLog(file, '1.3.2');
  log.record('open');
  assert.equal(fs.existsSync(file), false);
  log.control('start');
  log.record('loaded', 'https://www.facebook.com/checkpoint/secret?token=abc', {decision:'secret', cookie:'secret'});
  log.record('secret');
  for (let i=0;i<185;i++) log.record('spa','https://www.facebook.com/messages/t/secret');
  log.control('stop');
  const reopened = new MessengerLog(file, '1.3.2');
  assert.equal(reopened.enabled, false);
  assert.equal(reopened.rows.length, 180);
  assert.equal(reopened.incident.at(-1).route, 'checkpoint');
  assert.doesNotMatch(fs.readFileSync(file,'utf8'), /secret|facebook|token|cookie/);
  reopened.control('start');
  reopened.control('mark');
  assert.equal(reopened.incident.at(-1).event, 'marked');
  reopened.control('clear');
  reopened.record('closed');
  assert.equal(fs.existsSync(file), false);
  assert.equal(validCommand({action:'messenger_log',operation:'read'}), false);
  assert.equal(validCommand({action:'messenger_log',operation:'reveal',path:'/tmp'}), false);
});

test('popup diagnostics preserve mismatches, reject raw strings and leave old rows unknown', () => {
  const { clean } = require('../src/main/messenger_log');
  const row = {event:'loaded', time:1, popup:true};
  assert.equal(clean(row).ua_match, null);
  assert.equal(clean(row).session_match, null);
  assert.equal(clean({...row,ua_match:false}).ua_match,false);
  assert.equal(clean({...row,session_match:false}).session_match,false);
  assert.doesNotMatch(JSON.stringify(clean({...row,ua_match:'secret',session_match:'secret',call:'secret'})), /secret/);
});
