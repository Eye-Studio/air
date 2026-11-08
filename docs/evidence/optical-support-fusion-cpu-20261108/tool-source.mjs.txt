import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { snapshotOpticalSceneSupport as candidate } from '../engine/render/optical-scene-support.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function benchmark([output]) {
  assert.ok(isAbsolute(output)); await mkdir(output);
  const root = new URL('../docs/evidence/optical-lab-motion-qualified-20261108/', import.meta.url);
  const indexBytes = await readFile(new URL('index.json', root)), index = JSON.parse(indexBytes);
  async function load(name) {
    const p = index.artifacts[name], stored = await readFile(new URL(p.file, root));
    assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
    const raw = p.compressed ? gunzipSync(stored) : stored;
    assert.equal(raw.length, p.bytes); assert.equal(sha(raw), p.sha256); return raw;
  }
  const path = 'engine/render/optical-scene-support.mjs', pin = index.sources[path];
  const before = await readFile(new URL(pin.file, root)), after = await readFile(new URL('../' + path, import.meta.url));
  assert.equal(before.length, pin.bytes); assert.equal(sha(before), pin.sha256);
  const abiUrl = new URL('../engine/character/previous-geometry.mjs', import.meta.url).href;
  const historicalCode = before.toString().replace("'../character/previous-geometry.mjs'", JSON.stringify(abiUrl));
  assert.notEqual(historicalCode, before.toString());
  const { snapshotOpticalSceneSupport: baseline } = await import('data:text/javascript;base64,' + Buffer.from(historicalCode).toString('base64'));
  const report = JSON.parse(await load('report.json')), p = await load('lab-pose0-positions.bin'), ib = await load('input-indices.bin');
  const positions = new Float32Array(p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength));
  const indices = new Uint32Array(ib.buffer.slice(ib.byteOffset, ib.byteOffset + ib.byteLength));
  const previousGeometry = createCharacterPreviousGeometry({ vertexCount: positions.length / 3, indices });
  const old = Float32Array.from(report.records[30].model), model = Float32Array.from(report.records[31].model), world = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) for (let c = 0; c < 3; c++)
    world[i + c] = old[12 + c] + old[c] * positions[i] + old[4 + c] * positions[i + 1] + old[8 + c] * positions[i + 2];
  previousGeometry.update({ positions: world, poseGeneration: 31 });
  const rawScene = JSON.parse(await load('packed-scene.json'));
  const fixture = { scene: Object.fromEntries(Object.entries(rawScene).map(([k, v]) => [k, Array.isArray(v) ? Float32Array.from(v) : v])),
    pose: { currentPositions: positions, currentModelMatrix: model, previousGeometry },
    cameraPosition: report.records[31].cameraPosition,
    headlamp: { position: report.records[31].cameraPosition, radius: .05, intensity: 0 } };
  const expected = baseline(fixture); assert.deepEqual(candidate(fixture), expected);
  for (let i = 0; i < 16; i++) { baseline(fixture); candidate(fixture); }
  const phase = fn => Array.from({ length: 64 }, () => {
    const begin = performance.now(), result = fn(fixture), ms = performance.now() - begin;
    assert.deepEqual(result, expected); return ms;
  });
  const samples = { beforeA: phase(baseline), candidate: phase(candidate), beforeB: phase(baseline) };
  const median = a => a.toSorted((a, b) => a - b)[Math.floor(a.length / 2)];
  const medians = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, median(v)]));
  const baselineMedian = (medians.beforeA + medians.beforeB) / 2;
  const drift = Math.abs(medians.beforeB - medians.beforeA) / baselineMedian;
  const result = { samples, medians, baselineDrift: drift, improvement: 1 - medians.candidate / baselineMedian,
    cpuComponentAccepted: drift <= .1 && medians.candidate < baselineMedian * .95,
    gamePerformanceAccepted: false, qualityAccepted: false,
    inputArchive: 'optical-lab-motion-qualified-20261108', inputIndexSha256: sha(indexBytes),
    baselineSourceSha256: sha(before), candidateSourceSha256: sha(after),
    vertices: positions.length / 3, triangles: indices.length / 3,
    scope: 'In-process CPU support snapshot A/B/A on fixed actual Lab frame31->32; full validation and exact output, excludes pose producer/BVH/GPU/app work' };
  await writeFile(join(output, 'baseline-source.mjs.txt'), before, { flag: 'wx' });
  await writeFile(join(output, 'candidate-source.mjs.txt'), after, { flag: 'wx' });
  await writeFile(join(output, 'tool-source.mjs.txt'), await readFile(new URL(import.meta.url)), { flag: 'wx' });
  await writeFile(join(output, 'report.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ ...result, samples: undefined }));
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  benchmark(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
