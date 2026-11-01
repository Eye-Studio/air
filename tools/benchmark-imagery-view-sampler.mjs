import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createReliefViewRayQuery } from '../engine/terrain/relief-view-query.mjs';

const [input, output, ...extra] = process.argv.slice(2);
if (!input || !output || extra.length) throw Error('Expected pinned ETOPO overview and report path');
const bytes = await readFile(input), hash = createHash('sha256').update(bytes).digest('hex');
if (hash !== '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b') throw Error('Unexpected ETOPO overview');
const context = { window: {} };
vm.runInNewContext(await readFile(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
const world = context.window.EngineWorld, radius = 6371000, body = { radius, center: { x: 0, y: 0, z: 0 } };
const relief = decodeGlobalRelief(bytes), packet = relief.gpuPacket(radius);
const frame = world.geographicFrame({ lat: 23, lon: 0, height: relief.sampleHeight(23, 0) + 100 }, body);
const forward = Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, -.8 * frame.up[axis] + .6 * frame.north[axis]]));
const basis = { forward, right: frame.east, up: world.cross3(frame.east, forward) };
let expected;
function run(sampled) {
  const query = createReliefViewRayQuery({ radius, relief, packet });
  const sampler = world.createSurfaceViewDetailSampler();
  const results = [];
  const start = performance.now();
  for (let i = 0; i < 600; i++) {
    const position = Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, frame.origin[axis] + frame.north[axis] * i * .02]));
    const options = { fovDegrees: 70, aspect: 1.5, surfaceRayQuery: query, timeMs: i * 10 };
    const result = sampled ? sampler.sample(position, basis, body, options) : world.surfaceViewDetailInterest(position, basis, body, options);
    results.push(result);
  }
  const cpuMs = performance.now() - start;
  if (!sampled) expected = results;
  else for (let i = 0; i < 600; i += 10) if (JSON.stringify(results[i]) !== JSON.stringify(expected[i])) throw Error('Fresh query changed');
  return { cpuMs, query: query.stats(), sampler: sampled ? sampler.stats() : null };
}
run(false); run(true);
const pairs = [];
for (let i = 0; i < 6; i++) {
  const order = i % 2 ? [true, false] : [false, true], arms = {};
  for (const sampled of order) arms[sampled ? 'sampled' : 'canonical'] = run(sampled);
  if (arms.canonical.query.calls !== 9000 || arms.sampled.query.calls !== 900 || arms.sampled.sampler.queries !== 60) throw Error('IO workload count');
  pairs.push({ order, ...arms });
}
const median = values => [...values].sort((a, b) => a - b).slice(2, 4).reduce((a, b) => a + b) / 2;
const report = { scope: 'Node CPU world-layer IO hint workload: 600 moving 100Hz requests over six simulated seconds, pinned ETOPO parent only (not the resident Copernicus composition). Fresh queries exact; no scene, GPU, startup or FPS claim.',
  inputSHA256: hash, pairs, medianCpuMs: { canonical: median(pairs.map(p => p.canonical.cpuMs)), sampled: median(pairs.map(p => p.sampled.cpuMs)) } };
await writeFile(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ scope: report.scope, medianCpuMs: report.medianCpuMs, queryCounts: [9000, 900] }));
