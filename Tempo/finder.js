'use strict';
// Self-contained so Chrome can run this function in the isolated world of a selected tab.
// A pasted page is parsed in an inert template. No script is evaluated and no form is sent.
function findTempoLinks(config = {}) {
  const live = typeof config.html !== 'string';
  let root = document, page = live ? location.href : config.url;
  if (!live) {
    const template = document.createElement('template');
    template.innerHTML = config.html;
    root = template.content;
    for (const n of root.querySelectorAll('svg,script,style,noscript,template')) n.remove();
  }
  function http(value, base = page) {
    try {
      if (!value || value.length > 16384 || /^[#?]$/.test(value) || value.startsWith('#')) return '';
      const url = new URL(value,base);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
      return url.href;
    } catch { return ''; }
  }
  const base = (live ? document.baseURI : http(root.querySelector('base[href]')?.getAttribute('href'))) || page;
  const clean = s => (s || '').replace(/[\p{Cf}\p{Cc}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,128);
  const title = clean(live ? document.title : root.querySelector('title')?.textContent);
  const cue = /download|herunterlad|runterlad|hier laden|jetzt laden|speichern|installer|installation|setup|direktlink|portable|télécharg|descarga|scarica|baixar|下载|ダウンロード|скачать/i;
  const platform = /\b(windows|win(?:32|64)|x86|x64|amd64|arm64|mac\s?os|linux|android|ios|ubuntu)\b/i;
  const file = /\.(?:zip|tar(?:\.(?:gz|bz2|xz|zst))?|rar|7z|gz|bz2|tgz|xz|zst|iso|img|dmg|pkg|msi|msix(?:bundle)?|appx(?:bundle)?|exe|apk|deb|rpm|appimage|bin|pdf|epub|docx?|pptx?|xlsx?|odt|csv|json|txt|mp[34]|mov|mkv|avi|webm|flac|wav|m4a|psd|blend|onnx|gguf|safetensors|jar|whl|dmg|ipa|torrent)(?:$|[?&#])/i;
  const selector = 'a,area[href],button,[role="button"],input[type="submit"],input[type="button"],[data-href],[data-url],[data-download],[data-download-url],[data-file],[data-link],[onclick],[ng-click],[class*="download" i],[id*="download" i]';
  const all = new Map(), roots = [root];
  let scanned=0;
  for (const scope of roots) {
    if (live && roots.length<40) {
      for (const el of scope.querySelectorAll('*')) {
        if (el.shadowRoot && roots.length<40) roots.push(el.shadowRoot);
        if (el.localName==='iframe' && roots.length<40) {
          try { if (el.contentDocument) roots.push(el.contentDocument); } catch {}
        }
      }
    }
    for (const el of scope.querySelectorAll(selector)) {
      if (++scanned > 6000) break;
      if (el.matches('script,style,template,textarea,select,option,input:not([type="submit"],[type="button"])') ||
          el.closest('[hidden],[inert],noscript,template,[aria-hidden="true"]')) continue;
      if (live && (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden')) continue;
      const attr = name => (el.getAttribute(name) || '').trim();
      const text = clean(el.matches('input') ? attr('value') : (live ? el.innerText : el.textContent)) ||
                   clean(attr('aria-label') || attr('title') || el.querySelector('img')?.alt);
      const sem = [attr('id'),attr('class'),attr('aria-label'),attr('title')].join(' ');
      const raw = attr('href');
      let href = raw;
      for (const name of ['data-download-url','data-download','data-href','data-url','data-file','data-link']) {
        const value = attr(name);
        if (value && (/^(https?:\/\/|\.{0,2}\/)/i.test(value) || file.test(value))) { href = value; break; }
      }
      if ((!href || /^javascript:|^#/.test(href)) && !el.closest('form')) {
        // Match only a literal URL. Never replay a page's handler or submit its data.
        const m = attr('onclick').match(/(?:\blocation(?:\.href)?\s*=\s*|\b(?:window\.open|location\.assign)\(\s*)(["'])([^"'\\\s]+)\1/);
        if (m) href=m[2];
      }
      const special = /^(?:blob|data):/i.test(raw);
      const frameBase = live ? el.baseURI : base;
      let url = special ? '' : http(href,frameBase);
      if (url && url.split('#')[0] === page.split('#')[0]) url='';
      const path = url ? new URL(url).pathname : '';
      const direct = !!url && (el.hasAttribute('download') || file.test(url) || !!attr('data-download-url'));
      const useful = cue.test(text) || cue.test(sem) || /\/(?:dl|downloads?|releases\/download|installer)(?:[/.?_-]|$)/i.test(path);
      const control = el.matches('a,area,button,input,[role=button],[onclick],[ng-click],[data-download],[data-url],[data-download-url],[data-file],[data-href],[data-link]') ||
                      (text.length<72 && cue.test(text) && !el.querySelector('a,button,[role="button"],input,div,p') && cue.test(sem));
      if (!control || (!direct && !useful && !special && !(platform.test(text) && /download|herunterlad/i.test(title+' '+page)))) continue;
      if (!url && !text && !special) continue;
      if (/\b(?:advertisement|werbung|sponsored)\b/i.test(sem) || el.closest('[rel~="sponsored"]')) continue;
      if (!direct && !special && !url && !el.matches('button,input,[role=button],[onclick],[ng-click],a') && el.closest('a,button,[role=button]')) continue;
      const kind = direct ? 'file' : url ? 'page' : 'button';
      const name = clean(text || attr('download') || path.split('/').pop() || 'Download');
      const key = url || 'button:'+name.toLowerCase();
      const win = /\b(?:windows|win(?:32|64)|amd64|x64)\b/i.test(name + ' ' + path.replace(/[_.-]/g,' '));
      const info = {name, url, kind, id:attr('id').slice(0,100), form:!!el.closest('form'), special,
        score:(direct ? 105 : 0)+(cue.test(name) ? 42 : 0)+(win ? 35 : 0)+
              (/\.(exe|msi|msix|zip|7z|iso)$/i.test(path)?14:0)+
              (url && new URL(url).origin===new URL(page).origin ? 6 : 0)+
              (el.matches('button,[role="button"]')?7:0) - (/arm64|armv8|win32|\.asc$|\.sig$|\.json$/i.test(name+path)?16:0)};
      if (!all.has(key) || all.get(key).info.score < info.score) all.set(key,{el,info});
    }
  }
  if (config.focus && live) {
    const f = config.focus;
    const match = [...all.values()].find(({info:i})=>i.kind===f.kind && (f.id && f.id===i.id || f.name===i.name));
    if (!match) return false;
    const el = match.el;
    el.ownerDocument.defaultView.frameElement?.scrollIntoView({block:'center'});
    el.scrollIntoView({block:'center',inline:'nearest',behavior:'smooth'});
    el.animate([{outline:'4px solid #354df1',outlineOffset:'7px',boxShadow:'0 0 0 9px #8aa8ff55'},
                {outline:'4px solid #6487ff',outlineOffset:'3px',boxShadow:'0 0 0 4px #8aa8ff33'}],
               {duration:900,iterations:10,direction:'alternate'});
    return true;
  }
  return {page,title,items:[...all.values()].map(x=>x.info).sort((a,b)=>b.score-a.score).slice(0,120)};
}
