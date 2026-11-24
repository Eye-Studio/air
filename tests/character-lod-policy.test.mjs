import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LOD_PACKAGE_SCHEMA,
  LOD_PACKAGE_VERSION,
  LOD_SIDECAR_FILENAME,
  OPTIONAL_LOD_LEVELS,
  PROVEN_LEVEL_STREAMS,
  PROVEN_QA_TAG,
  PROVEN_SOURCE_STREAMS,
  SELECTION_THRESHOLDS,
  STREAM_KEYS,
  buildLodPackageSidecar,
  buildSourceRigIdentity,
  canonicalProvenLodPackage,
  fullOnlyReadiness,
  selectCharacterLod,
  selectProjectedLodLevel,
  validateLodPackageSidecar,
} from '../engine/character/lod-policy.mjs';
import {
  hashLevelDirectory,
  validateSidecarAgainstAssets,
} from '../tools/character-lod-cook.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bakedManifest = JSON.parse(
  readFileSync(join(root, 'assets/character/baked-v5/manifest.json'), 'utf8'),
);
const rig = buildSourceRigIdentity(bakedManifest);

/** Optional local QA root for Node cook tooling only (never imported by browser modules). */
const OPTIONAL_QA_ROOT = join(
  'D:/AirLod/.air-agents/worktrees/astronaut-attribute-safe-lod-cook-6a05f7ff/qa',
  PROVEN_QA_TAG,
);

test('canonical selection thresholds are strictly ordered with hysteresis bands', () => {
  const t = SELECTION_THRESHOLDS;
  assert.equal(t.metric, 'projected-pixel-size');
  assert.equal(t.fallback, 'ready-full');
  assert.ok(t.enterMediumPx > t.enterDistantPx);
  assert.ok(t.exitMediumPx > t.enterMediumPx);
  assert.ok(t.exitDistantPx > t.enterDistantPx);
  assert.ok(t.exitMediumPx > t.exitDistantPx);
});

test('projected thresholds are deterministic at enter boundaries', () => {
  const t = SELECTION_THRESHOLDS;
  assert.equal(selectProjectedLodLevel(t.enterMediumPx, null), 'full');
  assert.equal(selectProjectedLodLevel(t.enterMediumPx - 1e-9, null), 'medium');
  assert.equal(selectProjectedLodLevel(t.enterDistantPx, 'full'), 'medium');
  assert.equal(selectProjectedLodLevel(t.enterDistantPx - 1e-9, 'full'), 'distant');
  assert.equal(selectProjectedLodLevel(t.exitMediumPx, 'medium'), 'full');
  assert.equal(selectProjectedLodLevel(t.exitDistantPx, 'distant'), 'medium');
  assert.equal(selectProjectedLodLevel(0, null), 'distant');
  assert.equal(selectProjectedLodLevel(1e6, null), 'full');
});

test('hysteresis suppresses oscillation inside medium and distant bands', () => {
  const { enterMediumPx, exitMediumPx, enterDistantPx, exitDistantPx } = SELECTION_THRESHOLDS;
  const midMedium = (enterMediumPx + exitMediumPx) / 2;
  const midDistant = (enterDistantPx + exitDistantPx) / 2;

  let level = 'full';
  level = selectProjectedLodLevel(enterMediumPx - 1, level);
  assert.equal(level, 'medium');
  for (let i = 0; i < 8; i++) {
    level = selectProjectedLodLevel(midMedium, level);
    assert.equal(level, 'medium', `medium band hold #${i}`);
  }
  level = selectProjectedLodLevel(exitMediumPx, level);
  assert.equal(level, 'full');
  level = selectProjectedLodLevel(midMedium, level);
  assert.equal(level, 'full', 'full retains inside medium hysteresis band');

  level = selectProjectedLodLevel(enterDistantPx - 1, level);
  assert.equal(level, 'distant');
  for (let i = 0; i < 8; i++) {
    level = selectProjectedLodLevel(midDistant, level);
    assert.equal(level, 'distant', `distant band hold #${i}`);
  }
  level = selectProjectedLodLevel(exitDistantPx, level);
  assert.equal(level, 'medium');
  level = selectProjectedLodLevel(midDistant, level);
  assert.equal(level, 'medium', 'medium retains inside distant hysteresis band');
});

test('ready/full fallback upgrades when desired LOD is not ready', () => {
  const far = SELECTION_THRESHOLDS.enterDistantPx - 10;
  const noneReady = selectCharacterLod({
    projectedPixelSize: far,
    previousLevel: null,
    readiness: { full: true, medium: false, distant: false },
  });
  assert.equal(noneReady.desired, 'distant');
  assert.equal(noneReady.level, 'full');
  assert.equal(noneReady.fallback, true);
  assert.equal(noneReady.reason, 'ready-full-fallback');

  const mediumOnly = selectCharacterLod({
    projectedPixelSize: far,
    readiness: { full: true, medium: true, distant: false },
  });
  assert.equal(mediumOnly.desired, 'distant');
  assert.equal(mediumOnly.level, 'medium');

  const allReady = selectCharacterLod({
    projectedPixelSize: far,
    readiness: { full: true, medium: true, distant: true },
  });
  assert.equal(allReady.level, 'distant');
  assert.equal(allReady.fallback, false);

  const defaultReadiness = selectCharacterLod({ projectedPixelSize: far });
  assert.equal(defaultReadiness.level, 'full');
  assert.equal(defaultReadiness.fallback, true);

  assert.deepEqual(fullOnlyReadiness(), { full: true, medium: false, distant: false });
});

test('invalid selection inputs are rejected', () => {
  for (const bad of [NaN, Infinity, -1, -0.01, '120', null, undefined, {}]) {
    assert.throws(() => selectProjectedLodLevel(bad), RangeError);
    assert.throws(() => selectCharacterLod({ projectedPixelSize: bad }), RangeError);
  }
  assert.throws(() => selectProjectedLodLevel(100, 'ultra'), TypeError);
  assert.throws(
    () => selectProjectedLodLevel(100, 'full', { ...SELECTION_THRESHOLDS, enterMediumPx: 50 }),
    RangeError,
  );
});

test('sidecar schema carries rig/bind + selection and stays backward compatible', () => {
  const sidecar = canonicalProvenLodPackage(rig);
  assert.equal(sidecar.schema, LOD_PACKAGE_SCHEMA);
  assert.equal(sidecar.version, LOD_PACKAGE_VERSION);
  assert.equal(sidecar.source.boneCount, 52);
  assert.equal(sidecar.source.bindMatrix.length, 16);
  assert.equal(sidecar.source.bindMatrixInverse.length, 16);
  assert.equal(sidecar.levels.medium.achievedTriangles, 24000);
  assert.equal(sidecar.levels.distant.achievedTriangles, 8000);
  assert.equal(sidecar.selection.fallback, 'ready-full');
  assert.ok(sidecar.notClaimed.includes('renderer-activation'));
  assert.equal(sidecar.evidence.qaTag, PROVEN_QA_TAG);
  assert.equal(typeof sidecar.evidence.qaRoot, 'undefined');

  const base = validateLodPackageSidecar(sidecar);
  assert.equal(base.ok, true, base.issues.join(','));

  // Extra future keys must not break validation (backward compatible readers).
  const extended = { ...sidecar, nativeHint: { consume: 'rig+thresholds' }, extraLevel: { id: 'x' } };
  assert.equal(validateLodPackageSidecar(extended).ok, true);

  const missingBind = {
    ...sidecar,
    source: { ...sidecar.source, bindMatrix: [1, 0, 0, 0] },
  };
  assert.equal(validateLodPackageSidecar(missingBind).ok, false);

  assert.throws(() => buildLodPackageSidecar({ rig: { version: 4 } }), TypeError);
  assert.equal(LOD_SIDECAR_FILENAME, 'lod-package.json');
  assert.deepEqual([...STREAM_KEYS], [
    'position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices',
  ]);
  assert.deepEqual([...OPTIONAL_LOD_LEVELS], ['medium', 'distant']);
});

test('sidecar hashes match proven metadata; Node QA tooling optional', () => {
  const sidecar = canonicalProvenLodPackage(rig);
  assert.equal(
    sidecar.source.streams.position.sha256,
    PROVEN_SOURCE_STREAMS.position.sha256,
  );
  assert.equal(
    sidecar.levels.medium.streams.indices.sha256,
    PROVEN_LEVEL_STREAMS.medium.streams.indices.sha256,
  );

  const withExpect = validateLodPackageSidecar(sidecar, {
    expectStreams: {
      source: PROVEN_SOURCE_STREAMS,
      medium: PROVEN_LEVEL_STREAMS.medium.streams,
      distant: PROVEN_LEVEL_STREAMS.distant.streams,
    },
  });
  assert.equal(withExpect.ok, true, withExpect.issues.join(','));

  const tamperedExpect = validateLodPackageSidecar(sidecar, {
    expectStreams: {
      medium: {
        ...PROVEN_LEVEL_STREAMS.medium.streams,
        indices: {
          ...PROVEN_LEVEL_STREAMS.medium.streams.indices,
          sha256: '0'.repeat(64),
        },
      },
    },
  });
  assert.equal(tamperedExpect.ok, false);
  assert.ok(tamperedExpect.issues.includes('medium-hash-mismatch'));

  if (!existsSync(OPTIONAL_QA_ROOT)) {
    assert.ok(true, `scope: qa-assets-unavailable (${OPTIONAL_QA_ROOT})`);
    return;
  }

  const againstQa = validateSidecarAgainstAssets(sidecar, {
    qaRoot: OPTIONAL_QA_ROOT,
    sourceDir: join(root, 'assets/character/baked-v5'),
  });
  assert.equal(againstQa.scope, 'qa-assets');
  assert.equal(againstQa.ok, true, againstQa.issues.join(','));
  assert.equal(againstQa.qaRoot, OPTIONAL_QA_ROOT);
  assert.ok(hashLevelDirectory(join(OPTIONAL_QA_ROOT, 'medium')).indices.bytes > 0);

  const tampered = {
    ...sidecar,
    levels: {
      ...sidecar.levels,
      medium: {
        ...sidecar.levels.medium,
        streams: {
          ...sidecar.levels.medium.streams,
          indices: {
            ...sidecar.levels.medium.streams.indices,
            sha256: '0'.repeat(64),
          },
        },
      },
    },
  };
  const bad = validateSidecarAgainstAssets(tampered, { qaRoot: OPTIONAL_QA_ROOT });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.includes('medium-hash-mismatch'));
});

test('policy module has no Node imports or hardcoded QA paths', () => {
  const src = readFileSync(join(root, 'engine/character/lod-policy.mjs'), 'utf8');
  assert.equal(/from ['"]node:/.test(src), false);
  assert.equal(/D:\/AirLod/.test(src), false);
  assert.equal(/PROVEN_QA_ROOT/.test(src), false);
  assert.ok(src.includes('PROVEN_QA_TAG'));
});
