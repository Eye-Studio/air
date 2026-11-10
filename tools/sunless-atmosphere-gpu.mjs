import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { useSunlessAtmosphere } from '../shaders/webgpu/sunless-atmosphere.mjs';
import { buildRgbAtmosphereFixture, rgbAtmosphereCases } from './atmosphere-rgb-gpu.mjs';
import { runNumericGpuFixture } from './indirect-energy-gpu.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';
import { createHistoricalRgbProvider } from '../tests/helpers/historical-rgb-provider.mjs';

function once(source, before, after) {
  assert.equal(source.split(before).length, 2, before);
  return source.replace(before, after);
}

export async function buildSunlessAtmosphereFixture({ point = false, negative = false } = {}) {
  const h = await loadRayTransport('direct');
  const ray = createHistoricalRgbProvider(h);
  const fixture = await buildRgbAtmosphereFixture('scalar');
  let baseline = fixture.source;
  if (point) {
    baseline = once(baseline, ray.createRayAtmosphereWGSL(), ray.createRayAtmosphereWGSL({ pointDiffuseSky: true }));
    baseline = once(baseline, 'integrateAtmosphereSegment(vec3f(0.,0.,1.),-1.,false)',
      'integrateAtmosphereSegmentAt(uCamPos(),vec3f(0.,0.,1.),-1.,false)');
  }
  baseline = 'var<private> sunQueryCount: u32;\n' + baseline;
  baseline = once(baseline, 'fn setup(i:u32){', 'fn setup(i:u32){\n  sunQueryCount = 0u;');
  baseline = once(baseline,
    'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {',
    'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {\n  sunQueryCount += 1u;');
  baseline = once(baseline, 'output[i*4u+3u]=vec4f(1.,0.,0.,1.);',
    'output[i*4u+3u]=vec4f(f32(sunQueryCount),0.,0.,1.);');
  if (negative) baseline = once(baseline, 'vec4f(0.,0.,-1.,c.w)', 'vec4f(0.,0.,-1.,select(c.w,-3.,i==13u))');
  const source = useSunlessAtmosphere(baseline, h.builder.functionRange);
  const expected = [...fixture.expected];
  rgbAtmosphereCases.forEach((c, i) => { expected[i * 16 + 12] = c.path > 0 && c.air && c.power > 0 ? 12 : 0; });
  return { ...fixture, source, mutant: baseline, expected, controlName: 'unoptimized',
    compare: values => values.length === expected.length && values.every((v, i) =>
      Number.isFinite(v) && Math.abs(v - expected[i]) <= 2e-6 + Math.abs(expected[i]) * 3e-5),
    scope: 'Actual canonical scalar atmosphere: zero-source solar-query elimination and unchanged RGB Beer/source values; instrumented homogeneous cases, NOT game cost or runtime activation' };
}

export async function verifySunlessGpuReport(report) {
  const after = report.planes.current.values, before = report.planes.unoptimized.values;
  const witnesses = { skippedQueries: 0, activeCases: 0, extinctionChannels: 0 };
  for (let i = 0; i < rgbAtmosphereCases.length; i++) {
    assert.deepEqual(after.slice(i * 16, i * 16 + 12), before.slice(i * 16, i * 16 + 12),
      'Every physical output bit must match the unoptimized kernel');
    const c = rgbAtmosphereCases[i];
    const baselineCount = c.path > 0 && c.air ? 12 : 0;
    assert.equal(before[i * 16 + 12], baselineCount);
    assert.equal(after[i * 16 + 12], c.power > 0 ? baselineCount : 0);
    if (!c.power) {
      witnesses.skippedQueries += baselineCount;
      for (let k = 0; k < 3; k++) if (after[i * 16 + 4 + k] < 1) witnesses.extinctionChannels++;
    } else if (baselineCount) witnesses.activeCases++;
  }
  assert.equal(witnesses.skippedQueries, 12); assert.equal(witnesses.extinctionChannels, 3);
  assert.ok(witnesses.activeCases >= 10); assert.deepEqual(report.errors, []);
  return witnesses;
}

const [dawn, destination, child] = process.argv.slice(2);
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (child === 'child') {
    await mkdir(destination);
    const witnesses = [];
    for (const point of [false, true]) for (const negative of [false, true]) {
      const name = `${point ? 'point' : 'camera'}-${negative ? 'negative' : 'zero'}`;
      const out = join(destination, name); await mkdir(out);
      const report = await runNumericGpuFixture(resolve(dawn), out, await buildSunlessAtmosphereFixture({ point, negative }));
      witnesses.push({ name, ...await verifySunlessGpuReport(report) });
    }
    await writeFile(join(destination, 'witnesses.json'), JSON.stringify(witnesses, null, 2));
  } else {
    assert.ok(dawn && destination); const out = resolve(destination); await mkdir(out);
    const logs = { stdout: [], stderr: [] };
    const owner = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), join(out, 'probe'), 'child'],
      { deadlineMs: 60000, onOutput(stream, data) { logs[stream].push(data); } });
    for (const [name, parts] of Object.entries(logs)) await writeFile(join(out, name + '.log'), Buffer.concat(parts));
    await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2));
    console.log(JSON.stringify(owner)); if (!owner.passed) process.exitCode = 1;
  }
}
