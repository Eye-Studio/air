import { readFileSync } from 'node:fs';

const [baseline, candidate, ...extra] = process.argv.slice(2);
const gate = extra.length === 1 && extra[0] === '--gate';
if (!baseline || !candidate || (extra.length && !gate)) {
  throw new Error('Usage: node tools/compare-etopo-hdr.mjs baseline.rgba16f candidate.rgba16f [--gate]');
}
const a = readFileSync(baseline);
const b = readFileSync(candidate);
const pixels = 640 * 400;
if (a.length !== pixels * 8 || b.length !== a.length) {
  throw new Error('Expected two 640x400 little-endian RGBA16F captures');
}

function half(bits) {
  const exponent = (bits >> 10) & 31;
  const fraction = bits & 1023;
  if (exponent === 31) throw new Error('Nonfinite HDR component');
  const magnitude = exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24;
  return bits & 32768 ? -magnitude : magnitude;
}

function ordered(bits) {
  return bits & 32768 ? -(bits & 32767) : bits;
}

let changedRgbPixels = 0;
let pixelsOverBudget = 0;
let maxAbsoluteRgb = 0;
let maxFp16Steps = 0;
let sumPixelError = 0;
for (let offset = 0; offset < a.length; offset += 8) {
  let pixelError = 0;
  for (let channel = 0; channel < 3; channel++) {
    const x = a.readUInt16LE(offset + 2 * channel);
    const y = b.readUInt16LE(offset + 2 * channel);
    pixelError = Math.max(pixelError, Math.abs(half(x) - half(y)));
    maxFp16Steps = Math.max(maxFp16Steps, Math.abs(ordered(x) - ordered(y)));
  }
  changedRgbPixels += Number(pixelError > 0);
  pixelsOverBudget += Number(pixelError > 1e-4);
  maxAbsoluteRgb = Math.max(maxAbsoluteRgb, pixelError);
  sumPixelError += pixelError;
}
console.log(JSON.stringify({ pixels, changedRgbPixels, pixelsOverBudget, maxAbsoluteRgb,
  maxFp16Steps, meanPerPixelMaxRgb: sumPixelError / pixels }));
if (gate && (pixelsOverBudget !== 0 || maxFp16Steps > 1)) {
  console.error('HDR gate failed: require at most 1 FP16 step and 1e-4 absolute RGB error');
  process.exitCode = 1;
}
