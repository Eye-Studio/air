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
  ROCKET_PAIR_BOOTSTRAP_OWNER_DEADLINE_MS,
  ROCKET_PAIR_BOOTSTRAP_PREP_ASSERT_SOURCE,
  ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS,
  ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN,
  ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS,
  ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS,
  ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS,
  ROCKET_POST_READY_WITNESS_OWNER_RESERVED_MS,
  ROCKET_POST_READY_WORKER_EVIDENCE_RESERVE_MS,
  ROCKET_POST_READY_WORKER_SLOT_MS,
  ROCKET_POST_READY_REQUIRED_PASS_LABELS,
  ROCKET_POST_READY_REFLECTION_PASS_LABELS,
  ROCKET_POST_READY_GLASS_PASS_LABEL,
  ROCKET_POST_READY_SPECULAR_REFLECTION_LABELS,
  ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY,
  ROCKET_POST_READY_TRANSMISSION_PROFILE_PRIMARY,
  ROCKET_POST_READY_WITNESS_TRANSMISSION_PROFILE_ENV,
  ROCKET_POST_READY_PINNED_HARNESS_PRIMARY_TRANSMISSION_OFF,
  ROCKET_POST_READY_RHI_REFLECTION_GLASS_FILTER_SOURCE,
  applyRocketPostReadyWitnessBootstrapBudget,
  applyRocketPostReadyWitnessOwnerDeadline,
  assertRocketPostReadyWitnessTimeoutOrdering,
  buildRocketPostReadyWitnessPairOwnerDeadlineExpr,
  assertPinnedRocketRhiFrameHarness,
  assertPostReadyGpuSample,
  assertPostReadyHostReadiness,
  assertPostReadyReliefSource,
  assertPostReadyWitnessTransmissionProfile,
  assertRhiReflectionGlassFilterSource,
  applyRocketPostReadyWitness,
  verifyNoPrimaryTransmissionProfileSources,
  sha256Hex,
} from '../tools/candidates/rocket-post-ready-witness.mjs';
import { ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS as STAGE_REEXPORT } from '../tools/stage-rocket-post-ready-control.mjs';

const ARCHIVE_DIR = 'D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run6-combined';
const ARCHIVE_HARNESS = `${ARCHIVE_DIR}/source-tools__rocket-rhi-frame-gpu.mjs`;
const ARCHIVE_BOOTSTRAP = `${ARCHIVE_DIR}/pair-bootstrap.json`;
const RHI_PIPELINES = 'D:/AirGlassRelease/rhi/webgpu-pro-pipelines.js';
const CONTROL_GPU_PROGRESS = 'D:/AirV4NumericQA/.air-agents/rocket-post-ready-control-d2aac49144/run-baseline/probe/final-progress.json';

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
  assert.ok(source.includes(ROCKET_PAIR_BOOTSTRAP_PREP_ASSERT_SOURCE));
  assert.ok(source.includes(ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN));
  assert.ok(!source.includes('bootstrapPrepDeadlineMs'));
  assert.ok(!source.includes(String(ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS)));
  assertPinnedRocketRhiFrameHarness(source);
  assert.ok(source.includes(ROCKET_POST_READY_PINNED_HARNESS_PRIMARY_TRANSMISSION_OFF));
});

test('no-primary transmission profile is source-verified from pinned harness and AirGlassRelease RHI', () => {
  const harness = loadPinnedHarness();
  assert.ok(existsSync(RHI_PIPELINES), RHI_PIPELINES);
  const rhi = readFileSync(RHI_PIPELINES, 'utf8');
  assertRhiReflectionGlassFilterSource(rhi);
  const profile = verifyNoPrimaryTransmissionProfileSources({ harnessSource: harness, rhiPipelinesSource: rhi });
  assert.equal(profile.id, ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY);
  assert.equal(profile.primaryTransmission, false);
  assert.ok(profile.diagnosticArchive);
  assert.ok(!profile.requiredPassLabels.includes(ROCKET_POST_READY_GLASS_PASS_LABEL));
  assert.deepEqual(profile.timedReflectionLabels, [...ROCKET_POST_READY_SPECULAR_REFLECTION_LABELS]);
});

test('witness timeout ordering: prep < owner < outer spawn < 900s worker slot', () => {
  assert.doesNotThrow(() => assertRocketPostReadyWitnessTimeoutOrdering());
  assert.equal(
    ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS + ROCKET_POST_READY_WITNESS_OWNER_RESERVED_MS,
    ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS,
  );
  assert.ok(ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS < ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS);
  assert.ok(ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS < ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS);
  assert.ok(ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS < ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS);
  assert.ok(ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS < ROCKET_POST_READY_WORKER_SLOT_MS);
  assert.equal(
    ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS + ROCKET_POST_READY_WORKER_EVIDENCE_RESERVE_MS,
    ROCKET_POST_READY_WORKER_SLOT_MS,
  );
  assert.equal(STAGE_REEXPORT, ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS);
});

test('bootstrap and owner deadline patches are scoped to staged witness transform', () => {
  const source = loadPinnedHarness();
  const bootstrapOnly = applyRocketPostReadyWitnessBootstrapBudget(source);
  assert.ok(!bootstrapOnly.includes(ROCKET_POST_READY_WITNESS_MARKER.trim()));
  assert.ok(bootstrapOnly.includes('bootstrapPrepDeadlineMs'));
  assert.ok(bootstrapOnly.includes(String(ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS)));
  assert.ok(bootstrapOnly.includes(String(ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS)));
  assert.ok(bootstrapOnly.includes(ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN));

  const ownerExpr = buildRocketPostReadyWitnessPairOwnerDeadlineExpr();
  const ownerOnly = applyRocketPostReadyWitnessOwnerDeadline(source);
  assert.ok(ownerOnly.includes(ownerExpr));
  assert.ok(!ownerOnly.includes(ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN));
  assert.ok(ownerOnly.includes(String(ROCKET_PAIR_BOOTSTRAP_OWNER_DEADLINE_MS)));

  const full = applyRocketPostReadyWitness(source);
  assert.ok(full.includes(ROCKET_POST_READY_WITNESS_MARKER.trim()));
  assert.ok(full.includes(ownerExpr));
  assert.throws(() => applyRocketPostReadyWitnessBootstrapBudget(bootstrapOnly), /already applied/);
  assert.throws(() => applyRocketPostReadyWitnessOwnerDeadline(ownerOnly), /already applied/);
  assert.throws(
    () => applyRocketPostReadyWitnessBootstrapBudget(source.replace('420000', '420001')),
    /anchor/,
  );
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
  assert.match(patched, new RegExp(`process\\.env\\.${ROCKET_POST_READY_WITNESS_TRANSMISSION_PROFILE_ENV},'${ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY}'`));
  assert.match(patched, /transmissionProfile:postReadyTransmissionProfile/);
  assert.match(patched, /forbiddenPositiveTimedLabels/);
  assert.match(patched, /rejects unexpected timed pass/);
  assert.match(patched, /pair-post-ready-witness\.json/);
  assert.match(patched, /bootstrapPrepDeadlineMs/);
  assert.match(patched, new RegExp(String(ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS)));
  assert.match(patched, new RegExp(String(ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS)));
  assert.ok(!patched.includes(ROCKET_PAIR_BOOTSTRAP_PREP_ASSERT_SOURCE));
  assert.ok(!patched.includes(ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN));
  assert.match(patched, /async sample carry-in/);
  assert.ok(witnessSlice.includes('rejects legacy .passes samples'));
  assert.ok(witnessSlice.includes('await draw(true);'));
  assert.ok(!witnessSlice.includes('Post-ready witness requires ready relief source'));
  assert.ok(!witnessSlice.includes('Array.isArray(sample.passes)'));
  assert.ok(witnessSlice.includes('assertPostReadyRelief'));
  assert.ok(witnessSlice.includes('gpuPassTruncated'));
  assert.throws(() => applyRocketPostReadyWitness(patched), TypeError);
});

test('stage baseline receipt treats incomplete witness as failure (no silent success)', async () => {
  const stageSource = readFileSync(
    join(import.meta.dirname, '../tools/stage-rocket-post-ready-control.mjs'),
    'utf8',
  );
  assert.match(stageSource, /acceptance:\s*\{\s*complete/);
  assert.match(stageSource, /stageSpawnTimedOut/);
  assert.match(stageSource, /verifyReportTransmissionProfile/);
  assert.match(stageSource, /verifyNoPrimaryTransmissionProfileSources/);
  assert.match(stageSource, /if\s*\(\s*!complete\s*\)/);
  assert.match(stageSource, /ok:\s*run\s*\?\s*receipt\.acceptance\?\.complete\s*===\s*true/);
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
      gpuPassMs: { ...scaffoldGpuSample().gpuPassMs, [ROCKET_POST_READY_GLASS_PASS_LABEL]: 1 },
    })),
    /unexpected timed pass glass/,
  );
  assert.doesNotThrow(() => assertPostReadyGpuSample(scaffoldGpuSample()));
  const primarySample = scaffoldGpuSample({
    gpuPassMs: {
      ...scaffoldGpuSample().gpuPassMs,
      [ROCKET_POST_READY_GLASS_PASS_LABEL]: 2,
    },
  });
  assert.throws(
    () => assertPostReadyGpuSample(primarySample, ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY),
    /unexpected timed pass glass/,
  );
  assert.doesNotThrow(
    () => assertPostReadyGpuSample(primarySample, ROCKET_POST_READY_TRANSMISSION_PROFILE_PRIMARY),
  );
  for (const label of ROCKET_POST_READY_REFLECTION_PASS_LABELS) {
    const sample = scaffoldGpuSample();
    delete sample.gpuPassMs[label];
    assert.throws(() => assertPostReadyGpuSample(sample), new RegExp(label));
  }
});

test('authoritative control progress row matches no-primary profile (no glass label)', () => {
  if (!existsSync(CONTROL_GPU_PROGRESS)) return;
  const progress = JSON.parse(readFileSync(CONTROL_GPU_PROGRESS, 'utf8'));
  const gpuRows = progress.samples?.filter(row => row?.gpuPassMs) || [];
  assert.ok(gpuRows.length > 0, 'control final-progress gpu rows required');
  const lastSpecular = gpuRows.findLast(row =>
    ROCKET_POST_READY_SPECULAR_REFLECTION_LABELS.every(label => Object.hasOwn(row.gpuPassMs, label)));
  assert.ok(lastSpecular, 'control progress row with specular stage labels required');
  assert.ok(!Object.hasOwn(lastSpecular.gpuPassMs, ROCKET_POST_READY_GLASS_PASS_LABEL));
  assert.ok(lastSpecular.gpuPassMs['direct-tiled-light-transport'] > 0);
  assert.ok(lastSpecular.gpuPassMs['pro-atmosphere'] > 0);
});

test('witness artifact rejects absent or mismatched transmission profile metadata', () => {
  const profile = { id: ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY, primaryTransmission: false,
    primaryWater: false, diagnosticArchive: true };
  assert.throws(
    () => assertPostReadyWitnessTransmissionProfile({ transmissionProfile: null }, profile.id),
    /mismatch/,
  );
  assert.throws(
    () => assertPostReadyWitnessTransmissionProfile({
      transmissionProfile: { ...profile, id: ROCKET_POST_READY_TRANSMISSION_PROFILE_PRIMARY },
    }, profile.id),
    /mismatch/,
  );
  assert.doesNotThrow(() => assertPostReadyWitnessTransmissionProfile({ transmissionProfile: profile }, profile.id));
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