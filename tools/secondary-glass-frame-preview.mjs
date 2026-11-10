import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { PNG } from 'pngjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

// CPU display of retained QA readbacks, not a game screenshot or a new GPU run.
// Usage: node tools/secondary-glass-frame-preview.mjs <absolute probe dir> <absolute output.png>
const [input, output, ...extra] = process.argv.slice(2);
if (!input || !output || extra.length || !isAbsolute(input) || !isAbsolute(output)) {
  throw Error('Exactly two absolute paths required: input directory and output PNG');
}
const report = JSON.parse(await readFile(join(input, 'report.json'), 'utf8'));
const fixtureBytes = await readFile(join(input, 'fixture.json'));
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const { width, height } = fixture;
const scale = 4;
if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)
    || !Number.isSafeInteger(width * height) || width * height > 16777216) {
  throw Error('Invalid fixture dimensions (positive integers, at most 16777216 pixels)');
}
if (report.size !== undefined && (!Array.isArray(report.size)
    || report.size.length !== 2 || report.size[0] !== width || report.size[1] !== height)) {
  throw Error('Report and fixture dimensions disagree');
}
function validatePin(name, bytes) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const pin = report.pins?.[name];
  if (!pin || pin.bytes !== bytes.length || pin.sha256 !== sha256) {
    throw Error(`Missing or mismatched report pin: ${name}`);
  }
  return { file: join(input, name), bytes: bytes.length, sha256 };
}
validatePin('fixture.json', fixtureBytes);
const panels = [];
for (const name of ['original', 'corrected']) {
  const raw = await readFile(join(input, `${name}-hdr.bin`));
  if (raw.length !== width * height * 8) {
    throw Error(`${name}: expected ${width * height * 8} tightly packed RGBA16F bytes, got ${raw.length}`);
  }
  const pin = validatePin(`${name}-hdr.bin`, raw);
  // Reject invalid HDR rather than silently turning NaNs into black pixels.
  for (let offset = 0; offset < raw.length; offset += 2) {
    if (!Number.isFinite(decodeHalf(raw.readUInt16LE(offset)))) {
      throw Error(`${name}: non-finite half float at byte ${offset}`);
    }
  }
  panels.push({ name, raw, ...pin });
}
const png = new PNG({ width: width * 2 * scale, height: height * scale });
for (const [panel, { raw }] of panels.entries()) {
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgba = [0, 1, 2].map(channel => {
      const value = Math.max(0, decodeHalf(raw.readUInt16LE(((y * width + x) * 4 + channel) * 2)));
      const mapped = value / (1 + value);
      return Math.round(255 * (mapped <= .0031308 ? mapped * 12.92 : 1.055 * mapped ** (1 / 2.4) - .055));
    });
    rgba.push(255);
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      png.data.set(rgba, ((y * scale + dy) * png.width + (panel * width + x) * scale + dx) * 4);
    }
  }
}
await writeFile(output, PNG.sync.write(png), { flag: 'wx' });
console.log(JSON.stringify({
  output, sourceReport: join(input, 'report.json'), sourceFixture: join(input, 'fixture.json'),
  sourcePassed: report.passed, sourceScope: report.scope, sourceSize: [width, height],
  outputSize: [png.width, png.height], scale,
  transform: 'max(0, linear RGB), Reinhard x/(1+x), sRGB, round to 8-bit; identical exposure 1',
  panels: panels.map(({ raw, ...metadata }) => metadata),
  scope: 'CPU preview of retained QA Glass air frame; left original, right corrected; NOT a game screenshot or new GPU validation',
}, null, 2));
