import { assembleDensityContactReaction } from '../engine/water/density-contact-source.mjs';
import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';
import { createGlassVessel } from '../engine/water/vessel.mjs';

const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { document.getElementById('results').textContent = JSON.stringify(report, null, 2); };
let device, scoped = false;
let fluid, snapshots;
const buffers = [];
try {
  device = await (await navigator.gpu.requestAdapter()).requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  device.pushErrorScope('validation'); scoped = true;
  const sources = [];
  for (const file of ['glass-contact', 'motion']) {
    const response = await fetch(`../shaders/compute/liquid-${file}.wgsl`, { cache: 'no-store' });
    if (!response.ok) throw Error(`source HTTP ${response.status}`);
    sources.push(await response.text());
  }
  const source = assembleDensityContactReaction(...sources);
  report.shaderSha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(source))), x => x.toString(16).padStart(2, '0')).join('');
  const probe = `
@group(0) @binding(9) var<storage, read> densityProbeInput: array<vec4f>;
@group(0) @binding(10) var<storage, read_write> densityProbeOutput: array<vec4f>;
@compute @workgroup_size(1)
fn densityContactProbe() {
  let start = densityProbeInput[0].xyz;
  let delta = densityProbeInput[1].xyz;
  let coefficient = densityProbeInput[1].w;
  let floor = densityProbeInput[2].xy;
  let q = vec4f(0.0,0.0,0.0,1.0);
  let motion = GlassMotion(vec3f(0.0),q,vec3f(0.0),q,vec4f(.04,.043,.12,.004));
  let result = resolveLiquidWorldContact(start,delta,1.0,.008,motion,1e-7,8192u,floor);
  densityProbeOutput[0] = vec4f(result.position,f32(result.ok));
  densityProbeOutput[1] = vec4f(result.velocity,0.0);
  densityProbeOutput[2] = vec4f(coefficient * result.reactionDeltaVelocity,0.0);
  densityProbeOutput[3] = vec4f(coefficient * result.reactionMoment,0.0);
}`;
  const module = device.createShaderModule({ code: source + probe });
  const info = await module.getCompilationInfo();
  if (info.messages.some(m => m.type === 'error')) throw Error(info.messages.map(m => m.message).join('\n'));
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'densityContactProbe' } });
  const cases = [
    { name: 'partial-blocked-wall-not-whole-proposal', start: [.025,.06,0], delta: [.015,0,0], expected: [.0008,0,0,0,0,-.000048] },
    { name: 'same-wall-with-world-floor', start: [.025,.06,0], delta: [.015,0,0], floor: true, expected: [.0008,0,0,0,0,-.000048] },
    { name: 'near-wall-zero-time-contact', start: [.032,.06,0], delta: [.015,0,0], expected: [.0015,0,0,0,0,-.00009] },
    { name: 'near-wall-floor-router', start: [.032,.06,0], delta: [.015,0,0], floor: true, expected: [.0015,0,0,0,0,-.00009] },
    { name: 'physical-dt-doubles-impulse-halves', start: [.025,.06,0], delta: [.015,0,0], dt: .02, expected: [.0004,0,0,0,0,-.000024] },
    { name: 'floor-blocking-not-glass-reaction', start: [.1,.012,0], delta: [0,-.02,0], floor: true, expected: [0,0,0,0,0,0] },
    { name: 'skin-pushout-zero-displacement', start: [.032,.06,0], delta: [0,0,0], floor: true, expected: [0,0,0,0,0,0] },
    { name: 'bottom-then-wall-separate-event-moments', start: [.025,.012,0], delta: [.015,-.02,0], floor: true,
      expected: [.0008,-.002,0,0,0,-.0000596] },
  ];
  for (const fixture of cases) {
    const input = device.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
    new Float32Array(input.getMappedRange()).set([...fixture.start,0,...fixture.delta,.001/(fixture.dt ?? .01),0,fixture.floor ? 1 : 0,0,0]);
    input.unmap();
    const output = device.createBuffer({ size:64, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size:64, usage:GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    buffers.push(input,output,read);
    const group = device.createBindGroup({ layout:pipeline.getBindGroupLayout(0), entries:[
      {binding:9,resource:{buffer:input}}, {binding:10,resource:{buffer:output}},
    ] });
    const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0,group); pass.dispatchWorkgroups(1); pass.end();
    encoder.copyBufferToBuffer(output,0,read,0,64); device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ); const actual = Array.from(new Float32Array(read.getMappedRange())); read.unmap();
    if (actual[3] !== 1 || !actual.every(Number.isFinite)) throw Error(`${fixture.name}: contact failed`);
    const impulse = [...actual.slice(8,11),...actual.slice(12,15)];
    for (let k=0;k<6;k++) if (Math.abs(impulse[k]-fixture.expected[k]) > 2e-7)
      throw Error(`${fixture.name}: impulse[${k}]=${impulse[k]} expected${fixture.expected[k]}`);
    if (fixture.expected.every(v=>v===0) && impulse.some(v=>v!==0)) throw Error(`${fixture.name}: nonzero excluded reaction`);
    report.cases.push({name:fixture.name,passed:true,actual,impulse,expected:fixture.expected}); show();
  }
  const productionSources = { contact:sources[0], motion:sources[1] };
  for (const name of ['density','frame','root','contactImpulse']) {
    const file = name === 'contactImpulse' ? 'contact-impulse' : name;
    const response = await fetch(`../shaders/compute/liquid-${file}.wgsl`,{cache:'no-store'});
    if (!response.ok) throw Error(`source HTTP${response.status}`);
    productionSources[name] = await response.text();
  }
  fluid = await createLiquidFluidGpu(device,productionSources,{capacity:2,bucketCount:16,
    contactReaction:true,contactImpulse:true,densityContactReaction:true});
  snapshots = createLiquidRigidFeedbackQueue(device,{capacity:1});
  const capture = {queue:snapshots,ownerGeneration:7,bodyGeneration:9,solverFrameGeneration:5};
  const density = {h:.02,mass:.001,restDensity:100,epsilon:1e-6,maxVisits:64,maxWork:8192,iterations:1};
  for (const fixture of [{name:'production-density-momentum-balance',dt:.01},
    {name:'production-paused-zero-reaction',dt:0},
    {name:'production-density-root-rollback',dt:.01,maxVisits:1,fail:true}]) {
    const vessel = new Float32Array(12); vessel[7]=1;
    fluid.upload(new Float32Array([.0359,.06,0,0,.0304,.06,0,0]),new Float32Array(8),vessel,2);
    const packet = packLiquidMotionParameters({vessel:createGlassVessel(),dt:fixture.dt,radius:.004,
      tolerance:1e-6,authoredAngularPath:0});
    const state = fluid.stepFrame([packet],{...density,maxVisits:fixture.maxVisits ?? 64},
      {captureContactReaction:capture});
    const snapshot = await state.contactReaction.impulse.snapshot.read();
    const read = device.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}); buffers.push(read);
    const encoder = device.createCommandEncoder(); encoder.copyBufferToBuffer(state.velocities,0,read,0,32);
    device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
    const velocities = Array.from(new Float32Array(read.getMappedRange())); read.unmap();
    if(snapshot.accepted === Boolean(fixture.fail)) throw Error(`${fixture.name}: acceptance mismatch`);
    if(fixture.dt===0 || fixture.fail) {
      if([...snapshot.linear,...snapshot.angular,...velocities].some(v=>v!==0)) throw Error(`${fixture.name}: nonzero paused/rejected state`);
    } else {
      const expectedJ = -density.mass*(velocities[0]+velocities[4]);
      // The CCD skin push-out is geometric, deliberately excluded from impulse.
      const toleranceBudget = 4 * packet[9] * density.mass / packet[3] + 2e-8;
      if(!(snapshot.linear[0]>2e-5) || Math.abs(snapshot.linear[0]-expectedJ)>toleranceBudget
        || Math.abs(snapshot.angular[2]+.06*snapshot.linear[0])>2e-7)
        throw Error(`${fixture.name}: momentum mismatch ${snapshot.linear[0]} vs${expectedJ}`);
      report.momentumBalance = {expectedJ,error:Math.abs(snapshot.linear[0]-expectedJ),toleranceBudget};
    }
    report.cases.push({name:fixture.name,passed:true,snapshot,velocities});show();
  }
  report.phase='passed';
} catch(error) { report.phase='failed'; report.errors.push(String(error.stack ?? error)); }
finally {
  if(device) await device.queue.onSubmittedWorkDone().catch(e=>report.errors.push(String(e)));
  if(scoped) { const error=await device.popErrorScope(); if(error) report.errors.push(error.message); }
  if(fluid) await fluid.dispose(); snapshots?.dispose();
  for(const buffer of buffers) buffer.destroy();
  if(report.errors.length) report.phase='failed'; device?.destroy(); show();
}
