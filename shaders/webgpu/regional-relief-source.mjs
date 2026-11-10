import {specializeOverviewReliefSource} from './overview-relief-source.mjs';

const once=(text,before,after)=>{
  if(!before||text.split(before).length!==2)throw Error('Regional relief source boundary changed');
  return text.replace(before,after);
};
const cut=(text,first,last)=>{
  if(text.split(first).length!==2||text.split(last).length!==2)throw Error('Regional relief block changed');
  const begin=text.indexOf(first),end=text.indexOf(last,begin);
  if(end<begin)throw Error('Regional relief block order');
  return text.slice(0,begin)+text.slice(end);
};

// Preserve the primary regional field and its fine-dependent normal footprint.
// Host admission must exclude point/camera packets before publishing this source.
export function specializeRegionalReliefSource(source,functionRange){
  let result=specializeOverviewReliefSource(source,functionRange);
  const get=(text,name)=>functionRange(text,name).text;
  const originalHeader=get(source,'globalReliefHeaderOk');
  let header=once(originalHeader,
    '(version != 1.0 && version != 2.0 && version != 3.0 && version != 4.0)','version != 1.0');
  header=header.slice(0,header.indexOf('  var parentVersion = version;'))
    +'  if (globalRelief[15] != 0.0) { return false; }\n'
    +originalHeader.slice(originalHeader.indexOf('  let fineOffset = globalRelief[9];'),
      originalHeader.indexOf('  if (!primaryOk)'))+'  return primaryOk;\n}';
  header=once(header,
    'return parentVersion == 1.0 && cameraPointer == 0.0 && (version < 3.0 || parentEnd == need);',
    'return true;');
  result=once(result,get(result,'globalReliefHeaderOk'),header);
  result=once(result,get(result,'globalReliefSampleHeight'),
    'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return globalReliefPrimaryHeight(lat, lon);\n}');
  if(source.includes('fn globalReliefNormal(')){
    let normal=get(source,'globalReliefNormal');
    normal=cut(normal,'  if (globalReliefParentVersion() == 2.0 && fineWeight <= 0.0',
      '  let gridHeight = select(');
    normal=cut(normal,'  if (globalRelief[0] >= 3.0 && globalReliefPointDistance(pos) <= 1.0)',
      '  var east = cross(');
    result=once(result,get(result,'globalReliefNormal'),normal);
  }
  return once(result,'// overviewReliefSource:overview-v1-no-fine-no-point',
    '// regionalReliefSource:parent-v1-primary-fine-no-point');
}
