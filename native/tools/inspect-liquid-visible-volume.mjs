import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { encloseLiquidVisibleVolume } from './liquid-visible-volume.mjs';

export function inspectVisibleVolumeResult(record, {targetVolumeM3, ...options}={}) {
  if (!record || typeof record.name!=='string' || !record.name || !Array.isArray(record.actual)
    || !record.actual.every(v=>typeof v==='number'&&Number.isFinite(v)) || !Array.isArray(record.status)
    || record.status.length!==4 || !record.status.every(v=>Number.isInteger(v)&&v>=0&&v<=0xffffffff)
    || record.status[0]!==0 || record.status[3]!==0) throw new TypeError('successful surface GPU record required');
  if (targetVolumeM3!==undefined && !(typeof targetVolumeM3==='number'&&Number.isFinite(targetVolumeM3)&&targetVolumeM3>0))
    throw new RangeError('positive target particle volume');
  const result=encloseLiquidVisibleVolume(new Float32Array(record.actual),options);
  if (record.status[1]!==result.nodeCount) throw new Error('surface reconstruction incomplete');
  return {name:record.name,...result,...(targetVolumeM3===undefined ? {} : {
    targetVolumeM3,visibleFractionLower:result.lowerVolumeM3/targetVolumeM3,
    visibleFractionUpper:result.upperVolumeM3/targetVolumeM3,
  })};
}

if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  const [input,target,tolerance='1e-9',output]=process.argv.slice(2);
  if (!input || !target) throw new Error('Usage: inspect-liquid-visible-volume <GPU results.json> <particle volume m3> [absolute tolerance m3] [report.json]');
  const records=JSON.parse(fs.readFileSync(input,'utf8'));
  if (!Array.isArray(records) || records.length<1 || records.length>1024) throw new RangeError('bounded nonempty surface result batch');
  const report=records.map(record=>inspectVisibleVolumeResult(record,{targetVolumeM3:Number(target),absoluteToleranceM3:Number(tolerance)}));
  if (output) fs.writeFileSync(output,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}
