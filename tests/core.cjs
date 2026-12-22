const http=require('node:http'), crypto=require('node:crypto'), assert=require('node:assert');

const MiB=1024**2, data=crypto.randomBytes(64*MiB+137);
let reqs=0, peak=0, served=0, running=0, injected=false;
const queue=new Set();
let timer;
function send(op) {
  if (op.res.destroyed || op.res.writableEnded || op.res.writableNeedDrain) return;
  let next=Math.min(op.i+65536,op.end);
  op.res.write(data.subarray(op.i,next)); served+=next-op.i; op.i=next;
  if (next>=op.end) {op.res.end();queue.delete(op);}
}
const server=http.createServer((req,res)=>{
  let type=req.url.slice(1);
  let length=type.startsWith('bench')?data.length:type==='large'?10000000000:type==='tiny'?7715:12*MiB+957;
  reqs++;
  if(type==='redirect'){res.writeHead(302,{Location:'/range'});res.end();return;}
  if(type==='html'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<html></html>');return;}
  if(type==='denied'){res.writeHead(403);res.end();return;}
  const range=req.headers.range;
  const tag='"version-012345"';
  if(type!=='date'&&type!=='noetag')res.setHeader('ETag',type==='weak'?'W/'+tag:tag);
  let modified='Fri, 02 Feb 2024 12:00:00 GMT';
  if(type==='date')res.setHeader('Last-Modified',modified);
  res.setHeader('Content-Type','application/octet-stream');
  res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''Racing%20Demo.zip");
  let i=0,end=length;
  if(range && type!=='plain' && type!=='unknown'){
    let m=range.match(/^bytes=(\d+)-(\d+)$/);
    if(!m || type==='416'){res.writeHead(416);res.end();return;}
    i=Number(m[1]); end=Number(m[2])+1;
    if(end>1){
      assert.equal(req.headers['if-range'],type==='date'?modified:tag);
      if(type==='changed')res.setHeader('ETag','"new"');
      if(type==='busy'){res.writeHead(429);res.end();return;}
      if(type==='drop' && !injected){
        injected=true;
        res.writeHead(206,{'Content-Range':'bytes '+i+'-'+(end-1)+'/'+length,'Content-Length':end-i});
        res.write(data.subarray(i,i+132000));
        setTimeout(()=>res.destroy(),40);
        return;
      }
    }
    res.statusCode=206;
    res.setHeader('Content-Range','bytes '+(end>1&&type==='bad'?i+1:i)+'-'+(end-1)+'/'+length);
  }
  if(type!=='unknown')res.setHeader('Content-Length',end-i);
  ++running; peak=Math.max(peak,running);
  const op={res,i,end}; res.on('close',()=>{running--;queue.delete(op);});
  if(end>1 && (type.startsWith('bench')||type==='slow')) { queue.add(op);return; }
  served+=end-i;
  res.end(data.subarray(i,end));
});
const realFetch=fetch;
const base='https://test.invalid/';
global.fetch=async (url,options)=>{
  assert(url.startsWith(base));
  const result=await realFetch('http://127.0.0.1:'+server.address().port+'/'+url.slice(base.length),options);
  const remote=base+new URL(result.url).pathname.slice(1);
  Object.defineProperty(result,'url',{value:remote});
  return result;
};
require('../Tempo/transfer.js');
async function run(type,mode=4,fail=false) {
  reqs=0;peak=0;served=0;injected=false;
  timer=setInterval(()=>{
    if(type==='benchGlobal'){
      let op=queue.values().next().value;
      if(op) { queue.delete(op);queue.add(op);send(op); }
    } else for(let op of queue)send(op);
  },type==='slow'?16:10);
  let d;
  try {
    let info=await Tempo.inspect(base+type,new AbortController().signal);
    assert.equal(info.name,'Racing Demo.zip');
    if(type==='large') {
      assert.equal(info.size,10000000000);
      console.log(type,'10 GB header OK');
      return;
    }
    const buf=Buffer.alloc(info.size);
    const sink={async write({position,data}){buf.set(data,position);}};
    d=new Tempo.Transfer(info,sink,mode,true);
    if(type==='slow'){
      let first=d.run();
      setTimeout(()=>d.pause(),350);
      assert.equal(await first,false);assert(d.done>0 && d.done<info.size);
      console.log('pause after',d.done);
    }
    assert.equal(await d.run(),true);
    assert(!fail,'expected to fail');
    assert.equal(d.done,info.size);
    assert(buf.equals(data.subarray(0,info.size)));
    if(type==='drop')assert.equal(d.retries,1);
    console.log(type,'mode='+mode,'reqs='+reqs,'peak='+peak,'sent='+served,'time='+d.seconds.toFixed(3),'ratio='+(d.multiRate/d.baseRate).toFixed(2),'choice='+d.limit,'bytes OK');
    if(type==='benchPer' && mode===0)assert.equal(d.limit,4);
    if(type==='benchGlobal' && mode===0)assert.equal(d.limit,1);
  } catch(e) {
    if(!fail || !(e instanceof Tempo.Problem))throw e;
    console.log(type,'rejected:',e.message);
  } finally {clearInterval(timer);}
}
server.listen(0,'127.0.0.1',async()=>{
  try{
    if(!process.argv.includes('--bench')) {
      for(let kind of ['range','redirect','date','drop','slow','large']) await run(kind);
      for(let kind of ['plain','unknown','noetag','weak','tiny','416','changed','html','denied','bad','busy']) await run(kind,4,true);
      for(let url of ['http://example.org','file:///c:/path','https://user:pass@example.org','javascript:alert()']) assert.throws(()=>Tempo.link(url));
    }
    if(!process.argv.includes('--fast')) {
      for(const type of ['benchPer','benchGlobal']) for(const m of [1,0]) await run(type,m);
    }
    console.log("ALL PASSED");
  } catch(e) {console.error(e);process.exitCode=1;}
  finally {server.close();server.closeAllConnections();}
});
