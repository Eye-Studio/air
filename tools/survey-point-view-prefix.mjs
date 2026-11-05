import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const revision = '79ac572ff1e1e49ec7e83eb4a7d50c671e8cc0cc';
const modules = ['point-view-qualification', 'point-frame-segment', 'point-source-bounds',
  'primary-ray-envelope', 'point-view-plan-packet', 'point-height-field'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const normalize = text => text.replace(/\r\n/g, '\n');

// Continuous-model opportunity screen, NOT an executable GPU safe distance.
export function screenPointPrefix(leaf, cameraHeight, up) {
  if (!Number.isFinite(cameraHeight) || !Array.isArray(up) || up.length !== 3
      || !up.every(Number.isFinite) || Math.abs(Math.hypot(...up) - 1) > 1e-5) throw Error('Camera basis');
  if (leaf.result.status !== 'continuous-ray-bundle-candidate') return null;
  const { sourceHeight, tRange } = leaf.result;
  const ranges = leaf.directionBounds;
  if (!Array.isArray(sourceHeight) || sourceHeight.length !== 2 || !sourceHeight.every(Number.isFinite)
      || sourceHeight[0] > sourceHeight[1] || !Array.isArray(tRange) || tRange.length !== 2
      || tRange[0] !== 0 || !Number.isFinite(tRange[1]) || tRange[1] <= 0
      || !Array.isArray(ranges) || ranges.length !== 3 || ranges.some(r => !Array.isArray(r)
        || r.length !== 2 || !r.every(Number.isFinite) || r[0] > r[1])) throw Error('Qualified bundle shape');
  const rateLower = ranges.reduce((sum, r, i) => sum + Math.min(r[0] * up[i], r[1] * up[i]), 0);
  // Norm >= radial projection. Reserve the canonical acceptance tolerance
  // over the entire inspected interval, not only the exact surface height.
  const acceptance = Math.max(.05, tRange[1] * 1e-6);
  const clearance = cameraHeight - sourceHeight[1] - acceptance;
  const prefix = rateLower < 0 && clearance > 0 ? Math.min(tRange[1], clearance / -rateLower) : 0;
  return { subsetMaximum: sourceHeight[1], clearance, acceptance, rateLower,
    continuousPrefixSupremumMeters: prefix, limitation: 'Strictly smaller t only; no GPU rounding certificate' };
}

export async function surveyPointViewPrefix(sourceRoot, inputDirectory) {
  const sourceHashes = {};
  for (const name of modules) {
    const relative = 'engine/terrain/' + name + '.mjs';
    const expected = normalize(execFileSync('git', ['show', revision + ':' + relative], { cwd: sourceRoot, encoding: 'utf8' }));
    const actual = normalize(await readFile(path.join(sourceRoot, relative), 'utf8'));
    if (actual !== expected) throw Error('Source snapshot differs: ' + relative);
    sourceHashes[relative] = hash(actual);
  }
  const pins = { 'canonical.bin': 'f89ef1f8b3cc797479832525602dba328d461ed1ec1dfa5bbe100b48ca41b3e4',
    'uniforms.bin': 'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d' };
  const values = {};
  for (const [name, pin] of Object.entries(pins)) {
    const bytes = await readFile(path.join(inputDirectory, name));
    if (hash(bytes) !== pin) throw Error('Frame75 input differs: ' + name);
    values[name] = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }
  const p = values['canonical.bin'], u = values['uniforms.bin'], d = p[15];
  const frame = p.slice(d + 4, d + 36), samples = p.slice(p[d + 2], p[d + 2] + frame[7] * frame[11]);
  const radial = Array.from(u.slice(4, 7), (v, i) => v - u[56 + i]), length = Math.hypot(...radial);
  if (!(length > 0)) throw Error('Primary camera radial basis');
  const up = radial.map(v => v / length);
  const { preparePointViewSource } = await import(pathToFileURL(path.join(sourceRoot, 'engine/terrain/point-view-qualification.mjs')));
  const source = preparePointViewSource({ frame, samples, generation: 'pinned-frame75-prefix-screen' });
  try {
    const record = source.prepareView({ frame, uniforms: u,
      plannerOptions: { maxLeaves: 16, maxDepth: 2, coveragePhases: [0, 1, 2, 3, 4] } });
    const plan = record.plan;
    const result = { schema: 1, scope: 'Pinned primary camera continuous-model feasibility, NOT GPU admission/FPS',
      sourceRevision: revision, sourceHashes, inputHashes: pins, cameraHeight: u[59], wholeWindowMaximum: frame[23],
      totalPixels: plan.totalPixels, qualifiedPixels: plan.qualifiedPixels, inspections: plan.inspections,
      coveragePhases: plan.coveragePhases,
      leaves: plan.leaves.map(leaf => ({ rectangle: leaf.rectangle, status: leaf.result.status,
        reason: leaf.result.reason, sourceHeight: leaf.result.sourceHeight, tRange: leaf.result.tRange,
        prefixScreen: screenPointPrefix(leaf, u[59], up) })),
      limits: ['Existing eight-f64-ULP interval heuristic does not bound GPU f32 execution',
        'No changed shader, field, sample density, default, GPU dispatch, runtime acceptance or performance claim',
        'Subset bound only applies inside the inspected weight-one point core',
        'Prefix supremum is not an inclusive safe endpoint or canonical solver handoff'] };
    record.close();
    return result;
  } finally { source.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [source, input, output] = process.argv.slice(2);
  if (![source, input, output].every(v => v && path.isAbsolute(v))) throw Error('Absolute source/input/new-output paths required');
  const result = await surveyPointViewPrefix(source, input);
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
}
