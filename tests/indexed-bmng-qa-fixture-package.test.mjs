import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES,
  indexedBmngQaFixtureChainRelPaths,
  indexedBmngQaFixtureTileKeys,
} from '../tools/helpers/indexed-bmng-qa-fixture-contract.mjs';
import {
  assertAdmittedIndexedBmngQaFixture,
  assertIndexedBmngQaFixtureChainAllowlist,
  stageIndexedBmngQaFixture,
} from '../tools/helpers/indexed-bmng-qa-fixture-package.mjs';
import { publicBmngPyramidSha256 } from '../tools/helpers/public-bmng-pyramid-http.mjs';

function syntheticAdmittedChain() {
  const rels = indexedBmngQaFixtureChainRelPaths();
  const bodies = rels.map((rel, index) => {
    const length = index === 0
      ? INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES - (rels.length - 1)
      : 1;
    const body = Buffer.alloc(length, index + 1);
    return Object.freeze({
      rel,
      bytes: body.length,
      sha256: publicBmngPyramidSha256(body),
      body,
    });
  });
  return Object.freeze({
    site: 'https://airengine.tech/',
    packRoot: '/assets/world/imagery/nasa-bmng-august/tiles-lod',
    manifestSha256: bodies[0].sha256,
    totalBytes: INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES,
    chain: bodies,
    tileKeys: indexedBmngQaFixtureTileKeys(),
  });
}

test('stage rejects relative destination before resolve', async () => {
  await assert.rejects(
    () => stageIndexedBmngQaFixture({
      destination: 'relative/tiles-lod',
      admitted: syntheticAdmittedChain(),
    }),
    /destination must be absolute/,
  );
});

test('chain allowlist requires exact eleven canonical rel paths in order', () => {
  const allowlist = indexedBmngQaFixtureChainRelPaths();
  assert.equal(allowlist.length, 11);
  const admitted = syntheticAdmittedChain();
  assertIndexedBmngQaFixtureChainAllowlist(admitted.chain);
  const reversed = admitted.chain.slice().reverse();
  assert.throws(
    () => assertIndexedBmngQaFixtureChainAllowlist(reversed),
    /allowlist contract/,
  );
});

test('assertAdmitted rejects foreign chain rel before integrity checks', () => {
  const admitted = syntheticAdmittedChain();
  const foreign = admitted.chain.map((row, index) => (
    index === admitted.chain.length - 1
      ? { ...row, rel: '7/134/31.jpg' }
      : row
  ));
  assert.throws(
    () => assertAdmittedIndexedBmngQaFixture({ ...admitted, chain: foreign }),
    /allowlist contract/,
  );
});

test('stage reserves a new destination and refuses overwrite', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-bmng-qa-stage-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const admitted = syntheticAdmittedChain();
  assertAdmittedIndexedBmngQaFixture(admitted);
  const destination = path.join(base, 'tiles-lod');
  const staged = await stageIndexedBmngQaFixture({ destination, admitted });
  assert.equal(staged.files.length, 11);
  for (const file of staged.files) {
    const bytes = await readFile(path.join(destination, file.path));
    assert.equal(publicBmngPyramidSha256(bytes), file.sha256, file.path);
  }
  await assert.rejects(
    () => stageIndexedBmngQaFixture({ destination, admitted }),
    /destination already exists/,
  );
});

test('stage write uses exclusive file creation under reserved destination', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-bmng-qa-wx-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const admitted = syntheticAdmittedChain();
  const destination = path.join(base, 'tiles-lod-new');
  await mkdir(path.dirname(destination), { recursive: true });
  await mkdir(destination, { recursive: false });
  await writeFile(path.join(destination, 'manifest.json'), Buffer.from([0]));
  await assert.rejects(
    () => stageIndexedBmngQaFixture({ destination, admitted }),
    /destination already exists/,
  );
});