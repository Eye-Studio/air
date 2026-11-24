/**
 * Shared packaging input contract for the optional cooked astronaut LOD
 * resource under `assets/character/lod-package/` in web/native artifact trees.
 *
 * Reuses lod-policy + lod-package-loader v1 validators (no offline cook import).
 * Missing package is explicitly optional; a supplied tree that fails
 * leaf/name/byte/hash checks fails closed. Staging is behind an explicit
 * file-only package path (no source-tree discovery). No default activation,
 * no CI/CD changes, no binary commits from this module.
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  LOD_SIDECAR_FILENAME,
  OPTIONAL_LOD_LEVELS,
  STREAM_KEYS,
  validateLodPackageSidecar,
} from '../engine/character/lod-policy.mjs';
import { decodeLodPackageSidecar } from '../engine/character/lod-package-loader.mjs';

/** Artifact-relative directory for optional LOD package staging. */
export const CHARACTER_LOD_ARTIFACT_REL = 'assets/character/lod-package';

/** Exact leaf names relative to the package root (sidecar + stream bins only). */
export const CHARACTER_LOD_RUNTIME_LEAVES = Object.freeze([
  LOD_SIDECAR_FILENAME,
  ...OPTIONAL_LOD_LEVELS.flatMap((level) => STREAM_KEYS.map((key) => `${level}/${key}.bin`)),
]);

export function characterLodRuntimeInventoryIds(
  artifactRel = CHARACTER_LOD_ARTIFACT_REL,
) {
  return Object.freeze(
    CHARACTER_LOD_RUNTIME_LEAVES.map((leaf) => `${artifactRel.replace(/\\/g, '/')}/${leaf}`),
  );
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function isRegularFile(abs) {
  try {
    const st = lstatSync(abs);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function packageRootExists(absPackageRoot) {
  try {
    const st = lstatSync(absPackageRoot);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Hash exact runtime leaves under a package directory.
 * Fails closed on missing/non-regular leaf or size drift while reading.
 */
export function hashCharacterLodRuntimeLeaves(packageRoot) {
  const absRoot = resolve(packageRoot);
  const files = [];
  const issues = [];
  for (const leaf of CHARACTER_LOD_RUNTIME_LEAVES) {
    const abs = join(absRoot, leaf);
    if (!isRegularFile(abs)) {
      issues.push(`missing-or-irregular:${leaf}`);
      continue;
    }
    const st = lstatSync(abs);
    const bytes = readFileSync(abs);
    if (bytes.length !== st.size) {
      issues.push(`size-drift:${leaf}`);
      continue;
    }
    files.push(Object.freeze({
      path: leaf.replace(/\\/g, '/'),
      bytes: bytes.length,
      sha256: sha256Hex(bytes),
    }));
  }
  return {
    ok: issues.length === 0 && files.length === CHARACTER_LOD_RUNTIME_LEAVES.length,
    issues,
    files: Object.freeze(files),
  };
}

function hashLevelStreamsFromDisk(absRoot, levelId) {
  const streams = {};
  for (const key of STREAM_KEYS) {
    const leaf = `${levelId}/${key}.bin`;
    const abs = join(absRoot, leaf);
    if (!isRegularFile(abs)) {
      throw new Error(`missing-or-irregular:${leaf}`);
    }
    const bytes = readFileSync(abs);
    streams[key] = Object.freeze({ bytes: bytes.length, sha256: sha256Hex(bytes) });
  }
  return Object.freeze(streams);
}

/**
 * Validate a cooked package directory with policy + package-loader contracts.
 * Does not treat cook-only extras (validation.json, per-level manifest.json) as
 * required runtime leaves. Does not import offline cook tooling.
 */
export function validateCharacterLodPackageSource(packageRoot) {
  const absRoot = resolve(packageRoot);
  if (!packageRootExists(absRoot)) {
    return {
      ok: false,
      present: false,
      issues: [`package-root-missing:${absRoot}`],
      inventory: null,
      sidecar: null,
      validation: null,
    };
  }

  const leafHash = hashCharacterLodRuntimeLeaves(absRoot);
  const sidecarPath = join(absRoot, LOD_SIDECAR_FILENAME);
  let sidecar = null;
  const issues = [...leafHash.issues];
  if (!isRegularFile(sidecarPath)) {
    issues.push('sidecar-missing');
  } else {
    const decoded = decodeLodPackageSidecar(readFileSync(sidecarPath));
    if (!decoded.ok) {
      issues.push(...(decoded.issues?.length ? decoded.issues : ['sidecar-invalid']));
    } else {
      sidecar = decoded.sidecar;
    }
  }

  if (issues.length || !sidecar) {
    return {
      ok: false,
      present: true,
      issues: [...new Set(issues.length ? issues : ['sidecar-missing'])],
      inventory: null,
      sidecar,
      validation: null,
      leafHash,
    };
  }

  let validation = null;
  try {
    for (const levelId of OPTIONAL_LOD_LEVELS) {
      if (!sidecar.levels?.[levelId]?.streams) {
        issues.push(`missing-level:${levelId}`);
      }
    }
    const expectStreams = {
      medium: hashLevelStreamsFromDisk(absRoot, 'medium'),
      distant: hashLevelStreamsFromDisk(absRoot, 'distant'),
    };
    validation = validateLodPackageSidecar(sidecar, { expectStreams });
    if (!validation.ok) {
      issues.push(...(validation.issues || ['sidecar-asset-mismatch']));
    }
    // Exact leaf digests must match sidecar stream maps (package-loader contract).
    for (const levelId of OPTIONAL_LOD_LEVELS) {
      const expected = sidecar.levels?.[levelId]?.streams;
      const actual = expectStreams[levelId];
      if (!expected || !actual) continue;
      for (const key of STREAM_KEYS) {
        if (expected[key]?.sha256 !== actual[key].sha256
          || expected[key]?.bytes !== actual[key].bytes) {
          issues.push(`${levelId}-${key}-hash-mismatch`);
        }
      }
    }
  } catch (error) {
    issues.push(`v1-validator:${error?.message || error}`);
  }

  const uniqueIssues = [...new Set(issues)];
  if (uniqueIssues.length) {
    return {
      ok: false,
      present: true,
      issues: uniqueIssues,
      inventory: null,
      sidecar,
      validation,
      leafHash,
    };
  }

  const inventory = Object.freeze(leafHash.files.map((entry) => Object.freeze({
    path: `${CHARACTER_LOD_ARTIFACT_REL}/${entry.path}`,
    leaf: entry.path,
    bytes: entry.bytes,
    sha256: entry.sha256,
  })));

  return {
    ok: true,
    present: true,
    optional: true,
    activated: false,
    issues: [],
    inventory,
    sidecar,
    validation,
    leafHash,
    schema: sidecar?.schema ?? null,
    version: sidecar?.version ?? null,
  };
}

/**
 * Inspect optional LOD package under an artifact/tree root at
 * `assets/character/lod-package/`.
 *
 * Missing → ok, present:false (explicitly optional).
 * Present but corrupt/incomplete → ok:false (fail closed).
 * Present and valid → common inventory of exact artifact-relative paths.
 */
export function inspectOptionalCharacterLodRuntimeAssets({
  artifactRoot,
} = {}) {
  if (artifactRoot == null || typeof artifactRoot !== 'string' || !artifactRoot.trim()) {
    return {
      ok: false,
      present: false,
      optional: true,
      activated: false,
      issues: ['artifact-root-required'],
      inventory: null,
    };
  }
  const absArtifact = resolve(artifactRoot.trim());
  const absPackage = join(absArtifact, CHARACTER_LOD_ARTIFACT_REL);

  if (!packageRootExists(absPackage) && !existsSync(absPackage)) {
    return {
      ok: true,
      present: false,
      optional: true,
      activated: false,
      issues: [],
      inventory: Object.freeze([]),
      packageRel: CHARACTER_LOD_ARTIFACT_REL,
      packageAbs: absPackage,
      inventoryIds: characterLodRuntimeInventoryIds(),
    };
  }

  if (!packageRootExists(absPackage)) {
    return {
      ok: false,
      present: true,
      optional: true,
      activated: false,
      issues: [`package-root-not-directory:${CHARACTER_LOD_ARTIFACT_REL}`],
      inventory: null,
      packageRel: CHARACTER_LOD_ARTIFACT_REL,
      packageAbs: absPackage,
    };
  }

  const validated = validateCharacterLodPackageSource(absPackage);
  return {
    ...validated,
    optional: true,
    activated: false,
    packageRel: CHARACTER_LOD_ARTIFACT_REL,
    packageAbs: absPackage,
    inventoryIds: characterLodRuntimeInventoryIds(),
  };
}

/**
 * Explicit file-only package input. Unset/blank → omitted (defaults unchanged).
 * Does not discover repo `assets/character/lod-package/` or cook-only trees.
 */
export function resolveExplicitCharacterLodPackageInput(input) {
  if (input == null) return null;
  if (typeof input !== 'string') {
    throw new Error('character LOD package input must be a filesystem path string');
  }
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    throw new Error('character LOD package input must be a local filesystem path');
  }
  return resolve(trimmed);
}

function omittedStageResult() {
  return {
    ok: true,
    present: false,
    optional: true,
    activated: false,
    staged: false,
    issues: [],
    inventory: Object.freeze([]),
    inventoryIds: characterLodRuntimeInventoryIds(),
    packageRel: CHARACTER_LOD_ARTIFACT_REL,
  };
}

/**
 * Stage exact runtime leaves into `artifactRoot/assets/character/lod-package/`.
 * Unset packageSource → no-op success. Corrupt/incomplete → fail before write.
 * Cook-only extras are never copied. Does not activate runtime LOD.
 */
export async function stageOptionalCharacterLodRuntimeAssets({
  packageSource = null,
  artifactRoot,
} = {}) {
  const resolvedSource = resolveExplicitCharacterLodPackageInput(packageSource);
  if (!resolvedSource) return omittedStageResult();

  if (artifactRoot == null || typeof artifactRoot !== 'string' || !artifactRoot.trim()) {
    return {
      ok: false,
      present: true,
      optional: true,
      activated: false,
      staged: false,
      issues: ['artifact-root-required'],
      inventory: null,
      packageRel: CHARACTER_LOD_ARTIFACT_REL,
    };
  }

  const validated = validateCharacterLodPackageSource(resolvedSource);
  if (!validated.ok) {
    return {
      ...validated,
      optional: true,
      activated: false,
      staged: false,
      packageRel: CHARACTER_LOD_ARTIFACT_REL,
      packageSourceAbs: resolvedSource,
      inventoryIds: characterLodRuntimeInventoryIds(),
    };
  }

  const absArtifact = resolve(artifactRoot.trim());
  const absDestPackage = join(absArtifact, CHARACTER_LOD_ARTIFACT_REL);
  for (const entry of validated.inventory) {
    const leaf = entry.leaf;
    const from = join(resolvedSource, leaf);
    const to = join(absDestPackage, leaf);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
    const copied = await readFile(to);
    if (copied.length !== entry.bytes || sha256Hex(copied) !== entry.sha256) {
      return {
        ok: false,
        present: true,
        optional: true,
        activated: false,
        staged: false,
        issues: [`copy-hash-mismatch:${leaf}`],
        inventory: null,
        packageRel: CHARACTER_LOD_ARTIFACT_REL,
        packageSourceAbs: resolvedSource,
        packageAbs: absDestPackage,
      };
    }
  }

  const inspected = inspectOptionalCharacterLodRuntimeAssets({
    artifactRoot: absArtifact,
  });
  if (!inspected.ok || !inspected.present) {
    return {
      ok: false,
      present: true,
      optional: true,
      activated: false,
      staged: false,
      issues: inspected.issues?.length
        ? inspected.issues
        : ['staged-package-inspect-failed'],
      inventory: null,
      packageRel: CHARACTER_LOD_ARTIFACT_REL,
      packageSourceAbs: resolvedSource,
      packageAbs: absDestPackage,
    };
  }

  for (let i = 0; i < validated.inventory.length; i += 1) {
    const expected = validated.inventory[i];
    const actual = inspected.inventory[i];
    if (!actual
      || actual.path !== expected.path
      || actual.bytes !== expected.bytes
      || actual.sha256 !== expected.sha256) {
      return {
        ok: false,
        present: true,
        optional: true,
        activated: false,
        staged: false,
        issues: [`inventory-drift:${expected?.path || i}`],
        inventory: null,
        packageRel: CHARACTER_LOD_ARTIFACT_REL,
        packageSourceAbs: resolvedSource,
        packageAbs: absDestPackage,
      };
    }
  }

  return {
    ok: true,
    present: true,
    optional: true,
    activated: false,
    staged: true,
    issues: [],
    inventory: inspected.inventory,
    inventoryIds: characterLodRuntimeInventoryIds(),
    sidecar: inspected.sidecar,
    schema: inspected.schema,
    version: inspected.version,
    packageRel: CHARACTER_LOD_ARTIFACT_REL,
    packageAbs: absDestPackage,
    packageSourceAbs: resolvedSource,
  };
}

/** Packaging owners: optional staging is explicit-path / post-build only. */
export const CHARACTER_LOD_RUNTIME_BUILD_OWNERS = Object.freeze({
  cookEmit: 'tools/character-lod-cook.mjs (--emit --out external only; not in web stage import closure)',
  contract: 'tools/character-lod-runtime-assets.mjs',
  webArtifactStaging: 'tools/stage-character-lod-web.mjs --artifact <dist> --package <dir> (post-build; not tools/build.mjs)',
  nativeArtifactStaging: 'tools/native-runtime-assets-package.mjs characterLodPackageDir option (when wired)',
  browserAdmission: 'engine/character/lod-render-state.mjs ordinary packaged marker + fixed /assets/character/lod-package/',
  nativeAdmission: 'native_character_lod ordinary inventory path; diagnostic AIR_CHARACTER_RASTER_LOD + AIR_CHARACTER_LOD_PACKAGE_DIR',
});
