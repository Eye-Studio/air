import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';

const linear = byte => { const x = byte / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };
const encode = x => Math.round(255 * (x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055));

async function image(path) {
  if ((await stat(path)).size > 2 * 1024 * 1024) throw Error('Parent verification JPEG budget');
  const result = jpeg.decode(await readFile(path), { useTArray: true, maxResolutionInMP: 1, maxMemoryUsageInMB: 32 });
  if (result.width !== 512 || result.height !== 512) throw Error('Parent verification dimensions');
  return result;
}

// Independently read source-child texels, not the production downsampler.
export async function verifyBmngParentSamples(root, levels = [1, 2, 3, 4, 5, 6]) {
  if (!Array.isArray(levels) || !levels.length || levels.some(z => !Number.isInteger(z) || z < 1 || z > 6)) throw Error('Parent verification levels');
  const reports = [];
  for (const z of levels) {
    const rows = 2 ** z, cols = rows * 2;
    let channels = 0, maxError = 0, sumError = 0;
    for (const [x, y] of [[0, 0], [Math.floor(cols * .53), Math.floor(rows * .38)], [cols - 1, rows - 1]]) {
      const parent = await image(join(root, `${z}/${x}/${y}.jpg`)), children = [];
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        children.push(await image(join(root, `${z + 1}/${x * 2 + dx}/${y * 2 + dy}.jpg`)));
      }
      for (const [px, py] of [[0, 0], [255, 255], [256, 256], [511, 511]]) {
        const child = children[Math.floor(py / 256) * 2 + Math.floor(px / 256)];
        const sx = px % 256 * 2, sy = py % 256 * 2;
        for (let channel = 0; channel < 3; channel++) {
          let sum = 0;
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            sum += linear(child.data[((sy + dy) * 512 + sx + dx) * 4 + channel]);
          }
          const error = Math.abs(parent.data[(py * 512 + px) * 4 + channel] - encode(sum / 4));
          maxError = Math.max(maxError, error); sumError += error; channels++;
        }
      }
    }
    const meanError = sumError / channels;
    if (maxError > 45 || meanError > 12) throw Error(`Pyramid z${z} source-color error max${maxError}/mean${meanError}`);
    reports.push({ zoom: z, channels, maxError, meanError });
  }
  return { status: 'PASS', reports, scope: 'Lossy parent JPEG point/color checks only; not exhaustive spatial quality, GPU sampling or FPS' };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const levels = process.argv.find(arg => arg.startsWith('--levels='))?.slice(9).split(',').map(Number);
  console.log(JSON.stringify(await verifyBmngParentSamples('assets/world/imagery/nasa-bmng-august/tiles-lod', levels)));
}
