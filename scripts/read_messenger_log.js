'use strict';
// Local read-only incident summary. Never start Electron or enumerate profile data.
const path = require('node:path');
const os = require('node:os');
const { readJSON } = require('../src/core/atomic_json');
const { clean } = require('../src/main/messenger_log');
const mode = process.argv[2] || '--release';
if (!['--release','--dev'].includes(mode)) throw Error('Use --release or --dev');
const profile = mode === '--dev' ? 'chromium_dev' : 'chromium_v2';
const file = path.join(os.homedir(), 'Library/Application Support/VXChat', profile, 'messenger_log.json');
const version = v => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : null;
function timeline(rows) {
  return rows.slice(-180).map(clean).filter(Boolean).map(({time,...fields}) =>
    ({utc:new Date(time).toISOString(), ...fields}));
}
try {
  const raw = readJSON(file);
  const incident = timeline(raw.incident);
  const recent = timeline(raw.rows);
  const last = incident.at(-1);
  const trigger = last?.event === 'marked' ? 'manual' : last?.route === 'checkpoint' ? 'checkpoint_route' : null;
  const after = last ? recent.filter(row => row.utc > last.utc) : recent;
  console.log(JSON.stringify({ profile, status:'ok', enabled:raw.enabled === true,
    last_writer:{app:version(raw.version), electron:version(raw.electron)},
    trigger, incident:incident.slice(-40), recent:after.slice(-40) }, null, 2));
} catch (error) {
  console.log(JSON.stringify({profile, status:error.code === 'ENOENT' ? 'missing' : 'unreadable'}));
  process.exitCode = 1;
}
