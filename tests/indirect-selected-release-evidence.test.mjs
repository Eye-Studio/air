import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';

const root = new URL('../docs/evidence/', import.meta.url);
const index = JSON.parse(await readFile(new URL('indirect-selected-release-20261109/index.json', root)));
const revision = '75fc1a9955e476883fa8eadb861ea53ead0f9706';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function artifact(name) {
  const pin = index.artifacts[name];
  assert.ok(pin, name);
  assert.match(pin.file, /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/);
  assert.ok(!pin.file.split('/').includes('..'));
  const bytes = await readFile(new URL(pin.file, root));
  assert.equal(bytes.length, pin.bytes, name);
  assert.equal(sha(bytes), pin.sha256, name);
  return bytes;
}
async function json(name) { return JSON.parse(await artifact(name)); }

test('selected indirect capture preserves every raw input and explicitly limits acceptance', async () => {
  assert.equal(index.selectedRevision, revision);
  for (const name of Object.keys(index.artifacts)) await artifact(name);
  const report = await json('report.json');
  assert.equal(sha(await artifact('report.json')), index.reportSha256);
  assert.equal(report.executionPassed, true);
  assert.deepEqual(report.errors, []);
  assert.equal(report.selectedSource.revision, revision);
  assert.equal(report.selectedSource.cleanTracked, true);
  assert.equal(report.selectedSource.authoredGeometryAndTerrainExact, true);
  assert.equal(report.qualityAccepted, false);
  assert.match(report.scope, /not frontend graph or FPS acceptance/);
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await artifact(name);
    assert.equal(bytes.length, pin.bytes);
    assert.equal(sha(bytes), pin.sha256);
  }
});

test('selection changes only indirect outputs and retains clean build and actual Naga results', async () => {
  const selection = await json('selection.json');
  assert.equal(selection.revision, revision);
  assert.equal(selection.unchangedNonIndirect, 52);
  assert.equal(selection.changedIndirect, 4);
  assert.equal(selection.outputs.length, 56);
  for (const output of selection.outputs) {
    assert.equal(output.identical, output.beforeSha256 === output.afterSha256);
    if (!output.identical) assert.match(output.pass, /indirect/i);
  }
  assert.deepEqual(selection.changedPaths.toSorted(), [
    'shaders/webgpu/ray-atmosphere.js', 'shaders/webgpu/ray-pass-manifest.js',
    'shaders/webgpu/ray-shading.js', 'shaders/webgpu/ray-sky.js',
    'tests/indirect-selected-release.test.mjs',
  ]);
  const build = await json('local-build-info.json');
  assert.equal(build.revision, revision);
  assert.equal(build.dirty, false);
  const naga = await json('naga.json');
  assert.equal(naga.moduleCount, 152);
  assert.equal(naga.allPassed, true);
  assert.equal(naga.gpuExecution, false);
  assert.equal(naga.modules.length, 152);
  for (const module of naga.modules) assert.equal(module.exitCode, 0);
  assert.equal(naga.excluded[0].file, 'liquid-interface.wgsl');
  const log = gunzipSync(await artifact('node-final.log.gz')).toString();
  assert.match(log, /pass 3212\b/);
  assert.match(log, /fail 0\b/);
});

test('selected runtime delivery succeeded once and reused all four geographic preparation stages', async () => {
  const run = await json('deployment.json');
  assert.equal(run.id, 42532561213);
  assert.equal(run.revision, revision);
  assert.equal(run.conclusion, 'success');
  for (const id of [128889758581, 128890585793])
    assert.equal(run.jobs.find(job => job.id === id)?.conclusion, 'success');
  const web = await json('public-verification.json');
  assert.equal(web.revision, revision);
  assert.ok(web.bundles.some(bundle => bundle.name === 'app.6c10c703b1.js'));
  assert.ok(web.bundles.some(bundle => bundle.name === 'character.23348c4bc8.js'));
  const log = gunzipSync(await artifact('build-job.log.gz')).toString();
  for (const stage of ['terrain', 'imagery', 'imagery-lod', 'imagery-detail'])
    assert.match(log, new RegExp('\\[' + stage + ' [^\\n]+RUN [^\\n]+\\r?\\n[^\\n]+CACHED'));
});
