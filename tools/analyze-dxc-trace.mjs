/** Compiler host intervals only. Nested durations must never be summed. */
export function analyzeDxcTrace(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length>4*1024*1024)throw Error('Bounded4MiB trace required');
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!Array.isArray(data.traceEvents)||data.traceEvents.length>100000)throw Error('Bounded traceEvents required');
  const events=data.traceEvents.filter(e=>e.ph==='X');
  for(const e of events){
    if(!Number.isFinite(e.ts)||e.ts<0||!Number.isFinite(e.dur)||e.dur<0||
      typeof e.name!=='string'||!Number.isSafeInteger(e.pid)||!Number.isSafeInteger(e.tid))throw Error('Invalid complete interval');
  }
  const roots=events.filter(e=>e.name==='Compile');
  if(roots.length!==1)throw Error('One Compile interval required');
  const functions=events.filter(e=>e.name==='OptFunction');
  const rows=events.filter(e=>e.name==='RunFunctionPass').map(e=>{
    const owners=functions.filter(f=>f.pid===e.pid&&f.tid===e.tid&&f.ts<=e.ts&&f.ts+f.dur>=e.ts+e.dur)
      .sort((a,b)=>a.dur-b.dur);
    return {pass:e.args?.detail??null,function:owners[0]?.args?.detail??null,microseconds:e.dur};
  }).sort((a,b)=>b.microseconds-a.microseconds);
  return {eventCount:data.traceEvents.length,compileMicroseconds:roots[0].dur,topFunctionPasses:rows.slice(0,12),
    limitation:'Nested compiler wall intervals, not GPU cost. Inlined entry ownership does not identify original source functions.'};
}
