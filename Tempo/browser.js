'use strict';
globalThis.TempoBrowser = function({extension,bytes,notice,check,showSetup,modal}) {
  const $ = id=>document.getElementById(id);
  const input=$('link'), hist=$('chromePanel'), results=$('results');
  let current=null, tabId=null, polling=0, loading=false, requested=0, pinned=null, querying=false;
  const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function element(tag,cls,text) {
    const node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text) node.textContent=text;
    return node;
  }
  function button(label,fn,primary=false) {
    const b=element('button',primary?'action accent':'action',label);
    b.type='button';
    b.onclick=async()=>{
      if(b.disabled || loading) return;
      b.disabled=true;
      try { await fn(b); }
      catch (e) {
        const msg=e instanceof Tempo.Problem ? e.message : 'Chrome could not complete this action. Refresh or open the download in Chrome.';
        if (hist.hidden) notice(msg); else feedback(msg);
      } finally { b.disabled=false; }
    };
    return b;
  }
  function line(label,detail,type) {
    const row=element('div','entry'), icon=element('span','type',type), body=element('div','summary');
    body.append(element('strong','',label),element('small','',detail));
    const actions=element('div','entryActions');
    row.append(icon,body,actions);
    return {row,actions,body};
  }
  const parseURL=s=>{
    try {
      const u=new URL(s);
      if (['http:','https:'].includes(u.protocol) && !u.username && !u.password) return u;
    } catch {}
    return null;
  };
  function compact() {
    const small=!hist.hidden || !results.hidden;
    $('intro').hidden=$('setup').hidden || small;
    $('setup').classList.toggle('compact',small);
  }
  function tab(history) {
    clearInterval(polling);
    ++requested;
    hist.hidden=!history;
    $('form').hidden=history;
    $('webTab').setAttribute('aria-pressed',String(!history));
    $('chromeTab').setAttribute('aria-pressed',String(history));
    results.hidden=history || !current;
    notice('');
    compact();
  }
  function clearScan() {
    current=null; tabId=null;
    results.hidden=true;
    compact();
  }
  function drawScan() {
    const q=$('filter').value.toLowerCase().trim();
    const box=$('matches');
    box.replaceChildren();
    const list=current.items.filter(i=>[i.name,parseURL(i.url)?.hostname].join(' ').toLowerCase().includes(q));
    let offset=0;
    function more() {
      const batch=list.slice(offset,offset+8);
      for(const entry of batch) {
        const u=parseURL(entry.url);
        const kind=entry.kind;
        const suffix=(u?.pathname.match(/\.([a-z0-9]{2,5})$/i)||[])[1];
        const type=kind==='button'?'↗':kind==='file'&&suffix?suffix.toUpperCase():kind==='file'?'FILE':'LINK';
        const origin=u?.hostname||new URL(current.page).hostname;
        const tag=entry.special?'Browser generated':entry.form && !u?'Form on original site':
          kind==='button'?'Button on original site':kind==='file'?'File link':'Possible download';
        const {row,actions}=line(entry.name,origin+' · '+tag,type);
        if(u && u.protocol==='https:') {
          actions.append(button(kind==='file'?'Check file':'Check',()=>check(u.href),true));
        } else if (u) {
          actions.append(button('Open site',()=>window.open(u.href,'_blank','noopener,noreferrer')));
        } else {
          actions.append(button('Show button',()=>locate(entry),true));
        }
        box.append(row);
      }
      offset+=batch.length;
      if(offset<list.length) {
        const next=button('More results ('+(list.length-offset)+')',()=>{next.remove();more();});
        next.classList.add('more');
        box.append(next);
      }
    }
    more();
    if(q && !list.length) box.append(element('p','fineprint','No results match this filter.'));
  }
  function renderScan(scan,id=null) {
    if(!parseURL(scan.page)) return;
    current=scan; tabId=id;
    tab(false);
    input.value=scan.page;
    const n=scan.items.length;
    $('found').textContent=n ? (n===120?'Up to ':'')+n+' possible download'+(n===1?'':'s') : 'No downloads found';
    $('foundOn').textContent=new URL(scan.page).hostname+(scan.title?' · '+scan.title:'');
    $('filter').hidden=n<=5;
    $('filter').value='';
    $('liveScan').hidden=!extension;
    $('liveScan').textContent=tabId?'Scan again':'Scan in tab';
    $('scanHint').textContent=n ?
      scan.items.some(i=>i.kind==='button') ?
      'Some sites create a link when you click. Choose “Show button” to find it on the original site. Once started, look under “Chrome downloads”.' :
      'Check the source and choose a file. You confirm before the download starts.' :
      extension ? 'Open the site and click Tempo once it loads. If the link only appears after a click, check “Chrome downloads”.' :
      'Use the extension to scan an open tab or view existing downloads.';
    drawScan();
    window.scrollTo(0,0);
  }
  $('filter').oninput=()=>{if(current) drawScan();};
  async function locate(focus) {
    const target=current;
    if(!target) return;
    if(!extension) {
      if(focus) window.open(target.page,'_blank','noopener,noreferrer');
      else modal('how','Set up the extension');
      return;
    }
    let id=tabId;
    let liveTab=id && await chrome.tabs.get(id).catch(()=>null);
    if(!liveTab || !liveTab.url || liveTab.url.split('#')[0]!==target.page.split('#')[0]) {
      liveTab=await chrome.tabs.create({url:target.page,active:!!focus});
      tabId=id=liveTab.id;
    } else if(focus) {
      await chrome.tabs.update(id,{active:true});
      await chrome.windows.update(liveTab.windowId,{focused:true}).catch(()=>{});
    }
    if (focus) {
      $('scanHint').textContent='Start the download on the original site, then select “Chrome downloads” here.';
      if(await chrome.permissions.contains({permissions:['downloads']})) await historyView(false);
    }
    for(let i=0;i<18;i++) {
      if(target!==current) return;
      const t=await chrome.tabs.get(id).catch(()=>null);
      if(!t) break;
      if(t.status==='complete' && t.url && new URL(t.url).origin===new URL(target.page).origin) {
        let found;
        try {
          const [frame]=await chrome.scripting.executeScript({target:{tabId:id},func:findTempoLinks,args:[{focus:focus||null}]});
          found=frame?.result;
        } catch { break; }
        if(focus && found) return;
        if(!focus && found && (found.items.length || i>=6)) {
          renderScan(found,id);
          return;
        }
      }
      await wait(450);
    }
    if(!focus) await chrome.tabs.update(id,{active:true}).catch(()=>{});
    if(hist.hidden) notice('Click Tempo again after the page loads. The site may have changed.');
  }
  $('liveScan').onclick=async()=>{
    $('liveScan').disabled=true;
    try { await locate(null); } catch { notice('Click Tempo on the original site.'); }
    finally { $('liveScan').disabled=false; }
  };
  function feedback(text) {
    $('feedback').textContent=text;
    $('feedback').hidden=!text;
  }
  const cleanName=(item,u)=> (item.filename?.split(/[\\/]/).pop() || u?.pathname.split('/').pop() || 'Download').replace(/[\p{Cf}\p{Cc}]/gu,'');
  const protectedItem=d=> (d.danger && d.danger!=='safe') || ['FILE_VIRUS_INFECTED','FILE_BLOCKED','FILE_SECURITY_CHECK_FAILED'].includes(d.error);
  function historyRow(item,canOpen) {
    const url=parseURL(item.finalUrl || item.url);
    const name=cleanName(item,url);
    const state=item.state, active=state==='in_progress', complete=state==='complete';
    const blocked=protectedItem(item);
    const type=blocked?'Review in Chrome':complete?'Complete':item.paused?'Paused':active?'Downloading':item.error==='USER_CANCELED'?'Canceled':'Interrupted';
    const progress=bytes(item.bytesReceived||0)+(item.totalBytes>0 && !complete?' of '+bytes(item.totalBytes):'');
    const {row,actions,body}=line(name,[type,progress,url?.hostname||'Browser file'].join(' · '),blocked?'!':complete?'✓':item.paused?'Ⅱ':'↓');
    row.dataset.id=item.id;
    if(active && item.totalBytes>0) {
      const bar=element('progress');
      bar.max=item.totalBytes; bar.value=item.bytesReceived;
      bar.setAttribute('aria-label','Progress for '+name);
      body.append(bar);
    }
    if(blocked) {
      actions.append(button('Review in Chrome',()=>chrome.tabs.create({url:'chrome://downloads/'})));
      return row;
    }
    if(active && !item.paused) actions.append(button('Pause',async()=>{ await chrome.downloads.pause(item.id); await refresh(); }));
    else if(item.canResume && !complete) actions.append(button('Resume',async()=>{ await chrome.downloads.resume(item.id); await refresh(); },true));
    if(complete && item.exists!==false) {
      actions.append(button('Show in folder',()=>chrome.downloads.show(item.id)));
      if(/\.(exe|msi|msix|msixbundle|dmg|pkg|zip|7z|rar|pdf)$/i.test(name)) {
        const installer=/\.(exe|msi|msix|msixbundle|pkg)$/i.test(name);
        actions.append(button(installer?'Open installer':'Open file',async()=>{
          if(!canOpen) {
            const accepted=await chrome.permissions.request({permissions:['downloads','downloads.open']});
            feedback(accepted?'Permission granted. Click the open button again if you trust this file.':'You can open the file in Chrome.');
            await refresh();
            return;
          }
          if(!window.confirm(name+'\n'+(url?.hostname || 'Local browser file')+'\n\n'+(installer?'Open the installer now? Follow the prompts on your device.':'Open this file now?'))) return;
          await chrome.downloads.open(item.id);
        },true));
      }
    }
    if(url?.protocol==='https:') {
      actions.append(button('Copy link',async b=>{
        await navigator.clipboard.writeText(url.href);
        b.textContent='Copied';
        setTimeout(()=>{b.textContent='Copy link';},1600);
      }));
      if(!complete) actions.append(button('Check in Tempo',()=>check(url.href,item),true));
    }
    return row;
  }
  async function refresh() {
    if(querying || hist.hidden || $('setup').hidden || !extension) return;
    const rev=requested;
    querying=true;
    try {
      const perms=await chrome.permissions.getAll();
      if(rev!==requested) return;
      if(!perms.permissions.includes('downloads')) {
        clearInterval(polling);
        $('historyList').replaceChildren(); $('grant').hidden=false;
        $('historyHint').textContent='Allow access to your Chrome downloads to see them here.';
        return;
      }
      const api=chrome.downloads;
      const [active,recent,pin]=await Promise.all([
        api.search({state:'in_progress',limit:40,orderBy:['-startTime']}),
        api.search({limit:10,orderBy:['-startTime']}),
        pinned==null ? [] : api.search({id:pinned})
      ]);
      if(rev!==requested || hist.hidden || $('setup').hidden) return;
      const rows=[...new Map([...pin,...active,...recent].filter(d=>!d.incognito).map(d=>[d.id,d])).values()];
      const box=$('historyList');
      $('grant').hidden=true;
      $('historyHint').textContent=rows.length?'Active and recent downloads':'No downloads yet. Start one on the original site.';
      const canOpen=perms.permissions.includes('downloads.open');
      const items=rows.map(d=>{
        const old=box.querySelector('[data-id="'+d.id+'"]');
        const next=historyRow(d,canOpen);
        if(old && old.isEqualNode(next) && old._canOpen===canOpen && old._url===(d.finalUrl||d.url)) return old;
        next._canOpen=canOpen; next._url=d.finalUrl||d.url;
        return next;
      });
      // Keep action buttons stable when only byte counts change.
      items.forEach((item,i)=>{
        const old=box.children[i];
        if(item===old) return;
        if(old && old.dataset.id===item.dataset.id && old._canOpen===canOpen && old._url===item._url &&
           old.querySelector('strong').textContent===item.querySelector('strong').textContent &&
           old.lastChild.isEqualNode(item.lastChild)) {
          old.children[1].replaceWith(item.children[1]);
        } else if(old) old.replaceWith(item);
        else box.append(item);
      });
      while(box.children.length>items.length) box.lastChild.remove();
    } catch { feedback('Unable to read downloads. Refresh this view.'); }
    finally { querying=false; }
  }
  async function historyView(prompt=true) {
    if(!extension) { modal('how','Set up Chrome downloads'); return; }
    tab(true); feedback('');
    const rev=requested;
    try {
      const has=prompt ? await chrome.permissions.request({permissions:['downloads']}) :
                         await chrome.permissions.contains({permissions:['downloads']});
      if(rev!==requested) return;
      if(!has) {
        $('historyList').replaceChildren();
        $('grant').hidden=false;
        $('historyHint').textContent='Allow download access to see your Chrome downloads here.';
        return;
      }
      $('grant').hidden=true;
      await refresh();
      if (rev===requested) polling=setInterval(()=>{if(!document.hidden)refresh();},1500);
    } catch { $('grant').hidden=false; feedback('Chrome did not grant download access.'); }
  }
  $('chromeTab').onclick=$('grant').onclick=()=>historyView(true);
  $('refresh').onclick=()=>historyView(true);
  $('webTab').onclick=()=>{tab(false);input.focus();};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && !hist.hidden) refresh();});
  if(extension) {
    $('subtitle').textContent='Paste a website address or click Tempo on the page. You can also check downloads already running in Chrome.';
    chrome.permissions.onRemoved.addListener(p=>{
      if(!p.permissions?.includes('downloads')) return;
      $('historyList').replaceChildren();
      if(!hist.hidden) historyView(false);
    });
    if(/^#[\da-f-]{36}$/.test(location.hash)) {
      const key=location.hash.slice(1);
      history.replaceState(null,'',location.pathname);
      chrome.storage.session.get(key).then(async data=>{
        const x=data[key];
        await chrome.storage.session.remove(key);
        if(!x || input.value) return;
        if(x.scan) renderScan(x.scan,x.tabId);
        else if(x.downloads) historyView(false);
        else input.value=x.url||'';
      });
    }
  }
  async function nativeDownload(info) {
    if(!extension) {
      window.open(Tempo.link(info.url),'_blank','noopener,noreferrer');
      return;
    }
    if(!await chrome.permissions.request({permissions:['downloads']}))
      throw new Tempo.Problem('Allow access to Chrome downloads or open the link in Chrome.');
    pinned=await chrome.downloads.download({url:Tempo.link(info.url),saveAs:true,conflictAction:'uniquify'});
    showSetup(true); await historyView(false);
    feedback('Chrome is handling this download. You can show it in its folder when it finishes.');
  }
  return {renderScan,clearScan,compact,historyView,nativeDownload,
    setBusy(v) {
      loading=v;
      for(const id of ['webTab','chromeTab','liveScan','refresh']) $(id).disabled=v;
    },
    isHistory:()=>!hist.hidden
  };
};
