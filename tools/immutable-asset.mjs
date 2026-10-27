import { mkdir, writeFile, readFile, stat, link, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

/** Publish a closed, complete file without replacing an existing permanent asset. */
export async function writeImmutableAsset(path, bytes) {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `.asset-${randomUUID()}.tmp`);
  await writeFile(temporary, bytes, { flag: 'wx' });
  try {
    try { await link(temporary, path); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if ((await stat(path)).size !== bytes.length || hash(await readFile(path)) !== hash(bytes)) {
        throw Error('Foreign existing immutable asset');
      }
    }
  } finally {
    // Only the unique temporary file created by this invocation is removed.
    await unlink(temporary);
  }
}
