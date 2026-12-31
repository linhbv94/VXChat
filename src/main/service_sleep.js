'use strict';

// App lifetime, including when the main window closes on macOS. This is the
// sole owner of onBeforeRequest on service partitions. Leave it uninstalled
// while awake, including during ordinary screen lock and background use.
function serviceSessions(session,powerMonitor) {
  const sessions=new Set();
  const blocked=new Set();
  // Correlate cancellations in memory only, including callbacks after wake.
  const cancellations=new WeakMap();
  let asleep=false;
  const filter={urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']};
  function block(ses) {
    if(blocked.has(ses)) return;
    const ids=new Set();
    cancellations.set(ses,ids);
    ses.webRequest.onBeforeRequest(filter,({id},reply)=>{
      if(asleep && id!=null) {
        if(ids.size>=512) ids.delete(ids.values().next().value);
        ids.add(id);
      }
      reply({cancel:asleep});
    });
    blocked.add(ses);
  }
  function suspend() {
    asleep=true;
    for(const ses of sessions) block(ses);
  }
  function resume() {
    asleep=false;
    for(const ses of blocked) ses.webRequest.onBeforeRequest(null);
    blocked.clear();
  }
  powerMonitor.on('suspend',suspend);
  powerMonitor.on('resume',resume);
  // A real unlock also recovers if the OS omitted a resume event.
  powerMonitor.on('unlock-screen',resume);
  return {
    wasCancelled(ses,id) { return cancellations.get(ses)?.delete(id)===true; },
    fromPartition(partition) {
      const ses=session.fromPartition(partition);
      if(partition.startsWith('persist:service-')) {
        sessions.add(ses);
        if(asleep) block(ses);
      }
      return ses;
    },
    dispose() {
      powerMonitor.removeListener('suspend',suspend);
      powerMonitor.removeListener('resume',resume);
      powerMonitor.removeListener('unlock-screen',resume);
      resume();
      sessions.clear();
    }
  };
}
module.exports={serviceSessions};
