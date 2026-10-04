import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createBoundaryEnergyCsrFixtures, createCapturedBoundaryEnergyCsrFixture,
  validateBoundaryEnergyCsrResult } from '../../tests/boundary-energy-csr-fixtures.mjs';
import { assembleBoundaryEnergyCsr } from '../../engine/water/boundary-energy-csr-source.mjs';

const [prefix, snapshotPath] = process.argv.slice(2);
if (!prefix || process.argv.length > 4)
  throw Error('liquid-boundary-csr-fixture.mjs <output-prefix> [captured-snapshot.bin]');
const fixtures = createBoundaryEnergyCsrFixtures().filter(f => f.positions.every(Number.isFinite));
if (snapshotPath) fixtures.push(await createCapturedBoundaryEnergyCsrFixture({
  loadBytes: () => readFileSync(snapshotPath),
}));
const shader = assembleBoundaryEnergyCsr(readFileSync('shaders/compute/liquid-surface-energy-boundary.wgsl', 'utf8'));
writeFileSync(`${prefix}.wgsl`, shader);
writeFileSync(`${prefix}-inputs.json`, JSON.stringify(fixtures.map(f => ({
  name: f.name, uniformWords: [...f.uniform], positions: [...f.positions],
  frozen: [...f.frozen], initialPublished: [...f.initial],
  csrOffsets: [...f.offsets], csrNeighbors: [...f.neighbors],
}))));
const r = spawnSync('native/target/debug/liquid-surface-tension-probe.exe',
  [`${prefix}.wgsl`, `${prefix}-inputs.json`, `${prefix}-results.json`],
  { encoding: 'utf8', timeout: 120000, maxBuffer: 4e6 });
if (r.status !== 0) throw Error(r.stderr || r.error?.message || r.stdout);
const results = JSON.parse(readFileSync(`${prefix}-results.json`, 'utf8'));
if (results.length !== fixtures.length) throw Error('native case count');
const evidence = [];
for (let i = 0; i < fixtures.length; i++) {
  const f = fixtures[i], result = results[i];
  if (result.name !== f.name || result.mode !== 'csr') throw Error('native case identity');
  const actual = Float32Array.from(result.actual), status = Uint32Array.from(result.status);
  validateBoundaryEnergyCsrResult(f, actual, status);
  let maxForceErrorN = 0;
  for (let k = 0; k < actual.length; k++) maxForceErrorN = Math.max(maxForceErrorN, Math.abs(actual[k] - f.expected[k]));
  evidence.push({ name: f.name, particles: f.total, status: [...status], maxForceErrorN });
}
const proof = { shaderHash: createHash('sha256').update(shader).digest('hex'), cases: evidence,
  scope: 'Actual Vulkan indexed frozen force/readback and rollback; not native gameplay/wetting/FPS' };
writeFileSync(`${prefix}-proof.json`, JSON.stringify(proof, null, 2));
console.log(JSON.stringify({ cases: evidence.length, shaderHash: proof.shaderHash, last: evidence.at(-1),
  maxForceErrorN: Math.max(...evidence.map(c => c.maxForceErrorN)) }));
