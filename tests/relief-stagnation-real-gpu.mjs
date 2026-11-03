import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { loadGlobalRelief } from '../env/browser/global-relief.mjs';

const out = document.querySelector('#result'), R = 6371000, RAD = Math.PI / 180;
const point = (lat, lon, radius) => [radius * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  radius * Math.sin(lat * RAD), radius * Math.cos(lat * RAD) * Math.cos(lon * RAD)];
let device, owner; const buffers = [];
const hash = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(v => v.toString(16).padStart(2, '0')).join('');
try {
  const adapter = await navigator.gpu.requestAdapter(); if (!adapter) throw Error('No WebGPU adapter');
  device = await adapter.requestDevice(); const errors = [];
  device.addEventListener('uncapturederror', e => errors.push(String(e.error)));
  const code = await (await fetch('./paired-root.wgsl')).text();
  const module = device.createShaderModule({ code });
  const info = await module.getCompilationInfo();
  if (info.messages.some(m => m.type === 'error')) throw Error(JSON.stringify(info.messages));
  out.textContent = 'Compiling paired production roots...';
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'probe' } });
  const reports = [];
  for (const site of ['moscow', 'alps']) {
    out.textContent = `Loading verified real ${site} field...`;
    const metadata = await (await fetch(`./${site}.json`)).json();
    const bytes = new Uint8Array(await (await fetch(`./${site}.bin`)).arrayBuffer());
    if (await hash(bytes) !== metadata.sha256) throw Error('Point asset SHA mismatch');
    const field = createPointHeightField(bytes, metadata);
    const parent = await loadGlobalRelief({ radius: R, detail: { lat: field.center[1], lon: field.center[0] } });
    const local = createPointRelief(parent.relief, field, { radius: R });
    const anchorHeight = local.sampleHeight(field.center[1], field.center[0]) + 2000;
    const eye = point(field.center[1], field.center[0], R + anchorHeight);
    const lat = field.center[1] * RAD, lon = field.center[0] * RAD;
    const up = point(field.center[1], field.center[0], 1), east = [Math.cos(lon), 0, -Math.sin(lon)];
    const north = [-Math.sin(lat) * Math.sin(lon), Math.cos(lat), -Math.sin(lat) * Math.cos(lon)];
    const inputs = [];
    for (const height of [.02, .5, 2, 20, 500, 10000, 200000]) {
      const origin = point(field.center[1], field.center[0], R + local.sampleHeight(field.center[1], field.center[0]) + height);
      for (const tilt of [0, 30, 60, 80, 85, 88, 89, 90, 110]) for (const azimuth of [0, 90, 180, 270]) {
        const a = tilt * RAD, z = azimuth * RAD;
        const direction = up.map((v, k) => -v * Math.cos(a) + (east[k] * Math.cos(z) + north[k] * Math.sin(z)) * Math.sin(a));
        inputs.push(...origin.map((v, k) => v - eye[k]), .01, ...direction, 2000000);
      }
    }
    let parentRoots = null;
    for (const [versionIndex, relief] of [parent.overview, parent.relief, local].entries()) {
      const packet = relief.gpuPacket(R, { bodyCenter: [0, 0, 0], renderOrigin: eye });
      if (packet[0] !== (versionIndex === 2 ? 3 : 1)
        || versionIndex === 1 && (!parent.relief.detail || !(packet[9] > 0))) {
        throw Error('Required real overview/fine-parent/point source unavailable');
      }
      owner = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 1, globalRelief: true });
      owner.uploadGlobalRelief(packet);
      if (relief.pointFrames) owner.updateGlobalReliefPointFrame(relief.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: eye }));
      const make = (data, usage) => {
        const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage });
        buffers.push(b); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
      };
      const count = inputs.length / 8;
      const rays = make(new Float32Array(inputs), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const results = make(count * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(results, 0, new Uint32Array(count * 4).fill(0x7fc00001));
      const camera = make(new Float32Array([...eye.map(v => -v), anchorHeight]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const read = make(count * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [rays, results, camera]
        .map((buffer, binding) => ({ binding, resource: { buffer } }))
        .concat([{ binding: 18, resource: { buffer: owner.globalReliefBuffer } }]) });
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(count / 32)); pass.end();
      encoder.copyBufferToBuffer(results, 0, read, 0, count * 16); device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const data = new Float32Array(read.getMappedRange()).slice(), bits = new Uint32Array(data.buffer); read.unmap();
      let hits = 0, misses = 0, improved = 0, originalCalls = 0, candidateCalls = 0;
      for (let i = 0; i < count; i++) {
        if (!Number.isFinite(data[i * 4]) || bits[i * 4] !== bits[i * 4 + 1]
          || !Number.isInteger(data[i * 4 + 2]) || !Number.isInteger(data[i * 4 + 3])
          || data[i * 4 + 3] > data[i * 4 + 2]) throw Error(`${site}/v${packet[0]}/ray${i} mismatch ${data.slice(i * 4, i * 4 + 4)}`);
        if (data[i * 4] >= 0) hits++; else misses++;
        improved += Number(data[i * 4 + 3] < data[i * 4 + 2]);
        originalCalls += data[i * 4 + 2]; candidateCalls += data[i * 4 + 3];
      }
      if (!hits || !misses || !originalCalls) throw Error('Vacuous field/query coverage');
      let pointChangedRoots = 0;
      if (versionIndex === 1) parentRoots = data;
      if (versionIndex === 2) {
        for (let i = 0; i < count; i++) pointChangedRoots += Number(data[i * 4] !== parentRoots[i * 4]);
        if (!pointChangedRoots) throw Error('Real point detail was not exercised beyond the ETOPO parent');
      }
      reports.push({ site, source: ['overview', 'fine-parent', 'point'][versionIndex],
        pointSHA256: metadata.sha256, version: packet[0], rays: count,
        hits, misses, improved, originalCalls, candidateCalls, savedCalls: originalCalls - candidateCalls,
        ...(packet[0] === 3 ? { pointChangedRoots } : {}) });
      owner.dispose(); owner = null; for (const b of buffers.splice(0)) b.destroy();
    }
  }
  await device.queue.onSubmittedWorkDone(); if (errors.length) throw Error(errors.join('\n'));
  out.textContent = JSON.stringify({ result: 'PASS', reports, errors,
    scope: 'Actual ETOPO/Copernicus fields and RHI owner; stratified finite rays, NOT ordinary query frequency, whole-frame cost or terrain fidelity proof.' }, null, 2);
} catch (error) { out.textContent = 'FAIL\n' + error.stack; console.error(error); }
finally { owner?.dispose(); for (const b of buffers) b.destroy(); device?.destroy(); }
