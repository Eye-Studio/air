import {assembleBodyQueryModule} from './body-query-stage.mjs';

const signature = 'fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit) -> vec3f';
const miss = '  if (h.t < 0.0) {\n    return getDiffuseSkyColorAt(ro, rd);\n  }\n';
// Fail closed on source-form drift rather than silently deriving a different oracle.
const supportedBounce = `${signature} {
${miss}  if (h.emission > 0.001) {
    return h.color * h.emission;
  }
  let pos = ro + rd * h.t;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let sunDiff = max(dot(h.normal, sunDir), 0.0);
  var sunColor = vec3f(1.0);
  var sunVisible = 0.0;
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
  // Extinction cannot contribute when this bounce has no direct solar light.
  if (sunVisible != 0.0 && u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
  let direct = h.color * sunColor * sunDiff * sunVisible * solarDiffuseRadianceScale(u.sunDirIntensity.w);
  return direct;
}`;

const entryPoint = 'indirectHitReferenceMain';
const helperName = 'indirectHitReferenceRadiance';
const entry = `
struct IndirectHitReferenceInput {
  ro:vec4f, rd:vec4f, hitNormalT:vec4f, hitColorEmission:vec4f, metadata:vec4u,
}
struct IndirectHitReferenceAdmission { count:u32, tag:u32, pad0:u32, pad1:u32, }
@group(3) @binding(0) var<storage,read> indirectHitReferenceInput:array<IndirectHitReferenceInput>;
@group(3) @binding(1) var<storage,read_write> indirectHitReferenceOutput:array<vec4f>;
@group(3) @binding(2) var<uniform> indirectHitReferenceAdmission:IndirectHitReferenceAdmission;
fn indirectHitReferenceFinite(value:vec4f)->bool {
  return all((bitcast<vec4u>(value) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}
@compute @workgroup_size(64,1,1)
fn ${entryPoint}(@builtin(global_invocation_id) gid:vec3u) {
  if (gid.y != 0u || gid.z != 0u || indirectHitReferenceAdmission.tag == 0u
    || indirectHitReferenceAdmission.pad0 != 0u || indirectHitReferenceAdmission.pad1 != 0u) { return; }
  let lane = gid.x;
  if (lane >= indirectHitReferenceAdmission.count || lane >= arrayLength(&indirectHitReferenceInput)
    || lane >= arrayLength(&indirectHitReferenceOutput)) { return; }
  let record = indirectHitReferenceInput[lane];
  if (record.metadata.x != indirectHitReferenceAdmission.tag || record.metadata.y != 1u
    || record.metadata.z != 0u || record.metadata.w != 0u) { return; }
  if (!indirectHitReferenceFinite(record.ro) || !indirectHitReferenceFinite(record.rd)
    || !indirectHitReferenceFinite(record.hitNormalT) || !indirectHitReferenceFinite(record.hitColorEmission)) { return; }
  if (record.hitNormalT.w < 0.0 || record.hitColorEmission.w < 0.0 || record.hitColorEmission.w > 0.001
    || abs(dot(record.rd.xyz,record.rd.xyz) - 1.0) > 0.0001) { return; }
  var h = makeHit();
  h.normal = record.hitNormalT.xyz; h.t = record.hitNormalT.w;
  h.color = record.hitColorEmission.xyz; h.emission = record.hitColorEmission.w;
  let value = vec4f(${helperName}(record.ro.xyz,record.rd.xyz,h),1.0);
  if (!indirectHitReferenceFinite(value)) { return; }
  indirectHitReferenceOutput[lane] = value;
}
`;

/** Diagnostic independent hit oracle, not a production pass or a sky reference. */
export function buildIndirectHitReference({canonical, selector, sceneLayout} = {}) {
  if (typeof canonical !== 'string' || !selector?.functionRange || !selector?.maskStageComments
    || !selector?.selectStageModuleSource || !Array.isArray(sceneLayout?.entries))
    throw TypeError('Canonical indirect source, selector and scene layout descriptor required');
  const masked = selector.maskStageComments(canonical);
  if (/\b(?:indirectHitReference\w*|IndirectHitReference\w*)\b|@group\s*\(\s*3\s*\)/.test(masked))
    throw Error('Indirect hit reference namespace/binding collision');
  const bounce = selector.functionRange(canonical,'secondaryBounceRadiance');
  if (bounce.text !== supportedBounce || !selector.functionRange(canonical,'pathIndirect').text
    .includes('  return diffuseSurface * indirect * 0.25;'))
    throw Error('Unsupported indirect source form: physical point-origin indirect required');
  const hit = bounce.text.replace(signature,signature.replace('secondaryBounceRadiance',helperName)).replace(miss,'');
  const buffer = (binding,type,minBindingSize) => ({binding,visibility:4,buffer:{type,minBindingSize}});
  const stage = assembleBodyQueryModule(canonical,selector,[sceneLayout,{entries:[]},{entries:[]}],
    '\n'+hit+entry,entryPoint,[buffer(0,'read-only-storage',80),buffer(1,'storage',16),buffer(2,'uniform',16)]);
  if (selector.functionRange(stage.code,helperName).text !== hit) throw Error('Hit reference body changed');
  // Every retained canonical callee, including the full body-root closure, is exact.
  for (const match of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const name = match[1];
    if (name.startsWith('indirectHitReference')) continue;
    if (selector.functionRange(stage.code,name).text !== selector.functionRange(canonical,name).text)
      throw Error(`Hit reference dependency changed: ${name}`);
  }
  for (const name of ['indirectSunVisibility','sunAtmosphereColor','opticalDepthToSun','intersectGravityBody'])
    selector.functionRange(stage.code,name);
  if (/\b(?:traceScene\w*|getDiffuseSkyColor\w*|integrateAtmosphereSegment\w*)\s*\(/.test(selector.maskStageComments(stage.code)))
    throw Error('Unexpected hit reference miss/trace dependency');
  const entries = stage.bindGroups.flatMap(g=>g.entries);
  const storageBuffers = entries.filter(e=>e.buffer && e.buffer.type !== 'uniform').length;
  const storageTextures = entries.filter(e=>e.storageTexture).length;
  if (storageBuffers > 8 || storageTextures !== 0 || stage.bindGroups[1].entries.length || stage.bindGroups[2].entries.length)
    throw Error('Hit reference resource budget exceeded');
  const resources = Object.fromEntries(stage.bindGroups.flatMap((g,i)=>g.entries.map(e=>[`${i}:${e.binding}`,
    i===0 ? `scene:${e.binding}` : ['referenceInput','referenceOutput','referenceAdmission'][e.binding]])));
  return {id:'hitReference',...stage,storageBuffers,storageTextures,resources,manifest:{
    entryPoint,workgroupSize:[64,1,1],inputStride:80,outputStride:16,admissionBytes:16,
    inputOffsets:{ro:0,rd:16,hitNormalT:32,hitColorEmission:48,meta:64},
    admissionOffsets:{count:0,tag:4,pad0:8,pad1:12},metadata:['tag','valid','reserved0','reserved1'],
    bindings:{'3:0':{role:'referenceInput',access:'read-only-storage',stride:80},
      '3:1':{role:'referenceOutput',access:'storage',stride:16},
      '3:2':{role:'referenceAdmission',access:'uniform',bytes:16}},
    directionSquaredLengthTolerance:0.0001,
    units:'Canonical immutable render-relative metres; metric hit t; unweighted linear HDR radiance',
    hostRequirements:['Borrow the exact immutable canonical scene snapshot and Sun uniforms.',
      'Independently pack per-lane inputs; do not alias continuation state or query/result buffers.',
      'NaN-poison output before dispatch; require finite RGB and completion alpha 1.',
      'Queue-fence input/output/admission and borrowed scene resources before reuse or retirement.'],
    activation:'diagnostic-only; no production browser/native dispatch',
  }};
}
