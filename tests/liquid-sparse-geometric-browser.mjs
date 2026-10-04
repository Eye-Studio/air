import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createLiquidGeometricSpec, reconstructLiquidGeometricReference } from '../engine/water/geometric-field.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createSparseGeometricGpu } from '../rhi/liquid-sparse-geometric-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';

const output = document.getElementById('results');
const report = {phase:'initializing', cases:[], errors:[]};
const show = () => { output.textContent = JSON.stringify(report, null, 2); };
const pack = points => new Float32Array(points.flatMap(p => [...p, 1]));
const pose = new Float32Array([0,0,0,0, 0,0,0,1, 0,0,0,0]);
let device;

function compareField(words, status, particles, options) {
  const {geometry, tileCapacity, nodeCapacity, tileCells} = options;
  const n = tileCells + 1, perTile = n ** 3, base = 32 + tileCapacity * 4;
  if (words[0] !== 3 || status[0] || words[2] !== words[1] * perTile
    || status[1] !== words[2] || status[2] !== words[1] || status[3] !== words[12]
    || words[3] !== particles.length / 4 || words[7] !== nodeCapacity) throw Error('field header/status mismatch');
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
  const signed = new Int32Array(words.buffer, words.byteOffset, words.length);
  if (!pose.every((v,i) => Object.is(v, floats[16+i]))) throw Error('pose snapshot mismatch');
  const queries = new Float32Array(words[2] * 4), shared = new Map();
  for (let t = 0; t < words[1]; t++) {
    if (words[32+t*4+3] !== t*perTile) throw Error('tile node offset mismatch');
    for (let j = 0; j < perTile; j++) {
      const xyz = [j%n, Math.floor(j/n)%n, Math.floor(j/(n*n))];
      const lattice = xyz.map((v,a) => signed[32+t*4+a] * tileCells + v);
      const i = t*perTile+j;
      lattice.forEach((v,a) => {queries[i*4+a] = Math.fround(Math.fround(options.pitch)*v);});
      const key = lattice.join(','), bits = words[base+i*4];
      if (shared.has(key) && shared.get(key) !== bits) throw Error(`shared-face mismatch ${key}`);
      shared.set(key,bits);
      if (words[base+i*4+1] || words[base+i*4+2] || words[base+i*4+3]) throw Error('reserved node channels nonzero');
    }
  }
  let maxAbsoluteError = 0;
  for (let q = 0; q < words[2]; q += 4096) {
    const expected = reconstructLiquidGeometricReference(queries.slice(q*4, Math.min(words[2],q+4096)*4),particles,geometry);
    for (let i = 0; i < expected.length/4; i++) {
      const error = Math.abs(floats[base+(q+i)*4]-expected[i*4]);
      maxAbsoluteError = Math.max(maxAbsoluteError,error);
      if (!Number.isFinite(error) || error > geometry.influenceM * 2e-5) throw Error(`node oracle mismatch ${q+i}: ${error}`);
    }
  }
  for (let i = 32+words[1]*4; i < base; i++) if (words[i]) throw Error('inactive tile metadata nonzero');
  for (let i = base+words[2]*4; i < words.length; i++) if (words[i]) throw Error('inactive nodes nonzero');
  return {tiles:words[1],nodes:words[2],uniqueNodes:shared.size,maxAbsoluteError};
}

try {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => {report.errors.push(e.error.message);show();});
  report.adapter = {vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const load = async name => {
    const response = await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});
    if (!response.ok) throw Error(`${name}: HTTP ${response.status}`);
    return response.text();
  };
  const topologySource = assembleLiquidSparseSupport(await load('liquid-sparse-support'),await load('liquid-surface'));
  const fieldSource = assembleLiquidSparseGeometric(await load('liquid-sparse-geometric'),await load('liquid-geometric-field'));
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fieldSource.replaceAll('\r\n','\n')));
  report.shaderHash = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  const seedScene=createGlassLiquidScene();
  const seedPoints=Array.from({length:seedScene.positions.length/4},(_,i)=>
    Array.from(seedScene.positions.subarray(i*4,i*4+3)));
  const cases = [
    {name:'empty',points:[]},
    {name:'isolated',points:[[0,0,0]]},
    {name:'pair',points:[[0,0,0],[.005,.002,-.003]]},
    {name:'shared-negative',points:[[-.031,.019,-.045],[-.025,.017,-.047]],tileCells:3},
    {name:'translated',points:[[3.125,.125,-2.5],[3.13,.12,-2.499]]},
    {name:'near-local-limit',points:[[4095.8,.125,-4095.8],[4095.805,.12,-4095.799]]},
    {name:'authored-glass-seed',points:seedPoints,nodeCapacity:65536,referenceCapacity:8192},
    {name:'node-capacity',points:[[0,0,0]],nodeCapacity:729,reject:true,seed:[.03,.03,.03]},
    {name:'visit-budget',points:[[0,0,0]],maxTotalVisits:729,reject:true,seed:[.03,.03,.03]},
    {name:'bad-pose',points:[[0,0,0]],badPose:true,reject:true},
    {name:'failed-upstream',points:[[0,0,0]],badStatus:true,reject:true},
    {name:'nonfinite-particle',points:[[NaN,0,0]],reject:true},
    {name:'skipped-reconstruction',points:[[0,0,0]],skipReconstruct:true,reject:true},
  ];
  for (const c of cases) {
    report.phase=c.name;show();
    const geometry=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3});
    const options={referenceCapacity:1024,tileCapacity:128,nodeCapacity:32768,pitch:.008,tileCells:8,geometry,...c};
    const owned=[],uniforms=[];
    let topology,field;
    try {
      topology=await createLiquidSparseSupportGpu(device,topologySource,{...options,supportRadius:geometry.influenceM});
      field=await createSparseGeometricGpu(device,fieldSource,options);
      const make=(size,usage,data)=>{
        const buffer=device.createBuffer({size,usage,mappedAtCreation:Boolean(data)});owned.push(buffer);
        if(data){new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));buffer.unmap();}
        return buffer;
      };
      const particles=make(Math.max(16,c.points.length*16),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const vessel=make(48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,pose);
      const brokenStatus=make(16,GPUBufferUsage.STORAGE,new Uint32Array([1,0,0,0]));
      const readback=make(field.byteLength+16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const run=async(points,inject=false)=>{
        const payload=pack(points);if(payload.length)device.queue.writeBuffer(particles,0,payload);
        device.queue.writeBuffer(vessel,0,inject&&c.badPose?new Float32Array(12):pose);
        const encoder=device.createCommandEncoder();
        const plan=topology.encode(encoder,{positions:particles,count:points.length});uniforms.push(...plan.uniforms);
        const target=inject&&c.skipReconstruct?{
          copyBufferToBuffer:(...a)=>encoder.copyBufferToBuffer(...a),
          beginComputePass:d=>d.label==='sparse-reconstructSparseGeometricField'
            ?{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}}:encoder.beginComputePass(d),
        }:encoder;
        const result=field.encode(target,{positions:particles,plan:plan.plan,planStatus:inject&&c.badStatus?brokenStatus:plan.status,
          planParameters:topology.parameters,vessel,count:points.length});
        uniforms.push(...result.uniforms);
        encoder.copyBufferToBuffer(field.field,0,readback,0,field.byteLength);
        encoder.copyBufferToBuffer(field.status,0,readback,field.byteLength,16);
        device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
        try{return new Uint32Array(readback.getMappedRange().slice(0));}finally{readback.unmap();}
      };
      const seed=c.reject?[c.seed??[.03,.03,.03]]:[];
      const baseline=await run(seed),cut=field.byteLength/4;
      compareField(baseline.subarray(0,cut),baseline.subarray(cut),pack(seed),options);
      const start=performance.now(),result=await run(c.points,true),elapsed=performance.now()-start;
      const status=Array.from(result.subarray(cut));
      let details;
      if(c.reject){
        if(!status[0]||!result.subarray(0,cut).every((v,i)=>v===baseline[i]))throw Error('failed candidate did not preserve populated field');
        const recovered=await run(seed);
        if(recovered[cut]||!recovered.subarray(0,cut).every((v,i)=>v===baseline[i]))throw Error('field recovery failed');
        details={rollback:true,recovery:true};
      }else details=compareField(result.subarray(0,cut),result.subarray(cut),pack(c.points),options);
      report.cases.push({name:c.name,accepted:true,status,...details,encodeQueueReadbackMs:elapsed});show();
    }finally{
      await device.queue.onSubmittedWorkDone();uniforms.forEach(b=>b.destroy());owned.forEach(b=>b.destroy());field?.destroy();topology?.destroy();
    }
  }
  report.phase=report.errors.length?'failed':'passed';
  report.scope='Actual GPU raw geometric field, seams and transactional failure; NOT conserved volume, ray rendering, visible puddles or gameplay FPS';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{device?.destroy();show();}
