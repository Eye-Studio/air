/** Opt-in Windows demo staging for a trusted DXC redistributable DLL pair beside GROUND.exe. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { absolutePathsOverlap } from './native-bmng-pyramid-stage.mjs';

export const DXC_COMPILER_DLL = 'dxcompiler.dll';
export const DXC_VALIDATOR_DLL = 'dxil.dll';
const IMAGE_FILE_DLL = 0x2000;
export const MAX_DXC_DLL_BYTES = 96 * 1024 * 1024;

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function assertWindowsX64Dll(bytes) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new Error('DXC DLL bytes required');
  }
  if (bytes.length < 64) throw new Error('Expected Windows x64 PE32+ DLL');
  if (bytes.length > MAX_DXC_DLL_BYTES) throw new Error('DXC DLL exceeds size bound');
  if (bytes.readUInt16LE(0) !== 0x5a4d) throw new Error('Expected Windows x64 PE32+ DLL');
  const pe = bytes.readUInt32LE(0x3c);
  if (pe > bytes.length - 26 || bytes.readUInt32LE(pe) !== 0x4550) {
    throw new Error('Expected Windows x64 PE32+ DLL');
  }
  if (bytes.readUInt16LE(pe + 4) !== 0x8664) {
    throw new Error('Expected Windows x64 PE32+ DLL');
  }
  if ((bytes.readUInt16LE(pe + 22) & IMAGE_FILE_DLL) === 0) {
    throw new Error('Expected PE DLL image (IMAGE_FILE_DLL)');
  }
  if (bytes.readUInt16LE(pe + 24) !== 0x20b) {
    throw new Error('Expected Windows x64 PE32+ DLL');
  }
}

export async function assertDxcRuntimeSourceDir(dxcRuntimeDir) {
  assert.ok(typeof dxcRuntimeDir === 'string' && isAbsolute(dxcRuntimeDir),
    'dxc runtime dir must be absolute');
  const resolved = await realpath(dxcRuntimeDir);
  if (!(await lstat(resolved)).isDirectory()) {
    throw new Error('dxc runtime dir must be a directory');
  }
  return resolved;
}

export function assertDxcStagingPathsDisjoint({ dxcRuntimeDir, destination }) {
  assert.ok(typeof dxcRuntimeDir === 'string' && isAbsolute(dxcRuntimeDir), 'dxc runtime dir must be absolute');
  assert.ok(typeof destination === 'string' && destination.length > 0, 'destination required');
  const roots = [resolve(dxcRuntimeDir), resolve(destination)];
  for (let i = 0; i < roots.length; i++) {
    for (let j = i + 1; j < roots.length; j++) {
      if (absolutePathsOverlap(roots[i], roots[j])) {
        throw new Error('dxc runtime staging paths overlap');
      }
    }
  }
}

async function requireRegularDllFile(directory, name) {
  const filePath = join(directory, name);
  const st = await lstat(filePath);
  if (st.isSymbolicLink()) {
    throw new Error(`DXC file must be a regular non-link file: ${name}`);
  }
  if (!st.isFile()) {
    throw new Error(`DXC file is not a regular file: ${name}`);
  }
  if (st.size > MAX_DXC_DLL_BYTES) {
    throw new Error(`DXC DLL exceeds size bound: ${name}`);
  }
  const body = await readFile(filePath);
  if (body.length !== st.size) {
    throw new Error(`DXC DLL size changed during read: ${name}`);
  }
  assertWindowsX64Dll(body);
  return body;
}

/**
 * Read, bound-check and hash both DLLs before any demo package destination exists.
 * Manifest-safe rows omit source paths; bodies are non-enumerable for staging.
 */
export async function verifyDxcPairForDemoPackage(dxcRuntimeDir) {
  const directory = await assertDxcRuntimeSourceDir(dxcRuntimeDir);
  const compilerBody = await requireRegularDllFile(directory, DXC_COMPILER_DLL);
  const validatorBody = await requireRegularDllFile(directory, DXC_VALIDATOR_DLL);
  const files = [
    { name: DXC_COMPILER_DLL, bytes: compilerBody.length, sha256: sha(compilerBody) },
    { name: DXC_VALIDATOR_DLL, bytes: validatorBody.length, sha256: sha(validatorBody) },
  ];
  const result = {
    kind: 'dxc-redistributable-pair',
    files,
    totalBytes: files[0].bytes + files[1].bytes,
  };
  Object.defineProperty(result, 'compilerBody', { value: compilerBody, enumerable: false });
  Object.defineProperty(result, 'validatorBody', { value: validatorBody, enumerable: false });
  return Object.freeze(result);
}

export function assertAdmittedDxcRuntimeSnapshot(admitted) {
  if (!admitted || typeof admitted !== 'object') {
    throw new Error('dxc runtime admitted snapshot required');
  }
  if (admitted.kind !== 'dxc-redistributable-pair') {
    throw new Error('dxc runtime admitted kind contract');
  }
  if (!Array.isArray(admitted.files) || admitted.files.length !== 2) {
    throw new Error('dxc runtime admitted files contract');
  }
  const compilerBody = admitted.compilerBody;
  const validatorBody = admitted.validatorBody;
  if (!Buffer.isBuffer(compilerBody) || !Buffer.isBuffer(validatorBody)) {
    throw new Error('dxc runtime admitted bodies contract');
  }
  const expected = [DXC_COMPILER_DLL, DXC_VALIDATOR_DLL];
  for (let i = 0; i < 2; i++) {
    const row = admitted.files[i];
    const body = i === 0 ? compilerBody : validatorBody;
    if (row.name !== expected[i]) throw new Error(`dxc runtime admitted name contract: ${expected[i]}`);
    if (row.bytes !== body.length) throw new Error(`dxc runtime admitted size contract: ${expected[i]}`);
    if (row.sha256 !== sha(body)) throw new Error(`dxc runtime admitted sha contract: ${expected[i]}`);
    assertWindowsX64Dll(body);
  }
}

/** Stage validated bytes beside GROUND.exe using the admitted snapshot only. */
export async function stageDxcRuntimePair({ destination, admitted }) {
  assert.ok(typeof destination === 'string' && destination.length > 0);
  assertAdmittedDxcRuntimeSnapshot(admitted);
  const dest = resolve(destination);
  const compilerTarget = join(dest, DXC_COMPILER_DLL);
  const validatorTarget = join(dest, DXC_VALIDATOR_DLL);
  if (absolutePathsOverlap(compilerTarget, validatorTarget)) {
    throw new Error('dxc runtime staging targets overlap');
  }
  await writeFile(compilerTarget, admitted.compilerBody);
  await writeFile(validatorTarget, admitted.validatorBody);
  const stagedCompiler = await readFile(compilerTarget);
  const stagedValidator = await readFile(validatorTarget);
  if (!stagedCompiler.equals(admitted.compilerBody) || !stagedValidator.equals(admitted.validatorBody)) {
    throw new Error('dxc runtime staged bytes mismatch');
  }
  return Object.freeze({
    kind: admitted.kind,
    files: admitted.files.map(row => ({ ...row })),
    totalBytes: admitted.totalBytes,
  });
}