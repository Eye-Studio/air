import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {packIndirectReleaseEvidence} from '../tools/pack-indirect-release-evidence.mjs';

test('indirect packer reuses exact bytes and refuses corrupted pins and existing destinations', async t => {
  const root = await mkdtemp(join(tmpdir(), 'air-indirect-receipt-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const source = join(root, 'source'), evidence = join(root, 'evidence');
  const previous = join(evidence, 'previous'), output = join(evidence, 'selected');
  await mkdir(source); await mkdir(previous, {recursive: true});
  const bytes = Buffer.from([0, 13, 10, 255, 1]);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(source, 'frame.bin'), bytes);
  await writeFile(join(previous, 'same.bin'), bytes);
  const report = {executionPassed: true, errors: [],
    selectedSource: {cleanTracked: true, revision: 'a'.repeat(40)},
    pins: {'frame.bin': {bytes: bytes.length, sha256}}};
  await writeFile(join(source, 'report.json'), JSON.stringify(report));
  const index = await packIndirectReleaseEvidence({source, output, references: [previous]});
  assert.equal(index.artifacts['frame.bin'].reused, true);
  assert.equal(index.artifacts['frame.bin'].file, 'previous/same.bin');
  assert.equal(index.reusedBytes, bytes.length);
  assert.deepEqual(await readFile(join(evidence, index.artifacts['frame.bin'].file)), bytes);
  await assert.rejects(packIndirectReleaseEvidence({source, output, references: [previous]}), /EEXIST/);
  await writeFile(join(source, 'frame.bin'), Buffer.alloc(bytes.length));
  await assert.rejects(packIndirectReleaseEvidence({source, output: join(evidence, 'bad')}), /frame.bin/);
});
