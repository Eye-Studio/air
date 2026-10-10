import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';
import { createCharacterShadowRefitPass } from '../rhi/character-shadow-refit-pass.mjs';
import { FRAME_BUFFER_ADMISSION_WGSL } from '../engine/render/frame-buffer-admission-source.mjs';

const result = document.querySelector('#result');
const lines = [];
const negativeMode = new URLSearchParams(location.search).get('negative');
let deviceForCleanup;
let passForCleanup;
let pendingEncoder;
let scopeOpen = false;
const buffersForCleanup = new Set();
function log(text) { lines.push(text); result.textContent = lines.join('\n'); }
function require(condition, message) { if (!condition) throw Error(message); }
async function checkedFetch(url) {
  const response = await fetch(url);
  require(response.ok, `HTTP ${response.status}: ${url}`);
  return response;
}
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
  .map(b => b.toString(16).padStart(2, '0')).join('');

function checkPacket(actual, expected, plan, base, total, poison) {
  const words = new Uint32Array(actual.buffer);
  const expectedWords = new Uint32Array(expected.buffer);
  const end = base + expected.length;
  for (let i = 0; i < total; i++) {
    if (i < base || i >= end) require(words[i] === poison, `Guard overwritten ${i}`);
  }
  let maxDelta = 0;
  for (let i = 0; i < expected.length; i++) {
    const node = i < plan.triangleOffset;
    const slot = node ? i % 8 : (i - plan.triangleOffset) % 16;
    if (node ? slot === 3 || slot === 7 : slot >= 9) {
      require(words[base + i] === expectedWords[i], `Topology/UV/pad bits mismatch ${i}`);
    } else {
      const delta = Math.abs(actual[base + i] - expected[i]);
      require(Number.isFinite(delta) && delta <= 0.0000625, `Position/bounds mismatch ${i}: ${delta}`);
      maxDelta = Math.max(maxDelta, delta);
    }
  }
  function contains(parent, child) {
    for (let axis = 0; axis < 3; axis++) {
      require(actual[base + parent * 8 + axis] <= actual[base + child * 8 + axis]
        && actual[base + parent * 8 + axis + 4] >= actual[base + child * 8 + axis + 4],
      `Parent does not contain child ${parent}/${child}/${axis}`);
    }
  }
  for (let node = 0; node < plan.nodeCount; node++) {
    const triangle = actual[base + node * 8 + 7];
    if (triangle < 0) {
      const left = node + 1;
      const right = actual[base + left * 8 + 3];
      contains(node, left); contains(node, right);
    } else {
      for (let vertex = 0; vertex < 3; vertex++) for (let axis = 0; axis < 3; axis++) {
        const p = actual[base + plan.triangleOffset + triangle * 16 + vertex * 3 + axis];
        require(p >= actual[base + node * 8 + axis] && p <= actual[base + node * 8 + axis + 4],
          `Leaf does not contain triangle ${triangle}/${vertex}/${axis}`);
      }
    }
  }
  return maxDelta;
}

async function run() {
  require(negativeMode === null || negativeMode === 'uv', 'Unknown negative control');
  require(navigator.gpu, 'WebGPU unavailable');
  const directory = new URLSearchParams(location.search).get('fixture');
  require(directory?.startsWith('/.air-agents/evidence/'), 'Explicit local evidence fixture required');
  const manifest = await (await checkedFetch(`${directory}/manifest.json`)).json();
  require(manifest.triangleCount === 94800 && manifest.cases.length === 5
    && manifest.cases.map(c => c.name).join(',') ===
      'idle-0,running-1,jumping-2,idle-3,running-rotated-local-frame',
    'Full authored mesh/pose contract differs');
  require(manifest.sources && Object.keys(manifest.sources).length === 7, 'Missing source provenance');
  for (const [path, digest] of Object.entries(manifest.sources)) {
    require(await hash(await (await checkedFetch(`/${path}`)).arrayBuffer()) === digest,
      `Source differs from fixture export: ${path}`);
  }
  log('PASS seven source hashes match exported fixture provenance.');
  async function binary(name, Type) {
    const bytes = await (await checkedFetch(`${directory}/${name}`)).arrayBuffer();
    require(bytes.byteLength === manifest.files[name].bytes, `File length ${name}`);
    require(await hash(bytes) === manifest.files[name].sha256, `Fixture hash ${name}`);
    return new Type(bytes);
  }
  const indices = await binary(manifest.indices, Uint32Array);
  const cases = [];
  for (const c of manifest.cases) cases.push({ ...c,
    pose: await binary(c.pose, Float32Array), expected: await binary(c.expected, Float32Array) });
  require(cases.length > 0, 'No poses');
  const positions = cases[0].pose.subarray(0, manifest.vertexCount * 3);
  const packet = createCharacterShadowBvh(positions, indices);
  const plan = createCharacterShadowGpuPlan(packet, indices, manifest.vertexCount);
  const topology = await binary(manifest.topology, Float32Array);
  require(plan.topology.length === topology.length
    && plan.topology.every((v, i) => Object.is(v, topology[i])), 'Reconstructed topology differs');
  log(`${plan.vertexCount} vertices / ${plan.triCount} triangles / ${plan.nodeCount} nodes`);

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  require(adapter, 'No GPU adapter');
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: 5 } });
  deviceForCleanup = device;
  const errors = [];
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  log(`Adapter: ${JSON.stringify({ vendor: adapter.info?.vendor,
    architecture: adapter.info?.architecture, device: adapter.info?.device,
    description: adapter.info?.description })}`);
  device.pushErrorScope('validation');
  scopeOpen = true;
  let source = window.EngineCharacterShadowRefitShaders.source;
  if (negativeMode === 'uv') {
    const original = 'output[o + 9u] = pose[uvBase + a * 2u];';
    require(source.includes(original), 'UV negative-control mutation site missing');
    source = source.replace(original, 'output[o + 9u] = 0.25;');
    log('NEGATIVE CONTROL: compiled shader intentionally corrupts first UV component.');
  }
  const pass = await createCharacterShadowRefitPass(device, { source });
  passForCleanup = pass;
  function buffer(descriptor) {
    const value = device.createBuffer(descriptor); buffersForCleanup.add(value); return value;
  }
  const module = device.createShaderModule({ code: FRAME_BUFFER_ADMISSION_WGSL });
  const scalar = await device.createComputePipelineAsync({ layout: 'auto',
    compute: { module, entryPoint: 'bufferReduceMain' } });
  const injectedFailure = await device.createComputePipelineAsync({ layout: 'auto',
    compute: { entryPoint: 'rejectMain', module: device.createShaderModule({ code: `
      @group(0) @binding(0) var<storage,read_write> status: atomic<u32>;
      @compute @workgroup_size(1) fn rejectMain() { atomicStore(&status, 1u); }
    ` }) } });
  const flag = buffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const flagRead = buffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  let count = 0;
  for (const base of [0, 192]) {
    const total = base + cases[0].expected.length + 64;
    const poison = 0x4b123456;
    const output = buffer({ size: total * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const read = buffer({ size: total * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    let previousWords = new Uint32Array(total).fill(poison);
    device.queue.writeBuffer(output, 0, new Uint32Array(total).fill(poison));
    const smallIndices = indices.subarray(0, 3);
    const smallPacket = createCharacterShadowBvh(positions, smallIndices);
    const smallPlan = createCharacterShadowGpuPlan(smallPacket, smallIndices, manifest.vertexCount);
    smallPacket.refit(positions, cases[0].pose.subarray(plan.vertexCount * 3), Float32Array.from(cases[0].model));
    const executions = [];
    for (let round = 0; round < 2; round++) for (const c of cases) executions.push({ c, round, plan });
    executions.push({ c: { ...cases[0], name: 'swapped-small-plan', expected: smallPacket.data }, plan: smallPlan },
      { c: { ...cases[0], name: 'restored-full-plan' }, plan },
      { c: { ...cases[0], name: 'injected-GPU-status-rejection' }, plan, reject: true },
      { c: { ...cases[0], name: 'GPU-status-recovery' }, plan });
    for (const { c, round = 'lifecycle', plan: activePlan, reject = false } of executions) {
      device.queue.writeBuffer(flag, 0, new Uint32Array([0]));
      const encoder = device.createCommandEncoder();
      pendingEncoder = encoder;
      const publication = pass.encode(encoder, { plan: activePlan,
        positions: c.pose.subarray(0, plan.vertexCount * 3),
        uvs: c.pose.subarray(plan.vertexCount * 3), model: Float32Array.from(c.model),
        outputBuffer: output, outputBaseFloats: base, outputFloatCapacity: total });
      pass.reduceStatus(encoder, publication, { reduceBuffer(owner, status) {
        if (reject) {
          const injection = owner.beginComputePass();
          injection.setPipeline(injectedFailure);
          injection.setBindGroup(0, device.createBindGroup({ layout: injectedFailure.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: status } }] }));
          injection.dispatchWorkgroups(1); injection.end();
        }
        const group = device.createBindGroup({ layout: scalar.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: status } }, { binding: 1, resource: { buffer: flag } },
        ] });
        const compute = owner.beginComputePass();
        compute.setPipeline(scalar); compute.setBindGroup(0, group); compute.dispatchWorkgroups(1); compute.end();
      } });
      encoder.copyBufferToBuffer(output, 0, read, 0, total * 4);
      encoder.copyBufferToBuffer(flag, 0, flagRead, 0, 4);
      device.queue.submit([encoder.finish()]); pass.afterSubmit(encoder);
      pendingEncoder = null;
      await read.mapAsync(GPUMapMode.READ);
      await flagRead.mapAsync(GPUMapMode.READ);
      const actual = new Float32Array(read.getMappedRange());
      require(new Uint32Array(flagRead.getMappedRange())[0] === Number(reject), `GPU admission mismatch ${c.name}`);
      const maxDelta = checkPacket(actual, c.expected, activePlan, base,
        activePlan === plan ? total : base + c.expected.length, poison);
      const actualWords = new Uint32Array(actual.buffer);
      if (activePlan !== plan) {
        for (let i = 0; i < total; i++) {
          if (i < base || i >= base + c.expected.length) {
            require(actualWords[i] === previousWords[i], `Inactive swap region overwritten ${i}`);
          }
        }
      }
      previousWords = actualWords.slice();
      read.unmap(); flagRead.unmap();
      count++;
      log(`PASS ${count}: ${c.name}, base=${base}, round=${round}, maxDelta=${maxDelta}`);
    }
    await device.queue.onSubmittedWorkDone(); read.destroy(); output.destroy();
  }
  await pass.dispose();
  flagRead.destroy(); flag.destroy();
  const scope = await device.popErrorScope();
  scopeOpen = false;
  require(!scope && errors.length === 0, `GPU errors: ${scope?.message ?? ''} ${errors.join('; ')}`);
  require(negativeMode === null, 'Negative control incorrectly accepted');
  log(`PASS ${count} real JS GPU refits; exact UV/topology/padding, triangle/child containment, guards and private scalar admission.`);
  log('Gameplay integration, image acceptance and M4 frame-time measurement remain OPEN.');
}
async function cleanup() {
  try {
    for (const buffer of buffersForCleanup) if (buffer.mapState === 'mapped') buffer.unmap();
    if (pendingEncoder) {
      try { passForCleanup?.abort(pendingEncoder); } catch { /* Original encode failure wins. */ }
      pendingEncoder = null;
    }
    await passForCleanup?.dispose();
    if (scopeOpen) { await deviceForCleanup.popErrorScope(); scopeOpen = false; }
  } finally {
    for (const buffer of buffersForCleanup) buffer.destroy();
    deviceForCleanup?.destroy();
  }
}
(async () => {
  try { await run(); await cleanup(); }
  catch (error) {
    let retired = true;
    try { await cleanup(); } catch (retirement) { retired = false; log(`Cleanup failure: ${retirement.message}`); }
    if (retired && negativeMode === 'uv' && error.message.startsWith('Topology/UV/pad bits mismatch')) {
      log(`PASS negative control rejected actual GPU UV corruption: ${error.message}; cleanup completed.`);
    } else { log(`FAIL ${error.stack}`); console.error(error); }
  }
})();
