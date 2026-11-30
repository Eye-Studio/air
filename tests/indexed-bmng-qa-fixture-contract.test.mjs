import test from 'node:test';
import assert from 'node:assert/strict';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import {
  INDEXED_BMNG_QA_FIXTURE_BYTE_BUDGET,
  INDEXED_BMNG_QA_FIXTURE_COLUMNS,
  INDEXED_BMNG_QA_FIXTURE_MANIFEST,
  INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE,
  INDEXED_BMNG_QA_FIXTURE_ROWS,
  INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES,
  indexedBmngQaFixtureChainRelPaths,
  indexedBmngQaFixtureEastWindow,
  indexedBmngQaFixtureTileKeys,
  indexedBmngQaFixtureWestWindow,
} from '../tools/helpers/indexed-bmng-qa-fixture-contract.mjs';
import { indexedBmngTileJpegRelFromKey } from '../tools/helpers/indexed-bmng-imagery-contract.mjs';

test('adjacent z7 QA windows cover columns 127..129 and rows 47..48', () => {
  const west = indexedBmngQaFixtureWestWindow();
  const east = indexedBmngQaFixtureEastWindow();
  assert.equal(west.zoom, 7);
  assert.equal(east.zoom, 7);
  assert.equal(west.key, 'imagery-window/7/127/47');
  assert.equal(east.key, 'imagery-window/7/128/47');
  const keys = indexedBmngQaFixtureTileKeys();
  assert.deepEqual(keys, [
    'imagery/7/127/47',
    'imagery/7/127/48',
    'imagery/7/128/47',
    'imagery/7/128/48',
    'imagery/7/129/47',
    'imagery/7/129/48',
  ]);
  for (const key of keys) {
    const [, , x, y] = key.split('/');
    assert.ok(INDEXED_BMNG_QA_FIXTURE_COLUMNS.includes(Number(x)));
    assert.ok(INDEXED_BMNG_QA_FIXTURE_ROWS.includes(Number(y)));
  }
});

test('fixture chain lists pinned manifest slice and six JPEG rel paths', () => {
  assert.equal(INDEXED_BMNG_QA_FIXTURE_MANIFEST.bytes, BMNG_PYRAMID.bytes);
  assert.equal(INDEXED_BMNG_QA_FIXTURE_MANIFEST.sha256, BMNG_PYRAMID.sha256);
  assert.equal(INDEXED_BMNG_QA_FIXTURE_MANIFEST.bytes, 1735);
  assert.match(INDEXED_BMNG_QA_FIXTURE_MANIFEST.sha256, /^6c8df016/);
  const chain = indexedBmngQaFixtureChainRelPaths();
  assert.deepEqual(chain, [
    'manifest.json',
    'levels/7.json',
    'columns/7/127.json',
    'columns/7/128.json',
    'columns/7/129.json',
    ...indexedBmngQaFixtureTileKeys().map(indexedBmngTileJpegRelFromKey),
  ]);
});

test('live verified chain byte pin stays under 512 KiB QA budget', () => {
  assert.equal(INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES, 232832);
  assert.ok(INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES <= INDEXED_BMNG_QA_FIXTURE_BYTE_BUDGET);
  assert.equal(INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE, 'https://airengine.tech/');
});