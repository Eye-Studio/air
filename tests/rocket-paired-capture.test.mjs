import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {validatePairedRocketRhi} from '../tools/rocket-rhi-paired-evidence.mjs';
import {compareRocketLocalQueryFrames} from '../tools/rocket-local-query-comparison.mjs';

const root = new URL('../', import.meta.url);
const base = new URL('docs/evidence/rocket-paired-query-20261111/', root);
const packed = readFileSync(new URL('captures.json.gz', base));
const manifest = JSON.parse(readFileSync(new URL('manifest.json', base)));
const archive = JSON.parse(gunzipSync(packed));
const parentBytes = readFileSync(new URL(archive.parent.path, root));
const parent = JSON.parse(gunzipSync(parentBytes));
const hash = b => createHash('sha256').update(b).digest('hex');
const blob = key => Buffer.from(archive.blobs[key] ?? parent.blobs[key], 'base64');
function load(name) {
  const run = archive.runs[name];
  const file = path => blob(run.files[path]);
  const json = path => JSON.parse(file(path));
  const evidence = {owner: json('owner.json'), report: json('probe/report.json'),
    prepared: json('probe/prepared-status.json'), timings: json('probe/timings.json'),
    witness: json('probe/witness.json'), stderr: file('stderr.log').toString()};
  return {file, json, evidence, settings: json('probe/input-settings.json'), fixture: json('probe/fixture.json'),
    relief: file('probe/global-relief.bin'), stdout: file('stdout.log').toString(),
    transitions: json('probe/transition-settings.json'),
    images: Object.fromEntries(evidence.witness.images.map(image =>
      [image.name, PNG.sync.read(file('probe/' + image.name + '.png')).data]))};
}

test('paired capture archive authenticates parent, historical sources and failed promotion', () => {
  assert.equal(packed.length, manifest.bytes);
  assert.equal(hash(packed), manifest.sha256);
  assert.equal(hash(parentBytes), archive.parent.sha256);
  for (const [key, value] of Object.entries(archive.blobs)) assert.equal(hash(Buffer.from(value, 'base64')), key);
  for (const run of Object.values(archive.runs)) {
    for (const key of [...Object.values(run.files), ...Object.values(run.sources)]) assert.equal(hash(blob(key)), key);
    const provenance = JSON.parse(blob(run.files['probe/source-provenance.json']));
    for (const source of provenance.files) assert.equal(run.sources[source.relativePath], source.sha256);
  }
  assert.equal(archive.promotion.approved, false);
});

for (const name of ['corrected', 'noOpElision']) {
  test(name + ': expanded three-sample modes match canonical full-frame GPU pixels', () => {
    const result = compareRocketLocalQueryFrames(load('reference'), load(name));
    assert.equal(result.passed, true);
    assert.equal(result.threeSampleCoverage, true);
  });
  test(name + ': recomputed same-process ABBAAB retains P95 rejection', () => {
    const run = load(name), report = run.json('probe/paired.json');
    const images = Object.fromEntries(report.cohorts.flatMap(c => c.states.map(s =>
      [s.image.name, PNG.sync.read(run.file('probe/' + s.image.name + '.png')).data])));
    const derived = validatePairedRocketRhi(report, images);
    assert.deepEqual(derived, run.json('paired-derived.json'));
    assert.equal(derived.gates.performanceWithinFivePercent, false);
  });
}
