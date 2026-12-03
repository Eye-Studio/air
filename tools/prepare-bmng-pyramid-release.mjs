import { resolve, join } from 'node:path';
import { verifyBmngPyramidPack } from './bmng-pyramid-pack.mjs';
import { cookBmngPyramid } from './cook-bmng-pyramid.mjs';
import { prepareBmngRelease } from './prepare-bmng-release.mjs';

export async function prepareBmngPyramidRelease({ root, onProgress = console.log, verifyOnly = false } = {}) {
  root = resolve(root || 'assets/world/imagery/nasa-bmng-august');
  try {
    const result = await verifyBmngPyramidPack(join(root, 'tiles-lod'));
    onProgress('Reusing complete SHA-verified BMNG level pyramid'); return result;
  } catch (error) {
    if (verifyOnly) throw error;
    onProgress(`Preparing BMNG level pyramid: ${error.message}`);
  }
  await prepareBmngRelease({ root, onProgress });
  await cookBmngPyramid(root, { onProgress });
  return verifyBmngPyramidPack(join(root, 'tiles-lod'));
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  console.log(JSON.stringify(await prepareBmngPyramidRelease({ root: process.argv[2] })));
}
