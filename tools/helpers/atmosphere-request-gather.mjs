import {createHash} from 'node:crypto';

const hash = '2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';
const mark = code => `/* QA_REQUEST_GATHER_BEGIN */${code}/* QA_REQUEST_GATHER_END */`;
const once = (source, anchor, replacement) => {
  if (source.split(anchor).length !== 2) throw Error('Atmosphere gather anchor drift');
  return source.replace(anchor, replacement);
};

// Frozen capture instrumentation only. No runtime registration or visibility replacement.
export function buildAtmosphereRequestGather(source, {selector,tiled=false,captureResult=false,fixedSlots=false} = {}) {
  if(typeof tiled!=='boolean')throw TypeError('Boolean tiled gather option required');
  if(typeof captureResult!=='boolean')throw TypeError('Boolean capture result option required');
  if(typeof fixedSlots!=='boolean'||fixedSlots&&!tiled)throw TypeError('Fixed slots require tiled gather');
  if (createHash('sha256').update(source).digest('hex') !== hash)
    throw Error('Atmosphere gather source drift');
  const syntax = selector.maskStageComments(source);
  if (/@group\s*\(\s*2\s*\)/.test(syntax) || /qaRequestGather/.test(syntax))
    throw Error('Atmosphere gather binding collision');
  const segment = selector.functionRange(source, 'integrateAtmosphereSegmentBounded');
  const anchor = '        visible = !(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0);';
  let text = once(segment.text, anchor, mark(`
        qaRequestGatherPublish(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir, u32(i));
`) + anchor);
  if(captureResult){
    const call='intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir)';
    text=once(text,call,mark('qaRequestGatherOriginal(')+call+mark(')'));
  }
  let result = source.slice(0, segment.start) + text + source.slice(segment.end);
  const main = selector.functionRange(result, 'atmosphereMain');
  let mainText=main.text;
  if(tiled){
    mainText=once(mainText,'  let pixel = proPixelCoord(gid);',
      mark('\n  if (gid.x >= qaRequestGatherControl.tile.z || gid.y >= qaRequestGatherControl.tile.w) { return; }\n')+
      '  let pixel = proPixelCoord(gid'+mark(' + vec3u(qaRequestGatherControl.tile.xy, 0u)')+');');
  }
  result = result.slice(0, main.start) + once(mainText,
    '  let baseUv = proScreenUv(pixel, dims);', mark('\n  qaRequestGatherPixel = vec2u(pixel);\n  qaRequestGatherNext = 0u;\n') +
    '  let baseUv = proScreenUv(pixel, dims);') + result.slice(main.end);
  result += mark(`
struct QaRequestGatherRecord { origin: vec4f, direction: vec4f, identity: vec4u, reserved: vec4u, }
struct QaRequestGatherControl { admitted: atomic<u32>, overflow: atomic<u32>, epoch: u32, ${fixedSlots?'fallback: atomic<u32>':'reserved: u32'}, ${tiled?'tile: vec4u, ':''}records: array<QaRequestGatherRecord>, }
@group(2) @binding(0) var<storage, read_write> qaRequestGatherControl: QaRequestGatherControl;
var<private> qaRequestGatherPixel: vec2u;
var<private> qaRequestGatherNext: u32;
${captureResult?'var<private> qaRequestGatherActive: bool;\nvar<private> qaRequestGatherSlot: u32;':''}
fn qaRequestGatherPublish(origin: vec3f, direction: vec3f, sample: u32) {
  ${captureResult?'qaRequestGatherActive = false;':''}
  let ordinal = qaRequestGatherNext;
  qaRequestGatherNext += 1u;
  ${fixedSlots?`atomicAdd(&qaRequestGatherControl.admitted, 1u);
  let pixelCapacity=arrayLength(&qaRequestGatherControl.records)/12u;
  if (qaRequestGatherControl.tile.z == 0u || qaRequestGatherControl.tile.z > pixelCapacity) {
    atomicAdd(&qaRequestGatherControl.overflow,1u);return;
  }
  if (qaRequestGatherControl.tile.w == 0u || qaRequestGatherControl.tile.w > pixelCapacity/qaRequestGatherControl.tile.z) {
    atomicAdd(&qaRequestGatherControl.overflow,1u);return;
  }
  let base=vec2u(proPixelCoord(vec3u(qaRequestGatherControl.tile.xy,0u)));
  if (ordinal >= 12u || any(qaRequestGatherPixel < base)
      || any(qaRequestGatherPixel-base >= qaRequestGatherControl.tile.zw)) {
    atomicAdd(&qaRequestGatherControl.overflow,1u);return;
  }
  let local=qaRequestGatherPixel-base;
  let slot=(local.y*qaRequestGatherControl.tile.z+local.x)*12u+ordinal;`:
  'let slot = atomicAdd(&qaRequestGatherControl.admitted, 1u);'}
  ${captureResult?'qaRequestGatherActive = slot < arrayLength(&qaRequestGatherControl.records);\n  qaRequestGatherSlot = slot;':''}
  if (slot >= arrayLength(&qaRequestGatherControl.records)) {
    atomicAdd(&qaRequestGatherControl.overflow, 1u);
    return;
  }
  qaRequestGatherControl.records[slot] = QaRequestGatherRecord(vec4f(origin, 0.0),
    vec4f(direction, 1e12), vec4u(qaRequestGatherPixel, sample, 0x41514752u),
    vec4u(ordinal, qaRequestGatherControl.epoch, 0u, 0u));
}
${captureResult?`fn qaRequestGatherOriginal(value: f32) -> f32 {
  if (qaRequestGatherActive) {
    qaRequestGatherControl.records[qaRequestGatherSlot].origin.w = value;
    qaRequestGatherControl.records[qaRequestGatherSlot].identity.z |= 0x80000000u;
  }
  return value;
}`:''}
`);
  selector.selectStageModuleSource(result, 'atmosphereMain');
  return {source: result, recordBytes: 64, controlBytes: tiled?32:16,
    scope: 'bounded-segment-retained-sun-visibility'};
}
