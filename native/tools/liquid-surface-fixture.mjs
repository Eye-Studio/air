import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createLiquidSurfaceSpec, packLiquidSurfaceParameters, reconstructLiquidSurfaceReference } from '../../engine/water/surface-field.mjs';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';

export function makeSurfaceFixtures() {
  function make(name, particles, options = {}) {
    const spec = createLiquidSurfaceSpec({ min: [-.2, -.2, -.2], step: [.04, .04, .04],
      dimensions: [11, 11, 11], support: .08, particleVolume: .000512, bucketCount: 127,
      ...options });
    const positions = new Float32Array(particles.flatMap(p => [...p, 1]));
    const uniformWords = Array.from(packLiquidSurfaceParameters(spec, particles.length));
    const frozen = Array.from({ length: 32 + spec.nodeCount * 4 }, (_, i) => Math.fround(.125 + i % 17));
    const expected = Array.from(reconstructLiquidSurfaceReference(positions, spec).packed);
    return { name, positions: Array.from(positions), uniformWords, nodeCount: spec.nodeCount,
      bucketCount: spec.bucketCount, expected, frozen, initialPublished: frozen.map(n => -n - 3), expectFailure: false };
  }
  const pair = [[-.03, 0, 0], [.03, 0, 0]];
  const cases = [make('surface-empty', []), make('surface-single', [[0, 0, 0]]),
    make('surface-overlapping-support', pair), make('surface-hash-alias', pair, { bucketCount: 1 }),
    make('surface-coincident', [[0, 0, 0], [0, 0, 0]]),
    make('surface-anisotropic-off-axis', [[-.02, .03, -.01], [.04, -.02, .025]], {
      min: [-.24, -.18, -.16], step: [.04, .03, .02], dimensions: [13, 13, 17], support: .06, particleVolume: .000216,
    })];
  const fail = (name, mutate) => {
    const f = make(name, pair); mutate(f); f.expectFailure = true; f.expected = [...f.frozen]; return f;
  };
  cases.push(fail('surface-visit-budget-rollback', f => { f.uniformWords[2] = 1; }),
    fail('surface-support-domain-rollback', f => { f.positions[0] = .19; }),
    fail('surface-short-particles-rollback', f => { f.uniformWords[0] = 3; }),
    fail('surface-invalid-scalar-rollback', f => { f.uniformWords[16] = 0x7fc00000; }),
    fail('surface-zero-node-count-rollback', f => { f.uniformWords[3] = 0; }),
    fail('surface-short-node-count-rollback', f => { f.uniformWords[3] = 12; }),
    fail('surface-aggregate-overflow-rollback', f => {
      const words = new Uint32Array(f.uniformWords);
      new Float32Array(words.buffer)[11] = 3e34; f.uniformWords = Array.from(words);
    }),
    fail('surface-collapsed-grid-rollback', f => {
      const words = new Uint32Array(f.uniformWords), floats = new Float32Array(words.buffer);
      floats.set([1, 1, 1], 4); floats.set([1e-8, 1e-8, 1e-8], 8); f.uniformWords = Array.from(words);
    }));
  const pose = make('surface-coherent-vessel-pose', pair);
  pose.vessel = [0.025, .01, -.02, 0, 0, 0, Math.SQRT1_2, Math.SQRT1_2, 123.5, 1e-6, 0, 0].map(Math.fround);
  const words = new Uint32Array(pose.uniformWords); new Float32Array(words.buffer)[17] = 1;
  pose.uniformWords = Array.from(words); pose.expected[6] = 1; pose.expected.splice(16, 12, ...pose.vessel);
  cases.push(pose);
  for (const [name, mutate] of [
    ['surface-vessel-invalid-quaternion', f => { f.vessel[7] = 2; }],
    ['surface-vessel-short-state', f => { f.vessel = f.vessel.slice(0, 8); }],
    ['surface-vessel-invalid-clock', f => { f.vessel[9] = 1; }],
    ['surface-vessel-field-budget-rollback', f => { f.uniformWords[2] = 1; }],
  ]) {
    const f = structuredClone(pose); f.name = name; mutate(f);
    f.expectFailure = true; f.expected = [...f.frozen]; cases.push(f);
  }
  return cases;
}

export function validateSurfaceResults(fixtures, results) {
  if (!fixtures.length || fixtures.length !== results.length) throw new Error('surface result count');
  let maxScalarError = 0, maxGradientError = 0;
  for (let c = 0; c < fixtures.length; c++) {
    const f = fixtures[c], r = results[c];
    const fail = message => { throw new Error(`${f.name}: ${message}`); };
    if (r.name !== f.name || !Array.isArray(r.actual) || r.actual.length !== f.expected.length
      || !r.actual.every(Number.isFinite) || !Array.isArray(r.status) || r.status.length !== 4
      || !r.status.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)) fail('invalid output');
    if (Boolean(r.status[0]) !== f.expectFailure) fail('acceptance flag');
    if (f.expectFailure) {
      if (r.actual.some((v, i) => !Object.is(Math.fround(v), Math.fround(f.frozen[i])))) fail('partial field rollback');
      continue;
    }
    if (r.status[1] !== f.nodeCount) fail('not every node reconstructed');
    if (f.uniformWords[0] && !r.status[2]) fail('neighbor calculation did not execute');
    if (r.status[2] > f.nodeCount * f.uniformWords[2]) fail('surface work budget');
    for (let i = 0; i < r.actual.length; i++) {
      if (i < 32) {
        if (!Object.is(r.actual[i], Math.fround(f.expected[i]))) fail(`header ${i}`);
        continue;
      }
      const gradient = (i - 32) % 4 !== 0, error = Math.abs(r.actual[i] - f.expected[i]);
      const tolerance = (gradient ? 2e-4 : 1e-5) + Math.abs(f.expected[i]) * (gradient ? 1e-5 : 2e-5);
      if (error > tolerance) fail(`node component ${i}: ${error}`);
      if (gradient) maxGradientError = Math.max(maxGradientError, error);
      else maxScalarError = Math.max(maxScalarError, error);
    }
  }
  return { cases: fixtures.length, maxScalarError, maxGradientError };
}

export function makeAuthoredGlassSurfaceFixture() {
  const scene = createGlassLiquidScene(), spec = scene.surface;
  const expected = Array.from(reconstructLiquidSurfaceReference(scene.positions, spec, { maxEvaluations: 15_000_000 }).packed);
  expected[6] = 1; expected.splice(16, 12, ...scene.initialVessel);
  const frozen = expected.map((_, i) => Math.fround(.125 + i % 17));
  return { name: 'surface-authored-glass-483-particles', positions: Array.from(scene.positions),
    uniformWords: Array.from(packLiquidSurfaceParameters(spec, scene.count, { withVessel: true })),
    nodeCount: spec.nodeCount, bucketCount: spec.bucketCount, vessel: Array.from(scene.initialVessel),
    expected, frozen, initialPublished: frozen.map(n => -n - 3), expectFailure: false };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[3] && process.argv[3] !== '--scene') console.log(JSON.stringify(validateSurfaceResults(JSON.parse(fs.readFileSync(process.argv[2])), JSON.parse(fs.readFileSync(process.argv[3])))));
  else {
    if (!process.argv[2]) throw new Error('surface fixture JSON output required');
    const cases = makeSurfaceFixtures();
    if (process.argv[3] === '--scene') cases.push(makeAuthoredGlassSurfaceFixture());
    fs.writeFileSync(process.argv[2], JSON.stringify(cases));
    console.log(`wrote ${cases.length} surface fixtures`);
  }
}
