'use strict';
const {execFileSync} = require('node:child_process');const policy = require('../packaging/runtime_sdk_exception.json');const pkg = require('../package.json');
function checkRuntimeSDK(binary) {
  const applies = policy.app === 'VXChat' && policy.version_scope === 'all_vxchat_releases' && pkg.devDependencies.electron === policy.electron_version;
  const metadata = execFileSync('xcrun',['vtool','-show-build',binary],{encoding:'utf8'});
  const sdks = [...metadata.matchAll(/^\s*sdk\s+(\S+)/gm)].map(m => m[1]);
  if (!sdks.length || sdks.some(sdk => sdk !== policy.workspace_sdk && !(applies && sdk === policy.runtime_sdk))) throw new Error(`runtime_sdk_gate_failed: ${binary}: ${sdks.join(',')}`);
  return {binary,sdks,exception:sdks.some(sdk => sdk !== policy.workspace_sdk)};
}
module.exports = {checkRuntimeSDK};
