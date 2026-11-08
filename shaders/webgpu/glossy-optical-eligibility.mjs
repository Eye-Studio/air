import { createOpticalTransportAov } from './optical-transport-aov.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Glossy optical eligibility seam drift');
  return source.replace(before, after);
}

/** Read-only actual application metadata; RGB equality is not eligibility.
 * Probe after this tile's Glossy prepare/stages, before its slot is reused. */
export function createGlossyOpticalEligibility({ h, params } = {}) {
  const aov = createOpticalTransportAov({ h, params, role: 'glossy', sampleStep: 1 });
  const entryPoint = 'glossyOpticalEligibilityMain';
  let code = aov.code;
  if (/\bglossyOpticalEligibility|\bglossyEligibilityOutput/.test(code)) throw Error('Glossy eligibility namespace collision');
  code = once(code, '@compute @workgroup_size(8,8)\n' + h.builder.functionRange(code, aov.entryPoint).text, '');
  code = once(code, '@group(1) @binding(15) var<storage,read_write> opticalAovOutput:array<vec4f>;',
    '@group(1) @binding(15) var<storage,read_write> glossyEligibilityOutput:array<vec4f>;');
  code += `
@compute @workgroup_size(8,8)
fn glossyOpticalEligibilityMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(glassTile.extent==vec2u(0u))||any(glassTile.extent>vec2u(128u))){return;}
  if(any(gid.xy>=glassTile.extent)){return;}
  let recordIndex=gid.y*glassTile.extent.x+gid.x;
  if(recordIndex>=arrayLength(&glossyEligibilityOutput)){return;}
  glossyEligibilityOutput[recordIndex]=vec4f(0.0);
  let resolution=uResolution();
  if(!all(resolution>=vec2f(1.0))||!all(resolution<=vec2f(16384.0))||any(floor(resolution)!=resolution)){return;}
  let size=vec2u(resolution);
  if(any(glassTile.origin>size)||any(glassTile.extent>size-glassTile.origin)){return;}
  if(recordIndex>=arrayLength(&glossyStageRecords)){return;}
  let status=glossyStageRecords[recordIndex].isGlossy;
  if(status!=1.0){return;}
  let applied=glossyStageRecords[recordIndex].base.applyReflection;
  if(applied!=0.0&&applied!=1.0){return;}
  var count=0.0;
  if(applied==1.0){
    count=glossyStageRecords[recordIndex].rayCount;
    if(!(count>=1.0)||!(count<=6.0)||floor(count)!=count){return;}
  }
  glossyEligibilityOutput[recordIndex]=vec4f(status,applied,count,0.0);
}
`;
  code = h.window.EngineWgslModuleSelector.selectStageModuleSource(code, entryPoint);
  if ((code.match(/@compute\b/g) ?? []).length !== 1 || /\bfn\s+opticalTransportAovMain\b/.test(code))
    throw Error('Glossy eligibility compute entry drift');
  const bytesForTile = (width, height) => {
    if (![width, height].every(v => Number.isInteger(v) && v >= 1 && v <= 128)) throw RangeError('Glossy eligibility tile must be 1..128');
    return width * height * 16;
  };
  return { code, entryPoint, bytesForTile, manifest: { role: 'glossy', recordType: 'GlossyDryPixel',
    recordStride: 1120, outputStride: 16, rowsPerPixel: 1, maxTileSize: 128, maxOutputBytes: 128 * 128 * 16,
    rows: [['isGlossy', 'applyReflection', 'rayCount', 'reservedZero']],
    invalidOutput: [0, 0, 0, 0], noReflectionRayCount: 0,
    diagnosticOnly: true, ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
    scope: 'Actual canonical Glossy application metadata only; no radiance, optical depth or image acceptance.' } };
}
