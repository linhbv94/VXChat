'use strict';

// Serialized into an isolated world. No UI events, network calls or DOM writes.
function readChatGPT(track,makeWalker) {
  let root=document.body;
  const selector='[data-message-author-role],[data-testid^="conversation-turn-"],[data-turn],h4';
  if (!root.querySelector(selector)) {
    const candidates=Array.from(root.querySelectorAll('*')).map(el=>el.shadowRoot).filter(r=>r?.querySelector(selector));
    if (candidates.length===1) root=candidates[0];
  }
  const roleSelector = '[data-message-author-role]';
  const visible = el => !el.closest('nav,aside,form,[hidden],[aria-hidden="true"],[inert],[contenteditable="true"]')
    && (el.checkVisibility({visibilityProperty:true}) || getComputedStyle(el).display === 'contents');
  const nodes = Array.from(root.querySelectorAll(roleSelector)).filter(visible);
  function author(el) {
    const values=[el.innerText,el.textContent,el.getAttribute('aria-label')];
    for (const v of values) {
      const key=(v||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}]/gu,'');
      if (['yousaid','bạnđãnói','bạnđãhỏi','bạnnói'].includes(key)) return 'user';
      if (['chatgptsaid','chatgptđãnói','chatgptđãtrảlời','chatgptnói'].includes(key)) return 'assistant';
    }
    return null;
  }
  const candidates=Array.from(root.querySelectorAll('h4,[role="heading"][aria-level="4"]'));
  const headings=candidates.filter(el=>author(el) && !el.closest('nav,pre,code,.markdown'));
  // Some ChatGPT builds flatten all turns into one accessibility list.
  // Use the boundaries between author headings without reading the composer.
  const useHeadings = headings.length > 0 && headings.length >= nodes.length;
  const turnsByRole=Array.from(root.querySelectorAll('[data-turn="user"],[data-turn="assistant"]')).filter(visible);
  const sources = useHeadings ? headings : nodes.length ? nodes : turnsByRole;
  const diagnostic = {roles:nodes.length, headings:headings.length, turns:root.querySelectorAll('[data-testid^="conversation-turn-"]').length,
    counts:[...candidates.map(el=>[el.textContent.length,el.innerText.length,el.children.length,el.parentElement.localName,el.closest('main')?'m':'x'].join('-')),...['main','h4','[role=heading]','[data-turn]','article','.markdown','[data-message-id]','iframe',roleSelector].map(s=>root.querySelectorAll(s).length)]};
  if (!sources.length || sources.length > 4000) return {diagnostic};
  let range, sourceForRange;
  const walk=makeWalker();
  const messages = [];
  for (const [index,source] of sources.entries()) {
    const role = useHeadings ? author(source) : (source.dataset.messageAuthorRole || source.dataset.turn);
    if (!['assistant','user'].includes(role) || (!useHeadings && source.parentElement.closest(roleSelector))) return {diagnostic};
    const flags = new Set();
    sourceForRange=source;
    let el=source;
    if (useHeadings) {
      const container=source.closest('[data-testid^="conversation-turn-"],[data-turn],article');
      let boundary=container && !container.contains(headings[index+1] || null) ? container : root;
      if (boundary===root) {
        for (let parent=source.parentElement;parent && parent!==root;parent=parent.parentElement) {
          if (parent.contains(headings[index+1] || headings[index-1] || null)) { boundary=parent; break; }
        }
      }
      range=document.createRange();
      range.selectNodeContents(boundary);
      range.setStartAfter(source);
      const next=headings[index+1];
      if (next && boundary.contains(next)) range.setEndBefore(next);
      else {
        const composer=boundary.querySelector('#prompt-textarea,[contenteditable=true],textarea');
        if (composer && range.intersectsNode(composer)) range.setEndBefore(composer.closest('form') || composer);
      }
      el=range.commonAncestorContainer;
    }
    const parts = Array.from(el.querySelectorAll(role==='assistant'?'.markdown':'.whitespace-pre-wrap'))
      .filter(n=>!n.parentElement.closest(role==='assistant'?'.markdown':'.whitespace-pre-wrap') && visible(n) && (!range || range.intersectsNode(n)));
    const blocks = (parts.length ? parts : [el]).map(n=>walk(n,flags,sourceForRange,range));
    if (role === 'assistant' && !parts.length && !useHeadings) flags.add('format');
    if (parts.length && el.querySelector('img,canvas,iframe,video')) flags.add('attachment');
    const turn=source.closest('[data-testid^="conversation-turn-"],[data-turn],article,[role=listitem]');
    const holder=source.closest('[data-message-id]') || turn?.querySelector('[data-message-id]');
    const item=source.closest('[aria-posinset][aria-setsize]');
    let marker;
    if(track) {
      const registry=globalThis.vxTurns ||= {nodes:new WeakMap(),serial:0};
      if(!registry.nodes.has(source)) registry.nodes.set(source,++registry.serial);
      marker=registry.nodes.get(source);
    }
    messages.push({role,marker, id:holder?.dataset.messageId || turn?.getAttribute('data-turn-id') || null,
      position:Number(item?.getAttribute('aria-posinset')) || null,
      total:Number(item?.getAttribute('aria-setsize')) || null, blocks, flags:[...flags]});

  }
  const turns = Array.from(root.querySelectorAll('[data-testid^="conversation-turn-"]')).filter(visible);
  const covered = new Set(sources.map(n=>n.closest('[data-testid^="conversation-turn-"]')));
  const gaps = turns.some(turn => !covered.has(turn));
  const streaming = !!root.querySelector('[data-testid="stop-button"],.result-streaming,[data-is-streaming="true"]');
  const loading=!!root.querySelector('main [aria-busy="true"],[data-testid="conversation-loading"]');
  return {diagnostic,loading,title:document.title.slice(0,240), messages, gaps, streaming};
}
module.exports = { readChatGPT };

// Executed only in the disposable history window. The user's view never scrolls.
function moveHistory(direction,gemini=false) {
  const first=gemini ? [...document.querySelectorAll('user-query,model-response')].find(el=>el.getClientRects().length && !el.closest('nav,aside,[hidden],[aria-hidden=true]')) : document.querySelector('[data-message-author-role],[data-testid^="conversation-turn-"],[data-turn]') ||
    [...document.querySelectorAll('h4,[role=heading][aria-level="4"]')].find(n=>
      /^(yousaid|chatgptsaid|bạnđã|chatgptđã|bạnnói|chatgptnói)/i.test(n.textContent.normalize('NFKC').replace(/[^\p{L}]/gu,'')));
  if (!first) return null;
  let scroller=first.parentElement;
  while (scroller && scroller!==document.scrollingElement) {
    if (scroller.scrollHeight>scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY)) break;
    scroller=scroller.parentElement;
  }
  scroller ||= document.scrollingElement;
  const {scrollTop,scrollHeight,clientHeight}=scroller;
  if (direction) scroller.scrollTo({top:direction<0?0:scrollTop+Math.max(1,Math.floor(clientHeight*0.8)),behavior:'instant'});
  return {top:scrollTop<=1,bottom:scrollHeight-clientHeight-scrollTop<=2,scrollHeight};
}
module.exports.moveHistory=moveHistory;
