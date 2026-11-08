import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createOpticalTemporalResolveWGSL } from '../../shaders/webgpu/optical-temporal-resolve.mjs';
import { packOpticalTemporalSettings } from '../../engine/render/optical-temporal-settings.mjs';
import { decodeHalf } from '../dof-prefilter-gpu.mjs';
import { createOpticalGuideNormalWGSL } from '../../shaders/webgpu/optical-guide-normal.mjs';

/** Actual guide GPU targets feed the shared resolve, not CPU-generated guides.
 * Frozen HDR transport samples are replayed; this does not simulate motion. */
export async function replayCentralGuideTemporal({ device, own, primary, staticRaw, save, width: W, height: H }) {
  const root = new URL('../../docs/evidence/aperture-transport-material-20261108/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root))), sha = b => createHash('sha256').update(b).digest('hex');
  const load = async name => {
    const pin = index.priorArtifacts[name], b = await readFile(new URL(pin.file, root)); assert.equal(sha(b), pin.storedSha256);
    const raw = pin.compressed ? gunzipSync(b) : b; assert.equal(sha(raw), pin.sha256); await save('temporal-input-' + name, raw); return raw;
  };
  const source = createOpticalTemporalResolveWGSL(); await save('temporal-resolve.wgsl', source);
  const module = device.createShaderModule({ code: source }); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
  const raw = await load('samples64.bin'), reference = await load('reference64-f64.bin'), report = JSON.parse(await load('report.json'));
  assert.deepEqual(report.size, [W, H]);
  const texture = format => own(device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
  const sample = texture('rgba32float'), reactive = texture('rgba8unorm');
  const formats = ['rgba32float', 'rgba32float', 'rgba16float', 'rgba8unorm'];
  const history = Array.from({ length: 2 }, () => formats.map(texture));
  for (const i of [0, 4, 5]) device.queue.writeTexture({ texture: primary[i] }, staticRaw[i], { bytesPerRow: W * (i === 4 ? 8 : 16) }, [W, H]);
  const normal = texture('rgba16float'), normalCode = createOpticalGuideNormalWGSL(); await save('guide-normal.wgsl', normalCode);
  const normalLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } },
  ] });
  const normalModule = device.createShaderModule({ code: normalCode }); assert.deepEqual((await normalModule.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
  const normalPipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [normalLayout] }), compute: { module: normalModule, entryPoint: 'opticalGuideNormalMain' } });
  const normalGroup = device.createBindGroup({ layout: normalLayout, entries: [{ binding: 0, resource: primary[0].createView() }, { binding: 1, resource: normal.createView() }] });
  const packNormal = () => { const e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(normalPipeline); p.setBindGroup(0, normalGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end(); device.queue.submit([e.finish()]); };
  // Negative control: keep actual normals but use a planetary-scale hit distance.
  const farHit = Buffer.from(staticRaw[0]); for (let i = 0; i < W * H; i++) farHit.writeFloatLE(1e8, i * 16 + 12);
  device.queue.writeTexture({ texture: primary[0] }, farHit, { bytesPerRow: W * 16 }, [W, H]); packNormal();
  const nr = own(device.createBuffer({ size: W * 8 * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
  const ne = device.createCommandEncoder(); ne.copyTextureToBuffer({ texture: normal }, { buffer: nr, bytesPerRow: W * 8 }, [W, H]); device.queue.submit([ne.finish()]);
  await nr.mapAsync(GPUMapMode.READ); let packed;
  try { packed = Buffer.from(new Uint8Array(nr.getMappedRange())); } finally { nr.unmap(); }
  await save('guide-normal-far-control.bin', packed);
  for (let i = 0; i < W * H; i++) {
    assert.equal(packed.readUInt16LE(i * 8 + 6), 0);
    for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(decodeHalf(packed.readUInt16LE(i * 8 + c * 2))));
  }
  device.queue.writeTexture({ texture: primary[0] }, staticRaw[0], { bytesPerRow: W * 16 }, [W, H]); packNormal();
  device.queue.writeTexture({ texture: reactive }, new Uint8Array(W * H * 4), { bytesPerRow: W * 4 }, [W, H]);
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 32 } },
    ...Array.from({ length: 9 }, (_, i) => ({ binding: i + 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } })),
    ...formats.map((format, i) => ({ binding: i + 10, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } }))] });
  const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: 'opticalTemporalMain' } });
  const uniform = own(device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
  for (let s = 0; s < 64; s++) {
    const image = new Float32Array(W * H * 4);
    for (const [t, [ox, oy, width, height]] of report.tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++)
      image[((oy + y) * W + ox + x) * 4 + c] = decodeHalf(raw.readUInt16LE((t * 64 + s) * report.sampleBytes + y * report.sampleRow + x * 8 + c * 2));
    device.queue.writeTexture({ texture: sample }, image, { bytesPerRow: W * 16 }, [W, H]);
    device.queue.writeBuffer(uniform, 0, packOpticalTemporalSettings({ width: W, height: H, historyValid: s > 0 }));
    const bind = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: uniform } },
      ...[sample, primary[5], normal, primary[4], reactive, ...history[s % 2], ...history[1 - s % 2]].map((t, i) => ({ binding: i + 1, resource: t.createView() }))] });
    const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(W / 8, H / 8); pass.end(); device.queue.submit([encoder.finish()]);
  }
  const row = Math.ceil(W * 16 / 256) * 256, readback = own(device.createBuffer({ size: row * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
  const encoder = device.createCommandEncoder(); encoder.copyTextureToBuffer({ texture: history[0][0] }, { buffer: readback, bytesPerRow: row }, [W, H]); device.queue.submit([encoder.finish()]);
  await readback.mapAsync(GPUMapMode.READ); let mean;
  try { const b = new Uint8Array(readback.getMappedRange()); mean = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(b.subarray(y * row, y * row + W * 16)))); } finally { readback.unmap(); }
  await save('temporal-actual-central-mean64.bin', mean);
  let maximum = 0, minimumCount = Infinity;
  for (let i = 0; i < W * H; i++) {
    minimumCount = Math.min(minimumCount, mean.readFloatLE(i * 16 + 12));
    for (let c = 0; c < 3; c++) maximum = Math.max(maximum, Math.abs(mean.readFloatLE(i * 16 + c * 4) - reference.readDoubleLE((i * 4 + c) * 8)));
  }
  // Tiny nonzero F16 projection velocities exercise bilinear sums. Their F32
  // effective count can round one representable step below the ideal 64.
  assert.ok(minimumCount >= 64 - 2 ** -17 && minimumCount <= 64);
  assert.ok(maximum < .0001, String(maximum));
  return { frames: 64, minimumCount, maximum, guides: 'actual-central-gpu', transport: 'retained-frozen-hdr', movingAccepted: false };
}
