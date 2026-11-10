import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { dawnCreateOptions } from './dawn-capture-compile.mjs';

export async function buildIndirectEnergyGpuFixture() {
  const { ray, builder } = await loadRayTransport('glass');
  const shade = ray.createRayShadingWGSL({ physicalIndirect: true, pointDiffuseSky: true });
  const functions = ['secondaryBounceRadiance', 'pathMixBits', 'pathCosineSample', 'pathIndirect']
    .map(name => builder.functionRange(shade, name).text).join('\n');
  const source = `
struct Frame { sunDirIntensity: vec4f, atmosphereParams: vec4f }
struct Hit { t: f32, emission: f32, reflectivity: f32, color: vec3f, normal: vec3f }
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
var<private> u: Frame;
var<private> visible: u32;
var<private> rays: u32;
var<private> skies: u32;
fn uResolution() -> vec2f { return vec2f(64.0); }
fn uTime() -> f32 { return 0.0; }
fn diskBasis(n: vec3f) -> mat3x3f {
  return mat3x3f(vec3f(1,0,0), vec3f(0,1,0), vec3f(0,0,1));
}
fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f {
  skies += 1u;
  return select(vec3f(0.0), vec3f(1.0, 2.0, 4.0), u.atmosphereParams.z > 0.5);
}
fn indirectSunVisibility(pos: vec3f, normal: vec3f, rd: vec3f) -> f32 { return 0.4; }
fn sunAtmosphereColor(pos: vec3f) -> vec3f { return vec3f(0.7); }
fn solarDiffuseRadianceScale(intensity: f32) -> f32 { return intensity * 0.06; }
fn traceScene(ro: vec3f, rd: vec3f) -> Hit {
  var h: Hit;
  h.t = select(1.0, -1.0, rays < visible);
  h.color = vec3f(1.0); h.normal = vec3f(0,0,1);
  rays += 1u;
  return h;
}
${functions}
@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 8u) { return; }
  u.sunDirIntensity = vec4f(0,0,1,10);
  u.atmosphereParams = vec4f(0,0,1,0);
  visible = min(gid.x, 4u); rays = 0u; skies = 0u;
  var h: Hit; h.t = 1.0; h.color = vec3f(0.2,0.5,1.0); h.normal = vec3f(0,0,1);
  var value: vec3f;
  if (gid.x < 5u || gid.x == 7u) {
    if (gid.x == 7u) { u.atmosphereParams.z = 0.0; }
    value = pathIndirect(vec3f(0), vec3f(0,0,1), h, vec2f(0.5));
  } else {
    h.color = vec3f(0.8);
    if (gid.x == 5u) { h.emission = 2.0; }
    else { u.atmosphereParams.x = 1.0; }
    value = secondaryBounceRadiance(vec3f(0), vec3f(0,0,1), h);
  }
  results[gid.x * 2u] = vec4f(value, 1.0);
  results[gid.x * 2u + 1u] = vec4f(f32(rays), f32(skies), 0.0, 1.0);
}
`;
  const expected = Array.from({ length: 8 }, (_, i) => i < 5
    ? [0.2 * i / 4, i / 4, i, 1, 4, i, 0, 1]
    : i === 5 ? [1.6, 1.6, 1.6, 1, 0, 0, 0, 1]
      : i === 6 ? [0.1344, 0.1344, 0.1344, 1, 0, 0, 0, 1]
        : [0, 0, 0, 1, 4, 4, 0, 1]).flat();
  const mutant = source.replace('return diffuseSurface * indirect * 0.25;',
    'return diffuseSurface * indirect * (0.25 * 0.32 * 1.15);');
  assert.notEqual(mutant, source);
  return { source, mutant, expected };
}

export function compareIndirectEnergyGpu(values, expected) {
  assert.equal(values.length, expected.length);
  return values.every((value, i) => Number.isFinite(value) && Math.abs(value - expected[i]) <= 2e-6);
}

export async function runNumericGpuFixture(modulePath, output, fixture) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  assert.ok((await stat(output)).isDirectory());
  const count = fixture.floatCount ?? fixture.expected.length;
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 262144);
  const size = count * 4;
  const controlName = fixture.controlName ?? 'biased-control';
  const compare = fixture.compare ?? (values => compareIndirectEnergyGpu(values, fixture.expected));
  const api = await import(pathToFileURL(modulePath).href);
  Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.equal(adapter?.info.isFallbackAdapter, false, 'Hardware adapter required');
    const device = await adapter.requestDevice();
    const errors = [], buffers = [], textures = [], planes = {};
    let destroying = false;
    device.addEventListener('uncapturederror', event => errors.push(event.error.message));
    device.lost.then(info => { if (!destroying || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const inputs = [];
      for (const [i, input] of (fixture.textures ?? []).entries()) {
        assert.ok(i < 2 && Number.isInteger(input.width) && input.width > 0 && input.width <= 256);
        assert.ok(Number.isInteger(input.height) && input.height > 0 && input.height <= 256);
        assert.ok(input.data instanceof Float32Array && input.data.length === input.width * input.height * 4);
        const texture = device.createTexture({ size: [input.width, input.height], format: 'rgba32float',
          usage: (input.storage ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.TEXTURE_BINDING) | GPUTextureUsage.COPY_DST });
        textures.push(texture);
        device.queue.writeTexture({ texture }, input.data, { bytesPerRow: input.width * 16 }, [input.width, input.height]);
        inputs.push({ binding: i + 1, resource: texture.createView() });
      }
      const layout = inputs.length ? device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: 4, buffer: { type: 'storage' } },
        ...inputs.map((input,i) => ({ binding: input.binding, visibility: 4, ...(fixture.textures[i].storage
          ? { storageTexture: { access: 'read-only', format: 'rgba32float' } }
          : { texture: { sampleType: 'unfilterable-float' } }) })),
      ] }) : null;
      for (const [name, source] of [['current', fixture.source], [controlName, fixture.mutant]]) {
        await writeFile(join(output, `${name}.wgsl`), source);
        const module = device.createShaderModule({ code: source });
        const messages = (await module.getCompilationInfo()).messages;
        assert.ok(!messages.some(message => message.type === 'error'), JSON.stringify(messages));
        const pipeline = await device.createComputePipelineAsync({ layout: layout
          ? device.createPipelineLayout({ bindGroupLayouts: [layout] }) : 'auto', compute: { module, entryPoint: 'checkMain' } });
        const result = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        const readback = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        buffers.push(result, readback);
        const poison = new Float32Array(count).fill(-9876);
        device.queue.writeBuffer(result, 0, poison);
        for (const omit of [true, false]) {
          const encoder = device.createCommandEncoder();
          if (!omit) {
            const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
            pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: result } }, ...inputs] }));
            pass.dispatchWorkgroups(fixture.workgroups ?? 8); pass.end();
          }
          encoder.copyBufferToBuffer(result, 0, readback, 0, size);
          device.queue.submit([encoder.finish()]);
          await readback.mapAsync(GPUMapMode.READ);
          const bytes = Buffer.from(readback.getMappedRange().slice(0)); readback.unmap();
          const values = Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, count));
          if (omit) assert.deepEqual(values, Array.from(poison), 'Omitted dispatch must retain poison');
          else {
            await writeFile(join(output, `${name}.bin`), bytes);
            planes[name] = { values, matches: compare(values) };
          }
        }
      }
      assert.equal(await device.popErrorScope(), null);
      assert.deepEqual(errors, []);
      assert.equal(planes.current.matches, true);
      assert.equal(planes[controlName].matches, false, 'Negative control must be distinguishable');
      return { scope: fixture.scope ?? 'Controlled numeric WGSL fixture; not scene rendering or FPS', adapter: adapter.info.description,
        sourceSha256: createHash('sha256').update(fixture.source).digest('hex'), expected: fixture.expected, planes, errors };
    } finally { textures.forEach(texture => texture.destroy()); buffers.forEach(buffer => buffer.destroy()); destroying = true; device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, adapter: report.adapter, sourceSha256: report.sourceSha256, scope: report.scope }));
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  buildIndirectEnergyGpuFixture().then(fixture => runNumericGpuFixture(...process.argv.slice(2), fixture))
    .catch(error => { console.error(error); process.exitCode = 1; });
