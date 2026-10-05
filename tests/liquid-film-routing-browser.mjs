import { createLiquidFilmRoutingGpu } from '../rhi/liquid-film-routing-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createFilmRoutingSpec, createGlassFilmRoutingSpec, filmRoutingLayout, routeLiquidFilmReference, packFilmRoutingParameters } from '../engine/water/liquid-film-routing.mjs';

const report = { kind: 'film-routing-gpu-v1', passed: false, cases: [], errors: [] };
const show = () => { document.querySelector('#results').textContent = JSON.stringify(report, null, 2); };
const assert = (ok, message) => { if (!ok) throw Error(message); };
const scene = createGlassLiquidScene(), spec = createGlassFilmRoutingSpec(scene);
const pose = scene.initialVessel, centerY = Math.fround(spec.floorY + spec.radiusM);
const points = (...records) => Float32Array.from(records.flatMap(p => [...p, 1]));
let device, owner; const owned = [];
try {
  const adapter = await navigator.gpu?.requestAdapter(); assert(adapter, 'WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', event => { report.errors.push(event.error.message); show(); });
  const response = await fetch('../shaders/compute/liquid-film-routing.wgsl', { cache: 'no-store' });
  assert(response.ok, 'routing shader missing'); const source = await response.text();
  report.shaderHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source.replaceAll('\r\n', '\n'))))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
  const capacity = 8192, layout = filmRoutingLayout(capacity);
  owner = await createLiquidFilmRoutingGpu(device, source, { capacity });
  const allocate = size => { const b = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); owned.push(b); return b; };
  const positions = allocate(capacity * 16), velocities = allocate(capacity * 16), vessel = allocate(48), rootStatus = allocate(4);
  const published = allocate(layout.bytes), frozen = allocate(layout.bytes);
  // Negative ABI controls deliberately bypass the host packer, not its validation.
  const types = ['uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
    'read-only-storage', 'storage', 'storage', 'storage', 'read-only-storage'];
  const bindLayout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
    binding, visibility: GPUShaderStage.COMPUTE, buffer: { type, minBindingSize: binding === 0 || binding === 3 ? 48 : binding === 4 ? 4 : 16 },
  })) });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindLayout] });
  const module = device.createShaderModule({ code: source });
  const rawPipelines = await Promise.all(['clearRouting', 'classifyRouting', 'packRouting', 'publishRouting']
    .map(entryPoint => device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } })));
  const rawCandidate = allocate(layout.bytes), rawStatus = allocate(16);
  const encodeMalformed = (encoder, count, words) => {
    const parameters = packFilmRoutingParameters(count, capacity, spec); parameters[2] = words;
    const uniform = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
    new Uint32Array(uniform.getMappedRange()).set(parameters); uniform.unmap();
    const buffers = [uniform, positions, velocities, vessel, rootStatus, rawCandidate, rawStatus, published, frozen];
    const group = device.createBindGroup({ layout: bindLayout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) });
    [1, Math.max(1, Math.ceil(count / 64)), 1, Math.ceil(layout.words / 64)].forEach((groups, i) => {
      const pass = encoder.beginComputePass(); pass.setPipeline(rawPipelines[i]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(groups); pass.end();
    });
    return { uniforms: [uniform], status: rawStatus };
  };
  const mixed = new Float32Array(capacity * 4);
  for (let i = 0; i < capacity; i++) mixed.set([.3, i % 2 ? .1 : centerY, 0, 1], 4 * i);
  const edge = spec.vesselRadiusM + spec.footprintM;
  const badPose = pose.slice(); badPose[7] = 0;
  const vFast = new Float32Array(4); vFast[1] = spec.maxVerticalSpeedMps;
  const fixtures = [
    { name: 'actual authored483 seed stays bulk', p: scene.positions, v: scene.velocities },
    { name: 'mixed compact identities', p: points([0, .05, 0], [.3, centerY, 0], [.4, centerY, 0]) },
    { name: 'entire footprint and uncertain edge stay bulk', p: points([edge - .008, centerY, 0], [edge, centerY, 0], [edge + 2e-7, centerY, 0], [edge + .001, centerY, 0]) },
    { name: 'airborne remains bulk', p: points([.3, .1, 0]) },
    { name: 'fast vertical contact remains bulk', p: points([.3, centerY, 0]), v: vFast },
    { name: 'film coordinate precision retains bulk', p: points([4096, centerY, 0]), spec: createFilmRoutingSpec({ ...spec, footprintM: .004 }) },
    { name: 'empty accepted partition', p: new Float32Array() },
    { name: '8192 maximum mixed partition', p: mixed },
    { name: 'inactive poison ignored', p: points([.3, centerY, 0]), poison: true },
    { name: 'producer root rejection rollback', p: points([.3, centerY, 0]), root: 1, reject: true },
    { name: 'active NaN rollback', p: points([NaN, centerY, 0]), reject: true },
    { name: 'invalid pose rollback', p: points([.3, centerY, 0]), pose: badPose, reject: true },
    { name: 'malformed zero words restores entire capacity', p: points([.3, centerY, 0]), malformedWords: 0, reject: true },
    { name: 'malformed prefix words restores entire capacity', p: points([.3, centerY, 0]), malformedWords: 64, reject: true },
    { name: 'healthy after rejection', p: points([.3, centerY, 0]) },
  ];
  for (const fixture of fixtures) {
    const p = new Float32Array(capacity * 4).fill(fixture.poison ? NaN : 0);
    const v = new Float32Array(capacity * 4).fill(fixture.poison ? NaN : 0);
    const activeV = fixture.v ?? new Float32Array(fixture.p.length);
    p.set(fixture.p); v.set(activeV);
    device.queue.writeBuffer(positions, 0, p); device.queue.writeBuffer(velocities, 0, v);
    device.queue.writeBuffer(vessel, 0, fixture.pose ?? pose);
    device.queue.writeBuffer(rootStatus, 0, Uint32Array.of(fixture.root ?? 0));
    device.queue.writeBuffer(published, 0, new Uint32Array(layout.words).fill(7));
    device.queue.writeBuffer(frozen, 0, new Uint32Array(layout.words).fill(11));
    const readback = device.createBuffer({ size: layout.bytes + 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    let encoded;
    try {
      const encoder = device.createCommandEncoder();
      encoded = fixture.malformedWords !== undefined
        ? encodeMalformed(encoder, fixture.p.length / 4, fixture.malformedWords)
        : owner.encode(encoder, { positions, velocities, vessel, rootStatus,
          count: fixture.p.length / 4, spec: fixture.spec ?? spec, published, frozen });
      encoder.copyBufferToBuffer(encoded.status, 0, readback, 0, 16);
      encoder.copyBufferToBuffer(published, 0, readback, 16, layout.bytes);
      device.queue.submit([encoder.finish()]); await readback.mapAsync(GPUMapMode.READ);
      const bytes = readback.getMappedRange().slice(0); readback.unmap();
      const status = new Uint32Array(bytes, 0, 4), actual = new Uint32Array(bytes, 16, layout.words);
      if (fixture.reject) {
        assert(status[0] !== 0, `${fixture.name}: expected rejection`);
        assert(actual.every(word => word === 11), `${fixture.name}: full frozen rollback failed`);
      } else {
        const expected = routeLiquidFilmReference(fixture.p, activeV, fixture.pose ?? pose, fixture.spec ?? spec, capacity);
        assert(status[0] === 0 && status[1] === fixture.p.length / 4 && status[2] === expected.filmCount
          && status[3] === expected.bulkCount, `${fixture.name}: rejected or count mismatch ${status}`);
        assert(actual.every((word, i) => word === expected.words[i]), `${fixture.name}: identity/record/tail mismatch`);
      }
      report.cases.push({ name: fixture.name, status: [...status], bitwisePublication: true }); show();
    } finally { await device.queue.onSubmittedWorkDone(); encoded?.uniforms.forEach(b => b.destroy()); readback.destroy(); }
  }
  report.passed = report.errors.length === 0;
} catch (error) { report.errors.push(error.stack ?? String(error)); }
finally { if (device) await device.queue.onSubmittedWorkDone().catch(() => {}); owner?.destroy(); owned.forEach(b => b.destroy()); show(); }
