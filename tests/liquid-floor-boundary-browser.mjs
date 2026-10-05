import { createLiquidFloorBoundaryGpu } from '../rhi/liquid-floor-boundary-gpu.mjs';
import { stageFloorBoundarySamples } from '../engine/water/floor-boundary-samples.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';

const report = { kind: 'gpu-floor-quadrature-v1', cases: [], errors: [], passed: false };
const show = () => { document.querySelector('#results').textContent = JSON.stringify(report, null, 2); };
const check = (truth, message) => { if (!truth) throw Error(message); };

async function read(device, source, size) {
  const buffer = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const encoder = device.createCommandEncoder(); encoder.copyBufferToBuffer(source, 0, buffer, 0, size);
    device.queue.submit([encoder.finish()]); await buffer.mapAsync(GPUMapMode.READ);
    const result = buffer.getMappedRange().slice(0); buffer.unmap(); return result;
  } finally { buffer.destroy(); }
}

async function run() {
  let device, owner, fluid, intentionalDestroy = false;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw Error('WebGPU unavailable');
    device = await adapter.requestDevice();
    device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
    device.lost.then(info => {
      if (intentionalDestroy && info.reason === 'destroyed') return;
      report.errors.push(`device lost: ${info.message}`); show();
    });
    const response = await fetch('../shaders/compute/liquid-floor-boundary.wgsl', { cache: 'no-store' });
    if (!response.ok) throw Error(`floor source HTTP${response.status}`);
    const source = await response.text();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source.replaceAll('\r\n', '\n'))));
    report.shaderHash = Array.from(hash, n => n.toString(16).padStart(2, '0')).join('');
    const options = { fluidCapacity: 4, spacing: .008, floorY: -.01,
      hashCapacity: 65536, sampleCapacity: 8192, maxChain: 8192 };
    owner = await createLiquidFloorBoundaryGpu(device, source, options);
    fluid = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    let priorPositions, priorVolumes;
    const cases = [
      { name: 'empty', points: [] },
      { name: 'single floor contact', points: [[0, -.0064, 0]] },
      { name: 'coincident duplicate owners', points: [[0, -.0064, 0], [0, -.0064, 0]] },
      { name: 'overlap and negative coordinates', points: [[-.01, 0, .016], [.016, .004, -.016]] },
      { name: 'separated spill residency', points: [[-.5, -.0064, .3], [.75, -.0064, -.6]] },
      { name: 'translated local lattice', points: [[512, -.0064, 0]] },
      { name: 'elevated fluid no floor residency', points: [[0, .2, 0]] },
      { name: 'before invalid preservation', points: [[0, -.0064, 0]] },
      { name: 'nonfinite fluid rejected', points: [[NaN, 0, 0]], reject: true },
      { name: 'unresolvable local precision rejected', points: [[4096, -.0064, 0]], reject: true },
    ];
    for (const fixture of cases) {
      const points = new Float32Array(16);
      fixture.points.forEach((p, i) => points.set([...p, 1], i * 4));
      device.queue.writeBuffer(fluid, 0, points);
      const encoder = device.createCommandEncoder();
      const frame = owner.encode(encoder, fluid, fixture.points.length);
      device.queue.submit([encoder.finish()]);
      try { await device.queue.onSubmittedWorkDone(); }
      finally { for (const uniform of frame.uniforms) uniform.destroy(); }
      const status = new Uint32Array(await read(device, owner.status, 16));
      const positionsBytes = await read(device, owner.positions, options.sampleCapacity * 16);
      const volumesBytes = await read(device, owner.volumes, options.sampleCapacity * 4);
      if (fixture.reject) {
        check(status[0] !== 0, `${fixture.name}: failure must be sticky`);
        check(new Uint8Array(positionsBytes).every((v, i) => v === new Uint8Array(priorPositions)[i]), 'failed floor modified positions');
        check(new Uint8Array(volumesBytes).every((v, i) => v === new Uint8Array(priorVolumes)[i]), 'failed floor modified volumes');
      } else {
        check(status[0] === 0, `${fixture.name}: flags ${Array.from(status)}`);
        const cpu = stageFloorBoundarySamples(points, { count: fixture.points.length, spacing: options.spacing,
          floorY: Math.fround(options.floorY), maxSamples: options.sampleCapacity });
        const gpu = new Float32Array(positionsBytes), volumes = new Float32Array(volumesBytes);
        const s = Math.fround(options.spacing), y = Math.fround(options.floorY);
        const keys = new Set();
        for (let i = 0; i < status[2]; i++) {
          const p = Array.from(gpu.slice(i * 4, i * 4 + 3));
          check(p.every(Number.isFinite), 'floor nonfinite output');
          const key = [Math.round(p[0] / s - .5), Math.round((y - p[1]) / s - .5), Math.round(p[2] / s - .5)].join(',');
          check(!keys.has(key), 'floor duplicate output'); keys.add(key);
          check(p[1] <= y, 'floor emitted above plane');
          check(Math.abs(volumes[i] - s ** 3) <= 2e-7 * s ** 3, 'floor incorrect rest volume');
          check(fixture.points.some((_, j) => {
            const point=Array.from(points.slice(j*4,j*4+3));
            const allowance=16*2**-23*(Math.hypot(...p.map((v,k)=>Math.abs(v)+Math.abs(point[k])+(k===1?Math.abs(y):0)))+6*s);
            return Math.hypot(...p.map((v,k)=>v-point[k]))<=6*s*(1+32*2**-23)+allowance;
          }), 'floor outside conservative halo');
        }
        for (let i = 0; i < cpu.count; i++) {
          const p = cpu.positions;
          const key = [Math.round(p[i * 4] / s - .5), Math.round((y - p[i * 4 + 1]) / s - .5), Math.round(p[i * 4 + 2] / s - .5)].join(',');
          check(keys.has(key), `${fixture.name}: CPU floor voxel absent ${key}`);
        }
        priorPositions = positionsBytes; priorVolumes = volumesBytes;
      }
      report.cases.push({ name: fixture.name, status: Array.from(status), passed: true }); show();
    }
    for (const budget of [{name:'sample budget retains publication',sampleCapacity:1,maxChain:8192},
      {name:'chain budget retains publication',sampleCapacity:8192,maxChain:1}]) {
      const limited = await createLiquidFloorBoundaryGpu(device, source, {...options,...budget});
      try {
        device.queue.writeBuffer(fluid,0,new Float32Array([0,-.0064,0,1]));
        const encoder=device.createCommandEncoder(), frame=limited.encode(encoder,fluid,1);
        device.queue.submit([encoder.finish()]);
        try { await device.queue.onSubmittedWorkDone(); }
        finally { for(const u of frame.uniforms)u.destroy(); }
        const flags=new Uint32Array(await read(device,limited.status,16));
        check(flags[0]!==0, `${budget.name}: expected rejection`);
        const p=new Uint8Array(await read(device,limited.positions,budget.sampleCapacity*16));
        const v=new Uint8Array(await read(device,limited.volumes,budget.sampleCapacity*4));
        check(p.every(x=>x===0)&&v.every(x=>x===0),`${budget.name}: publication modified`);
        report.cases.push({name:budget.name,status:Array.from(flags),passed:true});
      } finally { limited.destroy(); }
    }
    const scene=createGlassLiquidScene(), full=await createLiquidFloorBoundaryGpu(device,source,
      {...options,fluidCapacity:512,sampleCapacity:65536});
    const fullInput=device.createBuffer({size:512*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    try {
      device.queue.writeBuffer(fullInput,0,scene.positions);
      const encoder=device.createCommandEncoder(), start=performance.now();
      const frame=full.encode(encoder,fullInput,scene.count);
      device.queue.submit([encoder.finish()]);
      try { await device.queue.onSubmittedWorkDone(); }
      finally { for(const u of frame.uniforms)u.destroy(); }
      const hostQueueMs=performance.now()-start;
      const status=new Uint32Array(await read(device,full.status,16));
      check(status[0]===0,`full glass floor flags ${Array.from(status)}`);
      const cpu=stageFloorBoundarySamples(scene.positions,{count:scene.count,spacing:options.spacing,
        floorY:Math.fround(options.floorY),maxVisits:10000000});
      const output=new Float32Array(await read(device,full.positions,Math.max(16,status[2]*16)));
      const keys=new Set(), s=Math.fround(options.spacing), y=Math.fround(options.floorY);
      for(let i=0;i<status[2];i++)keys.add([Math.round(output[i*4]/s-.5),
        Math.round((y-output[i*4+1])/s-.5),Math.round(output[i*4+2]/s-.5)].join(','));
      check(keys.size===status[2],'full glass duplicate floor output');
      for(let i=0;i<cpu.count;i++)check(keys.has(Array.from(cpu.index.slice(i*3,i*3+3)).join(',')),
        `full glass missing voxel ${i}`);
      report.cases.push({name:'full authored483particle glass',status:Array.from(status),
        cpuSamples:cpu.count,hostEncodeQueueMs:hostQueueMs,passed:true,
        scope:'floor staging, not GPU-only time or gameplay FPS'});
    } finally { fullInput.destroy(); full.destroy(); }
    report.passed = report.errors.length === 0;
  } catch (error) { report.errors.push(error.stack ?? String(error)); }
  finally {
    if (device) {
      try { await device.queue.onSubmittedWorkDone(); owner?.destroy(); fluid?.destroy(); }
      catch (error) { report.errors.push(`cleanup: ${error.message}`); report.passed = false; }
      intentionalDestroy = true; device.destroy();
    }
    show();
  }
}
run();
