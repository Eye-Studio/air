import { PNG } from 'pngjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const colors = ['62442e', '352b22', '244d36', '326346', '417650', '527d4e', '698b54', '193c2c']
  .map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));
export const barkURL = new URL('../assets/forest/bark.png', import.meta.url);

/** Offline authored atlas: original palette panels, with panel2 replaced by
 * vertically tiled bark. No runtime noise, image service or external asset. */
export function bakeForestBark() {
  const png = new PNG({ width: 1024, height: 512 });
  const tau = Math.PI * 2;
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const panel = Math.floor(x / 128), at = (y * png.width + x) * 4;
    let rgb = colors[panel];
    if (panel === 2) {
      // Duplicate endpoint texels and wrap two gutter texels on each side.
      const local = x - 258, u = ((local % 123 + 123) % 123) / 123, v = (y % 511) / 511;
      const warp = .035 * Math.sin(tau * v) + .012 * Math.sin(tau * (3 * v + 2 * u));
      const ridge = Math.sin(tau * (11 * u + warp));
      const fissure = Math.pow(Math.max(0, .5 + .5 * Math.sin(tau * (19 * u + warp * 2))), 14);
      const flakes = Math.sin(tau * (37 * u + 5 * v)) * Math.sin(tau * (7 * v - 3 * u));
      const tone = 8 * ridge - 28 * fissure + 5 * flakes + 3 * Math.cos(tau * (53 * u - 11 * v));
      rgb = [98 + tone, 68 + tone * .79, 46 + tone * .58];
    }
    for (let k = 0; k < 3; k++) png.data[at + k] = Math.max(0, Math.min(255, Math.round(rgb[k])));
    png.data[at + 3] = 255;
  }
  return PNG.sync.write(png, { colorType: 6, inputColorType: 6, bitDepth: 8, deflateLevel: 9, filterType: 4 });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bytes = bakeForestBark();
  if (process.argv.includes('--check')) {
    if (!readFileSync(barkURL).equals(bytes)) throw Error('Forest bark differs from deterministic bake');
    console.log(`Forest bark bake matches (${bytes.length} bytes)`);
  } else {
    writeFileSync(barkURL, bytes);
    console.log(`Baked ${fileURLToPath(barkURL)} (${bytes.length} bytes)`);
  }
}
