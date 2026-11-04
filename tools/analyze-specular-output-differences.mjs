import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { half } from './inspect-specular-capture.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Reconstruct every native output byte from the complete sparse difference list.
 * Hash validation prevents accepting a truncated/misindexed list as full evidence. */
export function analyzeSpecularOutputDifferences(captureBytes, report) {
  const capture = decodeSpecularCapture(captureBytes);
  validateSpecularCapture(capture);
  const width = capture.frame.targetWidth, height = capture.frame.targetHeight;
  const output = capture.output.find(r => r.id === 'group1:9');
  if (output.descriptor.format !== 'rgba16float' || output.parts.length !== 1) throw Error('Single RGBA16F output required');
  const expected = output.parts[0].bytes;
  const differences = report?.differences;
  if (differences?.truncated !== false || !Array.isArray(differences.mismatches)
    || differences.mismatches.length !== differences.mismatchedHalfWords
    || hash(expected) !== report.expectedOutputSha256) throw Error('Complete matching difference report required');
  const actual = Uint8Array.from(expected), actualView = view(actual), expectedView = view(expected);
  const indices = new Set(), pixels = new Map();
  for (const d of differences.mismatches) {
    if (![d.x,d.y,d.channel,d.expectedWord,d.actualWord].every(Number.isInteger)
      || d.x < 0 || d.x >= width || d.y < 0 || d.y >= height || d.channel < 0 || d.channel > 3
      || d.expectedWord < 0 || d.expectedWord > 65535 || d.actualWord < 0 || d.actualWord > 65535
      || d.actualWord === d.expectedWord) throw Error('Invalid mismatch coordinate/word');
    const pixel = d.y * width + d.x, word = pixel * 4 + d.channel;
    if (indices.has(word) || expectedView.getUint16(word * 2, true) !== d.expectedWord) throw Error('Duplicate or mismatched expected word');
    indices.add(word); actualView.setUint16(word * 2, d.actualWord, true);
    const finite = (d.expectedWord & 0x7c00) !== 0x7c00 && (d.actualWord & 0x7c00) !== 0x7c00;
    const ordered = w => w & 0x8000 ? 65535 - w : w + 32768;
    const ulp = finite ? Math.abs(ordered(d.actualWord) - ordered(d.expectedWord)) : null;
    if (d.ulpDistance !== ulp) throw Error('Reported ULP distance does not match actual words');
    const maxUlp = pixels.get(pixel) ?? 0;
    pixels.set(pixel, Math.max(maxUlp, ulp ?? Infinity));
  }
  if (hash(actual) !== report.actualOutputSha256) throw Error('Sparse reconstruction does not match actual full-output hash');
  const input = id => {
    const resource = capture.inputs.find(r => r.id === id);
    if (!resource || resource.descriptor.format !== 'rgba16float' || resource.parts.length !== 1
      || resource.descriptor.width !== width || resource.descriptor.height !== height) throw Error('Primary input contract changed');
    return view(resource.parts[0].bytes);
  };
  const hit1 = input('group1:1'), hit2 = input('group1:2');
  const groups = new Map();
  for (const [pixel, maxUlp] of pixels) {
    const offset = pixel * 8;
    const flags = half(hit2.getUint16(offset + 4, true)), sphereId = half(hit2.getUint16(offset + 6, true));
    const reflectivity = half(hit1.getUint16(offset + 6, true)), roughness = half(hit2.getUint16(offset, true));
    const key = JSON.stringify({ flags, sphereId, reflectivity, roughness });
    const group = groups.get(key) ?? { flags, sphereId, reflectivity, roughness, pixels: 0, largeUlpPixels: 0 };
    group.pixels++; group.largeUlpPixels += Number(maxUlp >= 32); groups.set(key, group);
  }
  return { scope: 'Captured PRIMARY input classification; not reflected-hit or stage attribution',
    captureSha256: hash(captureBytes), expectedOutputSha256: hash(expected), actualOutputSha256: hash(actual),
    fullSparseReconstructionVerified: true, mismatchedPixels: pixels.size,
    primaryGroups: [...groups.values()].sort((a,b) => b.pixels - a.pixels) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [capture, report, output] = process.argv.slice(2);
  if (!capture || !report || !output || process.argv.length !== 5) throw Error('Usage: analyze-specular-output-differences.mjs CAPTURE REPORT NEW_OUTPUT');
  const result = analyzeSpecularOutputDifferences(await readFile(capture), JSON.parse(await readFile(report, 'utf8')));
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result));
}
