import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyAerialVolumeRhi } from './verify-aerial-volume-rhi.mjs';
import { evaluateAerialVolumeCost } from './aerial-volume-cost-evidence.mjs';
import { compareAerialDisplayBytes } from './aerial-rgb-cost-evidence.mjs';
import { AERIAL_HDR_STATES } from './verify-aerial-rgb-rhi.mjs';

const root = resolve(process.argv[2]), read = name => readFile(join(root, name));
const evidence = await readFile(new URL('../docs/evidence/aerial-volume-rhi-hdr-20261113/capture.zip', import.meta.url));
assert.equal(createHash('sha256').update(evidence).digest('hex'), 'a9e4aa0062b1171c69abdd6f8c6795b6da289840774f245f5b06c63c77af1991');
const demand = process.argv[3] === '--demand';
assert.ok(process.argv.length === (demand ? 4 : 3), 'Capture directory and optional --demand only');
const hdr = await verifyAerialVolumeRhi(read, { phase: 'cost', transport: demand ? 'demand' : 'volume' });
const result = evaluateAerialVolumeCost(JSON.parse((await read('probe/aerial-rgb-cost.json')).toString('utf8')), { demand });
const images = [];
for (const name of AERIAL_HDR_STATES) images.push({ name, ...compareAerialDisplayBytes(
  await read(`probe/aerial-cost-image-0-${name}.rgba`), await read(`probe/aerial-cost-image-1-${name}.rgba`)) });
const accepted = hdr.accepted && result.accepted && images.every(image => image.accepted);
console.log(JSON.stringify({ evidenceValid: true, accepted, hdrAccepted: hdr.accepted,
  costAccepted: result.accepted, displayAccepted: images.every(image => image.accepted), result, images }, null, 2));
if (!accepted) process.exitCode = 1;
