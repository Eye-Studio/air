import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {restoreConformingTerrainGeometry,conformingTerrainStreamsSHA256} from '../tools/restore-conforming-terrain-geometry.mjs';

test('saved repaired mesh restores exact field/full stream hashes without source work',()=>{
  const expected=JSON.parse(readFileSync(new URL('../docs/evidence/restored-conforming-terrain-20261116.json',import.meta.url)));
  const {conforming,report}=restoreConformingTerrainGeometry(
    fileURLToPath(new URL('../docs/evidence/pooled-terrain-seams-20261116/',import.meta.url)),
    fileURLToPath(new URL('../docs/evidence/conforming-terrain-centroid-repair-20261116.json',import.meta.url)));
  assert.deepEqual(report,expected);assert.equal(report.triangles,4666);assert.equal(report.vertices,2398);
  assert.equal(conformingTerrainStreamsSHA256(conforming),expected.fullStreamSHA256);
  for(const key of ['restorationSourceQueries','restorationSolves','restorationPreparationRuns','restorationCensusRuns'])assert.equal(report[key],0);
  assert.equal(report.historicalLedger.totalSourceCalls,213599);
  assert.equal(report.runtimeAdmitted,false);assert.equal(report.gpuCertified,false);
});
