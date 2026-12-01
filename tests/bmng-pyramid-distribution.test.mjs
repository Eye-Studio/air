import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { createBmngCompatibility } from '../tools/bmng-compatibility.mjs';
import { prepareBmngPyramidRelease } from '../tools/prepare-bmng-pyramid-release.mjs';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';

const root = process.env.AIR_TEST_BMNG_PYRAMID_ROOT || 'assets/world/imagery/nasa-bmng-august';
let absent = false;
try { await access(join(root, 'tiles-lod/base-manifest.json')); }
catch (error) { if (error.code !== 'ENOENT') throw error; absent = 'Permanent pyramid absent'; }

test('ordinary preparation reuses every verified tile without recooking or changing the root', { skip: absent }, async () => {
  const before = await stat(join(root, 'tiles-lod/manifest.json')), logs = [];
  const result = await prepareBmngPyramidRelease({ root, verifyOnly: true, onProgress: message => logs.push(message) });
  assert.equal(result.files, 43688); assert.equal(result.sha256, BMNG_PYRAMID.sha256);
  assert.deepEqual(logs, ['Reusing complete SHA-verified BMNG level pyramid']);
  assert.equal((await stat(join(root, 'tiles-lod/manifest.json'))).mtimeMs, before.mtimeMs);
});

test('compatibility publishes v2 paths via33024exclusive hard links, not copied JPEGs', { skip: absent }, async () => {
  const links = [], copies = [], dirs = [];
  const result = await createBmngCompatibility('output', {
    read: () => readFile(join(root, 'tiles-lod/base-manifest.json')),
    makeDirectory: async path => { dirs.push(path); },
    linkFile: async (from, to) => { links.push([from.replaceAll('\\', '/'), to.replaceAll('\\', '/')]); },
    copy: async (...args) => { copies.push(args); },
  });
  assert.equal(result.links, 33024); assert.equal(links.length, 33024); assert.equal(dirs.length, 257);
  assert.deepEqual(links[0], ['output/tiles-lod/columns/7/0.json', 'output/tiles/columns/7/0.json']);
  assert.deepEqual(links.at(-1), ['output/tiles-lod/7/255/127.jpg', 'output/tiles/7/255/127.jpg']);
  assert.equal(copies.length, 1); assert.equal(copies[0][2], constants.COPYFILE_EXCL);
  assert.equal(result.copiedManifestBytes, 42055);
});

test('compatibility rejects foreign root bytes and existing targets without replacing them', { skip: absent }, async () => {
  await assert.rejects(createBmngCompatibility('output', { read: async () => Buffer.from('wrong'),
    makeDirectory: () => assert.fail('no writes before integrity') }), /SHA/);
  await assert.rejects(createBmngCompatibility('output', {
    read: () => readFile(join(root, 'tiles-lod/base-manifest.json')), makeDirectory: async () => {},
    copy: async () => {}, linkFile: async () => { throw Error('existing target preserved'); },
  }), /existing target preserved/);
});

test('Docker derives pyramid from unchanged base stage and ships a single level7 data copy', async () => {
  const docker = await readFile('Dockerfile', 'utf8');
  const base = docker.slice(docker.indexOf('FROM node-deps AS imagery'), docker.indexOf('FROM imagery AS imagery-lod'));
  assert.doesNotMatch(base, /pyramid|downsample/);
  const child = docker.slice(docker.indexOf('FROM imagery AS imagery-lod')).split(/\r?\nFROM /)[0];
  assert.match(child, /RUN node tools\/prepare-bmng-pyramid-release\.mjs/);
  assert.doesNotMatch(child, /COPY (?:env|shaders|package|assets)/);
  const final = docker.slice(docker.indexOf('FROM nginx:'));
  assert.match(final, /COPY --from=imagery-lod/); assert.doesNotMatch(final, /COPY --from=imagery /);
  assert.match(final, /RUN nginx -t/);
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(pkg.scripts.prebuild, 'npm run prepare:terrain && npm run prepare:imagery && npm run prepare:imagery-detail');
});

test('nginx retains v2 manifest and exact level7 URLs as internal aliases, never redirects', async () => {
  const conf = await readFile('deploy/nginx.conf', 'utf8');
  assert.match(conf, /location = \/assets\/world\/imagery\/nasa-bmng-august\/tiles\/manifest\.json/);
  assert.match(conf, /alias .*tiles-lod\/base-manifest\.json;/);
  assert.match(conf, /tiles-lod\/\$1 last;/);
  assert.match(conf, /location \^~ \/assets\/world\/imagery\/nasa-bmng-august\/tiles-lod\//);
});
