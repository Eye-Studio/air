import {specializeOverviewReliefSource} from '../../shaders/webgpu/overview-relief-source.mjs';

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

// A v1 regional parent is NOT an overview-only packet: retain its full 602x602
// primary field, blend weights and fine-dependent normal footprint.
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

export function assertRegionalReliefPacket(packet){
  if(!(packet instanceof Float32Array)||packet.length<24
      ||typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer)
    throw TypeError('Owned regional relief packet required');
  const p=packet,w=p[2],h=p[3],need=16+w*h;
  if(p[0]!==1||p[1]!==1||!Number.isInteger(w)||!Number.isInteger(h)
      ||w<2||w>4320||h<2||h>2160||w!==2*h||p[15]!==0)
    throw RangeError('Regional v1 header');
  if(![...p.subarray(4,9)].every(Number.isFinite)||p[4]<-12000||p[5]>10000||p[5]<p[4]
      ||p[6]<1||p[6]>10000||p[7]<p[4]||p[7]>p[5]||p[8]<p[4]||p[8]>p[5])
    throw RangeError('Regional elevation bounds');
  if(p[9]===0){
    if(p.length!==need||p.subarray(9,16).some(v=>v!==0))throw RangeError('Regional overview extent');
  }else if(p[9]!==need||p[10]!==602||!Number.isInteger(p[11])||p[11]<0||p[11]>=72
      ||!Number.isInteger(p[12])||p[12]<1||p[12]>33||p[13]!==.5||p[14]!==10800
      ||p.length!==need+602*602)throw RangeError('Regional primary fine extent');
  for(let i=16;i<p.length;i++)if(!Number.isFinite(p[i])||p[i]<p[4]||p[i]>p[5])
    throw RangeError('Regional payload elevation');
  return {version:1,hasFine:p[9]!==0,width:w,height:h};
}

export function specializeRegionalDirect(graph,{functionRange,selectStageModuleSource}={}){
  if(typeof functionRange!=='function'||typeof selectStageModuleSource!=='function'
      ||graph?.manifest?.bytesPerPixel!==16||graph.manifest.primaryWater!==false)
    throw Error('Regional Direct requires ordinary dry graph and canonical selectors');
  const files=Object.fromEntries(Object.entries(graph.files).map(([name,source])=>[name,
    source.includes('fn globalReliefHeaderOk(')
      ?selectStageModuleSource(specializeRegionalReliefSource(source,functionRange),'directMain'):source]));
  return {...graph,files,manifest:{...graph.manifest,regionalReliefSource:{version:1,primaryFine:true}}};
}
