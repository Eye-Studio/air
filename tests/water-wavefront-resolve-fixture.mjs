const bits=value=>new Uint32Array(Float32Array.of(value).buffer)[0];
const sentinel=0xffffffff;
export const resolveExpected=Object.freeze([11,29,77,91]);
export const resolveLimits=Object.freeze([2,1,256,2048]);

function base(){
  const query=Uint32Array.from([11,29,1,2,999,1,256,2048,
    0,0,0,0,0,0,0,0,0,bits(1),0,bits(100),0,1,2,0,7,4,0,0]);
  const queue=Uint32Array.from([2,2,11,29,0,0,0,0,0,100,1,29,6,2,0,200,sentinel,29,7,4]);
  const candidates=new Uint32Array(48);
  for(let i=0;i<2;i++){
    const at=i*24;
    candidates.set([11,29,i+1,0x80000002,2,i?200:100,i?7:6,i?4:2],at);
    candidates.set([bits(i?8:4),bits(i?9:5)],at+8);
    candidates.set([bits(.25),bits(.25),bits(.25),bits(.25)],at+10);
    candidates.set([bits(1),bits(2),bits(3),0,bits(0),bits(1),bits(0),0],at+16);
  }
  return {query,queue,candidates};
}

function phase4Stop(input,{reason=1,visits=7,tested=4}={}){
  input.query[3]=4;
  if(reason===1){input.query[6]=visits;input.query[24]=visits;}
  else{input.query[7]=tested;input.query[25]=tested;}
  input.query[26]=reason;input.query[27]=0;
}

export function createResolveCases(){
  const cases=[];
  function add(name,mutate=()=>{},outcome='hit',candidate=0){
    const input=base();mutate(input);
    cases.push({name,...input,outcome,candidate});
  }
  add('nearest first');
  add('nearest later',x=>x.candidates.set([bits(2),bits(3)],32),'hit',1);
  add('clear candidate after hit',x=>{x.candidates[27]=0x80000001;x.candidates[28]=1;});
  add('all candidates clear',x=>{for(const at of [0,24]){x.candidates[at+3]=0x80000001;x.candidates[at+4]=1;}},'clear');
  add('no candidates',x=>{x.queue[0]=0;x.query.set([sentinel,sentinel,0,0],20);},'clear');
  add('inactive authenticated slot',x=>{x.query[3]=0;},'inactive');
  const fallback=(name,mutate)=>add(name,mutate,'fallback');
  fallback('old query owner',x=>{x.query[0]--;});
  fallback('old query serial',x=>{x.query[1]--;});
  fallback('wrong query slot',x=>{x.query[2]++;});
  fallback('stale inactive slot',x=>{x.query[3]=0;x.query[1]--;});
  fallback('uncollected query',x=>{x.query[3]=1;});
  fallback('collector overflow phase',x=>{x.query[3]=3;});
  fallback('old queue owner',x=>{x.queue[2]--;});
  fallback('old queue serial',x=>{x.queue[3]--;});
  fallback('wrong queue capacity',x=>{x.queue[1]=1;});
  fallback('unpublished tail',x=>{x.queue[0]=1;});
  fallback('out of bounds head',x=>{x.query[20]=2;});
  fallback('wrong empty head',x=>{x.query[22]=0;});
  fallback('cycle',x=>{x.queue[10]=0;});
  fallback('truncated link',x=>{x.queue[10]=sentinel;});
  fallback('tail linked onward',x=>{x.queue[16]=0;});
  fallback('wrong tail',x=>{x.query[21]=0;});
  fallback('foreign query link',x=>{x.queue[8]=1;});
  fallback('old link serial',x=>{x.queue[11]--;});
  fallback('old candidate owner',x=>{x.candidates[0]--;});
  fallback('old candidate serial',x=>{x.candidates[1]--;});
  fallback('wrong candidate slot',x=>{x.candidates[2]=2;});
  fallback('state mismatch',x=>{x.candidates[3]=0x80000001;});
  add('unknown precise candidate',x=>{x.candidates[3]=0x80000000;x.candidates[4]=0;},'unknown');
  fallback('invalid precise state',x=>{x.candidates[3]=0x80000009;x.candidates[4]=9;});
  fallback('foreign candidate triangle',x=>{x.candidates[5]=101;});
  add('overlapping intervals',x=>x.candidates.set([bits(4.5),bits(6)],32),'unknown',1);
  add('identical intervals',x=>x.candidates.set([bits(4),bits(5)],32),'unknown',1);
  fallback('visit count over budget',x=>{x.query[24]=257;});
  fallback('triangle count over budget',x=>{x.query[25]=2049;});
  fallback('links exceed tested count',x=>{x.query[25]=1;});
  fallback('nonzero query reserved word',x=>{x.query[27]=1;});
  fallback('unpublished precise candidate',x=>{x.candidates[3]=2;});
  fallback('link visits over completed count',x=>{x.queue[12]=8;});
  fallback('candidate counter mismatch',x=>{x.candidates[6]=5;});
  fallback('nonmonotonic visits',x=>{x.queue[18]=5;x.candidates[30]=5;});
  fallback('nonmonotonic tested count',x=>{x.queue[19]=2;x.candidates[31]=2;});
  fallback('zero link visits',x=>{x.queue[12]=0;x.candidates[6]=0;});
  fallback('zero link tested count',x=>{x.queue[13]=0;x.candidates[7]=0;});
  add('visit-stop',x=>{
    phase4Stop(x,{reason:1,visits:7});
    for(const at of [0,24]){x.candidates[at+3]=0x80000001;x.candidates[at+4]=1;}
  },'stopped',null);
  add('tested-stop',x=>{
    phase4Stop(x,{reason:2,visits:7,tested:4});
    for(const at of [0,24]){x.candidates[at+3]=0x80000001;x.candidates[at+4]=1;}
  },'stopped',null);
  add('no-candidate stop',x=>{
    phase4Stop(x,{reason:1,visits:7});x.queue[0]=0;x.query.set([sentinel,sentinel,0,0],20);
  },'stopped',null);
  add('HIT-before-stop',x=>{phase4Stop(x,{reason:1,visits:7});},'stopped',null);
  add('earlier-UNKNOWN-before-stop',x=>{
    phase4Stop(x,{reason:1,visits:7});x.candidates[3]=0x80000000;x.candidates[4]=0;
  },'stopped',0);
  add('tie-before-stop',x=>{
    phase4Stop(x,{reason:1,visits:7});x.candidates.set([bits(4.5),bits(6)],32);
  },'stopped',1);
  fallback('malformed stop reason',x=>{phase4Stop(x,{reason:1,visits:7});x.query[26]=3;});
  fallback('malformed stop counter',x=>{phase4Stop(x,{reason:1,visits:7});x.query[24]=6;});
  fallback('stop reserved word',x=>{phase4Stop(x,{reason:1,visits:7});x.query[27]=1;});
  fallback('triangle stop before budget',x=>{
    phase4Stop(x,{reason:2,tested:4});x.query[25]=3;
    x.query.set([sentinel,sentinel,0,0],20);x.queue[0]=0;
  });
  return cases;
}

export function checkResolveResult(input,hits,admissions,queue){
  const fail=message=>{throw Error(`${input.name}: ${message}`);};
  const state=['fallback','inactive','unknown','stopped'].includes(input.outcome)?0:input.outcome==='clear'?1:2;
  const marker=input.outcome==='fallback'?0x80000000:state;
  const stamp=[11,29,1];
  for(let i=0;i<3;i++)if(hits[i]!==stamp[i]||admissions[20+i]!==stamp[i])fail('result lineage');
  if(hits[3]!==state||admissions[23]!==marker)fail('state/fallback marker');
  if(queue[4]!==Number(input.outcome==='fallback'))fail('fallback count');
  if(input.outcome==='hit'){
    const expected=input.candidates.slice(input.candidate*24,input.candidate*24+24);
    expected.set([11,29,1,2],0);expected[6]=input.query[24];expected[7]=input.query[25];
    for(let i=0;i<24;i++)if(i!==14&&i!==15&&hits[i]!==expected[i])fail(`defined word ${i}`);
  }
  if(input.outcome==='clear'&&(hits[4]!==1||hits[6]!==input.query[24]||hits[7]!==input.query[25]))fail('clear counters');
  if(input.outcome==='unknown'||input.outcome==='stopped'){
    const expected=new Uint32Array(24);expected.set([11,29,1,0]);
    if(input.candidate==null){expected[6]=input.query[24];expected[7]=input.query[25];}
    else{const at=8+input.candidate*6;expected[6]=input.queue[at+4];expected[7]=input.queue[at+5];}
    for(let i=0;i<24;i++)if(i!==14&&i!==15&&hits[i]!==expected[i])fail(`${input.outcome} defined word ${i}`);
  }
}
