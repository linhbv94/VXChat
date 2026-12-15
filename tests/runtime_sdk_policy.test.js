'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const policy = require('../packaging/runtime_sdk_exception.json');
function gate(version, electron, sdk, override = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../scripts/check_runtime_sdk'), 'utf8'), {
    module,
    require(name) {
      if (name === 'node:child_process') return { execFileSync: () => `    sdk ${sdk}\n` };
      if (name === '../package.json') return { version, devDependencies: { electron } };
      if (name === '../packaging/runtime_sdk_exception.json') return { ...policy, ...override };
      throw new Error(name);
    }
  });
  return module.exports.checkRuntimeSDK('fixture');
}
test('VXChat runtime exception survives app version bumps', () => {
  for (const version of ['1.3.3', '1.3.4', '2.0.0']) {
    assert.equal(gate(version, policy.electron_version, policy.runtime_sdk).exception, true);
  }
});
test('runtime exception rejects unverified Electron and SDK changes', () => {
  assert.throws(() => gate('1.3.3', '99.0.0', policy.runtime_sdk), /runtime_sdk_gate_failed/);
  assert.throws(() => gate('1.3.3', policy.electron_version, '15.5'), /runtime_sdk_gate_failed/);
  assert.throws(() => gate('1.3.3', policy.electron_version, policy.runtime_sdk, { app: 'Other' }), /runtime_sdk_gate_failed/);
});
test('workspace SDK remains accepted without the exception', () => {
  assert.equal(gate('2.0.0', '99.0.0', policy.workspace_sdk).exception, false);
});
