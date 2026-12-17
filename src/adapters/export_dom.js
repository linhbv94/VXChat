'use strict';
// Serialized with each extractor. Keep per-read limits across all turns.
function createWalker() {
  let range, sourceForRange;
  const excluded = 'button,script,style,svg,noscript,template,textarea,input,select,[role="button"],[hidden],.sr-only,[aria-hidden="true"]';
  let size = 0, count = 0;
  function walk(el, flags, depth = 0) {
    if (depth > 80 || ++count > 150000) throw Error('limit');
    if (range && !range.intersectsNode(el)) return '';
    if (el.nodeType === 3) {
      size += el.data.length;
      return el.data;
    }
    if (el.nodeType !== 1 || (!el.contains(sourceForRange) && (el.matches(excluded) || el.matches('form,nav,aside,[contenteditable=true],#prompt-textarea,[role=toolbar],[role=textbox],footer,[data-testid=copy-turn-action-button]')))) return '';
    const tag = el.localName;
    if (el.matches('.katex,math, mjx-container')) {
      const value = el.querySelector('math')?.textContent || el.getAttribute('aria-label') || el.textContent;
      size+=value.length;
      flags.add('math');
      const math=el.querySelector('math')?.cloneNode(true);
      math?.querySelectorAll('annotation,annotation-xml').forEach(n=>n.remove());
      return {tag:'math',value:math?.textContent || value};
    }
    if (el.matches('img,video,audio,canvas,iframe,object,[data-testid*="attachment"]')) {
      flags.add('attachment');
      return {tag:'attachment'};
    }
    if (tag === 'pre' || tag === 'code') {
      const code = el.querySelector('code') || el;
      const language = (code.className || '').toString().match(/language-([\w+#.-]+)/)?.[1] || '';
      const copy = code.cloneNode(true);
      copy.querySelectorAll(excluded).forEach(n => n.remove());
      if (tag === 'pre' && code === el) flags.add('format');
      size+=copy.textContent.length;
      return {tag,language,value:copy.textContent};
    }
    const item = {tag, children:Array.from(el.childNodes,n => walk(n, flags, depth+1))};
    if (tag === 'a') {
      try {
        if (!el.hasAttribute('href')) throw Error();
        const u = new URL(el.getAttribute('href'),location.href);
        if (!/^https?:$/.test(u.protocol) || u.username || u.password ||
            /token|signature|credential|(?:^|[?&])(key|sig|auth|session|code)=/i.test(u.search+u.hash)) throw Error();
        item.href = u.href;
      } catch { flags.add('format'); }
    }
    if (tag === 'ol') item.start = el.start;
    if (tag === 'table' && el.querySelector('[rowspan],[colspan]')) flags.add('format');
    if (el.matches('.whitespace-pre-wrap,.whitespace-pre-line')) item.lines = true;
    return item;
  }
  return (el,flags,source,bounds)=>{
    range=bounds;
    sourceForRange=source;
    const result=walk(el,flags);
    if(size>8000000) throw Error('limit');
    return result;
  };
}
function readScript(reader,track=false) {
  return '('+reader.toString()+')('+track+',('+createWalker.toString()+'))';
}
module.exports={createWalker,readScript};
