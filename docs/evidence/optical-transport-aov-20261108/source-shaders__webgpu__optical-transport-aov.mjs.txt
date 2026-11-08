import { createApertureTransportGraph } from './aperture-transport-graph.mjs';

function once(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Canonical optical AOV seam drift');
  return source.replace(from, to);
}

/** Read-only diagnostic of canonical shaded records, never a diffuse label,
 * optical-depth certificate or runtime bank mutation. Caller probes each tile
 * AFTER all shading stages and BEFORE that continuation slot is overwritten. */
export function createOpticalTransportAov({ h, params, role, sampleStep = 1 } = {}) {
  if (!['specular', 'glossy'].includes(role) || ![1, 2, 4, 8].includes(sampleStep))
    throw Error('Optical AOV role/sampleStep required');
  if (h?.characterVisibility?.fullBvh !== true || h?.opticalLensStateABI?.quantizedBeforeTrace !== true
    || params?.worldGeometry !== false || params?.primaryWater !== false || params?.cloudTransport !== false
    || params?.primarySkyDeferred !== false || typeof params?.lineLighting !== 'boolean')
    throw Error('Full-BVH stored-lens explicit dry Lab AOV context required');
  const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
  const selected = graph.roles.find(r => r.id === role).graph, m = selected.manifest;
  const type = role === 'specular' ? 'SpecularCompactPixel' : 'GlossyDryPixel';
  const stride = role === 'specular' ? 384 : 1120;
  if (m.recordType !== type || m.bytesPerPixel !== stride || m.stages.length !== 5
    || m.tileABI?.group !== 2 || m.tileABI?.binding !== 1 || m.tileABI?.bytes !== 16)
    throw Error('Canonical compact optical AOV record ABI drift');
  const range = h.builder.functionRange;
  let code = selected.files[m.stages.at(-1)];
  if (/\bopticalAov|\bopticalTransportAovMain|@group\s*\(\s*1\s*\)\s*@binding\s*\(\s*15\s*\)/.test(code))
    throw Error('Optical AOV namespace/binding collision');
  const entryPoint = selected.manifest.entryPoint;
  const entryAttributes = '@compute @workgroup_size(8, 8)\n';
  code = once(code, entryAttributes + range(code, entryPoint).text, '');
  const recordName = `${role}StageRecords`;
  const recordBinding = `@group(2) @binding(0) var<storage, read> ${recordName}: array<${type}>;`;
  if (code.split(recordBinding).length !== 2) throw Error('Canonical readonly AOV record binding drift');
  // Selector removes functions only. Omit old Gbuffer/optical bindings and
  // invocation lens state while retaining canonical scene and tile/record ABI.
  code = code.replace(/@group\s*\(\s*(?:1|3)\s*\)\s*@binding\s*\(\s*\d+\s*\)\s*var(?:<[^>]+>)?\s+\w+\s*:[^;]+;/g, '')
    .replace(/var<private>\s+\w+\s*:[^;]+;/g, '');
  const mixName = role === 'specular' ? 'specularCompactMix' : 'glossyStageMix';
  const originalMix = range(code, mixName).text;
  const tail = '  return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);';
  code = once(code, originalMix, once(originalMix, tail,
    '  opticalAovReflection = reflColor;\n  opticalAovMixWeight = base.mixFactor * 0.9 * base.reflectionFade;\n' + tail));
  if (role === 'glossy') {
    const blur = range(code, 'glossyStageBlurColor').text;
    code = once(code, blur, once(blur, '    acc = acc + col * w;',
      '    opticalAovColors[u32(i)] = col;\n    opticalAovWeights[u32(i)] = w;\n    acc = acc + col * w;'));
  }
  const common = h.ray.createRayProGBufferCommonWGSL(), flags = range(common, 'packHitFlags').text;
  if (/\bfn\s+packHitFlags\s*\(/.test(code)) {
    if (range(code, 'packHitFlags').text !== flags) throw Error('Canonical AOV packed flags drift');
  } else code += '\n' + flags;
  const isRole = role === 'specular' ? 'isSpecular' : 'isGlossy';
  const pathRows = role === 'specular' ? `
    let path = pixelRecord.leaf;
    opticalAovOutput[outputIndex+8u]=vec4f(opticalAovReflection,1.0);
    opticalAovOutput[outputIndex+9u]=vec4f(path.hit.normal,path.hit.t);
    opticalAovOutput[outputIndex+10u]=vec4f(path.rd,path.hit.emission);
    opticalAovOutput[outputIndex+11u]=vec4f(path.hit.color,packHitFlags(path.hit));` : `
    for(var i=0u;i<u32(rayCount);i++){
      let path=pixelRecord.samples[i]; let row=outputIndex+8u+4u*i;
      opticalAovOutput[row]=vec4f(opticalAovColors[i],opticalAovWeights[i]);
      opticalAovOutput[row+1u]=vec4f(path.hit.normal,path.hit.t);
      opticalAovOutput[row+2u]=vec4f(path.sampleDir,path.hit.emission);
      opticalAovOutput[row+3u]=vec4f(path.hit.color,packHitFlags(path.hit));
    }`;
  const offset = Math.floor(sampleStep / 2);
  const probe = `
@group(1) @binding(15) var<storage,read_write> opticalAovOutput:array<vec4f>;
var<private> opticalAovReflection:vec3f;
var<private> opticalAovMixWeight:f32;
var<private> opticalAovColors:array<vec3f,6>;
var<private> opticalAovWeights:array<f32,6>;
@compute @workgroup_size(8,8)
fn opticalTransportAovMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(glassTile.extent==vec2u(0u))||any(glassTile.extent>vec2u(128u))){return;}
  let probeDims=(glassTile.extent+${sampleStep - 1}u)/${sampleStep}u;
  if(any(gid.xy>=probeDims)){return;}
  let outputIndex=(gid.y*probeDims.x+gid.x)*32u;
  let outputLength=arrayLength(&opticalAovOutput);
  if(outputIndex>outputLength||outputLength-outputIndex<32u){return;}
  for(var row=0u;row<32u;row++){opticalAovOutput[outputIndex+row]=vec4f(0.0);}
  let resolution=uResolution();
  if(!all(resolution>=vec2f(1.0))||!all(resolution<=vec2f(16384.0))||any(floor(resolution)!=resolution)){return;}
  let size=vec2u(resolution);
  if(any(glassTile.origin>size)||any(glassTile.extent>size-glassTile.origin)){return;}
  let localPixel=gid.xy*${sampleStep}u+vec2u(${offset}u);
  if(any(localPixel>=glassTile.extent)||any(localPixel>=size-glassTile.origin)){return;}
  let recordIndex=localPixel.y*glassTile.extent.x+localPixel.x;
  if(recordIndex>=arrayLength(&${recordName})){return;}
  let status=${recordName}[recordIndex].${isRole};
  let passThrough=${recordName}[recordIndex].usePassThrough;
  opticalAovOutput[outputIndex]=vec4f(status,passThrough,0.0,0.0);
  if(status!=1.0){return;}
  let pixelRecord=${recordName}[recordIndex]; let base=pixelRecord.base;
  if(base.applyReflection!=0.0&&base.applyReflection!=1.0){return;}
  opticalAovReflection=vec3f(0.0);opticalAovMixWeight=0.0;
  for(var i=0u;i<6u;i++){opticalAovColors[i]=vec3f(0.0);opticalAovWeights[i]=0.0;}
  let applied=base.applyReflection>0.5;
  var rayCount=0.0;
  if(applied){rayCount=${role === 'specular' ? '1.0' : 'pixelRecord.rayCount'};}
  if(!(rayCount>=0.0)||!(rayCount<=6.0)||floor(rayCount)!=rayCount){return;}
  let mixed=${mixName}(pixelRecord);
  opticalAovOutput[outputIndex]=vec4f(status,passThrough,base.applyReflection,rayCount);
  opticalAovOutput[outputIndex+1u]=vec4f(base.primaryHit.normal,base.primaryHit.t);
  opticalAovOutput[outputIndex+2u]=vec4f(base.camPos,base.primaryHit.roughness);
  opticalAovOutput[outputIndex+3u]=vec4f(base.rd,opticalAovMixWeight);
  opticalAovOutput[outputIndex+4u]=vec4f(base.baseColor,base.reflectionFade);
  opticalAovOutput[outputIndex+5u]=vec4f(mixed,packHitFlags(base.primaryHit));
  opticalAovOutput[outputIndex+6u]=vec4f(base.reflOrigin,base.primaryHit.sphereId);
  opticalAovOutput[outputIndex+7u]=vec4f(base.reflDir,${role === 'specular' ? '0.0' : 'pixelRecord.blurAmount'});
  if(applied){${pathRows}
  }
}
`;
  code = h.window.EngineWgslModuleSelector.selectStageModuleSource(code + '\n' + probe, 'opticalTransportAovMain');
  const bytesForTile = (width, height) => {
    if (![width, height].every(v => Number.isInteger(v) && v >= 1 && v <= 128)) throw RangeError('AOV tile dimensions must be 1..128');
    return Math.ceil(width / sampleStep) * Math.ceil(height / sampleStep) * 512;
  };
  return { code, entryPoint: 'opticalTransportAovMain', bytesForTile,
    manifest: { role, diagnosticOnly: true, ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
      recordType: m.recordType, sourceRecordStride: m.bytesPerPixel, recordStride: m.bytesPerPixel,
      probeStride: 512, rowsPerProbe: 32, pathLanes: 6, sampleStep, sampleOffset: offset,
      maxTileSize: 128, maxTile: 128, maxOutputBytes: bytesForTile(128, 128),
      stageClassValidOnlyWhenIsRoleOne: true,
      rows: { 0: ['isRole', 'usePassThrough', 'applyReflection', 'rayCount'],
        1: ['primaryNormal.xyz', 'primaryHit.t'], 2: ['cameraPosition.xyz', 'primaryRoughness'],
        3: ['primaryRayDirection.xyz', 'actualMixWeight'], 4: ['baseLightingRGB', 'reflectionFade'],
        5: ['canonicalMixedRGB', 'canonicalPrimaryPackedFlags'],
        6: ['reflectionOrigin.xyz', 'primarySphereId'], 7: ['reflectionDirection.xyz', 'GlossyBlurAmountOrZero'],
        paths: { firstRow: 8, rowsPerPath: 4, fields: [
          ['effectiveColorRGB', 'effectiveWeight'], ['secondaryNormal.xyz', 'secondaryHit.t'],
          ['sampleDirection.xyz', 'secondaryEmission'], ['secondaryAlbedoRGB', 'canonicalSecondaryPackedFlags'] ] } },
      secondarySphereIdCaptured: false, secondaryUvCaptured: false, fullHitExport: false,
      outputIndexing: 'tile-local row-major probe grid; ceil(tileExtent/sampleStep)',
      sourceTileABI: structuredClone(m.tileABI), pathDistanceIsOpticalDepth: false,
      scope: 'Canonical mixed/base radiance and effective path weights; not diffuse separation, optical depth, image or FPS acceptance.' } };
}
