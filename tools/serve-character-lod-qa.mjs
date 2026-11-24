#!/usr/bin/env node
/**
 * Narrow local QA serve path for a compact staged character-LOD web artifact.
 *
 * Dual-root, loopback-capable: staged out supplies /ground/, build-info.json,
 * hashed prelude/app/character/css/worker, and the exact 13 LOD leaves under
 * assets/character/lod-package. Explicit donor supplies read-only mounts
 * assets/pkg/vendor/shaders plus constrained audio (audio/ dir or root
 * dzin.mp3 file only — never the whole donor root). Realpath containment.
 * No stage-meta, no imagery metadata spoof, no donor JS/HTML fallback for the
 * app surface, no recursive copies. HTTP listen is opt-in (--listen); default
 * CLI verifies only and does not listen / launch browser / touch GPU.
 *
 * Usage:
 *   node tools/serve-character-lod-qa.mjs --out <abs-staged> --donor <abs-donor>
 *   node tools/serve-character-lod-qa.mjs --out <abs> --donor <abs> --listen [--port N] [--timeout-ms N]
 *   # donor audio: <donor>/audio/dzin.mp3  OR  <donor>/dzin.mp3 (single-file layout)
 *   # harness: node --test tests/character-lod-qa-serve.test.mjs
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import {
  basename,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import { respondStaticFile } from './static-file-response.mjs';
import {
  CHARACTER_LOD_ARTIFACT_REL,
  CHARACTER_LOD_RUNTIME_LEAVES,
  inspectOptionalCharacterLodRuntimeAssets,
  validateCharacterLodPackageSource,
} from './character-lod-runtime-assets.mjs';

export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DONOR_MOUNT_NAMES = Object.freeze([
  'assets',
  'pkg',
  'vendor',
  'shaders',
  'audio',
]);
/** Only leaf served under /audio/ (dir mount or explicit root-file layout). */
export const DONOR_AUDIO_LEAF = 'dzin.mp3';
export const ENTRY_PATH = '/ground/';
export const ACTUAL_STAGED_OUT = 'D:/AirLodRunQA/web-573dc7453';
export const ACTUAL_STAGED_REVISION =
  '573dc7453823fcae5ac9af6531e534a72f814d72';
export const LOD_PACKAGE_URL_PREFIX = `/${CHARACTER_LOD_ARTIFACT_REL}/`;

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.wasm', 'application/wasm'],
  ['.mp3', 'audio/mpeg'],
  ['.bin', 'application/octet-stream'],
  ['.fbx', 'application/octet-stream'],
  ['.airdem', 'application/octet-stream'],
  ['.ttf', 'font/ttf'],
  ['.wgsl', 'text/plain; charset=utf-8'],
]);

const BUNDLE_HASH_RE = /^(prelude|app|character|styles|planet-detail-worker)\.([0-9a-f]{10})\.(js|css)$/;

function fail(message) {
  throw new Error(message);
}

export function isInside(child, parent) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function contentHash10(buf) {
  return sha256Hex(buf).slice(0, 10);
}

function decodeUrlPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent((urlPath || '/').split('?')[0]);
  } catch {
    return null;
  }
  return decoded;
}

/**
 * Lexical join under root, then realpath containment.
 * Donor mounts never auto-map directories to index.html (no HTML fallback).
 */
export async function resolveContainedPath(rootDir, urlPath, {
  directoryIndex = false,
} = {}) {
  const decoded = decodeUrlPath(urlPath);
  if (decoded == null) return null;
  const normalized = normalize(decoded).replace(/^([/\\])+/, '');
  if (normalized.includes('\0')) return null;
  const rootReal = await realpath(rootDir);
  const candidate = resolve(join(rootReal, normalized || '.'));
  const rel = relative(rootReal, candidate);
  if (rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) return null;

  let info;
  try {
    info = await lstat(candidate);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }

  let target = candidate;
  if (directoryIndex && (info.isDirectory() || info.isSymbolicLink())) {
    const asDir = info.isDirectory()
      || (info.isSymbolicLink() && (await stat(candidate)).isDirectory());
    if (asDir) {
      target = join(candidate, 'index.html');
      try {
        await lstat(target);
      } catch (error) {
        if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
        throw error;
      }
    }
  } else if (info.isDirectory()) {
    return null;
  }

  let fileReal;
  try {
    fileReal = await realpath(target);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
  if (!isInside(fileReal, rootReal)) return null;
  return fileReal;
}

function mountPrefix(name) {
  return `/${name}/`;
}

function selectDonorMount(pathname, mounts) {
  for (const name of DONOR_MOUNT_NAMES) {
    const prefix = mountPrefix(name);
    if (pathname === `/${name}` || pathname === `/${name}/`) {
      return { name, rest: '/', root: mounts[name] };
    }
    if (pathname.startsWith(prefix)) {
      return { name, rest: pathname.slice(prefix.length - 1), root: mounts[name] };
    }
  }
  return null;
}

function isLodPackagePath(pathname) {
  return pathname === `/${CHARACTER_LOD_ARTIFACT_REL}`
    || pathname === `/${CHARACTER_LOD_ARTIFACT_REL}/`
    || pathname.startsWith(LOD_PACKAGE_URL_PREFIX);
}

function parseBundleName(fileName) {
  const match = BUNDLE_HASH_RE.exec(fileName);
  if (!match) return null;
  return { kind: match[1], hash: match[2], ext: match[3] };
}

async function assertRegularFile(path, label) {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      fail(`Staged QA artifact missing ${label} at ${path}`);
    }
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    fail(`Staged QA artifact is not a regular file: ${label}`);
  }
}

async function verifyBundleContentHash(outReal, fileName) {
  const parsed = parseBundleName(fileName);
  if (!parsed) fail(`Unexpected staged bundle name: ${fileName}`);
  const abs = join(outReal, fileName);
  await assertRegularFile(abs, fileName);
  const bytes = await readFile(abs);
  const actual = contentHash10(bytes);
  if (actual !== parsed.hash) {
    fail(`Content-hash mismatch for ${fileName}: name ${parsed.hash} bytes ${actual}`);
  }
  return { fileName, bytes: bytes.length, sha256: sha256Hex(bytes), contentHash: actual };
}

async function assertDonorMountAwayFromOut(mountReal, outReal, name) {
  if (isInside(mountReal, outReal) || isInside(outReal, mountReal)) {
    fail(`Donor mount overlaps staged out after realpath (${name})`);
  }
}

/**
 * Audio mount is either a directory (synthetic audio/dzin.mp3) or the absolute
 * path of root dzin.mp3. Never accept the whole donor root as the audio mount.
 */
async function resolveAudioMountPath(rawPath, outReal, label) {
  let mountReal;
  try {
    mountReal = await realpath(resolve(rawPath));
  } catch (error) {
    fail(`Donor mount realpath failed: audio (${label}): ${error.message}`);
  }
  let info;
  try {
    info = await stat(mountReal);
  } catch (error) {
    fail(`Donor mount missing: audio (${label}): ${error.message}`);
  }
  if (info.isDirectory()) {
    await assertDonorMountAwayFromOut(mountReal, outReal, 'audio');
    return mountReal;
  }
  if (info.isFile()) {
    if (basename(mountReal) !== DONOR_AUDIO_LEAF) {
      fail(`Donor audio file mount must be named ${DONOR_AUDIO_LEAF} (got ${basename(mountReal)})`);
    }
    // File path only — parent donor root is intentionally not mounted.
    if (isInside(mountReal, outReal)) {
      fail('Donor audio file overlaps staged out after realpath');
    }
    return mountReal;
  }
  fail(`Donor audio mount is neither directory nor ${DONOR_AUDIO_LEAF} file`);
}

async function resolveDonorMountsFromRoot(donorDir, outReal) {
  if (!donorDir || !isAbsolute(donorDir)) {
    fail('Donor root must be an absolute directory');
  }
  let donorReal;
  try {
    donorReal = await realpath(resolve(donorDir));
  } catch (error) {
    fail(`Donor realpath failed: ${donorDir}: ${error.message}`);
  }
  let donorInfo;
  try {
    donorInfo = await stat(donorReal);
  } catch (error) {
    fail(`Donor missing: ${error.message}`);
  }
  if (!donorInfo.isDirectory()) fail(`Donor is not a directory: ${donorReal}`);
  if (isInside(donorReal, outReal) || isInside(outReal, donorReal)) {
    fail('Donor root overlaps staged out after realpath');
  }

  const mounts = Object.create(null);
  for (const name of DONOR_MOUNT_NAMES) {
    if (name === 'audio') {
      const audioDir = join(donorReal, 'audio');
      const rootDzin = join(donorReal, DONOR_AUDIO_LEAF);
      let audioDirOk = false;
      try {
        const audioDirReal = await realpath(audioDir);
        const dirInfo = await stat(audioDirReal);
        if (dirInfo.isDirectory()) {
          mounts.audio = await resolveAudioMountPath(audioDirReal, outReal, 'audio/');
          audioDirOk = true;
        }
      } catch {
        audioDirOk = false;
      }
      if (!audioDirOk) {
        mounts.audio = await resolveAudioMountPath(rootDzin, outReal, `root ${DONOR_AUDIO_LEAF}`);
      }
      continue;
    }
    const mountPath = join(donorReal, name);
    let mountReal;
    try {
      mountReal = await realpath(mountPath);
    } catch (error) {
      fail(`Donor mount realpath failed: ${name}: ${error.message}`);
    }
    let info;
    try {
      info = await stat(mountReal);
    } catch (error) {
      fail(`Donor mount missing: ${name}: ${error.message}`);
    }
    if (!info.isDirectory()) fail(`Donor mount is not a directory: ${name}`);
    await assertDonorMountAwayFromOut(mountReal, outReal, name);
    mounts[name] = mountReal;
  }
  return { donorReal, mounts };
}

async function resolveExplicitDonorMounts(explicitMounts, outReal) {
  if (!explicitMounts || typeof explicitMounts !== 'object') {
    fail('explicit donorMounts object required');
  }
  const mounts = Object.create(null);
  for (const name of DONOR_MOUNT_NAMES) {
    const raw = explicitMounts[name];
    if (!raw || typeof raw !== 'string' || !isAbsolute(raw)) {
      fail(`Donor mount ${name} must be an absolute path`);
    }
    if (name === 'audio') {
      mounts.audio = await resolveAudioMountPath(raw, outReal, 'explicit');
      continue;
    }
    let mountReal;
    try {
      mountReal = await realpath(resolve(raw));
    } catch (error) {
      fail(`Donor mount realpath failed: ${name}: ${error.message}`);
    }
    let info;
    try {
      info = await stat(mountReal);
    } catch (error) {
      fail(`Donor mount missing: ${name}: ${error.message}`);
    }
    if (!info.isDirectory()) fail(`Donor mount is not a directory: ${name}`);
    await assertDonorMountAwayFromOut(mountReal, outReal, name);
    mounts[name] = mountReal;
  }
  return { donorReal: null, mounts };
}

/** Resolve /audio/dzin.mp3 only from dir mount or explicit root-file mount. */
async function resolveDonorAudioFile(audioMount) {
  if (!audioMount) return null;
  let info;
  try {
    info = await lstat(audioMount);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
  if (info.isFile()) {
    if (basename(audioMount) !== DONOR_AUDIO_LEAF) return null;
    try {
      return await realpath(audioMount);
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
      throw error;
    }
  }
  if (info.isDirectory()) {
    return resolveContainedPath(audioMount, `/${DONOR_AUDIO_LEAF}`, { directoryIndex: false });
  }
  return null;
}

/**
 * Fail closed before listen: clean revision, marker, content hashes, LOD tool
 * validator (13 leaves). No stage-meta / imagery metadata.
 */
export async function verifyCharacterLodQaServeProvenance(outDir, {
  donorDir = null,
  donorMounts = null,
  expectRevision = null,
} = {}) {
  if (!outDir || !isAbsolute(outDir)) {
    fail('verifyCharacterLodQaServeProvenance requires absolute outDir');
  }
  const resolvedOut = resolve(outDir);
  let outReal;
  try {
    outReal = await realpath(resolvedOut);
  } catch (error) {
    fail(`Staged QA out realpath failed: ${resolvedOut}: ${error.message}`);
  }

  // Refuse imagery-style stage-meta coupling (incompatible / do not spoof).
  try {
    await lstat(join(outReal, 'stage-meta.json'));
    fail('Refuse stage-meta.json on character LOD QA out (imagery-incompatible; do not spoof)');
  } catch (error) {
    if (!(error && error.code === 'ENOENT')) throw error;
  }

  let buildInfo;
  try {
    buildInfo = JSON.parse(await readFile(join(outReal, 'build-info.json'), 'utf8'));
  } catch (error) {
    fail(`Staged build-info.json unreadable: ${error.message}`);
  }
  if (!buildInfo || buildInfo.schemaVersion !== 1) {
    fail('Staged build-info.json schemaVersion 1 required');
  }
  if (buildInfo.dirty !== false) {
    fail('Staged build-info.json must record dirty:false (clean revision)');
  }
  if (typeof buildInfo.revision !== 'string' || !/^[0-9a-f]{40}$/.test(buildInfo.revision)) {
    fail('Staged build-info.json revision must be a full 40-hex Git id');
  }
  if (expectRevision && buildInfo.revision !== expectRevision) {
    fail(`Revision mismatch: expected ${expectRevision} got ${buildInfo.revision}`);
  }

  const marker = buildInfo.characterLodPackage;
  if (!marker || marker.present !== true || marker.optional !== true
    || marker.activated !== false
    || marker.artifactRel !== CHARACTER_LOD_ARTIFACT_REL) {
    fail('Staged characterLodPackage marker must be present/optional/default-off with fixed artifactRel');
  }

  const bundles = buildInfo.bundles;
  if (!bundles?.prelude || !bundles?.app || !bundles?.character || !bundles?.css) {
    fail('Staged build-info bundles incomplete');
  }
  const worker = buildInfo.workers?.planetDetail;
  if (!worker) fail('Staged build-info workers.planetDetail required');

  const bundleDigests = {};
  for (const fileName of [bundles.prelude, bundles.app, bundles.character, bundles.css, worker]) {
    bundleDigests[fileName] = await verifyBundleContentHash(outReal, fileName);
  }

  const groundHtmlPath = join(outReal, 'ground', 'index.html');
  await assertRegularFile(groundHtmlPath, 'ground/index.html');
  const groundHtml = await readFile(groundHtmlPath, 'utf8');
  if (!groundHtml.includes('window.__AIR_CHARACTER_LOD_PACKAGE__')) {
    fail('Staged /ground/index.html missing window.__AIR_CHARACTER_LOD_PACKAGE__ inject');
  }
  if (!groundHtml.includes('"activated":false') && !groundHtml.includes('"activated": false')) {
    fail('Staged /ground inject must remain activated:false');
  }

  const lodInspect = inspectOptionalCharacterLodRuntimeAssets({ artifactRoot: outReal });
  if (!lodInspect.ok || !lodInspect.present) {
    fail(`Staged LOD package inspect failed: ${(lodInspect.issues || ['absent']).join('; ')}`);
  }
  if (lodInspect.inventory.length !== CHARACTER_LOD_RUNTIME_LEAVES.length) {
    fail(`Expected ${CHARACTER_LOD_RUNTIME_LEAVES.length} LOD leaves, got ${lodInspect.inventory.length}`);
  }
  const lodValidated = validateCharacterLodPackageSource(lodInspect.packageAbs);
  if (!lodValidated.ok) {
    fail(`LOD tool validator rejected staged package: ${(lodValidated.issues || []).join('; ')}`);
  }

  let donor;
  if (donorMounts) {
    donor = await resolveExplicitDonorMounts(donorMounts, outReal);
  } else if (donorDir) {
    donor = await resolveDonorMountsFromRoot(donorDir, outReal);
  } else {
    fail('Donor required: pass donorDir or donorMounts');
  }

  return {
    outReal,
    buildInfo,
    revision: buildInfo.revision,
    bundles,
    workers: buildInfo.workers,
    marker,
    bundleDigests,
    lodInventory: lodInspect.inventory,
    lodPackageAbs: lodInspect.packageAbs,
    donorReal: donor.donorReal,
    mounts: donor.mounts,
    entryPath: ENTRY_PATH,
    stageMeta: null,
  };
}

/**
 * Resolve a URL path to a file target. Staged out owns ground/manifest/bundles/LOD;
 * donor owns the five RO mounts. No donor fallback for app JS/HTML.
 */
export async function resolveCharacterLodQaTarget(pathname, {
  outReal,
  mounts,
  bundles,
  workers,
} = {}) {
  if (!pathname || pathname.includes('\0')) {
    return { kind: 'error', status: 403, body: 'Forbidden' };
  }
  if (pathname === '/dist' || pathname.startsWith('/dist/')) {
    return { kind: 'error', status: 404, body: 'Not found' };
  }
  // Landing / donor HTML are intentionally unserved.
  if (pathname === '/' || pathname === '/index.html') {
    return { kind: 'error', status: 404, body: 'Not found' };
  }

  if (pathname === '/ground' || pathname === '/ground/') {
    const filePath = await resolveContainedPath(outReal, '/ground/index.html');
    if (!filePath) return { kind: 'error', status: 404, body: 'Not found' };
    return {
      kind: 'file',
      status: 200,
      filePath,
      contentType: MIME_TYPES.get('.html'),
      source: 'staged-ground',
    };
  }
  if (pathname.startsWith('/ground/')) {
    const filePath = await resolveContainedPath(outReal, pathname, { directoryIndex: true });
    if (!filePath) {
      return {
        kind: 'error',
        status: pathname.includes('..') ? 403 : 404,
        body: pathname.includes('..') ? 'Forbidden' : 'Not found',
      };
    }
    // Refuse serving anything outside ground from this branch (already contained).
    const type = MIME_TYPES.get(extname(filePath).toLowerCase()) || 'application/octet-stream';
    return { kind: 'file', status: 200, filePath, contentType: type, source: 'staged-ground' };
  }

  if (pathname === '/build-info.json') {
    const filePath = await resolveContainedPath(outReal, '/build-info.json');
    if (!filePath) return { kind: 'error', status: 404, body: 'Not found' };
    return {
      kind: 'file',
      status: 200,
      filePath,
      contentType: MIME_TYPES.get('.json'),
      source: 'staged-manifest',
    };
  }

  const stagedNames = new Set([
    bundles?.prelude,
    bundles?.app,
    bundles?.character,
    bundles?.css,
    workers?.planetDetail,
  ].filter(Boolean));
  if (pathname.startsWith('/') && !pathname.slice(1).includes('/')) {
    const base = pathname.slice(1);
    if (stagedNames.has(base)) {
      const filePath = await resolveContainedPath(outReal, pathname);
      if (!filePath) return { kind: 'error', status: 404, body: 'Not found' };
      const type = MIME_TYPES.get(extname(filePath).toLowerCase()) || 'application/octet-stream';
      return { kind: 'file', status: 200, filePath, contentType: type, source: 'staged-bundle' };
    }
    // Hashed app/css names that are not in this staged manifest: never donor-fallback.
    if (BUNDLE_HASH_RE.test(base) || base.endsWith('.js') || base.endsWith('.css') || base.endsWith('.html')) {
      return { kind: 'error', status: 404, body: 'Not found' };
    }
  }

  if (isLodPackagePath(pathname)) {
    // Only exact staged leaves (no donor /assets fallback into lod-package).
    const leaf = pathname.startsWith(LOD_PACKAGE_URL_PREFIX)
      ? pathname.slice(LOD_PACKAGE_URL_PREFIX.length)
      : '';
    if (!leaf || leaf.endsWith('/') || leaf.includes('..')) {
      return {
        kind: 'error',
        status: leaf.includes('..') ? 403 : 404,
        body: leaf.includes('..') ? 'Forbidden' : 'Not found',
      };
    }
    const normalizedLeaf = leaf.replace(/\\/g, '/');
    const allowed = new Set(CHARACTER_LOD_RUNTIME_LEAVES);
    if (!allowed.has(normalizedLeaf)) {
      return { kind: 'error', status: 404, body: 'Not found' };
    }
    const filePath = await resolveContainedPath(
      outReal,
      `/${CHARACTER_LOD_ARTIFACT_REL}/${normalizedLeaf}`,
    );
    if (!filePath) return { kind: 'error', status: 404, body: 'Not found' };
    const type = MIME_TYPES.get(extname(filePath).toLowerCase()) || 'application/octet-stream';
    return { kind: 'file', status: 200, filePath, contentType: type, source: 'staged-lod' };
  }

  const mount = selectDonorMount(pathname, mounts || {});
  if (mount) {
    // Constrained audio: only /audio/dzin.mp3 from dir or root-file mount.
    if (mount.name === 'audio') {
      const audioRest = mount.rest.replace(/^\/+/, '');
      if (audioRest !== DONOR_AUDIO_LEAF) {
        return { kind: 'error', status: 404, body: 'Not found' };
      }
      const filePath = await resolveDonorAudioFile(mount.root);
      if (!filePath) {
        return { kind: 'error', status: 404, body: 'Not found' };
      }
      return {
        kind: 'file',
        status: 200,
        filePath,
        contentType: MIME_TYPES.get('.mp3'),
        source: 'donor-audio',
      };
    }
    // LOD package under /assets is staged-only (already handled).
    if (mount.name === 'assets') {
      const assetRest = mount.rest.replace(/^\/+/, '');
      if (assetRest === CHARACTER_LOD_ARTIFACT_REL
        || assetRest.startsWith(`${CHARACTER_LOD_ARTIFACT_REL}/`)) {
        return { kind: 'error', status: 404, body: 'Not found' };
      }
    }
    const filePath = await resolveContainedPath(mount.root, mount.rest, {
      directoryIndex: false,
    });
    if (!filePath) {
      return {
        kind: 'error',
        status: pathname.includes('..') ? 403 : 404,
        body: pathname.includes('..') ? 'Forbidden' : 'Not found',
      };
    }
    const ext = extname(filePath).toLowerCase();
    // No donor HTML fallback; donor JS only under vendor/pkg mounts (runtime),
    // never as a substitute for staged app/character/prelude/ground HTML.
    if (ext === '.html') {
      return { kind: 'error', status: 404, body: 'Not found' };
    }
    if ((ext === '.js' || ext === '.mjs') && mount.name === 'assets') {
      return { kind: 'error', status: 404, body: 'Not found' };
    }
    const type = MIME_TYPES.get(ext) || 'application/octet-stream';
    return {
      kind: 'file',
      status: 200,
      filePath,
      contentType: type,
      source: `donor-${mount.name}`,
    };
  }

  return { kind: 'error', status: pathname.includes('..') ? 403 : 404, body: pathname.includes('..') ? 'Forbidden' : 'Not found' };
}

function send(res, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  const buf = Buffer.from(body ?? '');
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'Content-Length': buf.byteLength,
    ...headers,
  });
  res.end(buf);
}

export function createCharacterLodQaHandler(ctx) {
  return async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, 'Method Not Allowed');
        return;
      }
      const pathname = decodeUrlPath(req.url || '/') || '/';
      const target = await resolveCharacterLodQaTarget(pathname, ctx);
      if (target.kind === 'error') {
        send(res, target.status, target.body);
        return;
      }
      await respondStaticFile(req, res, target.filePath, { contentType: target.contentType });
    } catch (error) {
      if (!res.headersSent) send(res, 500, 'Internal error');
      else res.destroy(error);
    }
  };
}

/** Pure fixture invoke: same resolve path as HTTP, no listen/socket. */
export async function runCharacterLodQaFixture(ctx, urlPath, { method = 'GET' } = {}) {
  if (method !== 'GET' && method !== 'HEAD') {
    const body = Buffer.from('Method Not Allowed');
    return {
      status: 405,
      body,
      sha256: sha256Hex(body),
      contentType: 'text/plain; charset=utf-8',
      source: null,
    };
  }
  const pathname = decodeUrlPath(urlPath || '/') || '/';
  const target = await resolveCharacterLodQaTarget(pathname, ctx);
  if (target.kind === 'error') {
    const body = Buffer.from(target.body || '');
    return {
      status: target.status,
      body,
      sha256: sha256Hex(body),
      contentType: 'text/plain; charset=utf-8',
      source: null,
    };
  }
  if (method === 'HEAD') {
    return {
      status: 200,
      body: Buffer.alloc(0),
      sha256: sha256Hex(Buffer.alloc(0)),
      contentType: target.contentType,
      source: target.source,
      filePath: target.filePath,
    };
  }
  const body = await readFile(target.filePath);
  return {
    status: 200,
    body,
    sha256: sha256Hex(body),
    contentType: target.contentType,
    source: target.source,
    filePath: target.filePath,
  };
}

export function createCharacterLodQaFetchPort(ctx) {
  return async (input, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const href = typeof input === 'string' ? input : String(input?.url ?? input);
    let urlPath = href;
    if (/^https?:/i.test(href)) {
      const parsed = new URL(href);
      urlPath = `${parsed.pathname}${parsed.search}`;
    }
    const result = await runCharacterLodQaFixture(ctx, urlPath, { method });
    return new Response(method === 'HEAD' ? null : result.body, {
      status: result.status,
      headers: { 'Content-Type': result.contentType || 'application/octet-stream' },
    });
  };
}

/**
 * Opt-in RO staged+donor context for in-process fetch (no listen/socket).
 */
export async function createCharacterLodQaInProcessContext({
  outDir,
  donorDir = null,
  donorMounts = null,
  expectRevision = null,
} = {}) {
  const proven = await verifyCharacterLodQaServeProvenance(outDir, {
    donorDir,
    donorMounts,
    expectRevision,
  });
  const ctx = {
    outReal: proven.outReal,
    mounts: proven.mounts,
    bundles: proven.bundles,
    workers: proven.workers,
  };
  return {
    revision: proven.revision,
    outReal: proven.outReal,
    mounts: proven.mounts,
    bundles: proven.bundles,
    workers: proven.workers,
    marker: proven.marker,
    lodInventory: proven.lodInventory,
    entryPath: proven.entryPath,
    bundleDigests: proven.bundleDigests,
    ctx,
    handler: createCharacterLodQaHandler(ctx),
    fetchPort: createCharacterLodQaFetchPort(ctx),
    listen: 'not-run',
  };
}

export async function startCharacterLodQaServer({
  outDir,
  donorDir = null,
  donorMounts = null,
  expectRevision = null,
  host = LOOPBACK_HOST,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  port = 0,
} = {}) {
  if (host !== LOOPBACK_HOST) {
    fail(`Loopback host required (got ${JSON.stringify(host)})`);
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    fail(`Finite positive timeoutMs required (got ${timeoutMs})`);
  }
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    fail(`Invalid port: ${port}`);
  }

  const proven = await verifyCharacterLodQaServeProvenance(outDir, {
    donorDir,
    donorMounts,
    expectRevision,
  });
  const ctx = {
    outReal: proven.outReal,
    mounts: proven.mounts,
    bundles: proven.bundles,
    workers: proven.workers,
  };
  const handler = createCharacterLodQaHandler(ctx);
  const server = createServer(handler);

  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolveListen();
    });
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  const baseUrl = `http://${host}:${boundPort}`;
  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      server.close();
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  return {
    server,
    host,
    port: boundPort,
    baseUrl,
    entryUrl: `${baseUrl}${proven.entryPath}`,
    revision: proven.revision,
    outReal: proven.outReal,
    mounts: proven.mounts,
    close: async () => {
      if (timer) clearTimeout(timer);
      await new Promise((resolveClose, rejectClose) => {
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
      });
    },
  };
}

function parseArgs(argv) {
  const out = {
    out: null,
    donor: null,
    listen: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    port: 0,
    expectRevision: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail('--out requires an absolute path');
      out.out = value;
      continue;
    }
    if (arg === '--donor') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail('--donor requires an absolute path');
      out.donor = value;
      continue;
    }
    if (arg === '--listen') {
      out.listen = true;
      continue;
    }
    if (arg === '--timeout-ms') {
      const raw = argv[++i];
      const n = Number(raw);
      if (!Number.isSafeInteger(n) || n < 1) fail(`Invalid --timeout-ms: ${raw}`);
      out.timeoutMs = n;
      continue;
    }
    if (arg === '--port') {
      const raw = argv[++i];
      const n = Number(raw);
      if (!Number.isSafeInteger(n) || n < 0 || n > 65535) fail(`Invalid --port: ${raw}`);
      out.port = n;
      continue;
    }
    if (arg === '--expect-revision') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail('--expect-revision requires a 40-hex id');
      out.expectRevision = value;
      continue;
    }
    fail(`Unsupported argument: ${arg}`);
  }
  return out;
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.length === 0) {
    console.log('character-lod-qa: no-op (pass --out and --donor; add --listen to bind loopback)');
    console.log(`  example staged out: ${ACTUAL_STAGED_OUT}`);
    return { ran: false, listen: 'not-run' };
  }
  const args = parseArgs(argv);
  if (!args.out || !isAbsolute(args.out)) {
    fail('Supply --out with an absolute staged QA directory.');
  }
  if (!args.donor || !isAbsolute(args.donor)) {
    fail('Supply --donor with an absolute donor directory (assets/pkg/vendor/shaders + audio/ or root dzin.mp3).');
  }

  if (!args.listen) {
    const proven = await verifyCharacterLodQaServeProvenance(args.out, {
      donorDir: args.donor,
      expectRevision: args.expectRevision,
    });
    console.log(`character-lod-qa: verified staged ${proven.outReal}`);
    console.log(`  revision ${proven.revision} dirty=false`);
    console.log(`  LOD leaves ${proven.lodInventory.length}; marker activated=${proven.marker.activated}`);
    console.log(`  donor mounts: ${DONOR_MOUNT_NAMES.join(',')}`);
    console.log('  listen: not-run (pass --listen for loopback HTTP)');
    return { ran: true, listen: 'not-run', proven };
  }

  const started = await startCharacterLodQaServer({
    outDir: args.out,
    donorDir: args.donor,
    expectRevision: args.expectRevision,
    host: LOOPBACK_HOST,
    timeoutMs: args.timeoutMs,
    port: args.port,
  });
  console.log(`character-lod-qa loopback ${started.baseUrl}${started.entryPath?.slice(0) || ENTRY_PATH}`);
  console.log(`  revision ${started.revision}`);
  console.log(`  timeoutMs ${args.timeoutMs}`);
  return { ran: true, listen: 'loopback', started };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
