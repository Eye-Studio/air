const metric=values=>{
  const sorted=[...values].sort((a,b)=>a-b),n=sorted.length;
  const at=p=>{if(!n)return null;const x=(n-1)*p,lo=Math.floor(x),hi=Math.ceil(x);return sorted[lo]+(sorted[hi]-sorted[lo])*(x-lo);};
  const total=sorted.reduce((a,b)=>a+b,0);
  return Object.freeze({count:n,total,min:n?sorted[0]:null,max:n?sorted[n-1]:null,mean:n?total/n:null,median:at(.5),p95:at(.95)});
};
const names=['visits','tested','nodeBoxes','precise'];

/** Manual diagnostic-copy decoder; never called by ordinary frames. */
export function summarizeChildTraversalWork(words,{count,owner,serial,actualChildren}={}){
  const integer=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
  if(!(words instanceof Uint32Array)||!integer(count,1048576)||words.length<count*32
    ||!integer(owner,0xffffffff)||!owner||!integer(serial,0xffffffff)||!serial)throw TypeError('child work inputs');
  if(actualChildren!==undefined&&(!(actualChildren instanceof Uint32Array)||actualChildren.length<count*32))throw TypeError('child work actual records');
  const floats=new Float32Array(words.buffer,words.byteOffset,words.length);
  const rows=[],states={0:0,1:0,2:0},sides={reflection:0,transmission:0};let invoked=0,excluded=0,unstarted=0,atVisitLimit=0,atTriangleLimit=0;
  const agreement={nonClearMatched:0,clearMatched:0,clearPostRejected:0};
  for(let i=0;i<count;i++){
    const at=i*32;
    if(words[at]!==owner||words[at+1]!==serial||words[at+2]!==i+1||words[at+3]!==Math.floor(i/2)+1
      ||words[at+24]!==owner||words[at+25]!==serial||words[at+26]!==i+1)throw Error('child work lineage');
    if(actualChildren){
      for(let k=0;k<20;k++)if(k!==7&&actualChildren[at+k]!==words[at+k])throw Error('child work input snapshot mismatch');
      if(actualChildren[at+24]!==owner||actualChildren[at+25]!==serial||actualChildren[at+26]!==i+1)throw Error('child work actual lineage');
    }
    const tag=words[at+7],values=Array.from(floats.subarray(at+20,at+24)),started=floats[at+31];
    if(!values.every((v,k)=>integer(v,k===0||k===2?256:2048))
      ||values[2]>values[0]||values[3]>values[1]||![0,1].includes(started)
      ||Array.from(floats.subarray(at+28,at+31)).some(v=>v!==0))throw Error('child work counters');
    if(tag===0){
      if(values.some(v=>v!==0)||started!==0||words[at+27]>4)throw Error('child work excluded record');
      excluded++;continue;
    }
    const state=tag&0x7fffffff;
    if((tag&0x80000000)===0||state>2||words[at+27]!==state||words[at+6]!==1||words[at+5]>1)
      throw Error('child work publication');
    invoked++;states[state]++;sides[words[at+5]?'reflection':'transmission']++;
    if(actualChildren){
      const actual=actualChildren[at+27];
      if(state===1&&actual===0)agreement.clearPostRejected++;
      else{if(actual!==state)throw Error('child work query state mismatch');agreement[state===1?'clearMatched':'nonClearMatched']++;}
    }
    if(!started){if(state!==0||values.some(v=>v!==0))throw Error('child work unstarted record');unstarted++;continue;}
    if(values[0]===0)throw Error('child work missing visit');
    if(values[0]===256)atVisitLimit++;if(values[1]===2048)atTriangleLimit++;
    rows.push({state,...Object.fromEntries(names.map((key,k)=>[key,values[k]]))});
  }
  return Object.freeze({scope:'child interval clearance diagnostic COPY only; counts are not GPU time or parent work',
    records:count,invoked,excluded,started:rows.length,unstarted,states:Object.freeze(states),sides:Object.freeze(sides),
    reachedConfiguredLimit:Object.freeze({visits:atVisitLimit,tested:atTriangleLimit}),
    ...(actualChildren?{stateAgreement:Object.freeze(agreement)}:{}),
    metrics:Object.freeze(Object.fromEntries(names.map(key=>[key,metric(rows.map(row=>row[key]))]))),
    byState:Object.freeze(Object.fromEntries([0,1,2].map(state=>[state,Object.freeze(Object.fromEntries(
      names.map(key=>[key,metric(rows.filter(row=>row.state===state).map(row=>row[key]))])))])))});
}
