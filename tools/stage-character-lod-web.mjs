/**
 * Explicit post-build staging for an already-built web QA artifact.
 *
 * Not a production build input: does not modify tools/build.mjs or CI.
 * Validates the supplied cooked package before any artifact mutation.
 * On success: stages exactly 13 runtime leaves, preserves build-info
 * revision/provenance fields, publishes the default-off marker into
 * build-info.json, and injects window.__AIR_CHARACTER_LOD_PACKAGE__ into
 * /ground/ only. Absent package input → no change.
 */
import { readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createBuildInfo,
  createCharacterLodPackageBuildMarker,
  injectCharacterLodPackageConfig,
} from './build-info.mjs';
import {
  CHARACTER_LOD_ARTIFACT_REL,
  CHARACTER_LOD_RUNTIME_LEAVES,
  resolveExplicitCharacterLodPackageInput,
  stageOptionalCharacterLodRuntimeAssets,
  validateCharacterLodPackageSource,
} from './character-lod-runtime-assets.mjs';

function parseArgs(argv) {
  const out = { artifact: null, package: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--artifact') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('--artifact requires a filesystem path');
      }
      out.artifact = value;
      continue;
    }
    if (arg === '--package') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('--package requires a filesystem path');
      }
      out.package = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

function rebuildBuildInfoWithMarker(previous, marker) {
  if (!previous || typeof previous !== 'object' || previous.schemaVersion !== 1) {
    throw new Error('Existing build-info.json schemaVersion 1 required');
  }
  const bundles = previous.bundles;
  if (!bundles || typeof bundles !== 'object') {
    throw new Error('Existing build-info.json bundles required');
  }
  return createBuildInfo({
    revision: previous.revision,
    dirty: previous.dirty,
    builtAt: previous.builtAt,
    app: bundles.app,
    character: bundles.character,
    css: bundles.css,
    prelude: bundles.prelude,
    landing: previous.landing,
    uiAssets: previous.uiAssets,
    workers: previous.workers,
    characterLodPackage: marker,
  });
}

/**
 * Stage a cooked LOD package into an already-built web artifact.
 * packageSource unset/blank → { ok:true, staged:false, changed:false }.
 * Corrupt source → fail closed before any artifact write.
 */
export async function stageCharacterLodWebArtifact({
  artifactRoot,
  packageSource = null,
} = {}) {
  const resolvedPackage = resolveExplicitCharacterLodPackageInput(packageSource);
  if (!resolvedPackage) {
    return {
      ok: true,
      staged: false,
      changed: false,
      present: false,
      optional: true,
      activated: false,
      issues: [],
      inventory: Object.freeze([]),
      packageRel: CHARACTER_LOD_ARTIFACT_REL,
    };
  }

  if (artifactRoot == null || typeof artifactRoot !== 'string' || !artifactRoot.trim()) {
    throw new Error('--artifact requires a filesystem path to an already-built web dist');
  }
  const absArtifact = resolve(artifactRoot.trim());

  // Fail closed on corrupt/incomplete package before touching the artifact.
  const validated = validateCharacterLodPackageSource(resolvedPackage);
  if (!validated.ok) {
    const detail = (validated.issues || ['invalid']).join('\n');
    throw new Error(`Corrupt optional character LOD package rejected before artifact modify:\n${detail}`);
  }
  if (validated.inventory.length !== CHARACTER_LOD_RUNTIME_LEAVES.length) {
    throw new Error(
      `Expected ${CHARACTER_LOD_RUNTIME_LEAVES.length} verified leaves, got ${validated.inventory.length}`,
    );
  }

  const buildInfoPath = join(absArtifact, 'build-info.json');
  const groundHtmlPath = join(absArtifact, 'ground', 'index.html');
  try {
    await access(buildInfoPath);
    await access(groundHtmlPath);
  } catch {
    throw new Error('Artifact must already contain build-info.json and ground/index.html');
  }

  const previousInfo = JSON.parse(await readFile(buildInfoPath, 'utf8'));
  const previousRevision = previousInfo.revision;
  const previousGroundHtml = await readFile(groundHtmlPath, 'utf8');

  const lodStage = await stageOptionalCharacterLodRuntimeAssets({
    packageSource: resolvedPackage,
    artifactRoot: absArtifact,
  });
  if (!lodStage.ok || !lodStage.staged) {
    const detail = (lodStage.issues || ['stage-failed']).join('\n');
    throw new Error(`Character LOD web staging failed:\n${detail}`);
  }
  if (lodStage.inventory.length !== CHARACTER_LOD_RUNTIME_LEAVES.length) {
    throw new Error(`Staged leaf count must be ${CHARACTER_LOD_RUNTIME_LEAVES.length}`);
  }

  const marker = createCharacterLodPackageBuildMarker();
  const nextInfo = rebuildBuildInfoWithMarker(previousInfo, marker);
  if (nextInfo.revision !== previousRevision) {
    throw new Error('Refusing to alter build-info revision during LOD staging');
  }

  const injected = injectCharacterLodPackageConfig(previousGroundHtml, marker);
  await writeFile(groundHtmlPath, injected);
  await writeFile(buildInfoPath, `${JSON.stringify(nextInfo, null, 2)}\n`);

  return {
    ok: true,
    staged: true,
    changed: true,
    present: true,
    optional: true,
    activated: false,
    issues: [],
    inventory: lodStage.inventory,
    packageRel: CHARACTER_LOD_ARTIFACT_REL,
    packageAbs: lodStage.packageAbs,
    packageSourceAbs: resolvedPackage,
    marker,
    buildInfo: nextInfo,
    revision: nextInfo.revision,
  };
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const result = await stageCharacterLodWebArtifact({
    artifactRoot: args.artifact,
    packageSource: args.package,
  });
  if (!result.changed) {
    console.log('character LOD web stage: absent package input → no artifact change');
    return result;
  }
  console.log(
    `character LOD web stage: staged ${result.inventory.length} leaves → ${result.packageRel}`,
  );
  console.log(`  preserved revision ${result.revision}`);
  console.log(`  published default-off marker (activated=${result.marker.activated})`);
  console.log('  injected window.__AIR_CHARACTER_LOD_PACKAGE__ into /ground/ only');
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
