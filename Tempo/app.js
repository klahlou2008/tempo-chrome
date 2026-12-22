'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const extension = location.protocol === 'chrome-extension:' && !!globalThis.chrome?.runtime?.id;
  const input = $('link'), mode = $('mode');
  let info, transfer, timer, saving = false, checking = false, busy = false;
  let points = [], recent = [], probe;
  const format = (v, places=1) => v.toLocaleString('en-US',{maximumFractionDigits:places});
  function bytes(n) {
    const i = Math.max(0, Math.min(4, Math.floor(Math.log10(Math.max(1,n))/3)));
    return format(n / 1000**i, i === 3 ? 2 : 1) + ' ' + ['B','kB','MB','GB','TB'][i];
  }
  function time(t) {
    if (!isFinite(t) || t < 0) return '–';
    t = Math.ceil(t);
    if (t < 60) return t + ' sec';
    if (t < 3600) return Math.floor(t/60) + ' min ' + t%60 + ' sec';
    return Math.floor(t/3600) + ' hr ' + Math.floor(t%3600/60) + ' min';
  }
  function modal(section, title) {
    $('modalHeading').textContent = title;
    for (const id of ['guideText','how','sites']) $(id).hidden = id !== section;
    $('helpBox').showModal();
    $('helpBox').scrollTop = 0;
  }
  $('guide').onclick = () => modal('guideText','Quick guide');
  $('install').onclick = () => modal('how','Set up the extension');
  $('install').hidden = extension;
  $('revoke').hidden = !extension;
  $('browserNote').hidden = extension;
  if (location.protocol === 'file:') {
    let path = decodeURIComponent(new URL('.', location.href).pathname);
    if (/^\/[a-z]:\//i.test(path)) path = path.slice(1).replaceAll('/', '\\');
    $('copyPath').hidden = false;
    $('copyPath').onclick = async () => {
      try {
        await navigator.clipboard.writeText(path);
        $('copyPath').textContent = 'Path copied';
        setTimeout(() => { $('copyPath').textContent = 'Copy folder path'; }, 2500);
      } catch {
        window.prompt('Copy the folder path with Ctrl + C.', path);
      }
    };
  }
  $('helpBox').querySelector('.close').onclick = () => $('helpBox').close();
  $('helpBox').onclick = e => {
    if (e.target !== $('helpBox')) return;
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
  };
  async function sites() {
    const {origins,permissions} = await chrome.permissions.getAll();
    $('hosts').replaceChildren();
    const list=origins.map(origin=>[origin,{origins:[origin]}]);
    if(permissions.includes('downloads')) list.push(['Chrome downloads',{permissions:permissions.filter(p=>p==='downloads'||p==='downloads.open')}]);
    if(permissions.includes('downloads.open')) list.push(['Open files',{permissions:['downloads.open']}]);
    for (const [origin,permission] of list) {
      const row = document.createElement('div'), label = document.createElement('span'), button = document.createElement('button');
      row.className = 'siterow';
      label.textContent = origin;
      button.textContent = 'Remove'; button.className = 'inline';
      button.onclick = async () => { await chrome.permissions.remove(permission); await sites(); };
      row.append(label,button); $('hosts').append(row);
    }
    if (!list.length) $('hosts').textContent = 'No permissions granted.';
  }
  $('revoke').onclick = async () => { await sites(); modal('sites','Manage permissions'); };
  const browser=TempoBrowser({extension,bytes,notice,check,showSetup,modal});

  function notice(text, url) {
    $('message').textContent = text;
    $('regular').hidden = !url;
    if (url) $('regular').href = url; else $('regular').removeAttribute('href');
    $('notice').hidden = !text;
  }
  input.oninput = () => { notice(''); browser.clearScan(); };
  $('paste').onclick = async () => {
    try {
      input.value = (await navigator.clipboard.readText()).trim();
      input.dispatchEvent(new Event('input'));
    } catch { notice('Press Ctrl + V to paste your link.'); }
    input.focus();
  };
  function showSetup(on) {
    $('intro').hidden = $('setup').hidden = !on;
    $('task').hidden = on;
    $('revoke').hidden = !extension || !on;
    $('install').hidden = extension || !on;
    if (on) {
      $('meter').hidden = true;
      document.title = 'Tempo · Download manager';
      browser.compact();
      if(!browser.isHistory()){input.focus({preventScroll:true}); input.select();}
    }
  }
  function badge(text, state='') {
    $('badge').textContent = text;
    $('badge').dataset.state = state;
  }
  function toggleProbe(on) {
    checking = on;
    browser.setBusy(on);
    input.disabled = mode.disabled = $('paste').disabled = on;
    $('check').querySelector('span').textContent = on ? 'Cancel' : 'Check link';
  }
  $('form').onsubmit = e => {
    e.preventDefault();
    if (checking) { probe.abort(); return; }
    const raw=input.value.trim();
    if(/^chrome:\/\/downloads(?:[/?#]|$)/i.test(raw)) return browser.historyView();
    if(/^(blob|data):/i.test(raw)) {
      notice('Your browser creates this file. Start it on the original site, then choose “Chrome downloads”.');
      return;
    }
    if(/^http:\/\//i.test(raw)) {
      try {
        const u=new URL(raw);
        if(!u.username && !u.password && u.protocol==='http:') {
          notice('This address uses unencrypted HTTP. Open it in Chrome and click Tempo there. Parallel downloads require HTTPS.',u.href);
          return;
        }
      } catch {}
    }
    check(input.value);
  };
  async function check(value, original=null) {
    if(checking || transfer) return;
    let url;
    notice('');
    probe = new AbortController();
    try {
      url = Tempo.link(value);
      if (!window.showSaveFilePicker || !AbortSignal.any)
        throw new Tempo.Problem('Open Tempo in a recent desktop version of Chrome.');
      toggleProbe(true);
      if (extension) {
        const host = new URL(url).hostname;
        const ok = await chrome.permissions.request({origins:['https://' + host + '/*']});
        if (!ok) throw new Tempo.Problem('Allow access to this site so Tempo can check the link.');
      }
      probe.signal.throwIfAborted();
      info = await Tempo.inspect(url, probe.signal, true);
      probe.signal.throwIfAborted();
      if(info.scan) {browser.renderScan(info.scan);info=null;return;}
      const installer=/\.(exe|msi|msix|msixbundle|pkg|dmg|appx)$/i.test(info.name);
      if(installer) info.regular='Chrome handles installation files and applies its own download checks.';
      $('name').textContent = info.name;
      $('source').textContent = info.host + (info.size?'  ·  ' + bytes(info.size):'');
      badge(info.regular?'Chrome':'Parallel available');
      $('state').textContent = info.regular ? info.regular+' '+(original ? 'You can keep the original download in Chrome.' :
        installer&&extension ? 'Open the installer from “Chrome downloads” once it finishes.' : 'Confirm the download in Chrome.') :
        'Choose a new file name and keep this tab open. Tempo checks the file version for every part.';
      $('originNote').hidden=!original || !!info.regular;
      $('originNote').textContent=original && !info.regular ?
        'Chrome has already downloaded '+bytes(original.bytesReceived||0)+'. Tempo starts from zero and leaves the original alone. You can pause it in Chrome first.' : '';
      $('native').hidden=!!original;
      $('native').className=info.regular?'primary':'secondary';
      $('native').textContent=extension?'Download with Chrome':'Open in Chrome';
      $('reset').textContent = 'Back';
      $('start').hidden = !!info.regular; $('pause').hidden = true;
      $('start').textContent=original?'Start from zero':'Save and start';
      $('start').disabled = $('native').disabled = $('reset').disabled = false;
      showSetup(false);
      window.scrollTo(0,0);
      $(info.regular?(original?'reset':'native'):'start').focus();
    } catch (e) {
      if (probe.signal.aborted) return;
      const fallback = extension ?
        'Access failed. Open the site and click Tempo there. For sign-ins or one-time links, use the original button.' :
        'This site is unreachable or blocks local pages. Try the Tempo extension on the original site.';
      notice(e instanceof Tempo.Problem ? e.message : e.name === 'TimeoutError' ? 'The server took too long to respond.' : fallback, original?null:url);
      $('notice').scrollIntoView({block:'nearest'});
    } finally { toggleProbe(false); }
  }
  $('native').onclick=async()=>{
    $('native').disabled=$('reset').disabled=$('start').disabled=true;
    try { await browser.nativeDownload(info); }
    catch(e) {
      showSetup(true);
      notice(e instanceof Tempo.Problem?e.message:'The download was canceled or blocked by Chrome.',info.url);
    } finally { $('native').disabled=$('reset').disabled=$('start').disabled=false; }
  };

  function graph() {
    const el = $('graph');
    if (!el.clientWidth) return;
    const dpr = devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight;
    el.width = w*dpr; el.height = h*dpr;
    const c = el.getContext('2d');
    c.scale(dpr,dpr);
    c.strokeStyle = '#e5eaf7';
    for (let y=8; y<h; y+=27) { c.beginPath(); c.moveTo(0,y+.5); c.lineTo(w,y+.5); c.stroke(); }
    const max = Math.max(...points, 1);
    if (points.length < 2) return;
    const x = i => w*i/(points.length-1);
    c.beginPath();
    points.forEach((v,i) => c.lineTo(x(i),h-4-(h-13)*v/max));
    c.lineJoin = 'round'; c.lineWidth = 2.4; c.strokeStyle = '#354df1'; c.stroke();
    c.lineTo(x(points.length-1),h); c.lineTo(0,h); c.closePath();
    const g = c.createLinearGradient(0,0,0,h);
    g.addColorStop(0,'#576aff44');g.addColorStop(1,'#576aff04');
    c.fillStyle = g; c.fill();
  }
  window.addEventListener('resize', graph);
  function paint(done = false) {
    const d = transfer;
    const percent = done ? 100 : Math.min(99.9,100*d.done/info.size);
    const t = d.seconds;
    recent.push([t,d.done]);
    while (recent.length > 2 && recent[1][0] <= t-3.5) recent.shift();
    const speed = done ? info.size / Math.max(.001,t) :
      (d.done - recent[0][1])/Math.max(.001,t-recent[0][0]);
    $('percent').textContent = format(percent) + ' %';
    document.title = $('percent').textContent + ' · Tempo';
    $('portion').textContent = bytes(d.done) + ' of ' + bytes(info.size);
    $('fill').style.width = percent + '%';
    $('rateLabel').textContent = done ? 'Average speed' : 'Speed';
    $('rate').textContent = speed ? bytes(speed) + '/s' : '–';
    $('timeLabel').textContent = done ? 'Elapsed' : 'Remaining';
    $('eta').textContent = done ? time(t) : speed ? time((info.size-d.done)/speed) : '–';
    $('streams').textContent = d.active;
    if (!done) {
      points.push(speed); if (points.length>90) points.shift();
      const status = {
        fixed: d.mode === 1 ? 'One request at a time.' : 'Up to ' + d.mode + ' simultaneous requests.',
        warm: 'Starting the speed test …', one:'Measuring one request …',
        ramp:'Adding more requests …', many:'Measuring combined speed …',
        chosen: d.limit === 1 ? 'One request is enough. The other parts will finish first.' :
          'Four requests were faster. Continuing in parallel.'
      }[d.phase];
      const detail = status + (d.retries ? ' Retries so far: ' + d.retries + '.' : '');
      if ($('state').textContent !== detail) $('state').textContent = detail;
    }
    graph();
  }

  function paused(message) {
    badge('Paused','paused');
    $('state').textContent = message || 'Keep this tab open to retain your progress.';
    $('streams').textContent = '0'; $('rate').textContent = $('eta').textContent = '–';
    $('pause').disabled = $('reset').disabled = false;
    $('pause').textContent = 'Resume';
    busy = false;
  }
  async function run() {
    const d = transfer;
    busy = true;
    $('meter').hidden = false;
    $('start').hidden = true;
    $('native').hidden = $('originNote').hidden = true;
    $('reset').textContent = 'Cancel';
    $('pause').hidden = false;
    $('pause').disabled = $('reset').disabled = false;
    $('pause').textContent = 'Pause';
    badge('Downloading');
    recent = [[d.seconds,d.done]];
    paint();
    timer = setInterval(paint,500);
    try {
      const complete = await d.run();
      clearInterval(timer);
      paint();
      if (!complete) { paused(); return; }
      $('pause').disabled = $('reset').disabled = true;
      $('state').textContent = 'Chrome is finishing the file …';
      saving = true;
      await d.file.close();
      paint(true);
      badge('Saved','done');
      $('state').textContent = 'The file was saved successfully.' + (d.phase==='chosen'
        ? '\nOne request averaged ' + bytes(d.baseRate) + '/s, four averaged ' + bytes(d.multiRate) + '/s.' : '');
      $('pause').hidden = true;
      $('reset').disabled = false;
      $('reset').textContent = 'New download';
      transfer = null;
      document.title = 'Saved · Tempo';
      busy = saving = false;
    } catch (e) {
      clearInterval(timer);
      if (e.recoverable) {
        d.mode = 1; d.limit = 1; d.phase = 'fixed';
        paused(e.message + ' Tempo will use one request when you resume.');
        return;
      }
      await d.file.abort().catch(() => {});
      transfer = null;
      saving = busy = false;
      showSetup(true);
      notice(e instanceof Tempo.Problem ? e.message : 'Could not save the file. Check free space, file type and permissions.',info.url);
    }
  }
  $('start').onclick = async () => {
    $('start').disabled = $('reset').disabled = $('native').disabled = true;
    try {
      const handle = await window.showSaveFilePicker({suggestedName:info.name, startIn:'downloads'});
      if ((await handle.getFile()).size > 0) throw new Tempo.Problem('This file already contains data. Choose a new name.');
      const writer = await handle.createWritable({keepExistingData:false,mode:'exclusive'});
      $('name').textContent = handle.name;
      transfer = new Tempo.Transfer(info,writer,+mode.value,extension);
      points = [];
      await run();
    } catch (e) {
      if (e.name !== 'AbortError') {
        showSetup(true);
        notice(e instanceof Tempo.Problem ? e.message : 'Chrome blocked this location or file type. Try another folder or download in Chrome.',info.url);
      }
    } finally { $('start').disabled = $('reset').disabled = $('native').disabled = false; }
  };
  $('pause').onclick = () => {
    if (busy) {
      $('pause').disabled = $('reset').disabled = true;
      transfer.pause();
    } else run();
  };
  $('reset').onclick = async () => {
    if (saving) return;
    if (transfer) {
      if (!confirm('Cancel the download and discard all progress?')) return;
      $('pause').disabled = $('reset').disabled = true;
      if (busy) {
        transfer.pause();
        while (busy) await new Promise(resolve => setTimeout(resolve,30));
      }
      if (transfer) await transfer.file.abort().catch(() => {});
    }
    if (!transfer && $('reset').textContent === 'New download') {
      input.value='';
      browser.clearScan();
      $('webTab').click();
    }
    transfer = null; info = null;
    $('reset').disabled = false;
    showSetup(true);
  };
  window.addEventListener('beforeunload', e => {
    if (transfer || saving) { e.preventDefault(); e.returnValue = true; }
  });
})();
