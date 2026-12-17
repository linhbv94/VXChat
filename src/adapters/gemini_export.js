'use strict';
function geminiChat(value) {
  try {
    const u=new URL(value);
    return u.origin==='https://gemini.google.com' && !u.username && !u.password &&
      /^\/(?:u\/\d+\/)?app\/[a-f0-9]{8,64}\/?$/i.test(u.pathname);
  } catch {return false;}
}

function readGemini(track,makeWalker) {
  const visible=el=>!el.closest('nav,aside,form,[hidden],[aria-hidden=true],[inert],[contenteditable=true],model-thoughts,thoughts-container') &&
    (el.checkVisibility({visibilityProperty:true}) || getComputedStyle(el).display==='contents');
  const turns=[...document.querySelectorAll('user-query,model-response')].filter(visible);
  if(!turns.length || turns.length>4000) return null;
  const walk=makeWalker(), messages=[];
  let gaps=false;
  const registry=track && (globalThis.vxGeminiTurns ||= {nodes:new WeakMap(),serial:0});
  for(const turn of turns) {
    const user=turn.matches('user-query');
    const role=user?'user':'assistant';
    const selectors=user?['.query-text','.query-text-line','user-query-content']:
      ['message-content .markdown','message-content','.model-response-text .markdown','.model-response-text'];
    let parts=[];
    for(const selector of selectors) {
      parts=[...turn.querySelectorAll(selector)].filter(el=>visible(el) && !el.parentElement.closest(selector));
      if(parts.length) break;
    }
    if(!parts.length) {gaps=true;continue;}
    const flags=new Set();
    if(turn.querySelector('file-preview,attachment-list,generated-image')) flags.add('attachment');
    const blocks=parts.map(el=>walk(el,flags,turn));
    if(user) {
      // Some layouts put the label and the entire prompt in one accessible heading.
      function stripLabel(node,hidden=false) {
        if(!node?.children) return false;
        for(const [i,child] of node.children.entries()) {
          if(typeof child==='string') {
            if(!child.trim()) continue;
            if(hidden || node.tag==='h5' || node.tag==='h4')
              node.children[i]=child.replace(/^\s*(?:You said|Bạn đã nói)(?=\s|[:：]|$)\s*[:：]?\s*/i,'');
            return true;
          }
          if(stripLabel(child,hidden || node.tag==='h5' || node.tag==='h4')) return true;
        }
        return false;
      }
      const first=parts[0];
      stripLabel(blocks[0],!!first.querySelector('.cdk-visually-hidden,.mat-visually-hidden,.visually-hidden') ||
        first.matches('h5,h4,[role=heading]'));
    }
    if(track && !registry.nodes.has(turn)) registry.nodes.set(turn,++registry.serial);
    if(messages.at(-1)?.role===role) gaps=true;
    messages.push({role,blocks,flags:[...flags],marker:track?registry.nodes.get(turn):undefined});
  }
  if(!messages.length) return null;
  const title=document.querySelector('conversation-title,.conversation-title-container [role=heading],.conversation.selected .conversation-title')?.textContent.trim() || document.title;
  const streaming=[...document.querySelectorAll('button[aria-label*="Stop response" i],button[aria-label*="Dừng phản hồi" i],.stop-response-button,model-response [aria-busy=true]')].some(visible);
  const loading=[...document.querySelectorAll('infinite-scroller [role=progressbar],chat-history [aria-busy=true]')].some(visible);
  return {title:title.replace(/\s*[-–—|]\s*Google Gemini$/i,'').slice(0,240),messages,gaps,streaming,loading};
}
module.exports={geminiChat,readGemini};
