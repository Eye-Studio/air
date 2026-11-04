import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';

const [directory, out] = process.argv.slice(2);
if (![directory, out].every(n => n && path.isAbsolute(n))) throw Error('Absolute existing QA directory and NEW output JSON required');
const loaded = await loadReliefLodSource(), packet = loaded.field.gpuPacket(loaded.radius);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (hash(await readFile(path.join(directory, 'canonical.bin'))) !== hash(new Uint8Array(packet.buffer))) throw Error('Actual QA source mismatch');
const metadata = JSON.parse(await readFile(path.join(directory, 'fixture.json'), 'utf8'));
const bytes = await readFile(path.join(directory, 'limb-control.bin'));
const w = Array.from({ length: 28 }, (_, i) => bytes.readFloatLE(i * 4)), f = Math.fround;
const dot = (a, b) => a.reduce((s, n, i) => s + n * b[i], 0), norm = a => { const l = Math.hypot(...a); return a.map(n => n / l); };
const up = norm(w.slice(0, 3).map(n => -n)), R = w[3], H = w[7];
function ray(x, y, rounded) {
  const round = rounded ? f : n => n;
  const uv = [round(round((x + .5) / metadata.width) - .5), -round(round((y + .5) / metadata.height) - .5)];
  const v = [0, 1, 2].map(i => round(round(w[8 + i] + round(w[12 + i] * round(round(uv[0] * w[11]) * w[15])))
    + round(w[16 + i] * round(uv[1] * w[11]))));
  if (!rounded) return norm(v).map(f);
  const length = f(Math.sqrt(f(f(f(v[0] * v[0]) + f(v[1] * v[1])) + f(v[2] * v[2]))));
  return v.map(n => f(n / length));
}
function fieldAt(t, rd) {
  const d = rd.map(n => n * t), vertical = dot(d, up), tangent = d.map((n, i) => n - up[i] * vertical);
  const h = H + vertical, tt = dot(tangent, tangent), direction = norm(up.map((n, i) => n * (R + H) + d[i]));
  const altitude = (h * (2 * R + h) + tt) / (Math.sqrt((R + h) ** 2 + tt) + R);
  return altitude - loaded.field.sampleHeight(Math.asin(Math.max(-1, Math.min(1, direction[1]))) * 180 / Math.PI,
    Math.atan2(direction[0], direction[2]) * 180 / Math.PI);
}
function intersect(rd) {
  const radius = R + packet[5], h = H - packet[5], a = dot(rd, rd), b = (R + H) * dot(up, rd), c = h * (2 * radius + h), disc = b * b - a * c;
  if (disc < 0) return { kind: 'outer-miss', queries: 0 };
  const q = -b - Math.sign(b) * Math.sqrt(disc), end = Math.max(q / a, c / q);
  let t = Math.max(.01, Math.min(q / a, c / q)), minimum = Infinity, minimumT = null;
  for (let i = 0; i < 20000; i++) {
    const value = fieldAt(t, rd);
    if (value < minimum) { minimum = value; minimumT = t; }
    if (Math.abs(value) < 1e-5) return { kind: 'root', t, queries: i + 1, minimum, minimumT };
    if (value < 0) return { kind: 'unexpected-negative', t, queries: i + 1, minimum, minimumT };
    const next = Math.min(end, t + value / packet[6] / Math.hypot(...rd) * .75);
    if (t >= end) return { kind: 'completed-miss', queries: i + 1, minimum, minimumT };
    if (!(next > t)) return { kind: 'stalled', queries: i + 1, minimum, minimumT };
    t = next;
  }
  return { kind: 'work-exhausted-unknown', queries: 20000, minimum, minimumT };
}
const witnesses = [[137, 8, 14884078, true], [350, 15, 14825080, false], [359, 24, 14824238, false], [117, 28, 14644066, false]];
const report = { scope: 'independent F64 field oracle for actual GPU L0 limb mismatch witnesses; CPU ray-rounding models are not universal GPU certificates',
  sourceSha256: hash(new Uint8Array(packet.buffer)), metadataWidth: metadata.width, metadataHeight: metadata.height, cases: [] };
for (const [x, y, selectedT, roi] of witnesses) {
  const variants = [];
  for (const rounded of [false, true]) {
    const rd = ray(x, y, rounded);
    variants.push({ rayModel: rounded ? 'nearest-F32-expression' : 'F64-then-F32-normalized', rd,
      fieldAtSelectedT: fieldAt(selectedT, rd), result: intersect(rd) });
  }
  report.cases.push({ x, y, canonicalGpuT: -1, selectedGpuT: selectedT, roi, variants });
}
await writeFile(out, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report, null, 2));
