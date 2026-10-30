import { buildResumableReliefFixture } from './resumable-relief-fixture.mjs';
import { buildReliefRangeV4ProbeFixture } from './relief-range-v4-probe-fixture.mjs';
import { createReliefRangeV4CoreHelpers } from './candidates/relief-range-v4-core.mjs';
import { installReliefRangeLoopJump } from './candidates/relief-range-loop-jump.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function buildReliefRangeLoopFixture({ realAssetRoot, timing = false, reasons = false } = {}) {
  if (typeof reasons !== 'boolean' || timing && reasons) throw Error('Reason instrumentation is not a timing candidate');
  const base = await buildResumableReliefFixture({ realAssetRoot });
  const probe = await buildReliefRangeV4ProbeFixture({ realAssetRoot });
  const { builder } = await loadRayTransport('specular');
  const helpersWGSL = createReliefRangeV4CoreHelpers(base.sources[0], builder.functionRange);
  let candidate = installReliefRangeLoopJump(base.sources[0], builder.functionRange, { helpersWGSL, recordRejectionReasons: reasons });
  const entry = 'let t=intersectGlobalReliefDistance(ro,rd,.01,40000.);';
  if (candidate.split(entry).length !== 2) throw Error('Scalar entry drift');
  candidate = candidate.replace(entry, 'var t=-1.0; if(cases[id.x].origin.w!=0.0){t=intersectGlobalReliefDistance(ro,rd,.01,40000.);}')
    .replace('f32(advanceCount),1234.', reasons ? 'f32(rangeLoopJumps + 16u * rangeLoopAttempts + 256u * rangeLoopRejectionMask),1234.' : 'f32(rangeLoopJumps + 16u * rangeLoopAttempts),1234.');
  return { ...base, sources: [base.sources[0], candidate], cases: probe.cases, scenarios: probe.scenarios,
    labels: probe.cases.map((row, i) => i < base.labels.length ? base.labels[i] : { case: i, probe: 'nonaxis', segment: row[3] }),
    loopRangeProbe: true, ...(reasons ? { loopRangeReasons: true } : {}), ...(timing ? { timing: true, timeDespiteBitDifferences: true } : {}),
    scope: 'EXPERIMENTAL bounded in-loop v3/v4 actor-core range jumps; canonical field/full loop budget and fallback retained; empirical envelopes NOT portable proof. Strict root/query differences remain FAIL; no frame/FPS/default admission' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), real = args.indexOf('--real-root'), stage = args.indexOf('--stage');
  const fixture = await buildReliefRangeLoopFixture({ realAssetRoot: real < 0 ? undefined : resolve(args[real + 1]), timing: args.includes('--timing'), reasons: args.includes('--reasons') });
  if (stage < 0) process.stdout.write(JSON.stringify(fixture));
  else {
    const dist = resolve(args[stage + 1]);
    if (JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8')).dirty !== false) throw Error('Clean served artifact required');
    await mkdir(join(dist, 'tests'), { recursive: true });
    await writeFile(join(dist, 'tests/resumable-relief-fixture.json'), JSON.stringify(fixture));
    for (const [src, dst] of [['../tests/resumable-relief-gpu.html', 'resumable-relief-gpu.html'], ['./candidates/time-relief-query-pair.mjs', 'time-relief-query-pair.mjs']]) {
      await copyFile(new URL(src, import.meta.url), join(dist, 'tests', dst));
    }
    console.log(JSON.stringify({ staged: true, cases: fixture.cases.length, scenarios: fixture.scenarios.length, timing: fixture.timing === true }));
  }
}
