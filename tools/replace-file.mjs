import { rename } from 'node:fs/promises';

/** Windows readers/scanners may briefly deny replacement; never delete the old file. */
export async function replaceFile(source, destination, { replace = rename, platform = process.platform,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { await replace(source, destination); return; }
    catch (error) {
      if (platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 8) throw error;
      await wait(Math.min(10 * 2 ** attempt, 80));
    }
  }
}
