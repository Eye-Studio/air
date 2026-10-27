import { mkdir, readFile, readdir, lstat, writeFile, statfs } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { replaceFile } from './replace-file.mjs';

const MiB = 1024 * 1024;
async function availableBytes(root) {
  const info = await statfs(root);
  return info.bavail * info.bsize;
}

async function storedBytes(root) {
  let bytes = 0, entries = 0;
  const directories = [root];
  while (directories.length) {
    const directory = directories.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (++entries > 100000) throw Error('Detail storage scan entry budget');
      const path = join(directory, entry.name), info = await lstat(path);
      if (info.isSymbolicLink()) throw Error('Detail storage must not contain symbolic links');
      if (info.isDirectory()) directories.push(path);
      else if (info.isFile()) {
        bytes += info.size;
        if (!Number.isSafeInteger(bytes)) throw Error('Detail storage size overflow');
      } else throw Error('Unsupported detail storage entry');
    }
  }
  return bytes;
}

/** Single-writer permanent volume policy; refusals never evict geographic assets. */
export function createDetailAdmission({ root, maxStorageBytes = 8192 * MiB,
  reserveBytes = 320 * MiB, maxPreparations = 12, periodMs = 3600000,
  minimumFreeBytes = 512 * MiB, now = Date.now, freeBytes = availableBytes } = {}) {
  if (typeof root !== 'string' || !root || typeof now !== 'function' || typeof freeBytes !== 'function') {
    throw TypeError('Detail admission ports');
  }
  if (![maxStorageBytes, reserveBytes, maxPreparations, periodMs, minimumFreeBytes].every(Number.isSafeInteger)
    || maxStorageBytes < 1 || reserveBytes < 1 || reserveBytes > maxStorageBytes
    || maxPreparations < 1 || maxPreparations > 1000 || periodMs < 1 || periodMs > 31 * 86400000
    || minimumFreeBytes < 0 || !Number.isSafeInteger(reserveBytes + minimumFreeBytes)) throw RangeError('Detail admission policy');
  root = resolve(root);
  const ledger = join(root, '.admission.json');
  let tail = Promise.resolve();

  async function claim() {
    await mkdir(root, { recursive: true });
    if ((await lstat(root)).isSymbolicLink()) throw Error('Detail storage root must not be a symbolic link');
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0) throw Error('Detail admission clock');
    let claims = [];
    try {
      const info = await lstat(ledger);
      if (!info.isFile() || info.isSymbolicLink()) throw Error('Detail admission ledger must be a regular file');
      if (info.size > 65536) throw Error('Detail admission ledger budget');
      const previous = JSON.parse(await readFile(ledger, 'utf8'));
      if (previous.version !== 1 || !Array.isArray(previous.claims) || previous.claims.length > 1000
        || previous.claims.some(value => !Number.isSafeInteger(value) || value < 0)) {
        throw Error('Detail admission ledger invalid');
      }
      // Clock rollback retains future reservations rather than granting more work.
      claims = previous.claims.filter(value => value > time - periodMs);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (claims.length >= maxPreparations) return { allowed: false, reason: 'rate' };
    const used = await storedBytes(root);
    if (used > maxStorageBytes - reserveBytes) return { allowed: false, reason: 'storage' };
    const available = await freeBytes(root);
    if (!Number.isSafeInteger(available) || available < 0) throw Error('Detail filesystem free space unavailable');
    if (available < reserveBytes + minimumFreeBytes) return { allowed: false, reason: 'free-space' };
    // Claim BEFORE starting the cooker, including failed attempts and restarts.
    const temporary = join(root, `.admission-${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify({ version: 1, claims: [...claims, time] }) + '\n', { flag: 'wx' });
    await replaceFile(temporary, ledger);
    return { allowed: true };
  }

  return {
    claim() {
      const task = tail.then(claim);
      tail = task.catch(() => {});
      return task;
    },
  };
}
