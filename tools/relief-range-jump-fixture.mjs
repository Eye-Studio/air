import { buildResumableReliefFixture } from './resumable-relief-fixture.mjs';
import { buildReliefRangeProbeFixture } from './relief-range-probe-fixture.mjs';
import { installReliefRangeInitialJump } from './candidates/relief-range-initial-jump.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function buildReliefRangeJumpFixture({ realAssetRoot, timing = false } = {}) {
  const base = await buildResumableReliefFixture({ realAssetRoot });
  const probe = await buildReliefRangeProbeFixture({ realAssetRoot });
  const { builder } = await loadRayTransport('specular');
  let candidate = installReliefRangeInitialJump(base.sources[0], builder.functionRange);
  const entry = 'let t=intersectGlobalReliefDistance(ro,rd,.01,40000.);';
  if (candidate.split(entry).length !== 2) throw Error('Scalar entry drift');
  candidate = candidate.replace(entry, 'var t=-1.0; if(cases[id.x].origin.w!=0.0){t=intersectGlobalReliefDistance(ro,rd,.01,40000.);}')
    .replace('f32(advanceCount),1234.', 'f32(reliefRangeInitialJumpCount),1234.');
  return { ...base, sources: [base.sources[0], candidate], cases: probe.cases,
    labels: probe.cases.map((row, i) => i < base.labels.length ? base.labels[i] : { case: i, probe: 'nonaxis', segment: row[3] }),
    initialJumpProbe: true, maxQueryCount: 1026, ...(timing ? { timing: true, timeDespiteBitDifferences: true } : {}),
    scope: 'EXPERIMENTAL empirical v3 initial interval jump; same field/full budgets; strict root/query differences remain FAIL. Not portable proof, scene/FPS/default admission' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), real = args.indexOf('--real-root'), at = args.indexOf('--stage');
  const fixture = await buildReliefRangeJumpFixture({ realAssetRoot: real < 0 ? undefined : resolve(args[real + 1]), timing: args.includes('--timing') });
  if (at < 0) process.stdout.write(JSON.stringify(fixture));
  else {
    const dist = resolve(args[at + 1]), info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
    if (info.dirty !== false) throw Error('Clean served artifact required');
    await mkdir(join(dist, 'tests'), { recursive: true });
    await writeFile(join(dist, 'tests/resumable-relief-fixture.json'), JSON.stringify(fixture));
    for (const [src, dst] of [['../tests/resumable-relief-gpu.html', 'resumable-relief-gpu.html'], ['./candidates/time-relief-query-pair.mjs', 'time-relief-query-pair.mjs']]) {
      await copyFile(new URL(src, import.meta.url), join(dist, 'tests', dst));
    }
    console.log(JSON.stringify({ staged: true, cases: fixture.cases.length, scenarios: fixture.scenarios.length, timing: fixture.timing === true }));
  }
}
