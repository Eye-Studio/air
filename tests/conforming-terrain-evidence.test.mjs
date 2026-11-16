import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {probeConformingTerrainBoundary} from '../tools/conforming-terrain-boundary-probe.mjs';

test('saved geometry conforms without source queries and invalidates every old validation',()=>{
  const receipt=JSON.parse(readFileSync(new URL('../docs/evidence/conforming-terrain-boundary-20261116.json',import.meta.url)));
  const {output,report}=probeConformingTerrainBoundary();
  assert.deepEqual(report,receipt);
  assert.equal(report.inputTriangles,4546);assert.equal(report.outputTriangles,4664);
  assert.equal(report.outputVertices,2397);assert.equal(report.addedBoundaryReferences,48);
  assert.equal(report.splitInputTriangles,35);assert.equal(report.sharedEdgesBetweenInputTiles,286);
  assert.equal(report.interiorEdges,6932);assert.equal(report.outerEdges,128);
  assert.equal(report.sourceQueries,0);assert.equal(report.preparationRerun,false);
  assert.equal(report.gpuExecuted,false);assert.equal(report.runtimeAdmitted,false);
  assert.equal(report.invalidatedOutputTriangles,4664);
  assert.ok(output.validationInvalidated.every(x=>x===1));
});
