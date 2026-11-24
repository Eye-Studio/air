#!/usr/bin/env node
/**
 * Offline attribute-safe astronaut LOD cook (QA candidates only).
 * Uses official meshoptimizer MeshoptSimplifier.simplifyWithAttributes on
 * verified baked-v5 geometry. Never writes assets/character/baked-v5, never
 * wires runtime, never uses simplifySloppy or prefix triangle sampling.
 *
 * Default is read-only (report only). Emit requires explicit external
 * `--out <dir>` outside the worktree; inside-repo and preexisting targets
 * are rejected before any write.
 *
 * Usage: node tools/character-lod-cook.mjs
 *        node tools/character-lod-cook.mjs --emit --out <external-dir>
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepareBindSkinData, skinVertices } from '../engine/character/skinning.mjs';
import {
  LOD_SIDECAR_FILENAME,
  OPTIONAL_LOD_LEVELS,
  SELECTION_THRESHOLDS,
  STREAM_KEYS,
  buildLodPackageSidecar,
  buildSourceRigIdentity,
  validateLodPackageSidecar,
} from '../engine/character/lod-policy.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(__dir, '..');
export const BAKED_V5_DIR = 'assets/character/baked-v5';
export const MESHOPTIMIZER_PIN = '1.3.0';

/** Requested triangle targets; always report achieved counts separately. */
export const LOD_TARGETS = Object.freeze({
  medium: Object.freeze({
    name: 'medium',
    targetTriangles: 24000,
    targetError: 0.02,
    flags: Object.freeze(['Prune', 'Regularize']),
  }),
  distant: Object.freeze({
    name: 'distant',
    targetTriangles: 8000,
    targetError: 0.05,
    flags: Object.freeze(['Prune', 'Regularize']),
  }),
});

/** Continuous appearance attrs only — never skinIndex (categorical bone IDs). */
export const ATTR_LAYOUT = Object.freeze({
  stride: 9,
  // normal(3) + uv(2) + skinWeight(4)
  weights: Object.freeze([1, 1, 1, 1.5, 1.5, 0.25, 0.25, 0.25, 0.25]),
});

const STREAM_FILES = STREAM_KEYS;

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** Node-only stream hash helper (cook/QA tooling; not imported by browser modules). */
export function hashStreamBytes(buf) {
  const bytes = buf?.byteLength ?? buf?.length;
  if (!Number.isInteger(bytes) || bytes < 0) {
    throw new TypeError('Stream buffer with byteLength required');
  }
  return Object.freeze({ bytes, sha256: sha256Hex(buf) });
}

/** Per-stream sha256/bytes for a LOD candidate's typed arrays. */
export function hashLodStreams(streams) {
  const out = {};
  for (const key of STREAM_KEYS) {
    const arr = streams[key];
    const bytes = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    out[key] = hashStreamBytes(bytes);
  }
  return out;
}

/** Hash stream bins under a level directory (medium/distant QA layout). */
export function hashLevelDirectory(levelDir) {
  const streams = {};
  for (const key of STREAM_KEYS) {
    const file = join(levelDir, `${key}.bin`);
    if (!existsSync(file)) throw new Error(`missing ${file}`);
    streams[key] = hashStreamBytes(readFileSync(file));
  }
  return Object.freeze(streams);
}

/**
 * Validate sidecar against on-disk QA level bins + optional baked-v5 source bins.
 * Node-only cook tooling; browser package reader never imports this path.
 */
export function validateSidecarAgainstAssets(sidecar, {
  qaRoot,
  sourceDir = null,
} = {}) {
  if (!qaRoot || typeof qaRoot !== 'string') {
    return { ok: false, scope: 'qa-root-required', issues: ['qa-root-missing'] };
  }
  if (!existsSync(qaRoot)) {
    return {
      ok: false,
      scope: 'qa-assets-unavailable',
      issues: [`qa-root-missing:${qaRoot}`],
    };
  }
  const expectStreams = {
    medium: hashLevelDirectory(join(qaRoot, 'medium')),
    distant: hashLevelDirectory(join(qaRoot, 'distant')),
  };
  if (sourceDir && existsSync(sourceDir)) {
    const sourceStreams = {};
    for (const key of STREAM_KEYS) {
      const file = join(sourceDir, `${key}.bin`);
      sourceStreams[key] = hashStreamBytes(readFileSync(file));
    }
    expectStreams.source = sourceStreams;
  }
  const result = validateLodPackageSidecar(sidecar, { expectStreams });
  return { ...result, scope: 'qa-assets', qaRoot };
}

/** Canonical package sidecar from a cook result (policy/data only). */
export function buildCookLodPackage({ source, results }) {
  const sourceStreams = {};
  for (const key of STREAM_KEYS) {
    sourceStreams[key] = hashStreamBytes(source.buffers[key]);
  }
  const levels = {};
  for (const id of OPTIONAL_LOD_LEVELS) {
    const lod = results[id];
    if (!lod) continue;
    levels[id] = {
      requestedTriangles: lod.requestedTriangles,
      achievedTriangles: lod.achievedTriangles,
      vertexCount: lod.vertexCount,
      appearanceError: lod.appearanceError,
      streams: hashLodStreams(lod.streams),
    };
  }
  return buildLodPackageSidecar({
    rig: buildSourceRigIdentity(source.manifest),
    sourceStreams,
    levels,
    selection: SELECTION_THRESHOLDS,
    evidence: Object.freeze({
      meshoptimizer: MESHOPTIMIZER_PIN,
      method: 'meshoptimizer.simplifyWithAttributes+compactMesh',
    }),
  });
}

function copyToArrayBuffer(buf) {
  const out = new ArrayBuffer(buf.byteLength);
  new Uint8Array(out).set(buf);
  return out;
}

function floatView(buf) {
  const ab = copyToArrayBuffer(buf);
  return new Float32Array(ab);
}

function u32View(buf) {
  const ab = copyToArrayBuffer(buf);
  return new Uint32Array(ab);
}

/**
 * Legacy in-worktree QA path tag (read-only reference / prior artifacts).
 * Emit no longer writes here — use resolveExternalEmitRoot with --out.
 */
export function resolveQaOutputRoot(repoRoot = REPO_ROOT) {
  const abs = resolve(repoRoot);
  const tag = createHash('sha256').update(abs).digest('hex').slice(0, 12);
  return join(abs, 'qa', `character-lod-cook-${tag}`);
}

/** True when candidate resolves inside root (worktree/repo), including root itself. */
export function isPathInsideRoot(candidate, root) {
  const absCandidate = resolve(candidate);
  const absRoot = resolve(root);
  const rel = relative(absRoot, absCandidate);
  if (!rel) return true;
  if (isAbsolute(rel)) return false;
  const normalized = rel.replace(/\\/g, '/');
  return normalized !== '..' && !normalized.startsWith('../');
}

/**
 * Explicit external emit root. Rejects missing path, inside-repo targets, and
 * any preexisting destination before the cook writes. Parent must already exist.
 */
export function resolveExternalEmitRoot(outPath, { repoRoot = REPO_ROOT } = {}) {
  if (outPath == null || typeof outPath !== 'string' || !outPath.trim()) {
    throw new Error('explicit --out path required for emit');
  }
  const abs = resolve(outPath.trim());
  if (isPathInsideRoot(abs, repoRoot)) {
    throw new Error(
      `emit --out must be outside the repository worktree; rejected inside-repo path: ${abs}`,
    );
  }
  if (existsSync(abs)) {
    throw new Error(`emit --out refuses preexisting target: ${abs}`);
  }
  const parent = dirname(abs);
  if (!existsSync(parent)) {
    throw new Error(`emit --out parent directory missing: ${parent}`);
  }
  return abs;
}

/** CLI: read-only default; write only with --emit --out <external-dir>. */
export function parseCookCliArgs(argv) {
  let emit = false;
  let outDir = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--emit') {
      emit = true;
      continue;
    }
    if (arg === '--out') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) {
        throw new Error('--out requires a path');
      }
      outDir = value;
      continue;
    }
    if (arg.startsWith('--out=')) {
      outDir = arg.slice('--out='.length);
      if (!outDir) throw new Error('--out requires a path');
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (outDir != null && !emit) {
    throw new Error('--out requires --emit');
  }
  if (emit && outDir == null) {
    throw new Error('--emit requires explicit external --out path');
  }
  return { emit, outDir };
}

export function assertMeshoptimizerPin(pkgJsonPath = join(REPO_ROOT, 'package.json')) {
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  const declared = pkg.devDependencies?.meshoptimizer;
  if (declared !== MESHOPTIMIZER_PIN) {
    throw new Error(
      `meshoptimizer must be pinned offline-only as "${MESHOPTIMIZER_PIN}" in package.json (got ${JSON.stringify(declared)})`,
    );
  }
}

async function loadSimplifier() {
  let MeshoptSimplifier;
  try {
    ({ MeshoptSimplifier } = await import('meshoptimizer/simplifier'));
  } catch (error) {
    throw new Error(
      `Denied/missing meshoptimizer simplifier (pin ${MESHOPTIMIZER_PIN}). Stop; no alternate bypass. ${error.message || error}`,
    );
  }
  if (!MeshoptSimplifier?.supported) {
    throw new Error('meshoptimizer MeshoptSimplifier.supported is false; stop without bypass');
  }
  await MeshoptSimplifier.ready;
  // Guard against accidental sloppy/prefix paths in this cook.
  if (typeof MeshoptSimplifier.simplifySloppy !== 'function') {
    throw new Error('Unexpected meshoptimizer API shape');
  }
  return MeshoptSimplifier;
}

/** Load verified baked-v5 mesh streams (geometry oracle). Skeleton/bind left untouched. */
export function loadBakedV5Geometry(repoRoot = REPO_ROOT) {
  const bakedRoot = join(repoRoot, BAKED_V5_DIR);
  const manifest = JSON.parse(readFileSync(join(bakedRoot, 'manifest.json'), 'utf8'));
  if (manifest.version !== 5) {
    throw new Error(`Expected baked-v5 version 5, got ${manifest.version}`);
  }
  const buffers = {};
  for (const key of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) {
    const meta = manifest.mesh.attributes[key];
    const bytes = readFileSync(join(bakedRoot, meta.file));
    if (bytes.byteLength !== meta.bytes) {
      throw new Error(`${key}.bin size ${bytes.byteLength} != manifest ${meta.bytes}`);
    }
    buffers[key] = bytes;
  }
  const indexMeta = manifest.mesh.indices;
  const indicesBytes = readFileSync(join(bakedRoot, indexMeta.file));
  if (indicesBytes.byteLength !== indexMeta.count * 4) {
    throw new Error(`indices.bin size mismatch`);
  }
  buffers.indices = indicesBytes;

  const position = floatView(buffers.position);
  const vertexCount = position.length / 3;
  const indexCount = indexMeta.count;
  const triangleCount = indexCount / 3;
  if (vertexCount !== manifest.mesh.attributes.position.count) {
    throw new Error('position count mismatch vs manifest');
  }
  if (triangleCount !== 94800 || vertexCount !== 65691) {
    throw new Error(`Unexpected baked-v5 counts v=${vertexCount} t=${triangleCount}`);
  }
  return {
    bakedRoot,
    manifest,
    buffers,
    position,
    normal: floatView(buffers.normal),
    uv: floatView(buffers.uv),
    skinIndex: floatView(buffers.skinIndex),
    skinWeight: floatView(buffers.skinWeight),
    indices: u32View(buffers.indices),
    vertexCount,
    triangleCount,
    boneCount: manifest.skeleton.length,
    bindMatrix: Float32Array.from(manifest.mesh.bindMatrix),
    bindMatrixInverse: Float32Array.from(manifest.mesh.bindMatrixInverse),
  };
}

function packAppearanceAttributes(source) {
  const { vertexCount, normal, uv, skinWeight } = source;
  const attrs = new Float32Array(vertexCount * ATTR_LAYOUT.stride);
  for (let i = 0; i < vertexCount; i++) {
    const a = i * ATTR_LAYOUT.stride;
    attrs[a] = normal[i * 3];
    attrs[a + 1] = normal[i * 3 + 1];
    attrs[a + 2] = normal[i * 3 + 2];
    attrs[a + 3] = uv[i * 2];
    attrs[a + 4] = uv[i * 2 + 1];
    attrs[a + 5] = skinWeight[i * 4];
    attrs[a + 6] = skinWeight[i * 4 + 1];
    attrs[a + 7] = skinWeight[i * 4 + 2];
    attrs[a + 8] = skinWeight[i * 4 + 3];
  }
  return attrs;
}

function remapFloatStream(src, components, remap, unique) {
  const out = new Float32Array(unique * components);
  for (let srcIndex = 0; srcIndex < remap.length; srcIndex++) {
    const dst = remap[srcIndex];
    if (dst === 0xffffffff) continue;
    const s = srcIndex * components;
    const d = dst * components;
    for (let c = 0; c < components; c++) out[d + c] = src[s + c];
  }
  return out;
}

/**
 * Categorical bone-ID remap: copy exact skinIndex floats from source vertices.
 * Never average bone IDs as continuous numbers.
 */
function remapSkinIndexCategorical(skinIndex, remap, unique) {
  return remapFloatStream(skinIndex, 4, remap, unique);
}

function computeBounds(positions, vertexCount) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const x = positions[o], y = positions[o + 1], z = positions[o + 2];
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function identityBoneMatrices(boneCount) {
  const out = new Float32Array(boneCount * 16);
  for (let i = 0; i < boneCount; i++) {
    const b = i * 16;
    out[b] = 1; out[b + 5] = 1; out[b + 10] = 1; out[b + 15] = 1;
  }
  return out;
}

function geometryForSkin(position, normal, uv, skinIndex, skinWeight, vertexCount) {
  const makeAttr = (array, itemSize) => ({
    array,
    itemSize,
    count: vertexCount,
    getComponent(index, component) {
      return array[index * itemSize + component];
    },
  });
  return {
    attributes: {
      position: makeAttr(position, 3),
      normal: makeAttr(normal, 3),
      uv: makeAttr(uv, 2),
      skinIndex: makeAttr(skinIndex, 4),
      skinWeight: makeAttr(skinWeight, 4),
    },
  };
}

function validateLodCandidate(source, lod) {
  const issues = [];
  const { indices, vertexCount, streams, sourceRemap, requestedTriangles, achievedTriangles, appearanceError } = lod;

  if (indices.length % 3 !== 0) issues.push('indices-not-triangles');
  if (achievedTriangles !== indices.length / 3) issues.push('triangle-count-mismatch');
  if (!(achievedTriangles > 0 && achievedTriangles < source.triangleCount)) {
    issues.push('achieved-not-reduced');
  }
  if (achievedTriangles > requestedTriangles) issues.push('exceeds-requested-target');

  let maxIndex = -1;
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
      issues.push(`index-oob@${i}`);
      break;
    }
    if (idx > maxIndex) maxIndex = idx;
  }
  if (maxIndex !== vertexCount - 1) issues.push('compact-index-gap');

  // Remapped streams must equal source vertex attributes bit-exactly (categorical IDs).
  for (let srcIndex = 0; srcIndex < sourceRemap.length; srcIndex++) {
    const dst = sourceRemap[srcIndex];
    if (dst === 0xffffffff) continue;
    for (let c = 0; c < 3; c++) {
      if (streams.position[dst * 3 + c] !== source.position[srcIndex * 3 + c]) {
        issues.push('position-remap-mismatch');
        break;
      }
    }
    for (let c = 0; c < 2; c++) {
      if (streams.uv[dst * 2 + c] !== source.uv[srcIndex * 2 + c]) {
        issues.push('uv-seam-remap-mismatch');
        break;
      }
    }
    for (let c = 0; c < 4; c++) {
      if (streams.skinIndex[dst * 4 + c] !== source.skinIndex[srcIndex * 4 + c]) {
        issues.push('skinIndex-categorical-mismatch');
        break;
      }
      if (streams.skinWeight[dst * 4 + c] !== source.skinWeight[srcIndex * 4 + c]) {
        issues.push('skinWeight-remap-mismatch');
        break;
      }
    }
    if (issues.length) break;
  }

  // UV seam probe: distinct UV at nearly-identical source positions must stay distinct if both kept.
  let seamPairsChecked = 0;
  let seamPairsPreserved = 0;
  const cell = new Map();
  const quant = (x) => Math.round(x * 1e5);
  for (let i = 0; i < source.vertexCount; i++) {
    if (sourceRemap[i] === 0xffffffff) continue;
    const key = `${quant(source.position[i * 3])}|${quant(source.position[i * 3 + 1])}|${quant(source.position[i * 3 + 2])}`;
    let list = cell.get(key);
    if (!list) {
      list = [];
      cell.set(key, list);
    }
    list.push(i);
  }
  for (const list of cell.values()) {
    if (list.length < 2) continue;
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const ia = list[a];
        const ib = list[b];
        const uvDiff = Math.hypot(
          source.uv[ia * 2] - source.uv[ib * 2],
          source.uv[ia * 2 + 1] - source.uv[ib * 2 + 1],
        );
        if (uvDiff < 1e-6) continue;
        seamPairsChecked++;
        const da = sourceRemap[ia];
        const db = sourceRemap[ib];
        const lodUvDiff = Math.hypot(
          streams.uv[da * 2] - streams.uv[db * 2],
          streams.uv[da * 2 + 1] - streams.uv[db * 2 + 1],
        );
        if (da !== db && Math.abs(lodUvDiff - uvDiff) <= 1e-12) seamPairsPreserved++;
        else if (da === db) issues.push('uv-seam-collapsed-same-vertex');
      }
    }
    if (issues.includes('uv-seam-collapsed-same-vertex')) break;
  }

  // Posed deformation + bounds via existing skinning oracle (identity bones).
  const skinGeo = geometryForSkin(
    streams.position,
    streams.normal,
    streams.uv,
    streams.skinIndex,
    streams.skinWeight,
    vertexCount,
  );
  const skinData = prepareBindSkinData(skinGeo, source.bindMatrix);
  const outPos = new Float32Array(vertexCount * 3);
  const outNorm = new Float32Array(vertexCount * 3);
  const posedBounds = skinVertices(
    skinData,
    identityBoneMatrices(source.boneCount),
    source.bindMatrixInverse,
    new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    outPos,
    outNorm,
    undefined,
    true,
  );
  if (!posedBounds) issues.push('posed-bounds-failed');

  const srcSkinGeo = geometryForSkin(
    source.position,
    source.normal,
    source.uv,
    source.skinIndex,
    source.skinWeight,
    source.vertexCount,
  );
  const srcSkin = prepareBindSkinData(srcSkinGeo, source.bindMatrix);
  const srcPos = new Float32Array(source.vertexCount * 3);
  const srcNorm = new Float32Array(source.vertexCount * 3);
  const srcBounds = skinVertices(
    srcSkin,
    identityBoneMatrices(source.boneCount),
    source.bindMatrixInverse,
    new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    srcPos,
    srcNorm,
    undefined,
    true,
  );
  let boundsEnclosed = false;
  if (posedBounds && srcBounds) {
    const pad = 1e-3;
    boundsEnclosed = posedBounds.min.every((v, i) => v >= srcBounds.min[i] - pad)
      && posedBounds.max.every((v, i) => v <= srcBounds.max[i] + pad);
    if (!boundsEnclosed) issues.push('posed-bounds-outside-source');
  }

  // Bone IDs must remain finite non-negative integers (categorical).
  for (let i = 0; i < streams.skinIndex.length; i++) {
    const id = streams.skinIndex[i];
    if (!Number.isFinite(id) || id < 0 || id !== Math.floor(id) || id >= source.boneCount) {
      issues.push('skinIndex-not-categorical-int');
      break;
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    requestedTriangles,
    achievedTriangles,
    appearanceError,
    vertexCount,
    seamPairsChecked,
    seamPairsPreserved,
    posedBounds,
    sourcePosedBounds: srcBounds,
    boundsEnclosed,
    bindUntouched: true,
    skeletonUntouched: true,
  };
}

export async function simplifyLodLevel(source, level, MeshoptSimplifier) {
  const attrs = packAppearanceAttributes(source);
  // Fresh index copy — simplifier must not mutate the oracle buffer.
  const inputIndices = Uint32Array.from(source.indices);
  const targetIndexCount = level.targetTriangles * 3;
  const [rawIndices, appearanceError] = MeshoptSimplifier.simplifyWithAttributes(
    inputIndices,
    source.position,
    3,
    attrs,
    ATTR_LAYOUT.stride,
    [...ATTR_LAYOUT.weights],
    null,
    targetIndexCount,
    level.targetError,
    [...level.flags],
  );
  const compactIndices = Uint32Array.from(rawIndices);
  const [sourceRemap, unique] = MeshoptSimplifier.compactMesh(compactIndices);
  const streams = {
    position: remapFloatStream(source.position, 3, sourceRemap, unique),
    normal: remapFloatStream(source.normal, 3, sourceRemap, unique),
    uv: remapFloatStream(source.uv, 2, sourceRemap, unique),
    skinIndex: remapSkinIndexCategorical(source.skinIndex, sourceRemap, unique),
    skinWeight: remapFloatStream(source.skinWeight, 4, sourceRemap, unique),
    indices: compactIndices,
  };
  const achievedTriangles = compactIndices.length / 3;
  const lod = {
    name: level.name,
    requestedTriangles: level.targetTriangles,
    targetError: level.targetError,
    flags: [...level.flags],
    achievedTriangles,
    appearanceError,
    vertexCount: unique,
    indices: compactIndices,
    streams,
    sourceRemap,
    method: 'meshoptimizer.simplifyWithAttributes+compactMesh',
    avoided: ['simplifySloppy', 'prefix-triangle-sampling', 'simplifyWithUpdate-bone-average'],
  };
  lod.validation = validateLodCandidate(source, lod);
  lod.bindBounds = computeBounds(streams.position, unique);
  return lod;
}

export async function cookCharacterLods({
  repoRoot = REPO_ROOT,
  emit = false,
  outDir = null,
  levels = LOD_TARGETS,
} = {}) {
  assertMeshoptimizerPin(join(repoRoot, 'package.json'));
  // Resolve/reject emit path before simplify so inside-repo / preexisting fail fast.
  const emitRoot = emit
    ? resolveExternalEmitRoot(outDir, { repoRoot })
    : null;
  const MeshoptSimplifier = await loadSimplifier();
  const source = loadBakedV5Geometry(repoRoot);
  const results = {};
  for (const key of Object.keys(levels)) {
    results[key] = await simplifyLodLevel(source, levels[key], MeshoptSimplifier);
  }

  const legacyQaRoot = resolveQaOutputRoot(repoRoot);
  const packageSidecar = buildCookLodPackage({ source, results });
  const packageValidation = validateLodPackageSidecar(packageSidecar);
  const report = {
    ok: Object.values(results).every((r) => r.validation.ok) && packageValidation.ok,
    mode: 'offline-qa-candidates',
    meshoptimizer: MESHOPTIMIZER_PIN,
    source: {
      dir: BAKED_V5_DIR,
      vertexCount: source.vertexCount,
      triangleCount: source.triangleCount,
      boneCount: source.boneCount,
      positionSha256: sha256Hex(source.buffers.position),
      indicesSha256: sha256Hex(source.buffers.indices),
      streams: packageSidecar.source.streams,
    },
    levels: Object.fromEntries(Object.entries(results).map(([k, r]) => [k, {
      requestedTriangles: r.requestedTriangles,
      achievedTriangles: r.achievedTriangles,
      vertexCount: r.vertexCount,
      appearanceError: r.appearanceError,
      validation: r.validation,
      method: r.method,
      avoided: r.avoided,
      streams: packageSidecar.levels[k]?.streams ?? null,
    }])),
    package: packageSidecar,
    packageValidation,
    selection: SELECTION_THRESHOLDS,
    outRoot: emitRoot,
    qaRoot: emitRoot,
    legacyQaRoot,
    claim: 'offline-attribute-safe-lod-candidates-only',
    notClaimed: [
      'production-asset-replacement',
      'runtime-lod-wiring',
      'browser-gpu-deploy',
      'crowd-fps-acceptance',
      'shared-gpu-layout-change',
      'renderer-activation',
      'tracked-asset-writes',
      'inside-worktree-emit',
    ],
  };

  if (emit) {
    if (!report.ok) {
      throw new Error(`LOD validation failed; refusing emit. ${JSON.stringify(report.levels)}`);
    }
    // Re-check immediately before write (TOCTOU guard for preexisting target).
    if (existsSync(emitRoot)) {
      throw new Error(`emit --out refuses preexisting target: ${emitRoot}`);
    }
    mkdirSync(emitRoot, { recursive: false });
    for (const [key, lod] of Object.entries(results)) {
      const dir = join(emitRoot, key);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'position.bin'), Buffer.from(lod.streams.position.buffer, lod.streams.position.byteOffset, lod.streams.position.byteLength));
      writeFileSync(join(dir, 'normal.bin'), Buffer.from(lod.streams.normal.buffer, lod.streams.normal.byteOffset, lod.streams.normal.byteLength));
      writeFileSync(join(dir, 'uv.bin'), Buffer.from(lod.streams.uv.buffer, lod.streams.uv.byteOffset, lod.streams.uv.byteLength));
      writeFileSync(join(dir, 'skinIndex.bin'), Buffer.from(lod.streams.skinIndex.buffer, lod.streams.skinIndex.byteOffset, lod.streams.skinIndex.byteLength));
      writeFileSync(join(dir, 'skinWeight.bin'), Buffer.from(lod.streams.skinWeight.buffer, lod.streams.skinWeight.byteOffset, lod.streams.skinWeight.byteLength));
      writeFileSync(join(dir, 'indices.bin'), Buffer.from(lod.streams.indices.buffer, lod.streams.indices.byteOffset, lod.streams.indices.byteLength));
      writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify({
        name: lod.name,
        requestedTriangles: lod.requestedTriangles,
        achievedTriangles: lod.achievedTriangles,
        vertexCount: lod.vertexCount,
        appearanceError: lod.appearanceError,
        files: STREAM_FILES.map((f) => `${f}.bin`),
        note: 'QA candidate only; skeleton/bind untouched and not copied from production.',
      }, null, 2)}\n`);
    }
    writeFileSync(join(emitRoot, LOD_SIDECAR_FILENAME), `${JSON.stringify(packageSidecar, null, 2)}\n`);
    writeFileSync(join(emitRoot, 'validation.json'), `${JSON.stringify(report, null, 2)}\n`);
    report.emitted = true;
  }

  return {
    report,
    results,
    source,
    qaRoot: emitRoot,
    outRoot: emitRoot,
    legacyQaRoot,
    packageSidecar,
  };
}

export function formatCookReport(report) {
  return JSON.stringify(report, null, 2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let parsed;
  try {
    parsed = parseCookCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message || error);
    console.error('Usage: node tools/character-lod-cook.mjs [--emit --out <external-dir>]');
    console.error('Read-only default; emit writes only to a new external --out (never inside worktree).');
    process.exitCode = 1;
    parsed = null;
  }
  if (parsed) {
    cookCharacterLods({ emit: parsed.emit, outDir: parsed.outDir })
      .then(({ report }) => {
        console.log(formatCookReport(report));
        if (!report.ok) process.exitCode = 1;
      })
      .catch((error) => {
        console.error(error.message || error);
        process.exitCode = 1;
      });
  }
}
