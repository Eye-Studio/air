import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inspectRetainedRasterConditioning } from '../tools/inspect-character-raster-conditioning.mjs';

test('saved authored failures support a bounded subpixel hypothesis, not a waived image gate',async()=>{
  const actual=await inspectRetainedRasterConditioning();
  const saved=JSON.parse(await readFile(new URL('../docs/evidence/character-raster-conditioning-final-20261105.json',import.meta.url)));
  assert.deepEqual(actual,saved);
  assert.equal(actual.summary.geometryFailures,26);
  assert.equal(actual.summary.closeQuantizationFits,14);
  assert.equal(actual.summary.unresolved,12);
  assert.equal(actual.canonicalAccepted,false);
  assert.equal(actual.performanceAccepted,false);
  const known=actual.rows.find(r=>r.layout==='mono'&&r.name==='idle').pixels.find(p=>p.x===67&&p.y===88).matches[0];
  assert.equal(known.triangle,46878);assert.equal(known.subpixelBits,8);
  assert.ok(known.cpuFit.normal<3e-7&&known.gpuFit.normal<3e-7);
  assert.ok(Math.abs(known.predictedDistanceDelta-.000191927)<1e-6);
});
