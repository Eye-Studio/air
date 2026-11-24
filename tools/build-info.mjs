import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const UI_ASSET_LIMITS = Object.freeze({
  'assets/ui/ground/optics-study.png': 8 * 1024 * 1024,
  'assets/ui/ground/ground-background.jpg': 4 * 1024 * 1024,
  'assets/ui/ground/inter.ttf': 2 * 1024 * 1024,
  'assets/ui/ground/oswald.ttf': 2 * 1024 * 1024,
});

/** Fixed same-origin artifact path for ordinary packaged astronaut LOD. */
export const CHARACTER_LOD_PACKAGE_ARTIFACT_REL = 'assets/character/lod-package';

/**
 * Default-off build marker: emitted only after a successful validated
 * post-build stage. `activated:false` keeps ordinary runtime admission
 * explicit via the marker's presence, not a product default claim.
 */
export function createCharacterLodPackageBuildMarker() {
  return Object.freeze({
    present: true,
    optional: true,
    activated: false,
    artifactRel: CHARACTER_LOD_PACKAGE_ARTIFACT_REL,
  });
}

export function validateCharacterLodPackageBuildMarker(marker) {
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) {
    throw new Error('Invalid character LOD package build marker');
  }
  if (marker.present !== true || marker.optional !== true || marker.activated !== false
    || marker.artifactRel !== CHARACTER_LOD_PACKAGE_ARTIFACT_REL
    || Object.keys(marker).length !== 4) {
    throw new Error('Invalid character LOD package build marker');
  }
  return createCharacterLodPackageBuildMarker();
}

/**
 * Inject marker into packaged game HTML only. Landing/menu pages stay unmarked
 * so unpackaged or menu surfaces never gain an extra LOD config request.
 */
export function injectCharacterLodPackageConfig(html, marker) {
  if (marker == null) return html;
  const validated = validateCharacterLodPackageBuildMarker(marker);
  if (typeof html !== 'string' || !html.includes('</head>')) {
    throw new Error('Game HTML with </head> required for LOD package config inject');
  }
  if (html.includes('__AIR_CHARACTER_LOD_PACKAGE__')) return html;
  const script = `  <script>window.__AIR_CHARACTER_LOD_PACKAGE__=${JSON.stringify(validated)};</script>\n`;
  return html.replace('</head>', `${script}</head>`);
}

function validateUIAssets(assets) {
  const paths = Object.keys(UI_ASSET_LIMITS);
  if (!assets || typeof assets !== 'object' || Array.isArray(assets)
    || Object.keys(assets).length !== paths.length
    || Object.keys(assets).some(path => !Object.hasOwn(UI_ASSET_LIMITS, path))) {
    throw new Error('UI assets must contain exactly the required allowlisted paths');
  }
  return Object.fromEntries(paths.map(path => {
    const asset = assets[path];
    if (!asset || typeof asset !== 'object' || Array.isArray(asset)
      || typeof asset.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(asset.sha256)
      || !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || asset.bytes > UI_ASSET_LIMITS[path]) {
      throw new Error(`Invalid UI asset hash/size: ${path}`);
    }
    return [path, { sha256: asset.sha256, bytes: asset.bytes }];
  }));
}

// Read the copied package, not source-tree metadata or assumed asset identities.
export async function readUIAssetManifest(packageRoot) {
  const assets = {};
  for (const [path, limit] of Object.entries(UI_ASSET_LIMITS)) {
    const file = join(packageRoot, path);
    const info = await stat(file);
    if (!info.isFile() || info.size <= 0 || info.size > limit) throw new Error(`Invalid packaged UI asset size/type: ${path}`);
    const bytes = await readFile(file);
    assets[path] = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  }
  return validateUIAssets(assets);
}

export function createBuildInfo({
  revision, dirty, builtAt, app, character, css, prelude, landing, uiAssets, workers,
  characterLodPackage,
} = {}) {
  if (!/^[0-9a-f]{40}$/i.test(revision)) throw new Error('Build revision must be a full Git SHA');
  if (typeof dirty !== 'boolean' || !Number.isFinite(Date.parse(builtAt))) {
    throw new Error('Invalid build provenance');
  }
  for (const [kind, file] of Object.entries({ app, character, styles: css })) {
    const extension = kind === 'styles' ? 'css' : 'js';
    if (!new RegExp(`^${kind}\\.[0-9a-f]{10}\\.${extension}$`).test(file)) {
      throw new Error(`Invalid ${kind} bundle name`);
    }
  }
  // Optional prelude keeps schemaVersion 1 for older deploy/verify consumers that
  // only re-validate app/character/css; new packages may declare the classic
  // pre-module IIFE without forcing a schema bump.
  if (prelude !== undefined && !/^prelude\.[0-9a-f]{10}\.js$/.test(prelude)) {
    throw new Error('Invalid prelude bundle name');
  }
  const info = {
    schemaVersion: 1,
    revision,
    dirty,
    builtAt,
    bundles: prelude === undefined
      ? { app, character, css }
      : { prelude, app, character, css },
  };
  if (workers !== undefined) {
    if (!workers || typeof workers !== 'object' || Array.isArray(workers)
      || Object.keys(workers).length !== 1 || !Object.hasOwn(workers, 'planetDetail')
      || !/^planet-detail-worker\.[0-9a-f]{10}\.js$/.test(workers.planetDetail)) {
      throw new Error('Invalid planet detail worker manifest');
    }
    info.workers = { planetDetail: workers.planetDetail };
  }
  if (landing !== undefined) {
    if (!/^landing\.[0-9a-f]{10}\.js$/.test(landing?.script) ||
        !/^landing\.[0-9a-f]{10}\.css$/.test(landing?.css)) {
      throw new Error('Invalid landing bundle names');
    }
    info.landing = { script: landing.script, css: landing.css };
    info.entrypoints = { landing: '/', game: '/ground/' };
  }
  if (landing !== undefined || uiAssets !== undefined) info.uiAssets = validateUIAssets(uiAssets);
  // Omit by default: unpackaged builds must not advertise a LOD package.
  if (characterLodPackage !== undefined) {
    info.characterLodPackage = validateCharacterLodPackageBuildMarker(characterLodPackage);
  }
  return info;
}

export function readBuildRevision(root, environment = process.env) {
  if (environment.AIR_BUILD_REVISION) {
    // Docker receives provenance explicitly; its context excludes .git.
    return { revision: environment.AIR_BUILD_REVISION, dirty: false };
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  return { revision: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').length > 0 };
}
