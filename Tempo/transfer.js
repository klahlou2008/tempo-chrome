'use strict';
(() => {
  const M = 1024 * 1024;
  const options = {cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'};
  class Problem extends Error {
    constructor(message, recoverable = false, retry = false) {
      super(message);
      this.recoverable = recoverable;
      this.retry = retry;
    }
  }

  function link(text) {
    text = text.trim();
    if (/^(?:[\p{L}\d-]+\.)+[\p{L}\d-]+(?::\d+)?(?:[/?#]|$)/u.test(text)) text='https://'+text;
    let u;
    try { u = new URL(text.trim()); } catch {}
    if (!u || u.protocol !== 'https:' || u.username || u.password)
      throw new Problem('Enter a website or HTTPS file link without embedded credentials.');
    return u.href;
  }

  function filename(response) {
    const header = response.headers.get('content-disposition') || '';
    const star = header.match(/(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i);
    const plain = header.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
    let name = star?.[1] || plain?.[1] || plain?.[2] || new URL(response.url).pathname;
    try { name = decodeURIComponent(name); } catch {}
    name = name.split(/[\\/]/).pop().replace(/[\p{Cf}\p{Cc}<>:"|?*]/gu, '').trim().replace(/^[. ]+|[. ]+$/g, '');
    if (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)) name = '_' + name;
    return name && name.length <= 160 ? name : 'Download.bin';
  }

  function version(headers) {
    const tag = headers.get('etag');
    if (tag !== null) return /^"[\x21\x23-\x7e]*"$/.test(tag) ? ['etag', tag] : null;
    const modified = headers.get('last-modified');
    const date = headers.get('date');
    // Conservative Last-Modified fallback only in the absence of an ETag.
    if (modified && date && Date.parse(date) - Date.parse(modified) >= 60000)
      return ['last-modified', modified];
    return null;
  }

  function validRange(headers, start, end) {
    const m = headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
    if (!m || +m[1] !== start || +m[2] !== end || +m[3] <= end || !Number.isSafeInteger(+m[3])) return 0;
    const n = headers.get('content-length');
    if (n !== null && +n !== end - start + 1) return 0;
    if ((headers.get('content-encoding') || 'identity').toLowerCase() !== 'identity') return 0;
    return +m[3];
  }

  function status(response) {
    const n = response.status;
    if (n === 401 || n === 403)
      throw new Problem('Access denied. The link may have expired or require sign-in.');
    if (n === 404 || n === 410) throw new Problem('This file is no longer available at this address.');
    if (n === 429 || n === 503) {
      const after = response.headers.get('retry-after');
      const wait = /^\d{1,6}$/.test(after) ? 'Wait at least ' + after + ' seconds.' : 'Try again later.';
      throw new Problem('The server requested a pause (HTTP ' + n + '). ' + wait, true);
    }
    if (!response.ok) {
      const retry = [408, 500, 502, 504].includes(n);
      throw new Problem('The server returned HTTP ' + n + '.', retry, retry);
    }
    if (/^\s*(text\/html|application\/xhtml)/i.test(response.headers.get('content-type')))
      throw new Problem('This link leads to a web page. Try the file link.');
  }

  async function readPage(response, page) {
    const reader = response.body.getReader(), decode = new TextDecoder();
    let html = '', total = 0;
    try {
      while (total < 3*M) {
        const {done,value} = await reader.read();
        if (done) break;
        total+=value.length;
        html += decode.decode(value,{stream:true});
      }
      html+=decode.decode();
    } finally { reader.cancel().catch(()=>{}); }
    return {scan:findTempoLinks({html,url:page})};
  }
  async function inspect(text, signal, discover = false) {
    const url = link(text);
    const timeout = AbortSignal.timeout(18000);
    const active = AbortSignal.any([signal, timeout]);
    let r = await fetch(url, {...options, headers: {Range: 'bytes=0-0'}, signal:active});
    const html = res => /^\s*(text\/html|application\/xhtml)/i.test(res.headers.get('content-type'));
    try {
      if (discover && ((r.status===206 && html(r)) || [400,405,416].includes(r.status))) {
        r.body?.cancel().catch(()=>{});
        r=await fetch(url,{...options,signal:active});
      }
      if (discover && r.ok && html(r) && r.body) {
        const page=new URL(link(r.url));
        if (!r.redirected) page.hash=new URL(url).hash;
        return await readPage(r,page.href);
      }
      status(r);
      const finalURL = link(r.url);
      const result = {url: finalURL, name: filename(r), host: new URL(finalURL).hostname};
      const regular = msg => {
        if (!discover) throw new Problem(msg);
        return {...result, regular:msg};
      };
      if (r.status===200) result.size = Number(r.headers.get('content-length')) || 0;
      if (r.status !== 206)
        return regular('The server sends the entire file in one response.');
      result.size = validRange(r.headers, 0, 0);
      if (!result.size)
        return regular('The server does not expose verifiable byte ranges.');
      result.version = version(r.headers);
      if (!result.version) return regular('Tempo cannot verify the file version.');
      if (result.size < 8 * M) return regular('Splitting this small file is unlikely to save time.');
      return result;
    } finally { r.body?.cancel().catch(() => {}); }
  }

  // At most four buffered writes can be pending. Browser storage gets the bytes at
  // their final positions. Neither a full in-memory Blob nor a second merge pass is needed.
  class Transfer {
    constructor(info, writable, mode, condition = true) {
      this.info = info;
      this.file = writable;
      this.mode = +mode;
      this.condition = condition;
      this.done = this.retries = this.elapsed = this.cursor = this.active = 0;
      this.backlog = [];
      this.phase = this.mode ? 'fixed' : 'warm';
      this.limit = this.mode || 1;
    }

    tune() {
      if (this.phase === 'fixed' || this.phase === 'chosen') return;
      const t = performance.now(), dt = t - this.markTime;
      const mark = phase => {
        this.phase = phase;
        this.markTime = t;
        this.markBytes = this.done;
      };
      if (this.phase === 'warm' && t - this.start >= 450) mark('one');
      else if (this.phase === 'one' && dt >= 1800) {
        this.baseRate = (this.done - this.markBytes) * 1000 / dt;
        this.limit = 4;
        mark('ramp');
        this.pump();
      } else if (this.phase === 'ramp' && dt >= 800) mark('many');
      else if (this.phase === 'many' && dt >= 3200) {
        this.multiRate = (this.done - this.markBytes) * 1000 / dt;
        this.limit = this.multiRate >= this.baseRate * 1.12 ? 4 : 1;
        mark('chosen');
      }
    }

    take() {
      if (this.backlog.length) return this.backlog.shift();
      const left = this.info.size - this.cursor;
      if (!left) return null;
      // Use long ranges for large fast downloads. Keep the final requests balanced.
      const ceiling = this.info.size >= 2048*M ? 64*M : this.info.size >= 256*M ? 16*M : this.info.size >= 64*M ? 4*M : M;
      const target = this.baseRate ? Math.min(ceiling, Math.max(2*M, Math.ceil(this.baseRate*6/M)*M)) : ceiling;
      let len = Math.min(ceiling, target);
      if (this.limit > 1 && left < len*6) len = Math.max(M, Math.ceil(left / (this.limit*2*M))*M);
      const part = {pos: this.cursor, end: Math.min(this.info.size, this.cursor + len)};
      this.cursor = part.end;
      return part;
    }

    async segment(part, signal) {
      const timer = new AbortController();
      let timeout;
      const reset = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => timer.abort(), 30000);
      };
      const headers = {Range: 'bytes=' + part.pos + '-' + (part.end-1)};
      // Standalone pages avoid a CORS preflight. In both builds every response must
      // carry the same validator and exact range, irrespective of If-Range support.
      if (this.condition) headers['If-Range'] = this.info.version[1];
      let r, reader;
      reset();
      try {
        r = await fetch(this.info.url, {...options, signal: AbortSignal.any([signal, timer.signal]), headers, redirect: 'error'});
        status(r);
        const id = version(r.headers);
        if (r.status !== 206 || validRange(r.headers, part.pos, part.end-1) !== this.info.size ||
            !id || id[0] !== this.info.version[0] || id[1] !== this.info.version[1])
          throw new Problem('The file version or byte range changed. Tempo stopped to avoid mixing data.');
        reader = r.body.getReader();
        const buffer = new Uint8Array(Math.min(M, part.end - part.pos));
        let used = 0;
        const flush = async () => {
          signal.throwIfAborted();
          try { await this.file.write({type: 'write', position: part.pos, data: buffer.subarray(0, used)}); }
          catch { throw new Problem('Write failed. Check free space and file permissions.'); }
          part.pos += used;
          this.done += used;
          used = 0;
          this.tune();
        };
        while (true) {
          reset();
          const {value, done} = await reader.read();
          clearTimeout(timeout);
          if (done) break;
          if (part.pos + used + value.length > part.end)
            throw new Problem('The server sent more data than requested.');
          let offset = 0;
          while (offset < value.length) {
            const n = Math.min(value.length - offset, buffer.length - used);
            buffer.set(value.subarray(offset, offset+n), used);
            used += n; offset += n;
            if (used === buffer.length && part.pos + used < part.end) await flush();
          }
          if (used >= 256*1024 && part.pos + used < part.end) await flush();
        }
        if (part.pos + used !== part.end) throw new Problem('The connection ended early.', true, true);
        if (used) await flush();
      } catch (e) {
        if (signal.aborted || e instanceof Problem) throw e;
        throw new Problem('Connection interrupted. Try again in this tab.', true, true);
      } finally {
        clearTimeout(timeout);
        if (reader) reader.cancel().catch(() => {});
        else r?.body?.cancel().catch(() => {});
      }
    }

    async worker(part, signal) {
      for (let i=0; ; ++i) {
        try { return await this.segment(part, signal); }
        catch (e) {
          if (signal.aborted || !e.retry || i >= 3) throw e;
          ++this.retries;
          await new Promise(resolve => {
            const finish = () => {
              clearTimeout(timer);
              signal.removeEventListener('abort', finish);
              resolve();
            };
            const timer = setTimeout(finish, 500 * (2**i));
            signal.addEventListener('abort', finish, {once:true});
          });
          signal.throwIfAborted();
        }
      }
    }

    async run() {
      const ctrl = this.controller = new AbortController();
      this.start = performance.now();
      if (this.phase !== 'fixed' && this.phase !== 'chosen') {
        this.phase = 'warm';
        this.limit = 1;
      }
      const running = new Set();
      let error;
      this.pump = () => {
        while (!ctrl.signal.aborted && running.size < this.limit) {
          const p = this.take();
          if (!p) break;
          const task = this.worker(p, ctrl.signal).catch(e => {
            if (p.pos < p.end) this.backlog.push(p);
            if (!ctrl.signal.aborted) { error = e; ctrl.abort(); }
          }).finally(() => {
            running.delete(task);
            this.active = running.size;
            this.pump();
          });
          running.add(task);
          this.active = running.size;
        }
      };
      this.pump();
      while (running.size) await Promise.all([...running]);
      this.elapsed += performance.now() - this.start;
      this.start = 0;
      if (error) throw error;
      if (ctrl.signal.aborted) return false;
      if (this.done !== this.info.size || this.backlog.length) throw new Problem('The download is incomplete.');
      return true;
    }
    pause() { this.controller?.abort(); }
    get seconds() { return (this.elapsed + (this.start ? performance.now()-this.start : 0)) / 1000; }
  }
  globalThis.Tempo = {link, inspect, Transfer, Problem};
})();
