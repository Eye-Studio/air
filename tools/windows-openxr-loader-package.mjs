/**
 * Opt-in Windows demo staging for the official Khronos OpenXR loader from a pinned local .nupkg.
 * No download, no vendor/Steam DLL paths, no auto-discovery.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { unzipSync, zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { absolutePathsOverlap } from './helpers/native-bmng-pyramid-stage.mjs';
import { assertWindowsX64Dll } from './helpers/native-dxc-pair-stage.mjs';

export const KHRONOS_OPENXR_LOADER_NUPKG_BASENAME = 'OpenXR.Loader.1.1.65.nupkg';
export const KHRONOS_OPENXR_LOADER_NUPKG_SHA256 =
  '05638c526f07ba3a5f1084bbc3308d654d5167f844ffa1e35515325cb72e0c34';
export const KHRONOS_OPENXR_LOADER_ARCHIVE_MEMBER = 'native/x64/release/bin/openxr_loader.dll';
export const OPENXR_LOADER_DLL_NAME = 'openxr_loader.dll';
export const OPENXR_LOADER_LICENSE_PACKAGE_REL = 'notices/third-party/khronos-openxr-loader/1.1.65/LICENSE.txt';
export const KHRONOS_OPENXR_LOADER_APACHE_LICENSE_SHA256 =
  'd3910dee6fe9fe134856d76268fe82adb1ade1ecf51b3568b7da6b94894b88f3';
export const KHRONOS_OPENXR_LOADER_APACHE_LICENSE_BYTES = 10283;
export const KHRONOS_OPENXR_LOADER_APACHE_LICENSE_ORIGIN =
  'https://raw.githubusercontent.com/KhronosGroup/OpenXR-SDK-Source/release-1.1.65/LICENSES/Apache-2.0.txt';
const OPENXR_LOADER_KIND = 'khronos-openxr-loader-1.1.65';
const OPENXR_LOADER_VERSION = '1.1.65';
export const MAX_OPENXR_LOADER_NUPKG_BYTES = 48 * 1024 * 1024;
export const MAX_OPENXR_LOADER_DLL_BYTES = 16 * 1024 * 1024;
export const MAX_OPENXR_LOADER_LICENSE_BYTES = KHRONOS_OPENXR_LOADER_APACHE_LICENSE_BYTES;

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function normalizeZipKey(key) {
  return String(key).replace(/\\/g, '/').replace(/^\/+/, '');
}

function assertZipKeySafe(key) {
  const normalized = normalizeZipKey(key);
  if (!normalized || normalized.includes('..') || normalized.startsWith('/')) {
    throw new Error('OpenXR loader nupkg archive path unsafe');
  }
  return normalized;
}

export function verifyKhronosOpenXrLoaderLicenseText(text) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('OpenXR loader license text required');
  }
  const normalized = text.replace(/\r\n/g, '\n');
  if (/SPDX-License-Identifier:\s*Apache-2\.0/i.test(normalized)) {
    return 'apache-2.0-spdx';
  }
  if (/Apache License[\s\S]*Version 2\.0/i.test(normalized)) {
    return 'apache-2.0';
  }
  throw new Error('OpenXR loader license not in supported verified set');
}

export function assertOpenXrVulkanCargoArtifact(artifact) {
  if (!artifact?.features?.includes('openxr-vulkan')) {
    throw new Error('OpenXR Khronos loader packaging requires Cargo artifact with openxr-vulkan feature');
  }
}

export async function assertOpenXrKhronosLoaderNupkgPath(nupkgPath) {
  assert.ok(typeof nupkgPath === 'string' && isAbsolute(nupkgPath), 'openxr loader nupkg path must be absolute');
  const resolved = await realpath(nupkgPath);
  const st = await lstat(resolved);
  if (st.isSymbolicLink()) throw new Error('openxr loader nupkg must be a regular non-link file');
  if (!st.isFile()) throw new Error('openxr loader nupkg must be a regular file');
  if (basename(resolved) !== KHRONOS_OPENXR_LOADER_NUPKG_BASENAME) {
    throw new Error(`openxr loader input must be ${KHRONOS_OPENXR_LOADER_NUPKG_BASENAME}`);
  }
  if (st.size > MAX_OPENXR_LOADER_NUPKG_BYTES) {
    throw new Error('openxr loader nupkg exceeds size bound');
  }
  if (/\.dll$/i.test(resolved)) {
    throw new Error('openxr loader input must be Khronos nupkg, not a vendor DLL');
  }
  return resolved;
}

export function assertOpenXrLoaderStagingPathsDisjoint({ nupkgPath, destination, licensePath = undefined }) {
  assert.ok(typeof nupkgPath === 'string' && isAbsolute(nupkgPath), 'openxr loader nupkg path must be absolute');
  assert.ok(typeof destination === 'string' && destination.length > 0, 'destination required');
  if (licensePath !== undefined) {
    assert.ok(typeof licensePath === 'string' && isAbsolute(licensePath), 'openxr loader license path must be absolute');
  }
  const roots = [resolve(nupkgPath), resolve(destination)];
  if (licensePath !== undefined) roots.push(resolve(licensePath));
  for (let i = 0; i < roots.length; i++) {
    for (let j = i + 1; j < roots.length; j++) {
      if (absolutePathsOverlap(roots[i], roots[j])) {
        throw new Error('openxr loader staging paths overlap');
      }
    }
  }
}

function readWhitelistedZipMember(archive, memberPath) {
  const wanted = assertZipKeySafe(memberPath);
  const entries = unzipSync(archive);
  const matchKey = Object.keys(entries).find(key => normalizeZipKey(key) === wanted);
  if (!matchKey) throw new Error(`OpenXR loader nupkg lacks ${wanted}`);
  const body = Buffer.from(entries[matchKey]);
  if (body.length === 0) throw new Error(`OpenXR loader archive member empty: ${wanted}`);
  return body;
}

export function admitOpenXrKhronosLoaderLicenseFromBytes(
  licenseBytes,
  {
    sha256Pin = KHRONOS_OPENXR_LOADER_APACHE_LICENSE_SHA256,
    bytesPin = KHRONOS_OPENXR_LOADER_APACHE_LICENSE_BYTES,
  } = {},
) {
  if (!Buffer.isBuffer(licenseBytes)) {
    throw new Error('openxr loader license bytes required');
  }
  if (licenseBytes.length !== bytesPin) {
    throw new Error('openxr loader license byte length mismatch');
  }
  if (licenseBytes.length > MAX_OPENXR_LOADER_LICENSE_BYTES) {
    throw new Error('openxr loader license exceeds size bound');
  }
  const licenseSha256 = sha(licenseBytes);
  if (licenseSha256 !== sha256Pin) {
    throw new Error('openxr loader license sha256 mismatch');
  }
  const text = licenseBytes.toString('utf8');
  const verification = verifyKhronosOpenXrLoaderLicenseText(text);
  const license = {
    stagedPath: OPENXR_LOADER_LICENSE_PACKAGE_REL,
    origin: KHRONOS_OPENXR_LOADER_APACHE_LICENSE_ORIGIN,
    verification,
    bytes: licenseBytes.length,
    sha256: licenseSha256,
  };
  const result = { license, obligations: ['Include staged Apache-2.0 notice from pinned offline license bytes'] };
  Object.defineProperty(result, 'licenseBody', { value: licenseBytes, enumerable: false });
  return Object.freeze(result);
}

export async function assertOpenXrKhronosLoaderLicensePath(licensePath) {
  assert.ok(typeof licensePath === 'string' && isAbsolute(licensePath), 'openxr loader license path must be absolute');
  const resolvedInput = resolve(licensePath);
  const st = await lstat(resolvedInput);
  if (st.isSymbolicLink()) throw new Error('openxr loader license must be a regular non-link file');
  if (!st.isFile()) throw new Error('openxr loader license must be a regular file');
  const resolved = await realpath(resolvedInput);
  if (resolved !== resolvedInput) {
    throw new Error('openxr loader license path alias rejected');
  }
  if (st.size > MAX_OPENXR_LOADER_LICENSE_BYTES) {
    throw new Error('openxr loader license exceeds size bound');
  }
  return resolved;
}

export async function verifyOpenXrKhronosLoaderLicenseForDemoPackage(licensePath, options) {
  const resolved = await assertOpenXrKhronosLoaderLicensePath(licensePath);
  const licenseBytes = await readFile(resolved);
  const st = await lstat(resolved);
  if (licenseBytes.length !== st.size) {
    throw new Error('openxr loader license size changed during read');
  }
  return admitOpenXrKhronosLoaderLicenseFromBytes(licenseBytes, options);
}

export function attachOpenXrKhronosLoaderLicense(loaderAdmitted, licenseAdmitted) {
  assertAdmittedOpenXrKhronosLoaderSnapshot(loaderAdmitted);
  if (!licenseAdmitted?.license || !Buffer.isBuffer(licenseAdmitted.licenseBody)) {
    throw new Error('openxr loader license admitted snapshot required');
  }
  const obligations = [...loaderAdmitted.obligations];
  const result = {
    kind: loaderAdmitted.kind,
    version: loaderAdmitted.version,
    nupkgBasename: loaderAdmitted.nupkgBasename,
    nupkgSha256: loaderAdmitted.nupkgSha256,
    loader: { ...loaderAdmitted.loader },
    license: { ...licenseAdmitted.license },
    obligations,
  };
  Object.defineProperty(result, 'loaderBody', { value: loaderAdmitted.loaderBody, enumerable: false });
  Object.defineProperty(result, 'licenseBody', { value: licenseAdmitted.licenseBody, enumerable: false });
  return Object.freeze(result);
}

/**
 * Validate pinned nupkg bytes, extract the official loader DLL, and optionally admit a verified license.
 */
export function admitOpenXrKhronosLoaderFromNupkgBytes(
  nupkgBytes,
  { sha256Pin = KHRONOS_OPENXR_LOADER_NUPKG_SHA256 } = {},
) {
  if (!Buffer.isBuffer(nupkgBytes)) {
    throw new Error('openxr loader nupkg bytes required');
  }
  if (nupkgBytes.length > MAX_OPENXR_LOADER_NUPKG_BYTES) {
    throw new Error('openxr loader nupkg exceeds size bound');
  }
  const nupkgSha256 = sha(nupkgBytes);
  if (nupkgSha256 !== sha256Pin) {
    throw new Error('openxr loader nupkg sha256 mismatch');
  }
  const loaderBody = readWhitelistedZipMember(nupkgBytes, KHRONOS_OPENXR_LOADER_ARCHIVE_MEMBER);
  if (loaderBody.length > MAX_OPENXR_LOADER_DLL_BYTES) {
    throw new Error('openxr loader dll exceeds size bound');
  }
  assertWindowsX64Dll(loaderBody);
  const loaderRow = {
    name: OPENXR_LOADER_DLL_NAME,
    bytes: loaderBody.length,
    sha256: sha(loaderBody),
    archiveMember: KHRONOS_OPENXR_LOADER_ARCHIVE_MEMBER,
  };
  const result = {
    kind: OPENXR_LOADER_KIND,
    version: OPENXR_LOADER_VERSION,
    nupkgBasename: KHRONOS_OPENXR_LOADER_NUPKG_BASENAME,
    nupkgSha256,
    loader: loaderRow,
    license: null,
    obligations: [
      'Redistribute only the Khronos OpenXR loader taken from OpenXR.Loader.1.1.65.nupkg',
      'Include the staged license notice when explicit offline Apache-2.0 license verification succeeded',
      'Do not substitute vendor or Steam openxr_loader.dll in demo packaging',
    ],
  };
  Object.defineProperty(result, 'loaderBody', { value: loaderBody, enumerable: false });
  return Object.freeze(result);
}

export async function verifyOpenXrKhronosLoaderForDemoPackage(
  nupkgPath,
  {
    licensePath = undefined,
    licenseVerifyOptions = undefined,
    ...nupkgOptions
  } = {},
) {
  const resolved = await assertOpenXrKhronosLoaderNupkgPath(nupkgPath);
  const nupkgBytes = await readFile(resolved);
  const st = await lstat(resolved);
  if (nupkgBytes.length !== st.size) {
    throw new Error('openxr loader nupkg size changed during read');
  }
  let admitted = admitOpenXrKhronosLoaderFromNupkgBytes(nupkgBytes, nupkgOptions);
  if (licensePath !== undefined) {
    const licenseAdmitted = await verifyOpenXrKhronosLoaderLicenseForDemoPackage(
      licensePath,
      licenseVerifyOptions,
    );
    admitted = attachOpenXrKhronosLoaderLicense(admitted, licenseAdmitted);
  }
  return admitted;
}

export function assertAdmittedOpenXrKhronosLoaderSnapshot(admitted) {
  if (!admitted || typeof admitted !== 'object') throw new Error('openxr loader admitted snapshot required');
  if (admitted.kind !== OPENXR_LOADER_KIND) throw new Error('openxr loader admitted kind contract');
  const loaderBody = admitted.loaderBody;
  if (!Buffer.isBuffer(loaderBody)) throw new Error('openxr loader admitted body contract');
  assertWindowsX64Dll(loaderBody);
  if (admitted.loader.sha256 !== sha(loaderBody)) throw new Error('openxr loader admitted sha contract');
  if (admitted.license) {
    const licenseBody = admitted.licenseBody;
    if (!Buffer.isBuffer(licenseBody)) throw new Error('openxr loader license body contract');
    if (admitted.license.sha256 !== sha(licenseBody)) throw new Error('openxr loader license sha contract');
    verifyKhronosOpenXrLoaderLicenseText(licenseBody.toString('utf8'));
  }
}

export async function stageOpenXrKhronosLoader({ destination, admitted }) {
  assert.ok(typeof destination === 'string' && destination.length > 0);
  assertAdmittedOpenXrKhronosLoaderSnapshot(admitted);
  const dest = resolve(destination);
  const loaderTarget = join(dest, OPENXR_LOADER_DLL_NAME);
  await writeFile(loaderTarget, admitted.loaderBody);
  const stagedLoader = await readFile(loaderTarget);
  if (!stagedLoader.equals(admitted.loaderBody)) throw new Error('openxr loader staged bytes mismatch');
  let licenseStaged = null;
  if (admitted.license && admitted.licenseBody) {
    const licenseTarget = join(dest, admitted.license.stagedPath);
    if (absolutePathsOverlap(loaderTarget, licenseTarget)) {
      throw new Error('openxr loader staging targets overlap');
    }
    await mkdir(dirname(licenseTarget), { recursive: true });
    await writeFile(licenseTarget, admitted.licenseBody);
    const stagedLicense = await readFile(licenseTarget);
    if (!stagedLicense.equals(admitted.licenseBody)) throw new Error('openxr loader license staged bytes mismatch');
    licenseStaged = { ...admitted.license };
  }
  return Object.freeze({
    kind: admitted.kind,
    version: admitted.version,
    nupkgBasename: admitted.nupkgBasename,
    nupkgSha256: admitted.nupkgSha256,
    loader: { ...admitted.loader },
    license: licenseStaged,
    obligations: [...admitted.obligations],
  });
}

/** Test helper: build a minimal nupkg zip for unit tests (not the official Khronos bytes). */
export function buildFixtureOpenXrLoaderNupkg({
  loaderBody,
  licenseText = 'SPDX-License-Identifier: Apache-2.0\n',
  licenseMember = 'LICENSE.txt',
  omitLicense = false,
  wrongLoaderMember = false,
} = {}) {
  const body = loaderBody ?? Buffer.from('fixture-openxr-loader');
  const entries = {};
  const member = wrongLoaderMember ? 'vendor/openxr_loader.dll' : KHRONOS_OPENXR_LOADER_ARCHIVE_MEMBER;
  entries[member] = body;
  if (!omitLicense) entries[licenseMember] = Buffer.from(licenseText, 'utf8');
  return Buffer.from(zipSync(entries, { level: 0 }));
}