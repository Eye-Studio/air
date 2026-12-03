/** Windows demo packaging for the pinned indexed BMNG tiles-lod pyramid (opt-in). */
import assert from 'node:assert/strict';
import { copyFile, mkdir, readdir, lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, resolve, sep } from 'node:path';
import { BMNG_PYRAMID, BMNG_PYRAMID_RECIPE } from '../../engine/world/bmng-pyramid-source.mjs';
import {
  includeBmngPyramidReleaseAsset,
  verifyBmngPyramidPack,
} from '../bmng-pyramid-pack.mjs';
import { INDEXED_BMNG_PACK_ROOT_REL } from './indexed-bmng-imagery-contract.mjs';

export const BMNG_TILES_LOD_PACKAGE_REL = INDEXED_BMNG_PACK_ROOT_REL;

export function packageMemberPath(relInsidePack) {
  const inner = String(relInsidePack).replaceAll('\\', '/').replace(/^\//, '');
  return posix.join(BMNG_TILES_LOD_PACKAGE_REL, inner);
}

/** True when resolved absolute paths are identical or one contains the other. */
export function absolutePathsOverlap(a, b) {
  const left = resolve(a);
  const right = resolve(b);
  return left === right
    || left.startsWith(right + sep)
    || right.startsWith(left + sep);
}

/**
 * Reject overlapping pack source vs demo output (and optional third roots) before copy.
 */
export function assertBmngTilesLodStagingPathsDisjoint({ packSourceDir, destination, extraRoots = [] }) {
  assert.ok(typeof packSourceDir === 'string' && isAbsolute(packSourceDir), 'bmng tiles-lod source must be absolute');
  assert.ok(typeof destination === 'string' && destination.length > 0, 'destination required');
  const dest = resolve(destination);
  const source = resolve(packSourceDir);
  const roots = [source, dest, ...extraRoots.filter(Boolean).map(entry => resolve(entry))];
  for (let i = 0; i < roots.length; i++) {
    for (let j = i + 1; j < roots.length; j++) {
      if (absolutePathsOverlap(roots[i], roots[j])) {
        throw new Error('bmng tiles-lod staging paths overlap');
      }
    }
  }
}

export async function assertBmngTilesLodSourceDir(packSourceDir) {
  assert.ok(typeof packSourceDir === 'string' && isAbsolute(packSourceDir), 'bmng tiles-lod source must be absolute');
  const resolved = await realpath(packSourceDir);
  if (!(await lstat(resolved)).isDirectory()) {
    throw new Error('bmng tiles-lod source must be a directory');
  }
  return resolved;
}

async function walkPackMembers(packRoot, relativeDir = '.') {
  const members = [];
  const dirPath = relativeDir === '.' ? packRoot : join(packRoot, relativeDir);
  for (const name of await readdir(dirPath)) {
    const innerRel = relativeDir === '.' ? name : join(relativeDir, name);
    const relPosix = innerRel.replaceAll('\\', '/');
    const full = join(packRoot, innerRel);
    const st = await lstat(full);
    if (st.isDirectory()) {
      if (includeBmngPyramidReleaseAsset(packageMemberPath(relPosix))) {
        members.push(...await walkPackMembers(packRoot, innerRel));
      }
      continue;
    }
    if (!st.isFile()) throw new Error(`bmng tiles-lod member is not a regular file: ${relPosix}`);
    const memberPath = packageMemberPath(relPosix);
    if (includeBmngPyramidReleaseAsset(memberPath)) {
      members.push({ relPosix, memberPath, source: full });
    }
  }
  return members;
}

async function copyVerifiedPackMembers(packRoot, destination, members) {
  let files = 0;
  let totalBytes = 0;
  let jpegFiles = 0;
  let jpegBytes = 0;
  for (const row of members) {
    const target = join(destination, row.memberPath);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(row.source, target);
    const st = await lstat(target);
    if (st.size === 0) throw new Error(`bmng tiles-lod empty member: ${row.relPosix}`);
    totalBytes += st.size;
    files++;
    if (row.relPosix.endsWith('.jpg')) {
      jpegFiles++;
      jpegBytes += st.size;
    }
  }
  return { files, totalBytes, jpegFiles, jpegBytes };
}

/**
 * Verify pinned pyramid v3 via `tools/bmng-pyramid-pack.mjs`, then copy the verified
 * release layout into `destination` at `assets/world/imagery/nasa-bmng-august/tiles-lod`.
 */
export async function verifyBmngTilesLodForDemoPackage(packSourceDir) {
  const resolved = await assertBmngTilesLodSourceDir(packSourceDir);
  const verified = await verifyBmngPyramidPack(resolved);
  return { packSourceDir: resolved, verified };
}

export async function stageBmngTilesLodPack({
  packSourceDir,
  destination,
  admitted,
}) {
  assert.ok(typeof destination === 'string' && destination.length > 0);
  const verifiedRow = admitted !== undefined
    ? admitted
    : await verifyBmngTilesLodForDemoPackage(packSourceDir);
  const packRoot = verifiedRow.packSourceDir;
  const verified = verifiedRow.verified;
  const members = await walkPackMembers(packRoot);
  if (members.length === 0) throw new Error('bmng tiles-lod release walk is empty');
  const copied = await copyVerifiedPackMembers(packRoot, destination, members);
  if (copied.jpegFiles !== verified.files) {
    throw new Error('bmng tiles-lod staged JPEG file count mismatch');
  }
  if (copied.jpegBytes !== verified.totalBytes) {
    throw new Error('bmng tiles-lod staged JPEG byte total mismatch');
  }
  return Object.freeze({
    kind: 'bmng-tiles-lod',
    packageRel: BMNG_TILES_LOD_PACKAGE_REL,
    version: 3,
    recipe: BMNG_PYRAMID_RECIPE,
    manifestBytes: verified.bytes,
    manifestSha256: verified.sha256,
    pinnedManifestSha256: BMNG_PYRAMID.sha256,
    files: copied.files,
    totalBytes: copied.totalBytes,
    jpegFiles: copied.jpegFiles,
    jpegBytes: copied.jpegBytes,
    pyramidJpegFiles: verified.files,
    pyramidJpegBytes: verified.totalBytes,
  });
}