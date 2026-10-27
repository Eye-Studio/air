import { mkdir, link, copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';

// Local static hosts need real v2 paths. Reuse v3 level7 file inodes, not677MB
// of copied data. Production nginx aliases the same paths without these links.
export async function createBmngCompatibility(root, { makeDirectory = mkdir, linkFile = link,
  copy = copyFile, read = readFile } = {}) {
  const source = join(root, 'tiles-lod'), target = join(root, 'tiles');
  const manifest = await read(join(source, 'base-manifest.json'));
  if (manifest.length !== BMNG_PACK.bytes || createHash('sha256').update(manifest).digest('hex') !== BMNG_PACK.sha256) throw Error('Compatibility base manifest SHA');
  await makeDirectory(join(target, 'columns/7'), { recursive: true });
  await copy(join(source, 'base-manifest.json'), join(target, 'manifest.json'), constants.COPYFILE_EXCL);
  let links = 0;
  for (let x = 0; x < 256; x++) {
    await makeDirectory(join(target, `7/${x}`), { recursive: true });
    const column = `columns/7/${x}.json`;
    await linkFile(join(source, column), join(target, column)); links++;
    for (let y = 0; y < 128; y++) {
      const file = `7/${x}/${y}.jpg`;
      await linkFile(join(source, file), join(target, file)); links++;
    }
  }
  return { links, copiedManifestBytes: manifest.length };
}
