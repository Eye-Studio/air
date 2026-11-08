import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { planOpticalReactiveSupport } from '../engine/render/optical-reactive-plan.mjs';
import { prepareOpticalReactivePipelines, encodeOpticalReactiveSupport } from '../rhi/webgpu-optical-reactive.mjs';
import { createWebGPUOpticalTemporalOwner } from '../rhi/webgpu-optical-temporal-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 256, H = 128, N = W * H, sha = b => createHash('sha256').update(b).digest('hex');
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const camera = { position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], width: W, height: H, fov: 60, apertureDiameter: .03, focusDistance: 4, ySign: -1 };
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const root = new URL('../docs/evidence/optical-central-guide-normal-20261108/', import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  const input = async name => {
    const p = index.artifacts[name], stored = await readFile(new URL(p.file, root)); assert.equal(sha(stored), p.storedSha256);
    const raw = p.compressed ? gunzipSync(stored) : stored; assert.equal(sha(raw), p.sha256); await save(name, raw); return raw;
  };
  const poses = await Promise.all(['input-current-positions.bin', 'input-previous-positions.bin'].map(input));
  const ib = await input('input-indices.bin'), indices = Uint32Array.from({ length: ib.length / 4 }, (_, i) => ib.readUInt32LE(i * 4));
  const bounds = data => ({ min: [0, 1, 2].map(c => { let v = Infinity; for (let i = c; i < data.length / 4; i += 3) v = Math.min(v, data.readFloatLE(i * 4)); return v; }),
    max: [0, 1, 2].map(c => { let v = -Infinity; for (let i = c; i < data.length / 4; i += 3) v = Math.max(v, data.readFloatLE(i * 4)); return v; }) });
  const options = { camera, previousCamera: structuredClone(camera), historyAvailable: true, sceneClearanceLowerBound: .5, dynamicBounds: [{ current: bounds(poses[0]), previous: bounds(poses[1]) }],
    lights: [{ min: [-2, 6, 1], max: [2, 6.1, 1.2] }], receiverPlanes: [{ normal: [0, 1, 0], constant: .55 }], planesComplete: true,
    features: { reflections: false, indirect: false, transmission: false, participatingMedia: false } };
  await save('planner-options.json', JSON.stringify(options));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false, owner, failure;
    const own = r => (owned.push(r), r), texture = format => own(device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.STORAGE_BINDING }));
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const read = async (t, bpp) => {
      const row = Math.ceil(W * bpp / 256) * 256, b = buffer(row * H, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST), e = device.createCommandEncoder();
      e.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [W, H]); device.queue.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ);
      try { const view = new Uint8Array(b.getMappedRange()); return Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(view.subarray(y * row, y * row + W * bpp)))); } finally { b.unmap(); }
    };
    try {
      device.pushErrorScope('validation');
      const bank = await prepareOpticalReactivePipelines({ device, h: await loadRayTransport('glass'), saveSource: (id, code) => save(`${id}.wgsl`, code) }); assert.ok(bank);
      const textures = { guide: texture('rgba32float'), material: texture('rgba16float'), motion: texture('rgba16float'), normal: texture('rgba16float'), previousGuide: texture('rgba32float'), previousNormal: texture('rgba16float') }, masks = [0, 1, 2].map(() => texture('rgba8unorm'));
      const guide = Float32Array.from({ length: N * 4 }, (_, i) => [4, 4, 0, 2][i % 4]);
      const material = Uint16Array.from({ length: N * 4 }, (_, i) => [0x3400, 0x3800, 0x3a00, 0][i % 4]);
      const motion = Uint16Array.from({ length: N * 4 }, (_, i) => i % 4 === 2 ? 0x3c00 : 0), normal = Uint16Array.from({ length: N * 4 }, (_, i) => i % 4 === 1 ? 0x3c00 : 0);
      const upload = data => {
        for (const [name, bytes, bpp] of [['guide', data.guide, 16], ['material', data.material, 8], ['motion', data.motion, 8], ['normal', data.normal, 8], ['previousGuide', data.previousGuide, 16], ['previousNormal', data.previousNormal, 8]])
          device.queue.writeTexture({ texture: textures[name] }, bytes, { bytesPerRow: W * bpp }, [W, H]);
      };
      const records = [], actualMasks = new Map(), caseData = new Map(), plans = new Map();
      const base = () => ({ guide: guide.slice(), material: material.slice(), motion: motion.slice(), normal: normal.slice(), previousGuide: guide.slice(), previousNormal: normal.slice() });
      const scenarios = ['static', 'dynamic', 'wide-penumbra', 'reflection', 'nonplanar', 'camera-motion', 'camera-reflection', 'invalid-normal', 'disocclusion', 'normal-disocclusion', 'history-missing', 'indirect-full'];
      for (const id of scenarios) {
        const data = base(), config = structuredClone(options);
        if (['static', 'camera-motion', 'camera-reflection', 'invalid-normal', 'disocclusion', 'normal-disocclusion', 'history-missing'].includes(id)) config.dynamicBounds = [];
        if (id === 'wide-penumbra') config.lights = [{ min: [-2, 2, 1], max: [2, 2.1, 1.2] }];
        if (['reflection', 'camera-reflection'].includes(id)) { config.features.reflections = true; for (let y = 10; y < 18; y++) for (let x = 10; x < 18; x++) data.material[(y * W + x) * 4 + 3] = 0x3c00; }
        if (id === 'camera-reflection') config.previousCamera.position = [-.1, 0, 0];
        if (id === 'nonplanar') for (let y = 10; y < 18; y++) for (let x = 230; x < 238; x++) data.guide[(y * W + x) * 4 + 3] = x < 234 ? 3 : 1;
        data.previousGuide.set(data.guide);
        if (id === 'camera-motion') for (let i = 0; i < N; i++) data.motion[i * 4] = 0x5000; // 32px, not a dynamic transport seed.
        if (id === 'invalid-normal') data.normal[(100 * W + 8) * 4 + 3] = 0x3c00;
        if (id === 'disocclusion') data.previousGuide[(100 * W + 8) * 4] = 2;
        if (id === 'normal-disocclusion') { data.previousNormal[(100 * W + 8) * 4] = 0x3c00; data.previousNormal[(100 * W + 8) * 4 + 1] = 0; }
        if (id === 'history-missing') config.historyAvailable = false;
        if (id === 'indirect-full') config.features.indirect = true;
        const plan = planOpticalReactiveSupport(config); plans.set(id, plan); caseData.set(id, data); upload(data);
        await save(`${id}-frame.bin`, plan.frameBytes); await save(`${id}-tiles.bin`, plan.tileBytes); await save(`${id}-plan.json`, JSON.stringify({ global: plan.global, flags: plan.flags, radii: plan.radii, rects: plan.rects, reasons: plan.reasons }));
        const fb = buffer(plan.frameBytes, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), tb = buffer(plan.tileBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
        const encoder = device.createCommandEncoder(), mask = encodeOpticalReactiveSupport({ device, encoder, bank, plan, inputs: textures, masks, frameBuffer: fb, tileBuffer: tb });
        device.queue.submit([encoder.finish()]); const actual = await read(mask, 4); await save(`${id}-mask.bin`, actual); actualMasks.set(id, actual);
        const seed = new Uint8Array(N);
        if (plan.global) seed.fill(1);
        if (['reflection', 'camera-reflection'].includes(id)) for (let y = 10; y < 18; y++) for (let x = 10; x < 18; x++) seed[y * W + x] = 1;
        if (id === 'nonplanar') for (let y = 10; y < 18; y++) for (let x = 230; x < 238; x++) seed[y * W + x] = 1;
        if (['invalid-normal', 'disocclusion', 'normal-disocclusion'].includes(id)) seed[100 * W + 8] = 1;
        if (id === 'camera-motion') for (let y = 0; y < H; y++) for (let x = 0; x < 32; x++) seed[y * W + x] = 1;
        const horizontal = new Uint8Array(N), expected = new Uint8Array(N), [rx, ry] = plan.radii;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let dx = -rx; dx <= rx; dx++) if (seed[y * W + Math.max(0, Math.min(W - 1, x + dx))]) { horizontal[y * W + x] = 1; break; }
        let count = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x; expected[i] = plan.tileBytes[Math.floor(y / 8) * Math.ceil(W / 8) + Math.floor(x / 8)];
          for (let dy = -ry; dy <= ry && !expected[i]; dy++) expected[i] = horizontal[Math.max(0, Math.min(H - 1, y + dy)) * W + x];
          assert.equal(actual[i * 4], expected[i] ? 255 : 0, `${id}:${i}`); count += expected[i];
        }
        await save(`${id}-reference.bin`, expected); records.push({ id, count, global: plan.global, radii: plan.radii, rectCount: plan.rectCount });
      }
      const dynamicMask = actualMasks.get('dynamic'), dynamicPlan = plans.get('dynamic'); assert.equal(dynamicPlan.global, false);
      assert.ok(records.find(r => r.id === 'dynamic').count > 0 && records.find(r => r.id === 'dynamic').count < N / 2);
      assert.ok(records.find(r => r.id === 'wide-penumbra').count > N / 2 && records.find(r => r.id === 'wide-penumbra').count < N);
      assert.equal(records.find(r => r.id === 'camera-motion').count, (32 + plans.get('camera-motion').radii[0]) * H);
      const witnesses = [];
      for (const id of ['dynamic', 'wide-penumbra']) for (const pose of poses) for (let s = 0; s < 512; s++) {
        const tri = s * 179 % (indices.length / 3), p = [0, 1, 2].map(c => [0, 1, 2].reduce((sum, k) => sum + [.2, .3, .5][k] * pose.readFloatLE((indices[tri * 3 + k] * 3 + c) * 4), 0));
        const points = [p];
        const lightHeight = id === 'dynamic' ? 6 : 2;
        if (p[1] >= -.55 && p[1] < lightHeight) {
          const l = [-2 + 4 * ((s * 97 % 511) / 511), lightHeight + .1 * ((s * 13 % 509) / 509), 1.1], t = (l[1] + .55) / (l[1] - p[1]); points.push(l.map((v, k) => v + t * (p[k] - v)));
        }
        for (const point of points) for (let j = 0; j < 8; j++) {
          const radius = Math.sqrt((j + .5) / 8) * camera.apertureDiameter / 2, a = j * 2.3999632297, lens = [Math.cos(a) * radius, Math.sin(a) * radius, 0], d = point.map((v, k) => v - lens[k]);
          const aa = dot(d, d), bb = dot(lens, d), cc = dot(lens, lens) - camera.focusDistance ** 2, t = (-bb + Math.sqrt(bb * bb - aa * cc)) / aa, q = lens.map((v, k) => v + t * d[k]);
          if (q[2] <= 0) continue;
          const focal = H / Math.tan(Math.PI / 6), x = Math.floor(W / 2 + focal * q[0] / q[2]), y = Math.floor(H / 2 - focal * q[1] / q[2]);
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          assert.equal(actualMasks.get(id)[(y * W + x) * 4], 255); witnesses.push([x, y, points.indexOf(point) === 1 ? 1 : 0, id === 'dynamic' ? 0 : 1]);
        }
      }
      assert.ok(witnesses.filter(p => p[2]).length > 1000); await save('surface-shadow-witnesses.json', JSON.stringify(witnesses));
      // Connect the actual support output to submitted temporal history. Radiance
      // here is synthetic to isolate stale-history rejection, NOT a rendered scene.
      upload(base()); owner = createWebGPUOpticalTemporalOwner({ device }); await owner.prepare({ enabled: true }); await owner.configure({ width: W, height: H });
      const sample = texture('rgba32float'), history = [], liveMasks = new Map();
      for (const id of ['static', 'dynamic']) { const t = texture('rgba8unorm'); device.queue.writeTexture({ texture: t }, actualMasks.get(id), { bytesPerRow: W * 4 }, [W, H]); liveMasks.set(id, t); }
      for (let i = 0; i < 3; i++) {
        const color = i ? [.125, .25, .5, .375] : [1, 0, 0, .375], pixels = Float32Array.from({ length: N * 4 }, (_, k) => color[k % 4]);
        device.queue.writeTexture({ texture: sample }, pixels, { bytesPerRow: W * 16 }, [W, H]);
        device.pushErrorScope('validation');
        const e = device.createCommandEncoder(), ticket = owner.encode({ encoder: e, frame: { generation: i + 1, viewId: 'center', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1 },
          inputs: { sample, guide: textures.guide, normal: textures.normal, motion: textures.motion, reactive: liveMasks.get(i === 1 ? 'dynamic' : 'static') }, supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false });
        device.queue.submit([e.finish()]); await ticket.afterSubmit(device.popErrorScope()); const mean = await read(ticket.mean, 16); await save(`history-${i}.bin`, mean); history.push(mean);
      }
      let rejected = 0, accumulated = 0;
      for (let p = 0; p < N; p++) {
        if (dynamicMask[p * 4]) { assert.equal(history[1].readFloatLE(p * 16), .125); assert.equal(history[2].readFloatLE(p * 16), .125);
          assert.equal(history[1].readFloatLE(p * 16 + 12), 1); assert.equal(history[2].readFloatLE(p * 16 + 12), 1); rejected++; }
        else { assert.equal(history[1].readFloatLE(p * 16 + 12), 2); assert.equal(history[2].readFloatLE(p * 16 + 12), 3); accumulated++; }
      }
      await owner.dispose(); owner = null; assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      const png = new PNG({ width: W, height: H }); for (let i = 0; i < N; i++) { png.data[i * 4] = dynamicMask[i * 4]; png.data[i * 4 + 1] = 40; png.data[i * 4 + 2] = 20; png.data[i * 4 + 3] = 255; } await save('support-preview.png', PNG.sync.write(png));
      return { executionPassed: true, size: [W, H], records, witnesses: witnesses.length, shadowWitnesses: witnesses.filter(p => p[2]).length, rejected, accumulated, errors,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual GPU mask/old shared dilation with full-FBX bounds, independent thin-lens object/finite-area shadow witnesses and synthetic-radiance submitted-history rejection. Not actual moving rendered radiance, complete game receiver inventory, WGSL precision certificate, native GPU or FPS.' };
    } catch (e) { failure = e; throw e; }
    finally {
      const cleanup = []; if (owner) try { await owner.dispose(); } catch (e) { cleanup.push(e); } for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; let timer; try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Reactive fixture loss deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); } if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Reactive fixture cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
