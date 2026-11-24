/**
 * Shared astronaut LOD package + selection contract (policy/data only).
 * Proven attribute-safe 24k/8k candidates share one canonical sidecar schema
 * for native/Web. No renderer activation, GPU layout change, or asset push.
 * Browser-safe: no Node imports and no hardcoded QA filesystem paths.
 */
export const LOD_PACKAGE_SCHEMA = 'air.character.lod-package';
export const LOD_PACKAGE_VERSION = 1;
export const LOD_SIDECAR_FILENAME = 'lod-package.json';

export const STREAM_KEYS = Object.freeze([
  'position',
  'normal',
  'uv',
  'skinIndex',
  'skinWeight',
  'indices',
]);

/** Canonical level ids; detail order low → high for ready/full fallback. */
export const LOD_LEVEL_ORDER = Object.freeze(['distant', 'medium', 'full']);

/** Optional package levels that may be fetched (never more than these two). */
export const OPTIONAL_LOD_LEVELS = Object.freeze(['medium', 'distant']);

/**
 * Projected character height in pixels. Enter thresholds drop detail;
 * exit thresholds raise detail (hysteresis band between).
 */
export const SELECTION_THRESHOLDS = Object.freeze({
  metric: 'projected-pixel-size',
  enterMediumPx: 280,
  exitMediumPx: 320,
  enterDistantPx: 120,
  exitDistantPx: 150,
  fallback: 'ready-full',
});

/** Proven cook tag (not a filesystem path). */
export const PROVEN_QA_TAG = 'character-lod-cook-bfe8d99720ea';

export const PROVEN_SOURCE_STREAMS = Object.freeze({
  position: Object.freeze({
    bytes: 788292,
    sha256: 'b65e6a7640f1424c410b1f17632a37df47ec8febe35b7c6e9e70383ae589329e',
  }),
  normal: Object.freeze({
    bytes: 788292,
    sha256: '010f33941aa8a31ecf9c8f08d629729959fd746910d9f03791df51aae7c8fe97',
  }),
  uv: Object.freeze({
    bytes: 525528,
    sha256: 'c77dcf8f7a9d409debd6ad5943f75c32f41fd9fae4bff41da2d0178ce1fda03a',
  }),
  skinIndex: Object.freeze({
    bytes: 1051056,
    sha256: '72c75a85522dc82cfc9a1296f4fcd2cf0452ab6dade75d7d522aa7a27a464631',
  }),
  skinWeight: Object.freeze({
    bytes: 1051056,
    sha256: 'c62f5978c0894489d9bd3464a1982bf7a4988e385c608c85d08c8bef95186141',
  }),
  indices: Object.freeze({
    bytes: 1137600,
    sha256: '4b4cccdc0d23fc5ab46cf941260495d23e73bfdf262bb00a7f4df408e3d1dcd1',
  }),
});

export const PROVEN_LEVEL_STREAMS = Object.freeze({
  medium: Object.freeze({
    triangleCount: 24000,
    vertexCount: 21004,
    streams: Object.freeze({
      position: Object.freeze({
        bytes: 252048,
        sha256: '61c6da4576369b7e4e5119cf71e048e9096be5f689f2ec2735de3680a279f558',
      }),
      normal: Object.freeze({
        bytes: 252048,
        sha256: '42c02df141bc4ef41dcf1cd0081da0d549bf8ff1c623011c64b281c3dcb40614',
      }),
      uv: Object.freeze({
        bytes: 168032,
        sha256: 'cd38390aff6427b38082553d6e53a9215439f9bd918e6ab74c93018c0cd1fb83',
      }),
      skinIndex: Object.freeze({
        bytes: 336064,
        sha256: '2b1b95a62bb7ffb95778847c75255dd1a71666e022d659b3b7274d7555b18b76',
      }),
      skinWeight: Object.freeze({
        bytes: 336064,
        sha256: '8db56108021cc74539d391459ea7c119222eb0ffafe6b1b378ed6498ea1c9133',
      }),
      indices: Object.freeze({
        bytes: 288000,
        sha256: 'f43823b7bcde65a4ea8ebface89a8a99ac7b809407acf75ec962f3325060b28a',
      }),
    }),
  }),
  distant: Object.freeze({
    triangleCount: 8000,
    vertexCount: 8810,
    streams: Object.freeze({
      position: Object.freeze({
        bytes: 105720,
        sha256: '5d3a23b5ce2a839e6c089e4c20d2c645ca4edc86d91cb4db51b618c0c16afd78',
      }),
      normal: Object.freeze({
        bytes: 105720,
        sha256: 'e6f4fa3a8a519e340cce16c3e4b3dda59ebd02f8353a2b30ba62e718a75f573b',
      }),
      uv: Object.freeze({
        bytes: 70480,
        sha256: '1317616b2bc7b048924213fef32455e19bd8373e748f4327a6029fad3af1cfc6',
      }),
      skinIndex: Object.freeze({
        bytes: 140960,
        sha256: '0a1954f8a88c4ee21356cf082130536e550c22947bdc628e39b2303d3cf8023d',
      }),
      skinWeight: Object.freeze({
        bytes: 140960,
        sha256: 'f8901a8c8ccc73c7b547c50801cd4ed73b98dc29354b15ddbf7ed2cd95ae0473',
      }),
      indices: Object.freeze({
        bytes: 96000,
        sha256: '9632f5e7a346062460da8a1a1cccd8eb336ac40dd167e4422d416f3df4cfd686',
      }),
    }),
  }),
});

/** Source rig/bind identity copied from baked-v5; skeleton bytes stay owned by v5. */
export function buildSourceRigIdentity(manifest) {
  if (!manifest || manifest.version !== 5) {
    throw new TypeError('baked-v5 manifest version 5 required');
  }
  const mesh = manifest.mesh;
  if (!mesh?.bindMatrix || !mesh?.bindMatrixInverse) {
    throw new TypeError('bindMatrix and bindMatrixInverse required');
  }
  const boneCount = Array.isArray(manifest.skeleton) ? manifest.skeleton.length : 0;
  if (boneCount !== 52) {
    throw new RangeError(`Expected 52 bones, got ${boneCount}`);
  }
  return Object.freeze({
    dir: 'assets/character/baked-v5',
    version: 5,
    source: manifest.source ?? null,
    targetHeight: manifest.targetHeight ?? null,
    units: manifest.units ?? null,
    bindMode: mesh.bindMode ?? null,
    bindMatrix: Object.freeze([...mesh.bindMatrix]),
    bindMatrixInverse: Object.freeze([...mesh.bindMatrixInverse]),
    boneCount,
    vertexCount: mesh.attributes?.position?.count ?? null,
    triangleCount: mesh.indices?.count ? mesh.indices.count / 3 : null,
  });
}

function freezeStreamMap(streams) {
  const out = {};
  for (const key of STREAM_KEYS) {
    const entry = streams?.[key];
    if (!entry || typeof entry.sha256 !== 'string' || !Number.isInteger(entry.bytes)) {
      throw new TypeError(`stream hash required for ${key}`);
    }
    if (!/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new TypeError(`sha256 hex required for ${key}`);
    }
    if (entry.bytes < 0) throw new RangeError(`nonnegative bytes required for ${key}`);
    out[key] = Object.freeze({ bytes: entry.bytes, sha256: entry.sha256 });
  }
  return Object.freeze(out);
}

/**
 * Build backward-compatible lod-package sidecar (JSON). Extra future keys are
 * allowed on read; core schema/version/source/levels/selection are required.
 */
export function buildLodPackageSidecar({
  rig,
  sourceStreams,
  levels,
  selection = SELECTION_THRESHOLDS,
  evidence = null,
} = {}) {
  if (!rig || rig.version !== 5 || rig.boneCount !== 52) {
    throw new TypeError('rig identity from baked-v5 required');
  }
  const source = Object.freeze({
    ...rig,
    streams: freezeStreamMap(sourceStreams),
  });
  const levelOut = {
    full: Object.freeze({
      id: 'full',
      role: 'canonical-source',
      triangleCount: source.triangleCount,
      vertexCount: source.vertexCount,
      streams: 'source',
    }),
  };
  for (const id of OPTIONAL_LOD_LEVELS) {
    const level = levels?.[id];
    if (!level) continue;
    levelOut[id] = Object.freeze({
      id,
      requestedTriangles: level.requestedTriangles,
      achievedTriangles: level.achievedTriangles,
      vertexCount: level.vertexCount,
      appearanceError: level.appearanceError ?? null,
      streams: freezeStreamMap(level.streams),
    });
  }
  return Object.freeze({
    schema: LOD_PACKAGE_SCHEMA,
    version: LOD_PACKAGE_VERSION,
    claim: 'policy-data-only-no-renderer-activation',
    source,
    levels: Object.freeze(levelOut),
    selection: Object.freeze({
      metric: selection.metric ?? 'projected-pixel-size',
      enterMediumPx: selection.enterMediumPx,
      exitMediumPx: selection.exitMediumPx,
      enterDistantPx: selection.enterDistantPx,
      exitDistantPx: selection.exitDistantPx,
      hysteresis: true,
      fallback: selection.fallback ?? 'ready-full',
    }),
    evidence: evidence ?? null,
    notClaimed: Object.freeze([
      'renderer-activation',
      'browser-gpu-deploy',
      'production-asset-replacement',
      'shared-gpu-layout-change',
      'crowd-fps-acceptance',
    ]),
  });
}

export function canonicalProvenLodPackage(rig) {
  return buildLodPackageSidecar({
    rig,
    sourceStreams: PROVEN_SOURCE_STREAMS,
    levels: {
      medium: {
        requestedTriangles: 24000,
        achievedTriangles: PROVEN_LEVEL_STREAMS.medium.triangleCount,
        vertexCount: PROVEN_LEVEL_STREAMS.medium.vertexCount,
        streams: PROVEN_LEVEL_STREAMS.medium.streams,
      },
      distant: {
        requestedTriangles: 8000,
        achievedTriangles: PROVEN_LEVEL_STREAMS.distant.triangleCount,
        vertexCount: PROVEN_LEVEL_STREAMS.distant.vertexCount,
        streams: PROVEN_LEVEL_STREAMS.distant.streams,
      },
    },
    evidence: Object.freeze({
      qaTag: PROVEN_QA_TAG,
      silhouetteGate: 'docs/character-lod-cook.md',
    }),
  });
}

function sameStreamMap(actual, expected) {
  for (const key of STREAM_KEYS) {
    if (actual[key].sha256 !== expected[key].sha256) return false;
    if (actual[key].bytes !== expected[key].bytes) return false;
  }
  return true;
}

/**
 * Validate sidecar shape + optional hash agreement with generated asset metadata.
 * Unknown extra keys are ignored (backward compatible).
 */
export function validateLodPackageSidecar(sidecar, { expectStreams = null } = {}) {
  const issues = [];
  if (!sidecar || typeof sidecar !== 'object') {
    return { ok: false, issues: ['sidecar-missing'] };
  }
  if (sidecar.schema !== LOD_PACKAGE_SCHEMA) issues.push('schema-mismatch');
  if (sidecar.version !== LOD_PACKAGE_VERSION) issues.push('version-mismatch');
  const source = sidecar.source;
  if (!source || source.version !== 5) issues.push('source-version');
  if (source?.boneCount !== 52) issues.push('bone-count');
  if (!Array.isArray(source?.bindMatrix) || source.bindMatrix.length !== 16) {
    issues.push('bind-matrix');
  }
  if (!Array.isArray(source?.bindMatrixInverse) || source.bindMatrixInverse.length !== 16) {
    issues.push('bind-matrix-inverse');
  }
  try {
    freezeStreamMap(source?.streams);
  } catch {
    issues.push('source-streams');
  }
  const levels = sidecar.levels;
  if (!levels?.full) issues.push('full-level-required');
  for (const id of OPTIONAL_LOD_LEVELS) {
    if (!levels?.[id]) continue;
    try {
      freezeStreamMap(levels[id].streams);
    } catch {
      issues.push(`${id}-streams`);
    }
  }
  const sel = sidecar.selection;
  if (!sel || sel.metric !== 'projected-pixel-size') issues.push('selection-metric');
  for (const key of ['enterMediumPx', 'exitMediumPx', 'enterDistantPx', 'exitDistantPx']) {
    if (!Number.isFinite(sel?.[key]) || sel[key] <= 0) issues.push(`selection-${key}`);
  }
  if (!(sel?.enterMediumPx > sel?.enterDistantPx)) issues.push('selection-enter-order');
  if (!(sel?.exitMediumPx > sel?.enterMediumPx)) issues.push('selection-medium-hysteresis');
  if (!(sel?.exitDistantPx > sel?.enterDistantPx)) issues.push('selection-distant-hysteresis');
  if (!(sel?.exitMediumPx > sel?.exitDistantPx)) issues.push('selection-exit-order');
  if (sel?.fallback !== 'ready-full') issues.push('selection-fallback');

  if (expectStreams) {
    if (expectStreams.source && source?.streams
      && !sameStreamMap(source.streams, freezeStreamMap(expectStreams.source))) {
      issues.push('source-hash-mismatch');
    }
    for (const id of OPTIONAL_LOD_LEVELS) {
      if (!expectStreams[id] || !levels?.[id]?.streams) continue;
      if (!sameStreamMap(levels[id].streams, freezeStreamMap(expectStreams[id]))) {
        issues.push(`${id}-hash-mismatch`);
      }
    }
  }

  return { ok: issues.length === 0, issues };
}

function assertFinitePositivePx(projectedPixelSize) {
  if (!Number.isFinite(projectedPixelSize) || projectedPixelSize < 0) {
    throw new RangeError('projectedPixelSize must be finite and >= 0');
  }
}

function normalizePrevious(previousLevel) {
  if (previousLevel == null) return null;
  if (previousLevel !== 'full' && previousLevel !== 'medium' && previousLevel !== 'distant') {
    throw new TypeError('previousLevel must be full|medium|distant|null');
  }
  return previousLevel;
}

/** Raw hysteresis pick before readiness. */
export function selectProjectedLodLevel(projectedPixelSize, previousLevel = null, thresholds = SELECTION_THRESHOLDS) {
  assertFinitePositivePx(projectedPixelSize);
  const prev = normalizePrevious(previousLevel);
  const {
    enterMediumPx,
    exitMediumPx,
    enterDistantPx,
    exitDistantPx,
  } = thresholds;
  for (const v of [enterMediumPx, exitMediumPx, enterDistantPx, exitDistantPx]) {
    if (!Number.isFinite(v) || v <= 0) throw new RangeError('positive selection thresholds required');
  }
  if (!(enterMediumPx > enterDistantPx) || !(exitMediumPx > enterMediumPx)
    || !(exitDistantPx > enterDistantPx) || !(exitMediumPx > exitDistantPx)) {
    throw new RangeError('hysteresis thresholds must be strictly ordered');
  }

  const px = projectedPixelSize;
  if (prev === 'full' || prev === null) {
    if (px < enterDistantPx) return 'distant';
    if (px < enterMediumPx) return 'medium';
    return 'full';
  }
  if (prev === 'medium') {
    if (px >= exitMediumPx) return 'full';
    if (px < enterDistantPx) return 'distant';
    return 'medium';
  }
  // distant
  if (px >= exitMediumPx) return 'full';
  if (px >= exitDistantPx) return 'medium';
  return 'distant';
}

/**
 * Select level with hysteresis, then ready/full fallback (upgrade detail when
 * the desired candidate is not marked ready).
 */
export function selectCharacterLod({
  projectedPixelSize,
  previousLevel = null,
  readiness = null,
  thresholds = SELECTION_THRESHOLDS,
} = {}) {
  const desired = selectProjectedLodLevel(projectedPixelSize, previousLevel, thresholds);
  const ready = {
    full: readiness?.full !== false,
    medium: readiness?.medium === true,
    distant: readiness?.distant === true,
  };
  // Default: only full is assumed ready unless callers advertise LOD readiness.
  if (readiness == null) {
    ready.full = true;
    ready.medium = false;
    ready.distant = false;
  }
  const ladder = LOD_LEVEL_ORDER; // distant → medium → full
  const start = ladder.indexOf(desired);
  for (let i = start; i < ladder.length; i++) {
    const id = ladder[i];
    if (ready[id]) {
      return Object.freeze({
        level: id,
        desired,
        fallback: id !== desired,
        reason: id === desired ? 'selected' : 'ready-full-fallback',
        projectedPixelSize,
        previousLevel: previousLevel ?? null,
      });
    }
  }
  return Object.freeze({
    level: 'full',
    desired,
    fallback: true,
    reason: 'ready-full-fallback-exhausted',
    ready: false,
    projectedPixelSize,
    previousLevel: previousLevel ?? null,
  });
}

/** Default readiness when optional LOD package is missing or rejected. */
export function fullOnlyReadiness() {
  return Object.freeze({ full: true, medium: false, distant: false });
}
