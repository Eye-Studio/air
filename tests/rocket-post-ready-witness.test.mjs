import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import {
  ROCKET_RHI_FRAME_GPU_PIN_SHA256,
  ROCKET_POST_READY_WITNESS_ANCHOR,
  ROCKET_POST_READY_WITNESS_MARKER,
  ROCKET_POST_READY_WITNESS_SAMPLE_COUNT,
  ROCKET_POST_READY_WITNESS_WARM_EXCLUDE,
  ROCKET_POST_READY_WITNESS_ENV,
  assertPinnedRocketRhiFrameHarness,
  applyRocketPostReadyWitness,
  sha256Hex,
} from '../tools/candidates/rocket-post-ready-witness.mjs';

const ARCHIVE =
  'D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run6-combined/source-tools__rocket-rhi-frame-gpu.mjs';

function loadPinnedHarness() {
  assert.ok(existsSync(ARCHIVE), `Archived harness required for pin tests: ${ARCHIVE}`);
  return readFileSync(ARCHIVE, 'utf8');
}

test('pinned archived harness SHA256 and unique pair-bootstrap anchor', () => {
  const source = loadPinnedHarness();
  assert.equal(sha256Hex(source), ROCKET_RHI_FRAME_GPU_PIN_SHA256);
  assert.equal(source.split(ROCKET_POST_READY_WITNESS_ANCHOR).length, 2);
  assert.ok(!source.includes(ROCKET_POST_READY_WITNESS_MARKER.trim()));
  assertPinnedRocketRhiFrameHarness(source);
});

test('applyRocketPostReadyWitness inserts opt-in witness once with 120 samples', () => {
  const source = loadPinnedHarness();
  const patched = applyRocketPostReadyWitness(source);
  assert.ok(patched.startsWith(ROCKET_POST_READY_WITNESS_MARKER));
  assert.equal(patched.split(ROCKET_POST_READY_WITNESS_ANCHOR).length, 2);
  assert.equal(patched.split(ROCKET_POST_READY_WITNESS_MARKER).length, 2);
  assert.match(patched, new RegExp(`postReadyCount=${ROCKET_POST_READY_WITNESS_SAMPLE_COUNT}`));
  assert.match(patched, new RegExp(`postReadyWarm=${ROCKET_POST_READY_WITNESS_WARM_EXCLUDE}`));
  assert.match(patched, new RegExp(`process\\.env\\.${ROCKET_POST_READY_WITNESS_ENV}==='1'`));
  assert.match(patched, /pair-post-ready-witness\.json/);
  assert.match(patched, /async sample carry-in/);
  assert.match(patched, /not ordinary browser RAF\/FPS/);
  assert.throws(() => applyRocketPostReadyWitness(patched), TypeError);
});

test('witness transform rejects pin and anchor drift', () => {
  const source = loadPinnedHarness();
  assert.throws(() => assertPinnedRocketRhiFrameHarness(source + '\n'), /pin mismatch/);
  const drifted = source.replace(ROCKET_POST_READY_WITNESS_ANCHOR, ROCKET_POST_READY_WITNESS_ANCHOR + '\n');
  assert.throws(() => applyRocketPostReadyWitness(drifted), /anchor drift/);
  assert.throws(() => applyRocketPostReadyWitness('export const x=1;'), TypeError);
});

test('patched witness module parses as ESM syntax', () => {
  const source = loadPinnedHarness();
  const patched = applyRocketPostReadyWitness(source);
  assert.doesNotThrow(() => parse(patched, { type: 'module', sourceType: 'module' }));
});