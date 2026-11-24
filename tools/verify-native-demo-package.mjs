import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assetId } from './native-runtime-asset-inventory.mjs';

const MANIFEST_NAME = 'package-manifest.json';
const MANIFEST_LIMIT = 1024 * 1024;
const ENTRY_LIMIT = 256 * 1024 * 1024;
const TOTAL_LIMIT = 512 * 1024 * 1024;
const MAX_ENTRIES = 2048;
const MAX_WALK = 10000;
const SHA = /^[a-f0-9]{64}$/;
const KIND = new Set(['executable', 'asset', 'existing-provenance']);

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** Lexical package-relative path for the staging allowlist; never resolves links. */
export function packageEntryPath(value, kind) {
  if (typeof value !== 'string' || /[\\:\0]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw Error('Invalid package entry path');
  }
  if (kind === 'executable') {
    if (value !== 'GROUND.exe') throw Error('Invalid executable package path');
    return value;
  }
  if (kind === 'asset') return assetId(value);
  if (kind === 'existing-provenance') {
    if (!value.startsWith('notices/')) throw Error('Invalid provenance package path');
    assetId(value.slice('notices/'.length));
    return value;
  }
  throw Error('Invalid package entry kind');
}

async function assertNonsymlinkDirectory(directory) {
  const info = await lstat(directory);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw Error('Package root must be a nonsymlink directory');
  }
}

/** Walk each path component with lstat so reparse/junction escapes fail closed. */
async function assertRegularFile(root, relative) {
  const parts = relative.split('/');
  let cursor = root;
  for (let i = 0; i < parts.length; i++) {
    cursor = path.join(cursor, parts[i]);
    const info = await lstat(cursor);
    if (info.isSymbolicLink()) throw Error(`Linked path rejected: ${relative}`);
    if (i < parts.length - 1) {
      if (!info.isDirectory()) throw Error(`Expected directory: ${relative}`);
    } else if (!info.isFile()) {
      throw Error(`Expected regular file: ${relative}`);
    }
  }
  return cursor;
}

async function listRegularFiles(root) {
  const files = [];
  const stack = [['', root]];
  let seen = 0;
  while (stack.length) {
    const [prefix, directory] = stack.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (++seen > MAX_WALK) throw Error('Package inventory entry budget');
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(directory, entry.name);
      // Dirent link metadata is incomplete on some hosts; always lstat.
      const info = await lstat(full);
      if (info.isSymbolicLink()) throw Error(`Linked path rejected: ${relative}`);
      if (info.isDirectory()) stack.push([relative, full]);
      else if (info.isFile()) files.push(relative.split(path.sep).join('/'));
      else throw Error(`Unsupported package entry: ${relative}`);
    }
  }
  return files.sort();
}

function parseManifest(bytes) {
  if (!(bytes instanceof Uint8Array) && !Buffer.isBuffer(bytes)) {
    throw Error('Manifest bytes required');
  }
  if (bytes.length < 2 || bytes.length > MANIFEST_LIMIT) throw Error('Manifest exceeds budget');
  let manifest;
  try { manifest = JSON.parse(Buffer.from(bytes).toString('utf8')); }
  catch { throw Error('Manifest JSON'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw Error('Manifest object required');
  }
  if (manifest.schemaVersion !== 1 || manifest.kind !== 'ground-windows-demo-staging') {
    throw Error('Unsupported Windows demo package manifest');
  }
  if (manifest.publicationReady !== false) {
    throw Error('Staging package must remain publicationReady:false');
  }
  if (typeof manifest.sourceIdentity !== 'string'
    || !/not embedded binary source attestation/i.test(manifest.sourceIdentity)) {
    throw Error('Manifest lacks honest staging sourceIdentity');
  }
  if (typeof manifest.stagingRevision !== 'string' || !manifest.stagingRevision
    || typeof manifest.sourceDirty !== 'boolean'
    || typeof manifest.cargoReportSha256 !== 'string' || !SHA.test(manifest.cargoReportSha256)
    || !manifest.artifact || typeof manifest.artifact !== 'object' || Array.isArray(manifest.artifact)
    || !Array.isArray(manifest.openGates) || manifest.openGates.length < 1
    || manifest.openGates.some(gate => typeof gate !== 'string' || !gate)
    || !Array.isArray(manifest.entries) || manifest.entries.length < 1
    || manifest.entries.length > MAX_ENTRIES) {
    throw Error('Malformed Windows demo package manifest');
  }
  if (manifest.dependencyAudit != null) {
    if (typeof manifest.dependencyAudit !== 'object' || Array.isArray(manifest.dependencyAudit)
      || manifest.dependencyAudit.publicationReady !== false) {
      throw Error('dependencyAudit must keep publicationReady:false');
    }
  }
  const names = new Set();
  let total = 0;
  const entries = [];
  for (const entry of manifest.entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !KIND.has(entry.kind)
      || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > ENTRY_LIMIT
      || typeof entry.sha256 !== 'string' || !SHA.test(entry.sha256)) {
      throw Error('Malformed package entry');
    }
    const relative = packageEntryPath(entry.path, entry.kind);
    if (relative === MANIFEST_NAME || names.has(relative)) {
      throw Error(`Duplicate or reserved package path: ${relative}`);
    }
    names.add(relative);
    total += entry.bytes;
    if (total > TOTAL_LIMIT) throw Error('Package exceeds size budget');
    entries.push({ path: relative, kind: entry.kind, bytes: entry.bytes, sha256: entry.sha256 });
  }
  return {
    schemaVersion: 1,
    kind: manifest.kind,
    publicationReady: false,
    stagingRevision: manifest.stagingRevision,
    sourceIdentity: manifest.sourceIdentity,
    sourceDirty: manifest.sourceDirty,
    cargoReportSha256: manifest.cargoReportSha256,
    artifact: manifest.artifact,
    openGates: [...manifest.openGates],
    dependencyAudit: manifest.dependencyAudit ?? null,
    entries,
  };
}

/** Read-only integrity check for a staged ground-windows-demo-staging directory. */
export async function verifyNativeDemoPackage(directory) {
  if (typeof directory !== 'string' || !directory) throw Error('Package directory required');
  const root = path.resolve(directory);
  await assertNonsymlinkDirectory(root);

  const manifestPath = path.join(root, MANIFEST_NAME);
  const manifestInfo = await lstat(manifestPath);
  if (manifestInfo.isSymbolicLink() || !manifestInfo.isFile()) {
    throw Error('package-manifest.json must be a regular nonsymlink file');
  }
  if (manifestInfo.size > MANIFEST_LIMIT) throw Error('Manifest exceeds budget');
  // Validate the complete allowlist before reading any declared payload path.
  const declared = parseManifest(await readFile(manifestPath));

  const expected = new Set([...declared.entries.map(entry => entry.path), MANIFEST_NAME]);
  const onDisk = await listRegularFiles(root);
  const extras = onDisk.filter(file => !expected.has(file));
  const omissions = [...expected].filter(file => !onDisk.includes(file)).sort();
  if (extras.length || omissions.length) {
    throw Error(`Package inventory mismatch; extras=${extras.join(',') || '-'} omissions=${omissions.join(',') || '-'}`);
  }

  const checked = [];
  let bytes = 0;
  for (const entry of declared.entries) {
    const file = await assertRegularFile(root, entry.path);
    const payload = await readFile(file);
    if (payload.length !== entry.bytes || sha256(payload) !== entry.sha256) {
      throw Error(`Package integrity: ${entry.path}`);
    }
    bytes += payload.length;
    checked.push({ path: entry.path, kind: entry.kind, bytes: entry.bytes, sha256: entry.sha256 });
  }

  return {
    directory: root,
    schemaVersion: declared.schemaVersion,
    kind: declared.kind,
    publicationReady: false,
    stagingRevision: declared.stagingRevision,
    sourceIdentity: declared.sourceIdentity,
    sourceDirty: declared.sourceDirty,
    cargoReportSha256: declared.cargoReportSha256,
    artifact: declared.artifact,
    openGates: declared.openGates,
    dependencyAudit: declared.dependencyAudit,
    entries: checked,
    files: checked.length,
    bytes,
    scope: 'Read-only allowlisted inventory, size and SHA-256; not runtime, rights, launch, install or store acceptance',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) {
    console.error('Usage: node tools/verify-native-demo-package.mjs <package-directory>');
    process.exitCode = 1;
  } else {
    verifyNativeDemoPackage(process.argv[2])
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
