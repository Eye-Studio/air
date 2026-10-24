const metric=values=>{
  const sorted=[...values].sort((a,b)=>a-b),n=sorted.length,total=sorted.reduce((a,b)=>a+b,0);
  const quantile=p=>{if(!n)return null;const at=(n-1)*p,lo=Math.floor(at),hi=Math.ceil(at);return sorted[lo]+(sorted[hi]-sorted[lo])*(at-lo);};
  return Object.freeze({count:n,total,min:n?sorted[0]:null,max:n?sorted[n-1]:null,mean:n?total/n:null,median:quantile(.5),p95:quantile(.95)});
};

/** Manual readback summary only; no shader work, frame counters or GPU timing. */
export function summarizeTriangleTraversal(records,{instrumented=false}={}){
  if(!Array.isArray(records)||records.length>1048576||typeof instrumented!=='boolean')throw TypeError('traversal profile inputs');
  const columns={visits:[],tested:[],...(instrumented?{nodeBoxTests:[],triangleIntersections:[]}:{} )};
  const states={0:0,1:0,2:0};let started=0,atVisitLimit=0,atTriangleLimit=0;
  const integer=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
  for(const record of records){
    if(!record||!integer(record.state,2)||!integer(record.visits,4096)||!integer(record.tested,65536)
      ||!integer(record.visitLimit,4096)||!integer(record.triangleLimit,65536))throw RangeError('traversal profile record');
    if(record.visits>record.visitLimit||record.tested>record.triangleLimit)throw RangeError('traversal profile configured limits');
    if(instrumented&&(!integer(record.nodeBoxTests,record.visits)||!integer(record.triangleIntersections,record.tested)))
      throw RangeError('traversal profile counters');
    states[record.state]++;if(record.visits)started++;
    if(record.visitLimit&&record.visits>=record.visitLimit)atVisitLimit++;
    if(record.triangleLimit&&record.tested>=record.triangleLimit)atTriangleLimit++;
    for(const key of Object.keys(columns))columns[key].push(record[key]);
  }
  return Object.freeze({scope:'parent nearest traversal only; counts are not GPU times or child work',instrumented,
    records:records.length,started,states:Object.freeze(states),reachedConfiguredLimit:Object.freeze({visits:atVisitLimit,tested:atTriangleLimit}),
    metrics:Object.freeze(Object.fromEntries(Object.entries(columns).map(([key,values])=>[key,metric(values)]))),
    testedMeaning:'leaf candidate attempts before parent skip, vertex validation and triangle box culling'});
}
