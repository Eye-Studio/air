import { lstat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyNativeDemoPackage } from './verify-native-demo-package.mjs';

const MANIFEST_NAME = 'package-manifest.json';
const APP_VDF = 'app_build_demo.vdf';
const DEPOT_VDF = 'depot_build_windows.vdf';
const BUILD_OUTPUT_NAME = 'steam-build-output';
const STEAMPIPE_DOCS = 'https://partner.steamgames.com/doc/sdk/uploading';
const MAX_UINT32 = 0xffffffff;

/** Escape a VDF quoted string; reject control characters that break Valve text. */
export function escapeVdfString(value) {
  if (typeof value !== 'string') throw Error('VDF string required');
  if (/[\0\r\n]/.test(value)) throw Error('VDF string rejects control characters');
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Require a positive uint32 Steam AppID/DepotID as number or digit string. */
export function assertSteamNumericId(value, label = 'Steam id') {
  let numeric;
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value)) {
    numeric = Number(value);
  } else {
    throw Error(`${label} must be a numeric private Steam id`);
  }
  if (!Number.isSafeInteger(numeric) || numeric < 1 || numeric > MAX_UINT32) {
    throw Error(`${label} must be a numeric private Steam id`);
  }
  return String(numeric);
}

function isInsideOrEqual(root, candidate) {
  const a = path.resolve(root);
  const b = path.resolve(candidate);
  if (process.platform === 'win32') {
    const al = a.replaceAll('/', '\\').toLowerCase();
    const bl = b.replaceAll('/', '\\').toLowerCase();
    return bl === al || bl.startsWith(al.endsWith('\\') ? al : `${al}\\`);
  }
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : `${a}${path.sep}`);
}

/** Absolute nonsymlink path that must stay outside the verified content root. */
export async function assertNewOutputOutsideContent(contentRoot, outputDirectory, label = 'Output') {
  if (typeof outputDirectory !== 'string' || !outputDirectory) {
    throw Error(`${label} directory required`);
  }
  const target = path.resolve(outputDirectory);
  if (!path.isAbsolute(target)) throw Error(`${label} must be absolute after resolve`);
  if (isInsideOrEqual(contentRoot, target)) {
    throw Error(`${label} must be outside content root`);
  }
  try {
    await lstat(target);
    throw Error(`${label} must be a new directory`);
  } catch (error) {
    if (error && error.message === `${label} must be a new directory`) throw error;
    if (error?.code !== 'ENOENT') throw error;
  }
  return target;
}

function assertMappingPath(relative) {
  if (typeof relative !== 'string' || /[\\"\0\r\n]/.test(relative)
    || relative.split('/').some(part => !part || part === '.' || part === '..')) {
    throw Error(`Invalid depot mapping path: ${relative}`);
  }
  return relative;
}

/** Explicit one-file depot mappings; rejects path injection and Local/Depot overlaps. */
export function collectDepotMappings(entries, { includePackageManifest = false } = {}) {
  if (!Array.isArray(entries)) throw Error('Verified entries required');
  if (includePackageManifest !== false && includePackageManifest !== true) {
    throw Error('includePackageManifest must be boolean');
  }
  const mappings = [];
  const seenLocal = new Set();
  const seenDepot = new Set();
  const remember = (relative, kind, bytes, digest) => {
    const pathId = assertMappingPath(relative);
    const key = process.platform === 'win32' ? pathId.toLowerCase() : pathId;
    if (seenLocal.has(key) || seenDepot.has(key)) {
      throw Error(`Overlapping depot mapping: ${pathId}`);
    }
    seenLocal.add(key);
    seenDepot.add(key);
    mappings.push({ path: pathId, kind, bytes, sha256: digest });
  };
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') throw Error('Malformed verified entry');
    if (entry.path === MANIFEST_NAME) {
      throw Error('Verified payload must not reserve package-manifest.json');
    }
    remember(entry.path, entry.kind, entry.bytes ?? null, entry.sha256 ?? null);
  }
  if (includePackageManifest) remember(MANIFEST_NAME, 'internal-manifest', null, null);
  return mappings;
}

/**
 * SteamPipe FileMapping DepotPath is a destination DIRECTORY, not a file.
 * Root files map to "."; nested files map to their parent with a trailing
 * separator so the depot keeps the same relative path (no base-name doubling).
 * @see https://partner.steamgames.com/doc/sdk/uploading#advanced
 */
export function depotDestinationDirectory(relative) {
  const pathId = assertMappingPath(relative);
  const slash = pathId.lastIndexOf('/');
  return slash === -1 ? '.' : pathId.slice(0, slash + 1);
}

/** Resulting depot-relative file path after LocalPath + DepotPath directory. */
export function resultingDepotRelativePath(localPath, depotDirectory) {
  const local = assertMappingPath(localPath);
  const base = local.includes('/') ? local.slice(local.lastIndexOf('/') + 1) : local;
  if (depotDirectory === '.') return base;
  if (typeof depotDirectory !== 'string' || !depotDirectory.endsWith('/')) {
    throw Error(`DepotPath must be "." or a trailing-separator directory: ${depotDirectory}`);
  }
  const parent = depotDirectory.slice(0, -1);
  assertMappingPath(parent);
  const combined = `${parent}/${base}`;
  if (combined !== local) {
    throw Error(`Depot mapping would not preserve relative path: ${local} -> ${combined}`);
  }
  if (combined.endsWith(`/${base}/${base}`) || combined === `${base}/${base}`) {
    throw Error(`Depot mapping would double base filename: ${combined}`);
  }
  return combined;
}

function renderFileMapping(relative) {
  const local = escapeVdfString(relative);
  const depotDirectory = depotDestinationDirectory(relative);
  resultingDepotRelativePath(relative, depotDirectory);
  const depot = escapeVdfString(depotDirectory);
  return [
    '    "FileMapping"',
    '    {',
    `        "LocalPath" "${local}"`,
    `        "DepotPath" "${depot}"`,
    '    }',
  ].join('\n');
}

function renderDepotVdf(depotId, mappings) {
  const body = mappings.map(entry => renderFileMapping(entry.path)).join('\n');
  return [
    '"DepotBuildConfig"',
    '{',
    `    "DepotID" "${escapeVdfString(depotId)}"`,
    body,
    '}',
    '',
  ].join('\n');
}

function renderAppVdf({ appId, desc, buildOutput, contentRoot, depotId }) {
  return [
    '"AppBuild"',
    '{',
    `    "AppID" "${escapeVdfString(appId)}"`,
    `    "Desc" "${escapeVdfString(desc)}"`,
    `    "BuildOutput" "${escapeVdfString(buildOutput)}"`,
    `    "ContentRoot" "${escapeVdfString(contentRoot)}"`,
    '    "Preview" "1"',
    '    "Depots"',
    '    {',
    `        "${escapeVdfString(depotId)}" "${escapeVdfString(DEPOT_VDF)}"`,
    '    }',
    '}',
    '',
  ].join('\n');
}

/**
 * Offline Preview=1 SteamPipe VDF plan from a verifyNativeDemoPackage inventory.
 * Writes only new VDF files outside content; never invokes SteamCMD, uploads,
 * SetLive/Local, or credentials.
 */
export async function stageSteamDemoPreview({
  packageDirectory,
  outputDirectory,
  appId,
  depotId,
  desc,
  includePackageManifest = false,
} = {}) {
  if (includePackageManifest !== false && includePackageManifest !== true) {
    throw Error('includePackageManifest must be boolean');
  }
  const verified = await verifyNativeDemoPackage(packageDirectory);
  const contentRoot = verified.directory;
  const numericAppId = assertSteamNumericId(appId, 'AppID');
  const numericDepotId = assertSteamNumericId(depotId, 'DepotID');
  const outputRoot = await assertNewOutputOutsideContent(contentRoot, outputDirectory, 'Preview output');
  const buildOutput = path.join(outputRoot, BUILD_OUTPUT_NAME);
  if (isInsideOrEqual(contentRoot, buildOutput)) {
    throw Error('BuildOutput must be outside content root');
  }

  const description = typeof desc === 'string' && desc
    ? desc
    : `GROUND demo preview plan - ${verified.stagingRevision}`;
  escapeVdfString(description);

  const mappings = collectDepotMappings(verified.entries, { includePackageManifest });

  // Create the new plan directory only after validation; never touch content.
  await mkdir(outputRoot);
  await mkdir(buildOutput);
  const depotBuildPath = path.join(outputRoot, DEPOT_VDF);
  const appBuildPath = path.join(outputRoot, APP_VDF);
  await writeFile(depotBuildPath, renderDepotVdf(numericDepotId, mappings));
  await writeFile(appBuildPath, renderAppVdf({
    appId: numericAppId,
    desc: description,
    buildOutput,
    contentRoot,
    depotId: numericDepotId,
  }));

  return {
    packageDirectory: contentRoot,
    outputDirectory: outputRoot,
    contentRoot,
    buildOutput,
    appId: numericAppId,
    depotId: numericDepotId,
    preview: 1,
    includePackageManifest,
    omittedInternalManifest: !includePackageManifest,
    mappings: mappings.map(({ path: id, kind }) => {
      const depotPath = depotDestinationDirectory(id);
      resultingDepotRelativePath(id, depotPath);
      return { localPath: id, depotPath, kind };
    }),
    appBuildPath,
    depotBuildPath,
    steampipeDocs: STEAMPIPE_DOCS,
    scope: 'Offline Preview=1 VDF plan only; Valve SteamPipe preview emits logs/file manifest; not SteamCMD parse, upload, SetLive, Local, credentials, install or store acceptance',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 6) {
    console.error('Usage: node tools/stage-steam-demo-preview.mjs <package-directory> <new-output-directory> <appId> <depotId>');
    process.exitCode = 1;
  } else {
    stageSteamDemoPreview({
      packageDirectory: process.argv[2],
      outputDirectory: process.argv[3],
      appId: process.argv[4],
      depotId: process.argv[5],
    })
      .then(result => console.log(JSON.stringify({
        preview: result.preview,
        appId: result.appId,
        depotId: result.depotId,
        mappings: result.mappings.length,
        omittedInternalManifest: result.omittedInternalManifest,
        scope: result.scope,
        steampipeDocs: result.steampipeDocs,
      }, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
