import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createLiquidSurfaceSpec, packLiquidSurfaceParameters, reconstructLiquidSurfaceReference } from '../../engine/water/surface-field.mjs';
import { planLiquidSurfaceGrowth } from '../../engine/water/surface-domain.mjs';
import { validateSurfaceResults } from './liquid-surface-fixture.mjs';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';

export function makeFloorPourGrowthFixture(record, { withVessel = false } = {}) {
  const scene = createGlassLiquidScene(), spec = scene.surface;
  const positions = new Float32Array(record.actual.slice(0, scene.count * 4));
  const plan = planLiquidSurfaceGrowth(positions, spec);
  const capacity = plan.nodeCapacity;
  const samples = new Set([0, plan.nodeCount - 1]);
  for (let i = 0; i < positions.length; i += 4) {
    const index = [0,1,2].map(k => Math.max(0, Math.min(plan.dimensions[k] - 1,
      Math.round((positions[i+k] - plan.min[k]) / spec.step[k]))));
    samples.add((index[2] * plan.dimensions[1] + index[1]) * plan.dimensions[0] + index[0]);
  }
  for (let i = 0; i < 128; i++) samples.add(Math.floor(i * (plan.nodeCount - 1) / 127));
  const sampledNodes = [...samples].map(index => {
    const nx = plan.dimensions[0], ny = plan.dimensions[1];
    const ijk = [index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny))];
    const p = ijk.map((n,k) => Math.fround(plan.min[k] + Math.fround(spec.step[k] * n)));
    const expected = [0,0,0,0];
    for (let i = 0; i < positions.length; i += 4) {
      const q = p.map((n,k) => (n - positions[i+k]) / spec.support);
      const r2 = q.reduce((s,n) => s + n*n, 0);
      if (r2 >= 1) continue;
      const a = 1-r2;
      expected[0] += spec.amplitude * a**3;
      for (let k = 0; k < 3; k++) expected[k+1] -= 6 * spec.amplitude / spec.support * q[k] * a*a;
    }
    return { index, expected };
  });
  const expectedHeader = [1,1,...plan.dimensions.slice(0,2),plan.dimensions[2],spec.isoLevel,Number(withVessel),0,
    ...plan.min,spec.support,...spec.step,spec.particleVolume,...Array(16).fill(0)];
  if (withVessel) expectedHeader.splice(16,12,...record.vesselActual);
  return { name: 'growth-floor-pour-483', positions: Array.from(positions),
    uniformWords: Array.from(packLiquidSurfaceParameters(spec, scene.count, { withVessel, fitDomain: true, growDomain: true, nodeCapacity: capacity })),
    nodeCount: capacity, activeNodeCount: plan.nodeCount, bucketCount: spec.bucketCount,
    frozen: Array(32 + capacity * 4).fill(0), initialPublished: Array(32 + capacity * 4).fill(0),
    expectedHeader, vessel: withVessel ? [...record.vesselActual] : [], sampledNodes };
}

export function validateFloorPourGrowth(f, r) {
  if (r.name !== f.name || r.actual.length !== f.initialPublished.length || !r.actual.every(Number.isFinite)
    || r.status[0] !== 0 || r.status[1] !== f.activeNodeCount || r.status[3] !== 0) throw new Error('large growth execution/status');
  if (r.actual.slice(0,32).some((n,i) => !Object.is(n, Math.fround(f.expectedHeader[i])))) throw new Error('large growth header');
  for (const sample of f.sampledNodes) for (let k = 0; k < 4; k++) {
    const expected = sample.expected[k], actual = r.actual[32 + sample.index * 4 + k];
    const tolerance = (k ? 2e-4 : 1e-5) + Math.abs(expected) * (k ? 1e-5 : 2e-5);
    if (Math.abs(actual-expected) > tolerance) throw new Error(`large growth sample ${sample.index}/${k}`);
  }
  if (r.actual.slice(32 + f.activeNodeCount * 4).some(n => n !== 0)) throw new Error('large growth inactive tail');
  return { nodes: f.activeNodeCount, particles: f.positions.length / 4, sampledNodes: f.sampledNodes.length };
}

export function makeSurfaceGrowthFixtures() {
  const make = (name, points, { capacity = 512, step = .125, support = .125 } = {}) => {
    const spec = createLiquidSurfaceSpec({ min: [0,0,0], step: [step,step,step],
      dimensions: [3,3,3], support, particleVolume: .000512, bucketCount: 127 });
    const positions = new Float32Array(points.flatMap(p => [...p,1]));
    const words = packLiquidSurfaceParameters(spec, points.length, { fitDomain: true, growDomain: true, nodeCapacity: capacity });
    const frozen = Array.from({ length: 32 + capacity * 4 }, (_, i) => Math.fround(.125 + i % 17));
    const initialPublished = frozen.map(n => -n - 3);
    const plan = planLiquidSurfaceGrowth(positions, spec, { nodeCapacity: capacity });
    const fitted = createLiquidSurfaceSpec({ ...spec, min: [...plan.min], dimensions: [...plan.dimensions], step: [...plan.step] });
    const expected = [...initialPublished];
    expected.splice(0, 32 + plan.nodeCount * 4, ...reconstructLiquidSurfaceReference(positions, fitted).packed);
    return { name, positions: Array.from(positions), uniformWords: Array.from(words), nodeCount: capacity,
      activeNodeCount: plan.nodeCount, bucketCount: spec.bucketCount, frozen, initialPublished, expected, expectFailure: false };
  };
  const cases = [make('growth-empty', []), make('growth-translated', [[2,.0625,-2]]),
    make('growth-spread', [[-.8,0,0],[.8,0,0]]),
    make('growth-exact-capacity', [[.0625,.0625,.0625]], { capacity: 27 }),
    make('growth-f32-ceil-capacity', [[.2,.2,.2]], { capacity: 27, step: .1, support: .1 })];
  const fail = (name, mutate) => {
    const f = structuredClone(cases[1]); f.name = name; mutate(f);
    f.expectFailure = true; f.expected = [...f.frozen]; return f;
  };
  cases.push(fail('growth-capacity-rollback', f => { f.positions.push(10,.0625,-2,1); f.uniformWords[0]++; }),
    fail('growth-mode-rollback', f => { f.uniformWords[18] = 0; }),
    fail('growth-short-capacity-rollback', f => { f.uniformWords[3] = 8; }),
    fail('growth-invalid-options-rollback', f => { f.uniformWords[19] = 2 ** 30; }));
  return cases;
}

export function validateSurfaceGrowthResults(fixtures, results) {
  const summary = validateSurfaceResults(fixtures.map(f => ({ ...f, nodeCount: f.activeNodeCount })), results);
  for (let c = 0; c < fixtures.length; c++) {
    const f = fixtures[c];
    if (f.expectFailure) continue;
    for (let i = 32 + f.activeNodeCount * 4; i < results[c].actual.length; i++) {
      if (!Object.is(results[c].actual[i], f.initialPublished[i])) throw new Error(`${f.name}: inactive tail modified`);
    }
  }
  return summary;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[3]) console.log(JSON.stringify(validateSurfaceGrowthResults(JSON.parse(fs.readFileSync(process.argv[2])), JSON.parse(fs.readFileSync(process.argv[3])))));
  else {
    const cases = makeSurfaceGrowthFixtures();
    fs.writeFileSync(process.argv[2], JSON.stringify(cases));
    console.log(`wrote ${cases.length} surface growth fixtures`);
  }
}
