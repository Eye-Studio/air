import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { loadGlobalRelief } from '../env/browser/global-relief.mjs';
import { measurePointParentReuseCost } from './helpers/point-parent-reuse-cost.mjs';
import { validateLocalMonotonePacket } from './helpers/local-monotone-validation.mjs';

const out = document.querySelector('#result'), R = 6371000, RAD = Math.PI / 180;
const position = (lat, lon, radius) => [radius * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  radius * Math.sin(lat * RAD), radius * Math.cos(lat * RAD) * Math.cos(lon * RAD)];
const sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(v => v.toString(16).padStart(2, '0')).join('');
let device, owner; const buffers = [];
try {
  const manifest = await (await fetch('./inputs.json')).json();
  const reuse = manifest.profile === 'point-parent-reuse';
  const monotone = manifest.profile === 'local-monotone-root';
  const stride = reuse ? 24 : 12, resultBytes = stride * 4;
  const adapter = await navigator.gpu.requestAdapter(); if (!adapter) throw Error('No WebGPU adapter');
  const timestampCost = (reuse || monotone) && !new URL(location.href).searchParams.has('numericOnly') && adapter.features.has('timestamp-query');
  device = await adapter.requestDevice({ requiredFeatures: timestampCost ? ['timestamp-query'] : [] });
  const errors = []; device.addEventListener('uncapturederror', e => errors.push(String(e.error)));
  const code = await (await fetch('./paired-root.wgsl')).text();
  const module = device.createShaderModule({ code });
  const info = await module.getCompilationInfo();
  if (info.messages.some(m => m.type === 'error')) throw Error(JSON.stringify(info.messages));
  out.textContent = 'Compiling unchanged roots with paired parent evaluation...';
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'probe' } });
  const reports = [];
  for (const site of ['moscow', 'alps']) {
    out.textContent = 'Executing verified real ' + site + ' field...';
    const metadata = await (await fetch('./' + site + '.json')).json();
    const bytes = new Uint8Array(await (await fetch('./' + site + '.bin')).arrayBuffer());
    if (await sha(bytes) !== metadata.sha256) throw Error('Real source integrity mismatch');
    const field = createPointHeightField(bytes, metadata);
    const parent = await loadGlobalRelief({ radius: R, detail: { lat: field.center[1], lon: field.center[0] } });
    const relief = createPointRelief(parent.relief, field, { radius: R });
    const height = relief.sampleHeight(field.center[1], field.center[0]) + 2000;
    const eye = position(field.center[1], field.center[0], R + height);
    const packet = relief.gpuPacket(R, { bodyCenter: [0, 0, 0], renderOrigin: eye });
    if (packet[0] !== 3) throw Error('Actual single-point packet required');
    owner = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 1, globalRelief: true });
    owner.uploadGlobalRelief(packet);
    owner.updateGlobalReliefPointFrame(relief.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: eye }));
    const inputs = [];
    const pushRay = (lat, lon, h, tilt, azimuth) => {
      const p = position(lat, lon, R + h), up = position(lat, lon, 1), a = tilt * RAD, z = azimuth * RAD;
      const east = [Math.cos(lon * RAD), 0, -Math.sin(lon * RAD)];
      const north = [-Math.sin(lat * RAD) * Math.sin(lon * RAD), Math.cos(lat * RAD), -Math.sin(lat * RAD) * Math.cos(lon * RAD)];
      const dir = up.map((v, k) => -v * Math.cos(a) + (east[k] * Math.cos(z) + north[k] * Math.sin(z)) * Math.sin(a));
      inputs.push(...p.map((v, k) => v - eye[k]), .01, ...dir, 2000000);
    };
    for (const h of [.02, .5, 2, 20, 500, 10000, 200000])
      for (const tilt of [0, 30, 60, 80, 85, 88, 89, 90, 110])
        for (const azimuth of [0, 90, 180, 270])
          pushRay(field.center[1], field.center[0], height - 2000 + h, tilt, azimuth);
    // Actual stored frame rounding near zero/fractional/one weights must retain
    // fallback behavior; include both sides of every footprint edge.
    const xs = [-2, 0, 1, 16, 31.9, 32, 32.1, 256, 479.9, 480, 480.1, 496, 511, 512, 514];
    for (const x of xs) for (const y of [0, 16, 32, 256, 480, 496, 512]) {
      const lat = metadata.origin[1] + y * metadata.step[1];
      const lon = metadata.origin[0] + x * metadata.step[0];
      pushRay(lat, lon, relief.sampleHeight(lat, lon) + 20, 0, 0);
    }
    const count = inputs.length / 8;
    const make = (data, usage) => {
      const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage });
      buffers.push(b); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    const rays = make(new Float32Array(inputs), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const result = make(count * resultBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    device.queue.writeBuffer(result, 0, new Uint32Array(count * stride).fill(0x7fc00001));
    const camera = make(new Float32Array([...eye.map(v => -v), height]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const read = make(count * resultBytes, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [rays, result, camera]
      .map((buffer, binding) => ({ binding, resource: { buffer } }))
      .concat([{ binding: 18, resource: { buffer: owner.globalReliefBuffer } }]) });
    const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(count / 32)); pass.end();
    encoder.copyBufferToBuffer(result, 0, read, 0, count * resultBytes); device.queue.submit([encoder.finish()]);
    let timeout;
    try { await Promise.race([read.mapAsync(GPUMapMode.READ), new Promise((_, reject) => {
      timeout = setTimeout(() => { read.unmap(); reject(Error('Paired root readback deadline')); }, 30000);
    })]); } finally { clearTimeout(timeout); }
    const bits = new Uint32Array(read.getMappedRange()).slice(), floats = new Float32Array(bits.buffer); read.unmap();
    if (monotone) reports.push(validateLocalMonotonePacket(bits, site, metadata));
    else {
    let hits = 0, originalParents = 0, candidateParents = 0, fieldElisions = 0, fieldFallbacks = 0, fractionalWeights = 0, zeroWeights = 0;
    let directTraceOriginalParents = 0, directTraceCandidateParents = 0, directTraceReuseWitnesses = 0;
    for (let i = 0; i < count; i++) {
      const at = i * stride, weight = floats[at + 8];
      if (!Number.isFinite(floats[at]) || !Number.isFinite(floats[at + 4])
        || bits[at] !== bits[at + 1] || bits[at + 4] !== bits[at + 5]
        || bits[at + 2] === 0x7fc00001 || bits[at + 3] > bits[at + 2]
        || bits[at + 6] !== (reuse ? Number(weight !== 1) : 1) || bits[at + 7] !== Number(weight !== 1)
        || !Number.isFinite(weight) || weight < 0 || weight > 1
        || bits[at + 9] !== (reuse ? 0x50525531 : 0x50455031) || bits[at + 10] !== i || bits[at + 11] !== 1) throw Error('Paired root/field mismatch: ' + site + '/' + i);
      if (reuse) {
        for (let k = 0; k < 4; k++) if (!Number.isFinite(floats[at + 12 + k])
          || bits[at + 12 + k] !== bits[at + 16 + k]) throw Error('Paired trace tuple mismatch: ' + site + '/' + i + '/' + k);
        if (bits[at + 20] === 0x7fc00001 || bits[at + 21] > bits[at + 20]
          || bits[at + 22] !== 0x54524331 || bits[at + 23] !== i) throw Error('Trace completion mismatch');
        directTraceOriginalParents += bits[at + 20]; directTraceCandidateParents += bits[at + 21];
        directTraceReuseWitnesses += Number(bits[at + 20] > bits[at + 21]);
      }
      hits += Number(floats[at] >= 0); originalParents += bits[at + 2]; candidateParents += bits[at + 3];
      fieldElisions += Number(bits[at + 7] === 0); fieldFallbacks += Number(bits[at + 7] === 1);
      fractionalWeights += Number(weight > 0 && weight < 1); zeroWeights += Number(weight === 0);
    }
    if (!hits || hits === count || !fieldElisions || !fieldFallbacks || !fractionalWeights || !zeroWeights
      || !reuse && candidateParents >= originalParents) throw Error('Vacuous actual source gate');
    reports.push({ site, pointSHA256: metadata.sha256, rays: count, hits, misses: count - hits,
      rootWordDifferences: 0, fieldWordDifferences: 0, originalParents, candidateParents,
      savedParentEvaluations: originalParents - candidateParents, fieldElisions, fieldFallbacks, fractionalWeights, zeroWeights,
      ...(reuse ? { traceWordDifferences: 0, directTraceOriginalParents, directTraceCandidateParents, directTraceReuseWitnesses } : {}) });
    }
    if (timestampCost) {
      out.textContent = 'Timing unchanged and reused roots on verified ' + site + ' data...';
      reports.at(-1).cost = await measurePointParentReuseCost({ device, relief: owner.globalReliefBuffer, rays, camera, count, compareRoots: !monotone });
    }
    owner.dispose(); owner = null; for (const b of buffers.splice(0)) b.destroy();
  }
  await device.queue.onSubmittedWorkDone(); if (errors.length) throw Error(errors.join('\n'));
  out.textContent = JSON.stringify({ result: 'PASS', profile: manifest.profile, reports, errors,
    scope: monotone ? 'Geometric-zero root-class/residual observations on real fields; root bits intentionally differ. Not portable first-root proof, image quality or FPS'
      : 'Actual specialized/fused single-v3 field/root identity with real sources; not ordinary/full transport image, compile cost or FPS acceptance' }, null, 2);
} catch (error) { out.textContent = 'FAIL\n' + error.stack; console.error(error); }
finally { owner?.dispose(); for (const b of buffers) b.destroy(); device?.destroy(); }
