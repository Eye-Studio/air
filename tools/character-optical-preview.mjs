import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { PNG } from 'pngjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

// Raw material/silhouette diagnostic, not a shaded or reconstructed DOF image.
const [input, output] = process.argv.slice(2);
if (!isAbsolute(input) || !isAbsolute(output)) throw Error('Absolute input directory/output PNG required');
const report = JSON.parse(await readFile(join(input, 'report.json'), 'utf8'));
const [width, height] = report.opticalPrimary.size, scale = 4;
const png = new PNG({ width: width * 3 * scale, height: height * scale });
for (const [panel, name] of ['actual', 'reference', 'wrong'].entries()) {
  const color = await readFile(join(input, `optical-${name}-hit1.bin`));
  const flags = await readFile(join(input, `optical-${name}-hit2.bin`));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x, actor = (Math.round(decodeHalf(flags.readUInt16LE(p * 8 + 4))) & 2) !== 0;
    const rgb = actor ? [0, 1, 2].map(c => Math.round(255 * Math.max(0, Math.min(1, decodeHalf(color.readUInt16LE(p * 8 + c * 2)))))) : [34, 39, 46];
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++)
      png.data.set([...rgb, 255], ((y * scale + dy) * png.width + (panel * width + x) * scale + dx) * 4);
  }
}
await writeFile(output, PNG.sync.write(png), { flag: 'wx' });
