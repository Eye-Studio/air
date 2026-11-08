import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const normalize = a => a.map(v => v / Math.hypot(...a));

// Independent intersections against the six finite face planes. Inputs are
// decoded from the exact uploaded F32 packet; no shader slab code is copied.
function faceOracle(words) {
  const center = words.slice(0, 3), axes = [4, 8, 12].map(i => normalize(words.slice(i, i + 3)));
  const half = [words[3], words[7], words[11]], origin = words.slice(24, 27), rd = words.slice(28, 31);
  const rel = origin.map((v, i) => v - center[i]), faces = [];
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const denominator = dot(rd, axes[axis]);
    if (Math.abs(denominator) < 1e-5) continue;
    const t = (side * half[axis] - dot(rel, axes[axis])) / denominator;
    const p = rel.map((v, i) => v + rd[i] * t);
    if (axes.every((n, i) => Math.abs(dot(p, n)) <= half[i] + 1e-7))
      faces.push({ t, axis, entering: denominator * side < 0, normal: axes[axis].map(v => v * side) });
  }
  const entry = faces.filter(f => f.entering).sort((a, b) => b.t - a.t || a.axis - b.axis)[0];
  const exit = faces.filter(f => !f.entering).sort((a, b) => a.t - b.t || a.axis - b.axis)[0];
  const hit = entry?.t > .001 ? entry : exit;
  return hit?.t > .001 ? [...hit.normal, hit.t] : [0, 0, 0, -1];
}

function makeCases() {
  const cases = [], identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const add = (name, origin, direction, center = [0, 0, 0], axes = identity, half = [1, 1, 1]) => {
    const words = new Float32Array([
      ...center, half[0], ...axes[0], half[1], ...axes[1], half[2], ...axes[2], .4,
      .2, .3, .4, .25, 0, 0, 0, 0, ...origin, 0, ...direction, 0,
    ]);
    assert.equal(words.length, 32); cases.push({ name, words, expected: faceOracle([...words]) });
  };
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const rd = [0, 0, 0]; rd[axis] = sign; add(`inside-${axis}-${sign}`, [0, 0, 0], rd);
  }
  add('inside-exit-axis-differs-from-entry', [.9, 0, 0], [.2, 1, 0]);
  for (const x of [-1.0005, -1, -.9995, -1.002]) add(`near-entry-${x}`, [x, 0, 0], [1, 0, 0]);
  add('outside-entry', [-3, .2, 0], [1, 0, 0]);
  add('outside-negative-entry', [3, .2, 0], [-1, 0, 0]);
  add('entry-corner-tie', [-3, -3, -3], [1, 1, 1]);
  add('exit-corner-tie', [0, 0, 0], [1, 1, 1]);
  add('parallel-miss', [2, 2, 0], [0, 1, 0]);
  add('boundary-outward-miss', [1, 0, 0], [1, 0, 0]);
  add('exit-at-threshold-miss', [0, 0, 0], [1000, 0, 0]);
  for (const angle of [.37, 1.12, 2.31]) {
    const axes = [[Math.cos(angle), Math.sin(angle), 0], [-Math.sin(angle), Math.cos(angle), 0], [0, 0, 1]];
    const center = [3.5, -2.25, 7.125];
    const world = local => center.map((v, c) => v + axes.reduce((s, a, j) => s + a[c] * local[j], 0));
    for (const [label, local, rd] of [['inside', [.4, 0, .1], [.2, 1, .1]], ['outside', [-2, .1, 0], [1, .03, .02]]])
      add(`rotated-${angle}-${label}`, world(local), normalize(center.map((_, c) => axes.reduce((s, a, j) => s + a[c] * rd[j], 0))), center, axes, [.5, 1.2, .8]);
  }
  return cases;
}

/** Tiny production-kernel check only; no renderer image or performance gate. */
export async function run([dawn, output]) {
  assert.ok(typeof dawn === 'string' && isAbsolute(dawn) && typeof output === 'string' && isAbsolute(output));
  await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  for (const path of ['tools/ray-box-exit-gpu.mjs', 'shaders/webgpu/ray-scene.js', 'shaders/webgpu/ray-header.js', 'tests/helpers/ray-transport.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const h = await loadRayTransport('glass'), range = h.builder.functionRange;
  const structure = name => {
    const matches = [...h.source.matchAll(new RegExp(`struct ${name}\\s*\\{[\\s\\S]*?\\};`, 'g'))];
    assert.equal(matches.length, 1, name); return matches[0][0];
  };
  const code = [structure('BoxPrim'), structure('Hit'), range(h.source, 'makeHit').text,
    range(h.source, 'intersectBox').text, `
struct RayBoxCase { box: BoxPrim, origin: vec4f, direction: vec4f, };
@group(0) @binding(0) var<storage, read> cases: array<RayBoxCase>;
@group(0) @binding(1) var<storage, read_write> results: array<vec4f>;
@compute @workgroup_size(64)
fn rayBoxExitMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&cases) || gid.x >= arrayLength(&results)) { return; }
  let input = cases[gid.x];
  let hit = intersectBox(input.origin.xyz, input.direction.xyz, input.box);
  results[gid.x] = vec4f(hit.normal, hit.t);
}
`].join('\n');
  await save('ray-box-exit.wgsl', code);
  const cases = makeCases(), input = new Float32Array(cases.length * 32), expected = new Float32Array(cases.length * 4);
  cases.forEach((c, i) => { input.set(c.words, i * 32); expected.set(c.expected, i * 4); });
  await save('inputs.bin', input); await save('expected.bin', expected);
  await save('cases.json', JSON.stringify(cases.map(({ name, expected }) => ({ name, expected })), null, 2));
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), resources = [], errors = [];
    let failure, scoped = false, closing = false;
    const lost = device.lost;
    const onError = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', onError);
    lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (bytes, usage) => { const b = device.createBuffer({ size: typeof bytes === 'number' ? bytes : bytes.byteLength, usage });
      resources.push(b); if (typeof bytes !== 'number') device.queue.writeBuffer(b, 0, bytes); return b; };
    try {
      device.pushErrorScope('validation'); scoped = true;
      const inputBuffer = buffer(input, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const poison = new Uint32Array(cases.length * 4).fill(0x7fc00001);
      const outputBuffer = buffer(poison, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
      const readback = buffer(poison.byteLength, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
      const start = performance.now(), module = device.createShaderModule({ code });
      const messages = (await module.getCompilationInfo()).messages.map(m => ({ type: m.type, message: m.message, lineNum: m.lineNum }));
      assert.deepEqual(messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'rayBoxExitMain' } });
      const compileMs = performance.now() - start;
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: inputBuffer } }, { binding: 1, resource: { buffer: outputBuffer } }] });
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(cases.length / 64)); pass.end();
      encoder.copyBufferToBuffer(outputBuffer, 0, readback, 0, poison.byteLength);
      device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
      const error = await device.popErrorScope(); scoped = false; assert.equal(error, null, error?.message); assert.deepEqual(errors, []);
      await readback.mapAsync(GPUMapMode.READ);
      let raw; try { raw = Buffer.from(new Uint8Array(readback.getMappedRange())); } finally { readback.unmap(); }
      await save('results.bin', raw);
      let maxNormalError = 0, maxDistanceError = 0;
      for (let i = 0; i < cases.length; i++) for (let c = 0; c < 4; c++) {
        const actual = raw.readFloatLE((i * 4 + c) * 4), want = cases[i].expected[c];
        assert.ok(Number.isFinite(actual), cases[i].name);
        const difference = Math.abs(actual - want);
        assert.ok(difference <= 2e-5 + Math.abs(want) * 3e-6, `${cases[i].name}/${c}: ${actual} != ${want}`);
        if (c === 3) maxDistanceError = Math.max(maxDistanceError, difference); else maxNormalError = Math.max(maxNormalError, difference);
        if (want === -1 && c === 3) assert.equal(actual, -1);
      }
      return { executionPassed: true, caseCount: cases.length, inputStride: 128, outputStride: 16, compileMs, messages,
        maxNormalError, maxDistanceError, adapter: { vendor: adapter.info.vendor, device: adapter.info.device, description: adapter.info.description },
        errors, ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scope: 'Extracted current production box intersection only; CPU face-plane reference, not whole-renderer, image or FPS acceptance.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = [];
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      if (scoped) try { await device.popErrorScope(); } catch (e) { cleanup.push(e); }
      for (const resource of resources.reverse()) try { resource.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; device.destroy();
      let timer;
      try { await Promise.race([lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Device destruction timeout')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); device.removeEventListener('uncapturederror', onError); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Box fixture cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' }); return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
