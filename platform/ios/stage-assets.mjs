import {
  lstat as fsLstat,
  mkdtemp as fsMkdtemp,
  readFile as fsReadFile,
  realpath as fsRealpath,
  rename as fsRename,
  rm as fsRm,
} from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageNativeRuntimeAssets } from '../../tools/native-runtime-assets-package.mjs';

const defaultBuildRoot = path.resolve(import.meta.dirname, 'build');

const samePath = (left, right) => process.platform === 'win32'
  ? left.toLowerCase() === right.toLowerCase() : left === right;

const inside = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** Lexical + realpath confinement under platform/ios/build; reject link aliases. */
export async function assertCanonicalIosBuildOutput(output, {
  buildRoot = defaultBuildRoot,
  lstat = fsLstat,
  realpath = fsRealpath,
} = {}) {
  output = path.resolve(output);
  buildRoot = path.resolve(buildRoot);
  if (!inside(buildRoot, output)) throw Error('Expected generated iOS build directory');

  const rootStat = await lstat(buildRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw Error('iOS build root alias rejected');
  }
  const buildReal = await realpath(buildRoot);
  if (!samePath(buildReal, buildRoot)) throw Error('iOS build root alias rejected');

  let cursor = buildRoot;
  for (const part of path.relative(buildRoot, output).split(path.sep)) {
    cursor = path.join(cursor, part);
    const stat = await lstat(cursor);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw Error('Linked/non-directory iOS build path');
    }
  }
  const outputReal = await realpath(output);
  if (!inside(buildReal, outputReal)) throw Error('iOS build output escaped generated root');
  return { output, outputReal, buildRoot, buildReal };
}

async function removeOwnedConfined(target, confineReal, { lstat, realpath, rm }) {
  const resolved = path.resolve(target);
  if (!inside(confineReal, resolved) && !samePath(confineReal, resolved)) {
    throw Error('Cleanup escaped confinement');
  }
  let stat;
  try { stat = await lstat(resolved); } catch (error) {
    if (error && error.code === 'ENOENT') return;
    throw error;
  }
  if (stat.isSymbolicLink()) throw Error('Refuse cleaning linked path');
  const actual = await realpath(resolved);
  if (!inside(confineReal, actual) && !samePath(confineReal, actual)) {
    throw Error('Cleanup realpath escaped confinement');
  }
  await rm(actual, { recursive: true, force: true });
}

/**
 * Publish shared runtime payload under a generated iOS build directory.
 * Stages into an owned temp dir, swaps with backup rename, restores on failure.
 * CLI and stageNativeRuntimeAssets contract unchanged.
 */
export async function stageIosBuildAssets(output, {
  buildRoot = defaultBuildRoot,
  stageAssets = stageNativeRuntimeAssets,
  readFile = fsReadFile,
  rename = fsRename,
  rm = fsRm,
  mkdtemp = fsMkdtemp,
  lstat = fsLstat,
  realpath = fsRealpath,
} = {}) {
  const io = { lstat, realpath, rm };
  const { output: out, outputReal } = await assertCanonicalIosBuildOutput(output, {
    buildRoot, lstat, realpath,
  });

  const rocket = JSON.parse(await readFile(path.join(out, 'rocket-mission.json'), 'utf8'));
  const livePayload = path.join(out, 'payload');
  const staging = await mkdtemp(path.join(out, '.assets-'));
  await assertCanonicalIosBuildOutput(staging, { buildRoot, lstat, realpath });

  const stagedPayload = path.join(staging, 'payload');
  const backupPayload = path.join(staging, 'payload-backup');
  let backedUp = false;

  try {
    await stageAssets({ destination: stagedPayload, rocket });
    const stagedStat = await lstat(stagedPayload);
    if (stagedStat.isSymbolicLink() || !stagedStat.isDirectory()) {
      throw Error('Staged payload must be a real directory');
    }
    if (!inside(outputReal, await realpath(stagedPayload))) {
      throw Error('Staged payload escaped output');
    }

    let liveExists = false;
    try {
      const liveStat = await lstat(livePayload);
      if (liveStat.isSymbolicLink() || !liveStat.isDirectory()) {
        throw Error('Refuse replacing linked/non-directory payload');
      }
      liveExists = true;
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }

    if (liveExists) {
      await rename(livePayload, backupPayload);
      backedUp = true;
    }
    try {
      await rename(stagedPayload, livePayload);
    } catch (error) {
      if (backedUp) {
        await rename(backupPayload, livePayload);
        backedUp = false;
      }
      throw error;
    }
    await removeOwnedConfined(staging, outputReal, io);
    return { output: out, payload: livePayload };
  } catch (error) {
    // If restore failed, backedUp stays true and staging keeps payload-backup.
    if (!backedUp) {
      try { await removeOwnedConfined(staging, outputReal, io); } catch { /* prefer original error */ }
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await stageIosBuildAssets(process.argv[2]);
}
