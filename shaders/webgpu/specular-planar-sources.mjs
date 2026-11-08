import { createOpticalTransportAov } from './optical-transport-aov.mjs';
import { createPlanarOpticalSourceWGSL } from './planar-optical-source.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Specular planar source seam drift');
  return source.replace(before, after);
}

/** Read-only source representation candidate. Faces are caller-certified finite
 * oriented planes, not inferred from local shading normals. No runtime routing. */
export function createSpecularPlanarSources({ h, params, includeSecondaryGuides = false } = {}) {
  if (typeof includeSecondaryGuides !== 'boolean') throw TypeError('Secondary guide option must be boolean');
  const aov = createOpticalTransportAov({ h, params, role: 'specular', sampleStep: 1 });
  const range = h.builder.functionRange;
  let code = aov.code;
  if (/\bPlanarFace\b|\bplanarSource|\bPlanarOptical|@group\s*\(\s*2\s*\)\s*@binding\s*\(\s*2\s*\)/.test(code))
    throw Error('Specular planar source namespace/binding collision');
  code = once(code, '@compute @workgroup_size(8,8)\n' + range(code, aov.entryPoint).text, '');
  code = once(code, '@group(1) @binding(15) var<storage,read_write> opticalAovOutput:array<vec4f>;',
    '@group(1) @binding(15) var<storage,read_write> planarSourceOutput:array<vec4f>;');
  const probe = `
struct PlanarFace {
  centerHalfX:vec4f,
  tangentXHalfY:vec4f,
  tangentYBias:vec4f,
  normalPositionTolerance:vec4f,
};
struct PlanarFaces { counts:vec4u, faces:array<PlanarFace,48>, };
@group(2) @binding(2) var<uniform> planarSourceFaces:PlanarFaces;

fn planarSourceForFace(base:SpecularStageBase, secondaryT:f32, face:PlanarFace)->PlanarOpticalSource {
  let invalid=PlanarOpticalSource(vec4f(0.0),vec4f(0.0));
  if(!all(abs(face.centerHalfX)<vec4f(1.0e18))||!all(abs(face.tangentXHalfY)<vec4f(1.0e18))||
     !all(abs(face.tangentYBias)<vec4f(1.0e18))||!all(abs(face.normalPositionTolerance)<vec4f(1.0e18))){return invalid;}
  if(!(face.centerHalfX.w>0.0)||!(face.tangentXHalfY.w>0.0)){return invalid;}
  let tx=face.tangentXHalfY.xyz; let ty=face.tangentYBias.xyz;
  let n=face.normalPositionTolerance.xyz;
  if(abs(dot(tx,tx)-1.0)>0.0001||abs(dot(ty,ty)-1.0)>0.0001||
     abs(dot(tx,ty))>0.0001||abs(dot(tx,n))>0.0001||abs(dot(ty,n))>0.0001){return invalid;}
  let q=base.camPos+base.rd*base.primaryHit.t;
  let delta=q-face.centerHalfX.xyz; let pt=face.normalPositionTolerance.w;
  if(!(pt>0.0)||pt>0.01||!all(abs(delta)<vec3f(1.0e18))){return invalid;}
  if(abs(dot(delta,tx))>face.centerHalfX.w+pt||abs(dot(delta,ty))>face.tangentXHalfY.w+pt){return invalid;}
  return planarOpticalSource(PlanarOpticalPath(
    vec4f(base.camPos,base.primaryHit.t),vec4f(base.rd,secondaryT),
    vec4f(base.primaryHit.normal,face.tangentYBias.w),vec4f(base.reflOrigin,pt),
    vec4f(base.reflDir,0.0001),vec4f(face.centerHalfX.xyz,1.0),vec4f(n,1.0)));
}

@compute @workgroup_size(8,8)
fn specularPlanarSourcesMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(glassTile.extent==vec2u(0u))||any(glassTile.extent>vec2u(128u))){return;}
  if(any(gid.xy>=glassTile.extent)){return;}
  let recordIndex=gid.y*glassTile.extent.x+gid.x;
  let outputIndex=recordIndex*4u;
  let outputLength=arrayLength(&planarSourceOutput);
  if(outputIndex>outputLength||outputLength-outputIndex<4u){return;}
  for(var row=0u;row<4u;row++){planarSourceOutput[outputIndex+row]=vec4f(0.0);}
  planarSourceOutput[outputIndex+2u]=vec4f(0.0,0.0,0.0,-1.0);
  let resolution=uResolution();
  if(!all(resolution>=vec2f(1.0))||!all(resolution<=vec2f(16384.0))||any(floor(resolution)!=resolution)){return;}
  let size=vec2u(resolution);
  if(any(glassTile.origin>size)||any(glassTile.extent>size-glassTile.origin)){return;}
  if(recordIndex>=arrayLength(&specularStageRecords)){return;}
  if(specularStageRecords[recordIndex].isSpecular!=1.0){return;}
  let pixelRecord=specularStageRecords[recordIndex]; let base=pixelRecord.base;
  if(base.applyReflection!=0.0&&base.applyReflection!=1.0){return;}
  if(!(base.primaryHit.t>0.0)||!(base.primaryHit.t<1.0e18)){return;}
  opticalAovReflection=vec3f(0.0); opticalAovMixWeight=0.0;
  let mixed=specularCompactMix(pixelRecord);
  let a=opticalAovMixWeight;
  if(!all(abs(mixed)<vec3f(1.0e18))||!(a>=0.0)||!(a<=1.0)){return;}
  planarSourceOutput[outputIndex]=vec4f(mixed,base.primaryHit.t);
  planarSourceOutput[outputIndex+2u]=vec4f(mixed,0.0);
  if(base.applyReflection==0.0){return;}
  // Unsupported paths retain canonical mixed radiance at the primary depth;
  // they are explicitly NOT a separated reflected optical source.
  planarSourceOutput[outputIndex+2u]=vec4f(mixed,2.0);
  if(packHitFlags(base.primaryHit)!=0.0||base.primaryHit.sphereId!=-1.0){return;}
  if(!all(base.baseColor>=vec3f(0.0))||!all(base.baseColor<vec3f(1.0e18))||
     !all(opticalAovReflection>=vec3f(0.0))||!all(opticalAovReflection<vec3f(1.0e18))){return;}
  if(planarSourceFaces.counts.x>48u||any(planarSourceFaces.counts.yzw!=vec3u(0u))){return;}
  for(var i=0u;i<planarSourceFaces.counts.x;i++){
    let unfolded=planarSourceForFace(base,pixelRecord.leaf.hit.t,planarSourceFaces.faces[i]);
    if(unfolded.validAndResiduals.x!=1.0){continue;}
    planarSourceOutput[outputIndex]=vec4f(base.baseColor*(1.0-a),base.primaryHit.t);
    planarSourceOutput[outputIndex+1u]=vec4f(opticalAovReflection*a,unfolded.relativePositionAndDistance.w);
    planarSourceOutput[outputIndex+2u]=vec4f(mixed,1.0);
    planarSourceOutput[outputIndex+3u]=vec4f(unfolded.relativePositionAndDistance.xyz,a);
    return;
  }
}
`;
  let selectedProbe = probe;
  if (includeSecondaryGuides) {
    selectedProbe = once(selectedProbe, 'let outputIndex=recordIndex*4u;', 'let outputIndex=recordIndex*6u;');
    selectedProbe = once(selectedProbe, 'outputLength-outputIndex<4u', 'outputLength-outputIndex<6u');
    selectedProbe = once(selectedProbe, 'for(var row=0u;row<4u;row++)', 'for(var row=0u;row<6u;row++)');
    const finalRow = '    planarSourceOutput[outputIndex+3u]=vec4f(unfolded.relativePositionAndDistance.xyz,a);';
    selectedProbe = once(selectedProbe, finalRow, finalRow + `
    planarSourceOutput[outputIndex+4u]=vec4f(reflect(pixelRecord.leaf.hit.normal,base.primaryHit.normal),pixelRecord.leaf.hit.t);
    planarSourceOutput[outputIndex+5u]=vec4f(pixelRecord.leaf.hit.roughness,pixelRecord.leaf.hit.emission,packHitFlags(pixelRecord.leaf.hit),pixelRecord.leaf.hit.sphereId);`);
  }
  code = h.window.EngineWgslModuleSelector.selectStageModuleSource(
    code + '\n' + createPlanarOpticalSourceWGSL() + selectedProbe, 'specularPlanarSourcesMain');
  if ((code.match(/@compute\b/g) ?? []).length !== 1 || /\bfn\s+opticalTransportAovMain\b/.test(code))
    throw Error('Specular planar source entry drift');
  const bytesForTile = (width, height) => {
    if (![width, height].every(v => Number.isInteger(v) && v >= 1 && v <= 128)) throw RangeError('Planar source tile must be 1..128');
    return width * height * (includeSecondaryGuides ? 96 : 64);
  };
  return { code, entryPoint: 'specularPlanarSourcesMain', bytesForTile,
    manifest: { diagnosticOnly: true, role: 'specular', recordType: 'SpecularCompactPixel', recordStride: 384,
      outputStride: includeSecondaryGuides ? 96 : 64, rowsPerPixel: includeSecondaryGuides ? 6 : 4,
      maxTileSize: 128, maxOutputBytes: 128 * 128 * (includeSecondaryGuides ? 96 : 64),
      maxFaces: 48, faceStride: 64, uniformBytes: 3088, faceBinding: { group: 2, binding: 2 },
      directionTolerance: 1e-4, callerCertifiedFiniteFacesRequired: true,
      statuses: { unavailable: -1, noReflection: 0, certified: 1, unsupportedReflection: 2 },
      rows: [['baseContributionRGB', 'primaryT'], ['reflectionContributionRGB', 'virtualRadialDepth'],
        ['canonicalMixedRGB', 'status'], ['virtualRelativeXYZ', 'mixWeight'],
        ...(includeSecondaryGuides ? [['virtualSecondaryNormalXYZ', 'secondaryHitT'],
          ['secondaryRoughness', 'secondaryEmission', 'secondaryPackedFlags', 'secondarySphereId']] : [])],
      ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
      scope: 'Single canonical mirror path on caller-certified finite faces; no curved/Glossy optics, complete visibility or DOF acceptance.',
      ...(includeSecondaryGuides ? { includeSecondaryGuides: true,
        secondaryGuideScope: 'Certified branch only; mirrored local-world normal and actual secondary attributes, not temporal correspondence or aperture visibility proof' } : {}) } };
}
