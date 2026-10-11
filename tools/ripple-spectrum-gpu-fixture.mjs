import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRippleSpectrum } from '../engine/water/ripple-spectrum.mjs';

export function rippleOracle(coefficients, p) {
  const out = [0, 0, 0, 0];
  for (const b of coefficients) {
    const u = Math.max(0, Math.min(1, (b.k * p.footprintM - 1) / 2));
    const a = b.amplitude * (1 - u) ** 2 * (1 + 2 * u);
    const phase = b.qx * p.x + b.qz * p.z - b.omega * p.timeSeconds + b.phase;
    out[0] += a * Math.sin(phase);
    out[1] += a * b.qx * Math.cos(phase);
    out[2] += a * b.qz * Math.cos(phase);
  }
  return out;
}

export function buildRippleSpectrumGpuFixture({ negative = false, wide = false, anchored = false } = {}) {
  const s = createRippleSpectrum();
  const samples = [];
  for (const x of wide || anchored ? [-4096, 4096] : [-.75, 0, .123, .75]) {
    for (const timeSeconds of wide || anchored ? [-4096, 4096] : [0, .41, .9]) {
      for (const footprintM of [0, .003, .012, .05, 1]) {
        const anchor = { x: Math.fround(x), z: Math.fround(-x * .7), timeSeconds: Math.fround(timeSeconds) };
        samples.push(anchored ? { x: Math.fround(.123), z: Math.fround(-.217),
          timeSeconds: Math.fround(.41), footprintM: Math.fround(footprintM), anchor,
          phases: s.phasesAt(anchor) } : { ...anchor, footprintM: Math.fround(footprintM),
          phases: s.coefficients.map(b => b.phase) });
      }
    }
  }
  let functionSource = s.wgslSource();
  if (negative) functionSource = functionSource.replace('result.y += d * qx;', 'result.y += -d * qx;');
  const shader = `
@group(0) @binding(0) var<storage, read> input: array<u32>;
@group(0) @binding(1) var<storage, read> unused: array<u32>;
@group(0) @binding(2) var<uniform> controls: vec4u;
@group(0) @binding(3) var<storage, read_write> output: array<vec4f>;
${functionSource}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${samples.length}u) { return; }
  let base = gid.x * 10u;
  let p = vec4f(bitcast<f32>(input[base]), bitcast<f32>(input[base + 1u]),
    bitcast<f32>(input[base + 2u]), bitcast<f32>(input[base + 3u]));
  var phases: array<f32, 6>;
  for (var i = 0u; i < 6u; i++) { phases[i] = bitcast<f32>(input[base + 4u + i]); }
  output[gid.x] = vec4f(airRippleSampleWithPhases(p.xy, p.z, p.w, phases), 0.0);
}`;
  const data = new DataView(new ArrayBuffer(4));
  const bits = x => { data.setFloat32(0, x, true); return data.getUint32(0, true); };
  return { shader, fixture: { entry_point: 'main', absolute_tolerance: 1e-6, relative_tolerance: 0,
    cases: [{ name: anchored ? 'ripple-coherent-f64-anchor' : wide ? 'ripple-wide-phase-precision-witness' : 'ripple-local-resolved-and-filtered',
      bindings: [samples.flatMap(p => [p.x, p.z, p.timeSeconds, p.footprintM, ...p.phases].map(bits)), [0], [0, 0, 0, 0]],
      dispatch: [Math.ceil(samples.length / 64), 1, 1], expected: samples.flatMap(p => rippleOracle(s.coefficients,
        p.anchor ? { ...p, x: p.x + p.anchor.x, z: p.z + p.anchor.z,
          timeSeconds: p.timeSeconds + p.anchor.timeSeconds } : p)) }] } };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { shader, fixture } = buildRippleSpectrumGpuFixture({ negative: process.argv.includes('--negative'),
    wide: process.argv.includes('--wide'), anchored: process.argv.includes('--anchored') });
  const prefix = process.argv[2];
  if (!prefix) throw Error('Output prefix required');
  writeFileSync(prefix + '.wgsl', shader, { flag: 'wx' });
  writeFileSync(prefix + '.json', JSON.stringify(fixture), { flag: 'wx' });
  console.log('Actual emitted ripple WGSL, independent analytic height/gradient oracle');
}
