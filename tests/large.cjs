const assert=require('node:assert/strict');
require('../Tempo/transfer.js');
const size=10_000_000_000, blob=new Uint8Array(1024*1024);
const segments=[];
const written=[];
let received=0;
global.fetch=async (url,options)=>{
  const [,s,e]=/bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);
  if(e>0)segments.push([s,e+1]);
  assert(e<size);
  let pos=s;
  return {status:206,ok:true,url,headers:new Headers({
     'content-range':'bytes '+s+'-'+e+'/'+size,
     'content-length':String(e-s+1),'etag':'"demo"'
  }),body:new ReadableStream({
    pull(controller) {
      if(pos>e){controller.close();return;}
      const n=Math.min(e+1-pos,blob.length);
      controller.enqueue(blob.subarray(0,n));pos+=n;
    }
  })};
};
function check(list) {
 let last=0;
 for(const [a,b] of list.sort((a,b)=>a[0]-b[0])){
   assert.equal(last,a); assert(b>a);last=b;
 }
 assert.equal(last,size);
}
(async()=>{
  const plan=await Tempo.inspect('https://files.tempo.invalid/10GB.zip',new AbortController().signal);
  let d=new Tempo.Transfer(plan,{write:async({position,data})=>{
    written.push([position,position+data.length]);received+=data.length;
  }},4);
  assert.equal(await d.run(),true);
  check(segments);check(written);
  assert.equal(d.done,size);assert.equal(received,size);
  console.log('10GB virtual: exact coverage, no overlap, 0 to',size-1,segments.length,'requests',written.length,'writes. Peak RSS MiB',Math.round(process.resourceUsage().maxRSS/1024));
})().catch(err=>{console.error(err);process.exitCode=1;});
