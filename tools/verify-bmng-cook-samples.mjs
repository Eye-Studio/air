import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fromFile } from 'geotiff';
import jpeg from 'jpeg-js';

const SAMPLES = [[0, 0], [128, 0], [255, 31], [127, 63], [128, 63],
  [0, 64], [128, 64], [255, 96], [0, 127], [128, 127]];
const linear = value => { const s = value / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; };
const encode = value => Math.round(255 * (value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055));

// Independent point reads from original TIFFs, never decoded whole images.
export async function verifyBmngCookSamples(root, { northOnly = false } = {}) {
  const opened = new Map();
  let count = 0, maxError = 0, sumError = 0;
  async function pixel(globalX, globalY) {
    const x = ((globalX % 86400) + 86400) % 86400;
    const y = Math.max(0, Math.min(43199, globalY));
    const column = Math.floor(x / 21600), row = Math.floor(y / 21600);
    const id = `${String.fromCharCode(65 + column)}${row + 1}`;
    if (!opened.has(id)) {
      const tiff = await fromFile(join(root, 'source', `world.200408.3x21600x21600.${id}_geo.tif`));
      opened.set(id, { tiff, image: await tiff.getImage() });
    }
    const localX = x % 21600, localY = y % 21600;
    return opened.get(id).image.readRasters({ window: [localX, localY, localX + 1, localY + 1], interleave: true });
  }
  try {
    for (const [x, y] of SAMPLES.filter(([, y]) => !northOnly || y < 64)) {
      const image = jpeg.decode(await readFile(join(root, 'tiles', `7/${x}/${y}.jpg`)), { useTArray: true });
      if (image.width !== 512 || image.height !== 512) throw Error('BMNG JPEG dimensions');
      for (const [col, row] of [[0, 0], [256, 256], [511, 511]]) {
        const sx = (x * 512 + col + .5) * 86400 / 131072 - .5;
        const sy = Math.max(0, Math.min(43199, (y * 512 + row + .5) * 43200 / 65536 - .5));
        const left = Math.floor(sx), top = Math.floor(sy), fx = sx - left, fy = sy - top;
        const a = await pixel(left, top), b = await pixel(left + 1, top);
        const c = await pixel(left, top + 1), d = await pixel(left + 1, top + 1);
        for (let channel = 0; channel < 3; channel++) {
          const value = (linear(a[channel]) * (1 - fx) + linear(b[channel]) * fx) * (1 - fy)
            + (linear(c[channel]) * (1 - fx) + linear(d[channel]) * fx) * fy;
          const error = Math.abs(image.data[(row * 512 + col) * 4 + channel] - encode(value));
          maxError = Math.max(maxError, error); sumError += error; count++;
        }
      }
    }
    const meanError = sumError / count;
    if (maxError > 45 || meanError > 12) throw Error(`BMNG source/JPEG mismatch max=${maxError} mean=${meanError}`);
    return { scope: northOnly ? 'northern-half-only' : 'global-point-samples', channels: count, maxError, meanError,
      limitation: 'Lossy JPEG point/color checks, not exhaustive geographic, seam, GPU or visual acceptance' };
  } finally { for (const { tiff } of opened.values()) await tiff.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  console.log(JSON.stringify(await verifyBmngCookSamples('assets/world/imagery/nasa-bmng-august',
    { northOnly: process.argv.includes('--north') })));
}
