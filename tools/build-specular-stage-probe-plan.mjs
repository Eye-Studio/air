import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { buildSpecularStageProbePlan } from '../rhi/specular-stage-probe.mjs';

const [capturePath, pointsJson, output] = process.argv.slice(2);
if (!capturePath || !pointsJson || !output || process.argv.length !== 5 || pointsJson.length > 4096) {
  throw Error('Usage: build-specular-stage-probe-plan.mjs CAPTURE POINTS_JSON NEW_OUTPUT');
}
const bytes = await readFile(capturePath);
const capture = decodeSpecularCapture(bytes);
validateSpecularCapture(capture);
const plan = buildSpecularStageProbePlan(capture, JSON.parse(pointsJson));
await writeFile(output, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ captureSha256: createHash('sha256').update(bytes).digest('hex'),
  output, points: plan.points.length, stages: plan.stageIds.length, copies: plan.copies.length, bytes: plan.totalBytes }));
