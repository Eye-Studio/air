import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { surveyCapturedPointOrigins } from './survey-point-origin-domains.mjs';
import { pointAtan2IntrinsicAllowance } from './wgsl-point-angle-allowance.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function surveyCapturedPointAngles(directory) {
  const originSurvey = await surveyCapturedPointOrigins(directory);
  async function floats(name) {
    const bytes = await readFile(path.join(directory, name));
    if (sha(bytes) !== originSurvey.hashes[name]) throw Error('Capture changed during angle survey: ' + name);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }
  const p = await floats('canonical.bin'), rays = await floats('rays.bin'), d = p[15];
  const uniformBytes = await readFile(path.join(directory, 'uniforms.bin'));
  const uniformHash = sha(uniformBytes);
  if (uniformHash !== 'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d' || uniformBytes.length !== 496) {
    throw Error('Authentic frame75 view uniforms required');
  }
  const uniforms = new Float32Array(uniformBytes.buffer.slice(uniformBytes.byteOffset, uniformBytes.byteOffset + uniformBytes.byteLength));
  const frame = p.subarray(d + 4, d + 36);
  const axes = ['longitude', 'latitude'].map(axis => ({ axis, supported: 0, unsupported: 0,
    maxIntrinsicCells: 0, maxEightF64UlpCells: 0, maxIntrinsicRadians: 0 }));
  const f64 = new DataView(new ArrayBuffer(8));
  for (let at = 0; at < rays.length; at += 8) {
    const q = [0, 1, 2].map(i => rays[at + i] - frame[i]);
    const dot = offset => q.reduce((sum, v, i) => sum + v * frame[offset + i], 0);
    const x = dot(4), y = dot(8), z = frame[3] + dot(12);
    const s = frame[20], c = frame[21], h = c * z - s * y;
    const correction = x * x / (Math.sqrt(h * h + x * x) + h);
    const argumentsByAxis = [[x, h], [y - s * correction, z + c * correction]];
    for (let axis = 0; axis < 2; axis++) {
      const [a, b] = argumentsByAxis[axis], scale = Math.abs(frame[18 + axis]), result = axes[axis];
      const allowance = pointAtan2IntrinsicAllowance([a, a], [b, b], scale);
      if (!allowance) { result.unsupported++; continue; }
      result.supported++;
      result.maxIntrinsicCells = Math.max(result.maxIntrinsicCells, allowance.intrinsicCells);
      result.maxIntrinsicRadians = Math.max(result.maxIntrinsicRadians, allowance.intrinsicRadians);
      f64.setFloat64(0, Math.abs(Math.atan2(a, b)));
      const exponent = (f64.getUint32(0) >>> 20) & 2047;
      const ulp = exponent === 0 ? Number.MIN_VALUE : 2 ** (exponent - 1023 - 52);
      result.maxEightF64UlpCells = Math.max(result.maxEightF64UlpCells, 8 * ulp * scale);
    }
  }
  const sourceSha256Lf = {};
  for (const name of ['wgsl-point-angle-allowance.mjs', 'survey-point-angle-allowance.mjs', 'survey-point-origin-domains.mjs']) {
    sourceSha256Lf['tools/' + name] = sha((await readFile(new URL(name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n'));
  }
  return { schema: 1, scope: 'WGSL intrinsic allowance at float64-projected captured origins; not a GPU argument/error certificate',
    specification: 'https://www.w3.org/TR/2026/CRD-WGSL-20261026/#floating-point-accuracy',
    inputHashes: { ...originSurvey.hashes, 'uniforms.bin': uniformHash }, sourceSha256Lf, count: originSurvey.count, axes,
    wholePointUpperShell: { cameraHeight: uniforms[59], upperHeight: frame[23],
      cameraOutsideUpperShell: uniforms[59] > frame[23],
      scope: 'Whole point-window maximum only; not a view-qualified subset bound or c2ee point-root cost gate' },
    limits: ['Intrinsic-only: excludes frame arithmetic, CPU libm, ray generation, interpolation and derivative errors',
      'Not actual GPU error, trace iteration distribution, root/HDR equality or performance',
      'Not authorization to replace geometry or enlarge a safe ray step'] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [directory, destination] = process.argv.slice(2);
  if (!directory || !path.isAbsolute(directory) || !destination || !path.isAbsolute(destination)) {
    throw Error('Absolute authentic input directory and output receipt required');
  }
  const result = await surveyCapturedPointAngles(directory);
  await writeFile(destination, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
}
