export function validateSecondaryPermutation(original,ordered,map,count) {
  if(!(original instanceof Uint8Array)||!(ordered instanceof Uint8Array)||!(map instanceof Uint32Array)
    ||!Number.isSafeInteger(count)||count<1||original.length!==count*32||ordered.length!==original.length||map.length!==count)
    throw Error('Secondary permutation extent');
  const seen=new Uint8Array(count);
  for(let next=0;next<count;next++) {
    const index=map[next];
    if(index>=count||seen[index])throw Error('Secondary permutation is not bijective');
    seen[index]=1;
    for(let byte=0;byte<32;byte++)if(ordered[next*32+byte]!==original[index*32+byte])throw Error('Secondary ray bytes changed');
  }
  return map.slice();
}

export function validateSecondaryRows(words,reference,arm,count,marker,numeric,map=null) {
  if(!(words instanceof Uint32Array)||words.length!==count*8||reference&&reference.length!==words.length||map&&map.length!==count)
    throw Error('Secondary readback extent');
  const floats=new Float32Array(words.buffer,words.byteOffset,words.length);
  let queries=0,hits=0,warpMaxQuerySum=0;
  for(let row=0;row<count;row++) {
    const at=row*8,original=(map?map[row]:row)*8;
    if(words[at+4]!==row||words[at+5]!==marker||words[at+6]!==arm)throw Error('Secondary completion/identity at '+row);
    for(let j=0;j<4;j++)if(!Number.isFinite(floats[at+j])||reference&&words[at+j]!==reference[original+j])throw Error('Secondary geometry at '+row+':'+j);
    hits+=Number(floats[at]>=0);
    if(numeric) {
      const q=words[at+7];
      if(q>1025||reference&&q!==reference[original+7])throw Error('Secondary per-ray queries at '+row);
      queries+=q;
    } else if(words[at+7]!==0)throw Error('Counter-free output contains queries');
  }
  if(numeric)for(let start=0;start<count;start+=32) {
    let max=0;for(let i=start;i<Math.min(start+32,count);i++)max=Math.max(max,words[i*8+7]);
    warpMaxQuerySum+=max;
  }
  return {rows:count,hits,misses:count-hits,queries,warpMaxQuerySum};
}

export function secondaryCanonicalWords(words,count,map=null) {
  const geometry=new Uint32Array(count*4),queries=new Uint32Array(count);
  for(let next=0;next<count;next++) {
    const original=map?map[next]:next;
    geometry.set(words.subarray(next*8,next*8+4),original*4);queries[original]=words[next*8+7];
  }
  return {geometry,queries};
}
export function secondaryProbeSchedule(){return Array.from({length:20},(_,i)=>({warmup:i<4,arms:i%2?[1,0]:[0,1]}));}
export function secondaryProbeMedian(values){
  if(values.length!==16||values.some(x=>!Number.isFinite(x)||x<=0))throw Error('Secondary timestamp samples');
  const s=[...values].sort((a,b)=>a-b);return(s[7]+s[8])/2;
}

export async function runCapturedSecondaryProbe(publish=()=>{}) {
  const report={state:'running',ok:false,scope:'Permuted captured roots; excludes GPU sorting and whole transport/FPS',
    hashes:{},numeric:[],timing:{samples:16,batch:8,rawMs:[[],[]],checkedDispatches:0,checkedRows:0},
    errors:[],validationErrors:[],uncapturedErrors:[],deviceLosses:[],retired:false};
  const emit=()=>publish(report),assert=(v,m)=>{if(!v)throw Error(m);};
  const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),n=>n.toString(16).padStart(2,'0')).join('');
  let device,retiring=false,scope=false;
  const owned=[],pendingMaps=new Set(),deadline=performance.now()+120000;
  async function bounded(p,label,cleanup=false){let timer;try{return await Promise.race([p,new Promise((_,reject)=>{
    timer=setTimeout(()=>{device?.destroy();reject(Error('Timeout: '+label));},cleanup?10000:Math.max(1,Math.min(30000,deadline-performance.now())));
  })]);}finally{clearTimeout(timer);}}
  const keep=b=>(owned.push(b),b);
  async function map(b){const p=b.mapAsync(GPUMapMode.READ);pendingMaps.add(p);try{await bounded(p,'map');return b.getMappedRange().slice(0);}
    finally{if(b.mapState==='mapped'||b.mapState==='pending')b.unmap();await bounded(Promise.allSettled([p]),'retire map',true);pendingMaps.delete(p);}}
  async function fetchBytes(name){const r=await bounded(fetch(name,{cache:'no-store'}),'fetch '+name);assert(r.ok,'Fetch '+name);return bounded(r.arrayBuffer(),'read '+name);}
  emit();
  try {
    const f=JSON.parse(new TextDecoder().decode(await fetchBytes('fixture.json')));report.fixture=f;
    assert(f.schema===2&&f.kind==='secondary-coherence'&&f.count===5052&&f.strideWords===8&&f.marker===837891&&f.entryPoint==='secondaryMain','Fixture ABI');
    assert(f.gate.minBatchMs===2&&f.gate.maxCostRatio===.85&&f.gate.allGeometryWordsExact===true&&f.gate.everyTimedDispatchChecked===true,'Fixed gate drift');
    assert(f.retainNumericWords===undefined||typeof f.retainNumericWords==='boolean','Numeric retention flag');
    const names=['uniforms.bin','relief.bin','rays-control.bin','rays-candidate.bin','new-to-original.bin',
      'control-numeric.wgsl','candidate-numeric.wgsl','control-timing.wgsl','candidate-timing.wgsl'];
    const inputs=new Map();
    for(const name of names) {
      assert(/^[a-f0-9]{64}$/.test(f.files[name]),'Input SHA');
      const bytes=await fetchBytes(name),hash=await sha(bytes);report.hashes[name]=hash;
      assert(hash===f.files[name],'Input hash '+name);inputs.set(name,bytes);
    }
    assert(inputs.get('uniforms.bin').byteLength===496,'Uniform extent');
    const inverse=validateSecondaryPermutation(new Uint8Array(inputs.get('rays-control.bin')),
      new Uint8Array(inputs.get('rays-candidate.bin')),new Uint32Array(inputs.get('new-to-original.bin')),f.count);
    const adapter=await bounded(navigator.gpu.requestAdapter(),'adapter');assert(adapter,'Adapter');
    report.adapter={vendor:adapter.info?.vendor,architecture:adapter.info?.architecture};
    assert(adapter.features.has('timestamp-query'),'Timestamp-query required');
    const creating=adapter.requestDevice({requiredFeatures:['timestamp-query']});creating.then(d=>{if(retiring)d.destroy();},()=>{});
    device=await bounded(creating,'device');
    device.addEventListener('uncapturederror',e=>{report.uncapturedErrors.push(e.error.message);emit();});
    device.lost.then(info=>{if(!retiring)report.deviceLosses.push({reason:info.reason,message:info.message});});
    device.pushErrorScope('validation');scope=true;
    const upload=(bytes,usage)=>{const b=keep(device.createBuffer({size:bytes.byteLength,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
    const uniform=upload(inputs.get('uniforms.bin'),GPUBufferUsage.UNIFORM),relief=upload(inputs.get('relief.bin'),GPUBufferUsage.STORAGE);
    const size=f.count*32,stride=Math.ceil(size/device.limits.minStorageBufferOffsetAlignment)*device.limits.minStorageBufferOffsetAlignment;
    const poison=new Uint32Array(stride*8/4).fill(0x7fc00000),arms=[];
    for(const[index,name]of ['control','candidate'].entries()) {
      const rays=upload(inputs.get('rays-'+name+'.bin'),GPUBufferUsage.STORAGE);
      const out=upload(poison,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),read=keep(device.createBuffer({size:poison.byteLength,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const state={index,name,out,read,pipelines:{},groups:{},inverse:index?inverse:null};arms.push(state);
      for(const kind of ['numeric','timing']) {
        const code=new TextDecoder().decode(inputs.get(name+'-'+kind+'.wgsl'));
        const module=device.createShaderModule({code,label:name+' '+kind});const info=await bounded(module.getCompilationInfo(),'shader info');
        assert(!info.messages.some(m=>m.type==='error'),info.messages.map(m=>m.message).join(';'));
        const pipeline=await bounded(device.createComputePipelineAsync({label:name+' '+kind,layout:'auto',compute:{module,entryPoint:f.entryPoint}}),'pipeline');
        state.pipelines[kind]=pipeline;
        const fixed=[device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniform}},{binding:18,resource:{buffer:relief}}]}),
          device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[]}),device.createBindGroup({layout:pipeline.getBindGroupLayout(2),entries:[]})];
        state.groups[kind]={fixed,slots:Array.from({length:8},(_,slot)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(3),entries:[
          {binding:0,resource:{buffer:rays}},{binding:1,resource:{buffer:out,offset:slot*stride,size}}]}))};
      }
    }
    function dispatch(encoder,state,kind,count,timestampWrites) {
      const pass=encoder.beginComputePass(timestampWrites?{timestampWrites}:{});pass.setPipeline(state.pipelines[kind]);
      const groups=state.groups[kind];groups.fixed.forEach((g,i)=>pass.setBindGroup(i,g));
      for(let i=0;i<count;i++){pass.setBindGroup(3,groups.slots[i]);pass.dispatchWorkgroups(Math.ceil(f.count/32));}pass.end();
    }
    let reference;
    for(const state of arms) {
      device.queue.writeBuffer(state.out,0,poison);const e=device.createCommandEncoder();dispatch(e,state,'numeric',1);
      e.copyBufferToBuffer(state.out,0,state.read,0,size);device.queue.submit([e.finish()]);
      const all=await map(state.read),words=new Uint32Array(all,0,size/4);
      if(f.retainNumericWords===true)(report.numericWords??=[]).push(Array.from(words));
      const result=validateSecondaryRows(words,reference,state.index,f.count,f.marker,true,state.inverse);
      const canonical=secondaryCanonicalWords(words,f.count,state.inverse);
      result.geometrySha256=await sha(canonical.geometry);result.queriesSha256=await sha(canonical.queries);
      report.numeric.push(result);reference??=words.slice();emit();
    }
    assert(report.numeric[0].queries===report.numeric[1].queries,'Root work changed');
    const querySet=keep(device.createQuerySet({type:'timestamp',count:4}));
    const resolved=keep(device.createBuffer({size:32,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})),timeRead=keep(device.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
    for(const[pair,schedule]of secondaryProbeSchedule().entries()) {
      for(const state of arms)device.queue.writeBuffer(state.out,0,poison);
      const e=device.createCommandEncoder();schedule.arms.forEach((arm,i)=>dispatch(e,arms[arm],'timing',8,{querySet,beginningOfPassWriteIndex:i*2,endOfPassWriteIndex:i*2+1}));
      e.resolveQuerySet(querySet,0,4,resolved,0);e.copyBufferToBuffer(resolved,0,timeRead,0,32);
      for(const state of arms)e.copyBufferToBuffer(state.out,0,state.read,0,poison.byteLength);
      device.queue.submit([e.finish()]);const ticks=new BigUint64Array(await map(timeRead));
      for(const state of arms){const bytes=await map(state.read);for(let slot=0;slot<8;slot++) {
        validateSecondaryRows(new Uint32Array(bytes,slot*stride,size/4),reference,state.index,f.count,f.marker,false,state.inverse);
        report.timing.checkedDispatches++;report.timing.checkedRows+=f.count;
      }}
      const durations=schedule.arms.map((arm,i)=>({arm,ms:Number(ticks[i*2+1]-ticks[i*2])/1e6}));
      assert(durations.every(d=>Number.isFinite(d.ms)&&d.ms>=f.gate.minBatchMs),'Batch below predeclared minimum');
      if(!schedule.warmup)for(const d of durations)report.timing.rawMs[d.arm].push(d.ms);
      report.timing.pair=pair+1;emit();
    }
    report.timing.perDispatchMs=report.timing.rawMs.map(v=>secondaryProbeMedian(v)/8);
    report.timing.ratio=report.timing.perDispatchMs[1]/report.timing.perDispatchMs[0];
    report.decision=report.timing.ratio<=f.gate.maxCostRatio?'COMPONENT_COST_PASS':'COST_REJECT';
    await bounded(device.queue.onSubmittedWorkDone(),'final fence');
    const error=await bounded(device.popErrorScope(),'validation scope');scope=false;if(error)report.validationErrors.push(error.message);
    report.ok=true;
  } catch(error){report.errors.push(String(error.stack??error));}
  finally {
    retiring=true;
    if(device) {
      for(const resource of owned)if(resource.mapState==='mapped'||resource.mapState==='pending')resource.unmap();
      await bounded(Promise.allSettled([...pendingMaps]),'pending maps',true).catch(e=>report.errors.push(String(e)));
      await bounded(device.queue.onSubmittedWorkDone(),'retirement fence',true).catch(e=>report.errors.push(String(e)));
      if(scope)try{const error=await bounded(device.popErrorScope(),'retire scope',true);if(error)report.validationErrors.push(error.message);}catch(e){report.errors.push(String(e));}
      for(const resource of owned)resource.destroy();device.destroy();report.retired=true;
    }
    if([report.errors,report.validationErrors,report.uncapturedErrors,report.deviceLosses].some(v=>v.length))report.ok=false;
    report.state='complete';emit();
  }
  return report;
}
