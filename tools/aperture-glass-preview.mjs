import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { PNG } from 'pngjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

// Fixed display transform of retained linear HDR. Left: actual, middle: CPU
// reference, right: deliberately wrong camera. This is NOT a final DOF image.
const [input, output] = process.argv.slice(2);
if (!isAbsolute(input) || !isAbsolute(output)) throw Error('Absolute input directory/output PNG required');
const report = JSON.parse(await readFile(join(input, 'report.json'), 'utf8'));
const [width, height] = report.size, scale = 4;
const png = new PNG({ width: width * 3 * scale, height: height * scale });
for (const [panel, name] of ['actual', 'reference', 'wrong'].entries()) {
  const raw = await readFile(join(input, name + '-hdr.bin'));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgb = [0, 1, 2].map(c => {
      const value = Math.max(0, decodeHalf(raw.readUInt16LE(((y * width + x) * 4 + c) * 2)));
      const mapped = value / (1 + value);
      return Math.round(255 * (mapped <= .0031308 ? mapped * 12.92 : 1.055 * mapped ** (1 / 2.4) - .055));
    });
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++)
      png.data.set([...rgb, 255], ((y * scale + dy) * png.width + (panel * width + x) * scale + dx) * 4);
  }
}
await writeFile(output, PNG.sync.write(png), { flag: 'wx' });
