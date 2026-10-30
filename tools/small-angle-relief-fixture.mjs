import { buildResumableReliefFixture } from './resumable-relief-fixture.mjs';
import { installSmallAnglePointProjection } from './candidates/small-angle-point-projection.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const R = 6371000, RAD = Math.PI / 180;
const position = (lat, lon, radius) => [radius * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  radius * Math.sin(lat * RAD), radius * Math.cos(lat * RAD) * Math.cos(lon * RAD)];

async function localRealProbe(base, realAssetRoot) {
  // Re-read and authenticate the source used by this resampling, independently
  // of the earlier wide-fixture build. Never treat interpolation as new detail.
  const metadata = JSON.parse(await readFile(join(realAssetRoot, '1232-644-513.json'), 'utf8'));
  const raw = await readFile(join(realAssetRoot, '1232-644-513.bin'));
  if (raw.length !== metadata.bytes || metadata.sha256 !== '7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a'
    || createHash('sha256').update(raw).digest('hex') !== metadata.sha256) throw Error('Local real DSM integrity');
  const original = createPointHeightField(raw, metadata, { blendCells: 32 });
  const [lon, lat] = original.center;
  const step = [4 / (R * Math.cos(lat * RAD)) / RAD, -4 / R / RAD];
  const origin = [lon - 128 * step[0], lat - 128 * step[1]];
  const bytes = new Uint8Array(257 * 257 * 4), view = new DataView(bytes.buffer);
  for (let y = 0; y < 257; y++) for (let x = 0; x < 257; x++) {
    const sample = original.sample(lat + (y - 128) * step[1], lon + (x - 128) * step[0]);
    if (!sample || sample.weight !== 1) throw Error('Local resample outside original DSM interior');
    view.setFloat32((y * 257 + x) * 4, Math.fround(sample.height), true);
  }
  const field = createPointHeightField(bytes, { width: 257, height: 257, origin, step,
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 16 });
  const parent = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(100)));
  const relief = createPointRelief(parent, field, { radius: R });
  const eye = position(55.8, 37.5, R + 5000);
  const rows = [], labels = [];
  for (const [x, y] of [[0, 0], [-.44, 0], [.44, 0], [0, -.49], [0, .49], [.6, 0]]) {
    const phi = field.center[1] + y * 256 * Math.abs(step[1]);
    const lambda = field.center[0] + x * 256 * step[0];
    const altitude = field.sample(phi, lambda)?.height ?? 100;
    const up = position(phi, lambda, 1), east = [Math.cos(lambda * RAD), 0, -Math.sin(lambda * RAD)];
    for (const height of [-3, .2, 100]) for (const [e, u] of [[0, 1], [0, -1], [1, .01], [-1, .01]]) {
      const p = position(phi, lambda, R + altitude + height);
      const direction = up.map((v, i) => v * u + east[i] * e), length = Math.hypot(...direction);
      for (const quantum of [1, 7, 32, 128]) {
        rows.push([...p.map((v, i) => v - eye[i]), quantum, ...direction.map(v => v / length), 0]);
        labels.push({ fieldIndex: 4, x, y, height, direction: [e, u], quantum });
      }
    }
  }
  if (base.scenarios.length !== 6 || !base.scenarios.at(-1).shape.startsWith('real-')) throw Error('Wide real scenario drift');
  return { cases: Array.from({ length: 5 }, () => rows.map(row => row.slice())).flat(),
    labels: Array.from({ length: 5 }, () => labels.map(label => ({ ...label, direction: [...label.direction] }))).flat(),
    scenarios: [...base.scenarios.slice(0, -1), { shape: 'local-v3',
      packet: Array.from(relief.gpuPacket(R, { bodyCenter: [0, 0, 0], renderOrigin: eye })),
      source: { key: metadata.key, sha256: metadata.sha256, sourceWidth: original.width, sourceHeight: original.height,
        width: 257, height: 257, center: [...field.center], spacingMetres: 4, halfExtentMetres: 512, blendCells: 16,
        stepDegrees: step, recipe: 'Bilinear original DSM interior heights rounded to f32; OVERSAMPLED 30m-source 4m grid, not native 4m geodata',
        uniqueInputRows: 288, repeats: 5 } }] };
}

export async function buildSmallAngleReliefFixture({ realAssetRoot, timing = false, localRealWindow = false } = {}) {
  if (typeof localRealWindow !== 'boolean' || localRealWindow && !realAssetRoot) throw Error('Local real window requires realAssetRoot');
  const base = await buildResumableReliefFixture({ realAssetRoot });
  const { builder } = await loadRayTransport('specular');
  let candidate = installSmallAnglePointProjection(base.sources[0], builder.functionRange);
  const anchor = 'let t=intersectGlobalReliefDistance(ro,rd,.01,40000.);';
  if (candidate.split(anchor).length !== 2) throw Error('Scalar fixture entry drift');
  candidate = candidate.replace(anchor, `var t=-1.0;
 if(cases[id.x].origin.w!=0.0){t=intersectGlobalReliefDistance(ro,rd,.01,40000.);}`);
  const local = localRealWindow ? await localRealProbe(base, realAssetRoot) : {};
  return { ...base, ...local, sources: [base.sources[0], candidate], dispatchDivisors: [32, 32],
    ...(timing ? { timing: true, timeDespiteBitDifferences: true } : {}),
    scope: 'Original scalar vs bounded small-angle point projection; same nodes/field/root policy; numeric bit differences remain FAIL; isolated cost is not quality/FPS/native admission'
      + (localRealWindow ? '; bounded local-domain probe: OVERSAMPLED 30m-source 4m grid, not native 4m geodata; no slope/root/quality admission' : '') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--real-root'), stage = args.indexOf('--stage');
  const fixture = await buildSmallAngleReliefFixture({ timing: args.includes('--timing'),
    localRealWindow: args.includes('--local-real'),
    realAssetRoot: at < 0 ? undefined : resolve(args[at + 1]) });
  if (stage < 0) process.stdout.write(JSON.stringify(fixture));
  else {
    const dist = resolve(args[stage + 1]), info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
    if (info.dirty !== false || !/^[a-f0-9]{40}$/.test(info.revision)) throw Error('Clean served artifact required');
    await mkdir(join(dist, 'tests'), { recursive: true });
    await writeFile(join(dist, 'tests/resumable-relief-fixture.json'), JSON.stringify(fixture));
    await copyFile(new URL('../tests/resumable-relief-gpu.html', import.meta.url), join(dist, 'tests/resumable-relief-gpu.html'));
    await copyFile(new URL('./candidates/time-relief-query-pair.mjs', import.meta.url), join(dist, 'tests/time-relief-query-pair.mjs'));
    console.log(JSON.stringify({ staged: true, baseRevision: info.revision, cases: fixture.cases.length,
      timing: fixture.timing === true, scenarios: fixture.scenarios.map(s => s.shape), scope: fixture.scope }));
  }
}
