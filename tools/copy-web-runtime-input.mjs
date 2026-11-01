import { cp, lstat, mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export async function copyWebRuntimeInput(from, to, { required = false, filter, allowedLinkedDirectories = [] } = {}) {
  try {
    await stat(from);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    if (required) throw new Error(`Required runtime input disappeared during build: ${from}`);
    return false;
  }
  const declaredLinks = new Set(allowedLinkedDirectories.map(path => resolve(path)));
  await mkdir(dirname(to), { recursive: true });
  // Release artifacts contain bytes, never links back to a developer's asset store.
  await cp(from, to, { recursive: true, dereference: true,
    async filter(source, destination) {
      if (filter && !await filter(source, destination)) return false;
      if ((await lstat(source)).isSymbolicLink()) {
        if (!declaredLinks.has(resolve(source)) || !(await stat(source)).isDirectory()) {
          throw new Error(`Undeclared runtime asset link: ${source}`);
        }
      }
      return true;
    },
  });
  return true;
}
