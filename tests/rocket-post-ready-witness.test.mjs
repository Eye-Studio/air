import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  ROCKET_RHI_FRAME_GPU_PIN_SHA256,
  ROCKET_POST_READY_WITNESS_ANCHOR,
  ROCKET_POST_READY_WITNESS_MARKER,
  ROCKET_POST_READY_WITNESS_SAMPLE_COUNT,
  ROCKET_POST_READY_WITNESS_WARM_EXCLUDE,
  ROCKET_POST_READY_WITNESS_ENV,
  ROCKET_POST_READY_REQUIRED_PASS_LABELS,
  ROCKET_POST_READY_REFLECTION_PASS_LABELS,
  assertPinnedRocketRhiFrameHarness,
  assertPostReadyGpuSample,
  assertPostReadyHostReadiness,
  assertPostReadyReliefSource,
  applyRocketPostReadyWitness,
  sha256Hex,
} from '../tools/candidates/rocket-post-ready-witness.mjs';

const ARCHIVE_DIR = 'D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run6-combined';
const ARCHIVE_HARNESS = `${ARCHIVE_DIR}/source-tools__rocket-rhi-frame-gpu.mjs`;
const ARCHIVE_BOOTSTRAP = `${ARCHIVE_DIR}/pair-bootstrap.json`;

function loadPinnedHarness() {
  assert.ok(existsSync(ARCHIVE_HARNESS), `Archived harness required for pin tests: ${ARCHIVE_HARNESS}`);
  return readFileSync(ARCHIVE_HARNESS, 'utf8');
}

function loadArchiveBootstrap() {
  assert.ok(existsSync(ARCHIVE_BOOTSTRAP), `Archived pair-bootstrap required: ${ARCHIVE_BOOTSTRAP}`);
  return JSON.parse(readFileSync(ARCHIVE_BOOTSTRAP, 'utf8'));
}

function assertValidEsmSyntax(source) {
  const dir = mkdtempSync(join(tmpdir(), 'rocket-post-ready-'));
  const file = join(dir, 'check.mjs');
  try {
    writeFileSync(file, source);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function scaffoldGpuSample(overrides = {}) {
  const gpuPassMs = Object.fromEntries(
    ROCKET_POST_READY_REQUIRED_PASS_LABELS.map((label, i) => [label, 1 + i * 0.25]),
  );
  return {
    gpuFrameMs: 12.5,
    gpuPassMs,
    gpuPassTruncated: false,
    ...overrides,
  };
}

function archiveFinalRelief() {
  return loadArchiveBootstrap().final.source;
}

test('pinned archived harness SHA256 and unique pair-bootstrap anchor', () => {
  const source = loadPinnedHarness();
  assert.equal(sha256Hex(source), ROCKET_RHI_FRAME_GPU_PIN_SHA256);
  assert.equal(source.split(ROCKET_POST_READY_WITNESS_ANCHOR).length, 2);
  assert.ok(!source.includes(ROCKET_POST_READY_WITNESS_MARKER.trim()));
  assertPinnedRocketRhiFrameHarness(source);
});

test('applyRocketPostReadyWitness inserts opt-in witness once with gpuPassMs contract', () => {
  const source = loadPinnedHarness();
  const patched = applyRocketPostReadyWitness(source);
  const witnessStart = patched.indexOf(`if(process.env.${ROCKET_POST_READY_WITNESS_ENV}==='1')`);
  const witnessEnd = patched.indexOf("await save('pair-post-ready-witness.json'");
  assert.ok(witnessStart >= 0 && witnessEnd > witnessStart);
  const witnessSlice = patched.slice(witnessStart, witnessEnd);
  assert.ok(patched.startsWith(ROCKET_POST_READY_WITNESS_MARKER));
  assert.equal(patched.split(ROCKET_POST_READY_WITNESS_ANCHOR).length, 2);
  assert.equal(patched.split(ROCKET_POST_READY_WITNESS_MARKER).length, 2);
  assert.match(patched, new RegExp(`postReadyCount=${ROCKET_POST_READY_WITNESS_SAMPLE_COUNT}`));
  assert.match(patched, new RegExp(`postReadyWarm=${ROCKET_POST_READY_WITNESS_WARM_EXCLUDE}`));
  assert.match(patched, new RegExp(`process\\.env\\.${ROCKET_POST_READY_WITNESS_ENV}==='1'`));
  assert.match(patched, /pair-post-ready-witness\.json/);
  assert.match(patched, /async sample carry-in/);
  assert.ok(witnessSlice.includes('rejects legacy .passes samples'));
  assert.ok(witnessSlice.includes('await draw(true);'));
  assert.ok(!witnessSlice.includes('Post-ready witness requires ready relief source'));
  assert.ok(!witnessSlice.includes('Array.isArray(sample.passes)'));
  assert.ok(witnessSlice.includes('assertPostReadyRelief'));
  assert.ok(witnessSlice.includes('gpuPassTruncated'));
  assert.throws(() => applyRocketPostReadyWitness(patched), TypeError);
});

test('witness transform rejects pin and anchor drift', () => {
  const source = loadPinnedHarness();
  assert.throws(() => assertPinnedRocketRhiFrameHarness(source + '\n'), /pin mismatch/);
  const drifted = source.replace(ROCKET_POST_READY_WITNESS_ANCHOR, ROCKET_POST_READY_WITNESS_ANCHOR + '\n');
  assert.throws(() => applyRocketPostReadyWitness(drifted), /anchor drift|pin mismatch/);
  assert.throws(() => applyRocketPostReadyWitness('export const x=1;'), /pin mismatch|TypeError/);
});

test('patched witness module parses as ESM syntax', () => {
  const source = loadPinnedHarness();
  const patched = applyRocketPostReadyWitness(source);
  assertValidEsmSyntax(patched);
});

test('relief contract accepts archived unrequested pair bank, rejects prior ready-only mismatch states', () => {
  const archived = archiveFinalRelief();
  assert.equal(archived.current, 'point-pair-v3-v4');
  assert.equal(archived.state, 'unrequested');
  assertPostReadyReliefSource(archived);
  assertPostReadyReliefSource({ ...archived, state: 'ready' });
  for (const state of ['prepared', 'queued', 'compiling', 'error']) {
    assert.throws(() => assertPostReadyReliefSource({ ...archived, state }), /rejects relief state/);
  }
  assert.throws(() => assertPostReadyReliefSource({ ...archived, current: 'single-point-v3' }), /pair v4 bank/);
  assert.throws(() => assertPostReadyReliefSource({ ...archived, requested: 'point-pair-v3-v4' }), /in-flight/);
});

test('gpu sample contract rejects legacy .passes and archive trace-only timings', () => {
  assert.throws(
    () => assertPostReadyGpuSample({ gpuFrameMs: 5, passes: [{ label: 'x', ms: 1 }], gpuPassTruncated: false }),
    /legacy \.passes/,
  );
  const archive = loadArchiveBootstrap();
  const coreReadyFrame = archive.frames.find(frame => frame.core?.state === 'ready' && frame.gpu?.[0]);
  assert.ok(coreReadyFrame?.gpu?.[0], 'archived core-ready GPU sample required');
  assert.throws(() => assertPostReadyGpuSample(coreReadyFrame.gpu[0]), /missing pass label|timed reflection pass/);
  assert.throws(() => assertPostReadyGpuSample(scaffoldGpuSample({ gpuFrameMs: 0 })), /nonzero finite/);
  assert.throws(() => assertPostReadyGpuSample(scaffoldGpuSample({ gpuPassTruncated: true })), /truncated/);
  assert.throws(
    () => assertPostReadyGpuSample(scaffoldGpuSample({
      gpuPassMs: { ...scaffoldGpuSample().gpuPassMs, 'glass-tiled-light-transport': 0 },
    })),
    /timed reflection pass/,
  );
  assert.doesNotThrow(() => assertPostReadyGpuSample(scaffoldGpuSample()));
  for (const label of ROCKET_POST_READY_REFLECTION_PASS_LABELS) {
    const sample = scaffoldGpuSample();
    delete sample.gpuPassMs[label];
    assert.throws(() => assertPostReadyGpuSample(sample), new RegExp(label));
  }
});

test('host readiness and skip-shaped samples fail closed', () => {
  const archive = loadArchiveBootstrap();
  assertPostReadyHostReadiness({
    core: archive.final.core,
    reflection: archive.final.reflection,
  });
  assert.throws(
    () => assertPostReadyHostReadiness({ core: { state: 'compiling' }, reflection: archive.final.reflection }),
    /stable core/,
  );
  assert.throws(
    () => assertPostReadyGpuSample({
      gpuFrameMs: 4,
      gpuPassMs: Object.fromEntries(ROCKET_POST_READY_REQUIRED_PASS_LABELS.map(label => [label, 1])),
    }),
    /truncated pass timing/,
  );
});