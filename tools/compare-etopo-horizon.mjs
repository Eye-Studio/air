import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const [baseline, candidate, out, ...extra] = process.argv.slice(2);
if (!baseline?.endsWith('.rgba16f') || !candidate?.endsWith('.rgba16f') || !out || extra.length) {
  throw Error('Usage: node tools/compare-etopo-horizon.mjs BASE.rgba16f CANDIDATE.rgba16f NEW.png');
}
const width = 640, height = 400, pixels = width * height;
const frames = [baseline, candidate].map(path => {
  const hdr = readFileSync(path);
  const depth = readFileSync(path.replace(/\.rgba16f$/, '.hit0.rgba32f'));
  if (hdr.length !== pixels * 8 || depth.length !== pixels * 16) throw Error('Unexpected capture extent');
  return { hdr, depth };
});

function half(bits) {
  const exponent = (bits >> 10) & 31, fraction = bits & 1023;
  if (exponent === 31) throw new Error('Nonfinite HDR component');
  const magnitude = exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24;
  return bits & 32768 ? -magnitude : magnitude;
}

const png = new PNG({ width: width * 3, height });
let gained = 0, lost = 0, movedOverMetre = 0, maxDepthShift = 0;
const center = [];
for (let i = 0; i < pixels; i++) {
  const depths = frames.map(({ depth }) => depth.readFloatLE(i * 16 + 12));
  if (!depths.every(Number.isFinite)) throw Error('Nonfinite primary depth');
  if (i === (height / 2) * width + width / 2) center.push(...depths);
  const newHit = depths[0] < 0 && depths[1] > 0;
  const lostHit = depths[0] > 0 && depths[1] < 0;
  const shift = depths.every(d => d > 0) ? Math.abs(depths[0] - depths[1]) : 0;
  gained += Number(newHit);
  lost += Number(lostHit);
  movedOverMetre += Number(shift > 1);
  maxDepthShift = Math.max(maxDepthShift, shift);
  const offset = (Math.floor(i / width) * width * 3 + i % width) * 4;
  for (let panel = 0; panel < 2; panel++) {
    const dst = offset + panel * width * 4;
    for (let ch = 0; ch < 3; ch++) {
      const linear = Math.max(0, half(frames[panel].hdr.readUInt16LE(i * 8 + ch * 2)));
      png.data[dst + ch] = Math.round(255 * (linear / (1 + linear)) ** (1 / 2.2));
    }
    png.data[dst + 3] = 255;
  }
  const mark = newHit ? [70, 255, 110] : lostHit ? [255, 60, 170] : shift > 1
    ? [240, 190, 60] : depths[1] > 0 ? [64, 64, 64] : [16, 16, 16];
  png.data.set([...mark, 255], offset + width * 8);
}
writeFileSync(out, PNG.sync.write(png), { flag: 'wx' });
console.log(JSON.stringify({ pixels, gained, lost, movedOverMetre, maxDepthShift, center }));
