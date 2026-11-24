import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';

const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const MOSCOW = {
  key: 'imagery/12/4952/779',
  file: 'tiles/12/4952/779.png',
  bytes: 473992,
  sha256: '1e026c98d78066d8c354ccadf4c2a9c410535ea482a62bda5ae73a933f6c9e97',
  rgbaSha256: '1297666b6bc3c939968ca994f5686e85a1483e01bcf4295de47c71eebaff7f5a',
  nodataPixels: 0,
  latitude: 55.74462890625,
  longitude: 37.63916015625,
  zoom: 12,
};

// These deliberately small data stages use literal, same-directory COPY inputs.
// Package imports come from node-deps; every relative runtime import must be copied.
function inputs(text, name) {
  const stages = new Map();
  let current;
  for (const line of text.split(/\r?\n/)) {
    const from = line.match(/^FROM (\S+) AS (\S+)$/i);
    if (from) { current = { parent: from[1], lines: [] }; stages.set(from[2], current); }
    else if (/^FROM /i.test(line)) current = null;
    else current?.lines.push(line);
  }
  const result = new Map();
  function visit(stageName) {
    const stage = stages.get(stageName); if (!stage) return;
    visit(stage.parent);
    for (const line of stage.lines) {
      if (!line.startsWith('COPY ')) continue;
      assert.ok(!line.includes('--') && !/[\[\]*?\\]/.test(line), `Literal data-stage COPY required: ${line}`);
      const words = line.slice(5).trim().split(/\s+/), destination = words.pop();
      for (const source of words) {
        const target = destination.endsWith('/') ? posix.join(destination, posix.basename(source)) : destination;
        result.set(posix.normalize(target).replace(/^\.\//, ''), source);
      }
    }
  }
  visit(name); return result;
}

function requireClosure(files, entry) {
  const seen = new Set(), queue = [entry];
  while (queue.length) {
    const file = queue.pop(); if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(files.has(file), `Missing Docker data-stage module ${file}`);
    const source = read(files.get(file));
    for (const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
      queue.push(posix.normalize(posix.join(posix.dirname(file), match[1])));
    }
  }
  return seen;
}

for (const [stage, entry] of [
  ['terrain', 'tools/prepare-etopo-release.mjs'],
  ['imagery', 'tools/prepare-bmng-release.mjs'],
  ['imagery-lod', 'tools/prepare-bmng-pyramid-release.mjs'],
  ['imagery-detail', 'tools/prepare-worldcover-detail.mjs'],
]) {
  test(`${stage} Docker data preparation includes its relative module closure`, () => {
    assert.ok(requireClosure(inputs(docker, stage), entry).size >= 3);
  });
}

test('omitting the shared planetary grid reproduces the real CI packaging failure', () => {
  const files = inputs(docker, 'imagery-detail');
  files.delete('engine/world/planet-imagery-grid.mjs');
  assert.throws(() => requireClosure(files, 'tools/prepare-worldcover-detail.mjs'), /Missing Docker.*planet-imagery-grid/);
});

test('detail Docker stage copies the full migrated v3 pack before verification', () => {
  const root = 'assets/world/imagery/esa-worldcover-2021/annual-v3';
  const stage = docker.split('FROM node-deps AS imagery-detail')[1].split('FROM node-deps AS build')[0];
  const copy = `COPY ${root}/ ./${root}/`;
  assert.ok(stage.includes(copy));
  assert.ok(stage.indexOf(copy) < stage.indexOf('RUN node tools/prepare-worldcover-detail.mjs'));
  assert.ok(docker.includes(`COPY --from=imagery-detail /app/${root}/ ./${root}/`));
  assert.ok(!read('.dockerignore').includes('annual-v3'));
  const preparation = JSON.parse(read(`${root}/preparation.json`));
  assert.equal(preparation.tiles.length, 15);
  assert.match(preparation.coverageClaim, /not whole-world/);
  assert.deepEqual(preparation.tiles.find(tile => tile.key === MOSCOW.key), MOSCOW);
  assert.equal(includeReleaseAsset(`${root}/${MOSCOW.file}`), true);
  for (const tile of preparation.tiles) assert.equal(readFileSync(new URL(`../${root}/${tile.file}`, import.meta.url)).length, tile.bytes);
});

test('world detail worker forwards the shared raw source cache separately from cooked root', () => {
  const worker = read('tools/world-detail-cook-worker.mjs');
  assert.match(worker, /root: workerData\.root, sourceRoot: workerData\.sourceRoot, annualFallback: true/);
  assert.ok(worker.includes("workerData.provider !== 'worldcover-annual-v3'"));
});
