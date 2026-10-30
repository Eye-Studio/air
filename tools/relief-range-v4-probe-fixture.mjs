import { buildReliefRangeProbeFixture, RELIEF_RANGE_PROBE_HELPERS } from './relief-range-probe-fixture.mjs';
import { createReliefRangeV4CoreHelpers } from './candidates/relief-range-v4-core.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

export async function buildReliefRangeV4ProbeFixture({ realAssetRoot } = {}) {
  const base = await buildReliefRangeProbeFixture({ realAssetRoot });
  const { builder } = await loadRayTransport('specular');
  const helpers = createReliefRangeV4CoreHelpers(base.sources[0], builder.functionRange);
  const guard = ' if(globalRelief[0]!=3.0){return;}';
  const admit = source => {
    if (source.split(guard).length !== 2) throw Error('Probe entry guard drift');
    return source.replace(guard, ' if(globalRelief[0]!=3.0&&globalRelief[0]!=4.0){return;}');
  };
  if (base.sources[1].split(RELIEF_RANGE_PROBE_HELPERS).length !== 2) throw Error('Probe helper block drift');
  const call = ' let field=reliefRangeField(frame,coords,altitude);';
  if (base.sources[1].split(call).length !== 2) throw Error('Probe field call drift');
  const scenarios = [...base.scenarios];
  if (realAssetRoot) {
    const metadata = JSON.parse(await readFile(join(realAssetRoot, '1232-644-513.json'), 'utf8'));
    const raw = await readFile(join(realAssetRoot, '1232-644-513.bin'));
    if (metadata.width !== 513 || metadata.height !== 513 || metadata.bytes !== 513 * 513 * 4
      || metadata.sha256 !== '7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a'
      || raw.length !== metadata.bytes || createHash('sha256').update(raw).digest('hex') !== metadata.sha256) throw Error('v4 DSM integrity/layout');
    const camera = createPointHeightField(raw, metadata, { blendCells: 32 });
    const crop = new Uint8Array(257 * 257 * 4);
    for (let y = 0; y < 257; y++) crop.set(raw.subarray(((y + 128) * 513 + 128) * 4, ((y + 128) * 513 + 385) * 4), y * 257 * 4);
    const actor = createPointHeightField(crop, { ...metadata, width: 257, height: 257,
      origin: [metadata.origin[0] + 128 * metadata.step[0], metadata.origin[1] + 128 * metadata.step[1]] }, { blendCells: 16 });
    const R = 6371000, rad = Math.PI / 180;
    const parent = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(100)));
    const point = field => createPointRelief(parent, field, { radius: R });
    const composed = composePointReliefCamera(point(actor), point(camera), { radius: R, moatCells: 4 });
    const eye = [(R + 5000) * Math.cos(55.8 * rad) * Math.sin(37.5 * rad),
      (R + 5000) * Math.sin(55.8 * rad), (R + 5000) * Math.cos(55.8 * rad) * Math.cos(37.5 * rad)];
    scenarios.push({ shape: 'real-dsm-v4-synthetic-parent', packet: Array.from(composed.gpuPacket(R, { bodyCenter: [0, 0, 0], renderOrigin: eye })),
      source: { key: metadata.key, sha256: metadata.sha256, width: 513, height: 513, actorCrop: [128, 128, 257, 257], recipe: 'Exact node crop; no resampling or new source resolution' } });
  }
  return { ...base, scenarios, costScenarioIndex: -1, supportedVersions: [3, 4], sources: [admit(base.sources[0]), admit(base.sources[1]
    .replace(RELIEF_RANGE_PROBE_HELPERS, helpers).replace(call, ' let field=reliefRangeLoopField(frame,coords,altitude,p);'))],
    scope: 'Empirical v3/v4 actor-core interval containment; full canonical mixed field sampled; trusted finite owned packets; camera-domain guard; no portable/continuous proof, traversal or FPS admission' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), real = args.indexOf('--real-root'), stage = args.indexOf('--stage');
  const fixture = await buildReliefRangeV4ProbeFixture({ realAssetRoot: real < 0 ? undefined : resolve(args[real + 1]) });
  if (stage < 0) process.stdout.write(JSON.stringify(fixture));
  else {
    const dist = resolve(args[stage + 1]);
    if (JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8')).dirty !== false) throw Error('Clean served artifact required');
    await mkdir(join(dist, 'tests'), { recursive: true });
    await writeFile(join(dist, 'tests/relief-range-probe-fixture.json'), JSON.stringify(fixture));
    for (const [src, dst] of [['../tests/relief-range-probe-gpu.html', 'relief-range-probe-gpu.html'],
      ['./candidates/relief-range-probe-report.mjs', 'relief-range-probe-report.mjs'], ['./candidates/time-relief-query-pair.mjs', 'time-relief-query-pair.mjs']]) {
      await copyFile(new URL(src, import.meta.url), join(dist, 'tests', dst));
    }
    console.log(JSON.stringify({ staged: true, cases: fixture.cases.length, versions: fixture.supportedVersions }));
  }
}
