import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadPartitionedTerrainFixture,preparePartitionedTerrain} from './partitioned-terrain-preparation-probe.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';

/** One changed allocation experiment, not a retry of any earlier tile. */
export function preparePooledTerrainProbe(){
  const input=loadPartitionedTerrainFixture();
  const result=preparePartitionedTerrain({descriptor:input.descriptor,view:input.view,
    surface:createPackedReliefSurface(input.packet),callAllocation:'remaining-equal'});
  return {...result,report:Object.freeze({...result.report,...input.provenance})};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {report}=preparePooledTerrainProbe();
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({status:report.status,callAllocation:report.callAllocation,attempts:report.attempts,
    preparedTiles:report.preparedTiles,missing:report.missing,totalSampleCalls:report.totalSampleCalls,
    outputTriangles:report.outputTriangles,totalTriangleAllowanceCharged:report.totalTriangleAllowanceCharged,
    totalRounds:report.totalRounds,completedHoldoutSamples:report.completedHoldoutSamples}));
}
