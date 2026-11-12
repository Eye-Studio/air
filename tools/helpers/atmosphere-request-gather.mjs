import {createHash} from 'node:crypto';

const hash = '2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';
const mark = code => `/* QA_REQUEST_GATHER_BEGIN */${code}/* QA_REQUEST_GATHER_END */`;
const once = (source, anchor, replacement) => {
  if (source.split(anchor).length !== 2) throw Error('Atmosphere gather anchor drift');
  return source.replace(anchor, replacement);
};

// Frozen capture instrumentation only. No runtime registration or visibility replacement.
export function buildAtmosphereRequestGather(source, {selector} = {}) {
  if (createHash('sha256').update(source).digest('hex') !== hash)
    throw Error('Atmosphere gather source drift');
  const syntax = selector.maskStageComments(source);
  if (/@group\s*\(\s*2\s*\)/.test(syntax) || /qaRequestGather/.test(syntax))
    throw Error('Atmosphere gather binding collision');
  const segment = selector.functionRange(source, 'integrateAtmosphereSegmentBounded');
  const anchor = '        visible = !(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0);';
  const text = once(segment.text, anchor, mark(`
        qaRequestGatherPublish(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir, u32(i));
`) + anchor);
  let result = source.slice(0, segment.start) + text + source.slice(segment.end);
  const main = selector.functionRange(result, 'atmosphereMain');
  result = result.slice(0, main.start) + once(main.text,
    '  let baseUv = proScreenUv(pixel, dims);', mark('\n  qaRequestGatherPixel = vec2u(pixel);\n') +
    '  let baseUv = proScreenUv(pixel, dims);') + result.slice(main.end);
  result += mark(`
struct QaRequestGatherRecord { origin: vec4f, direction: vec4f, identity: vec4u, reserved: vec4u, }
struct QaRequestGatherControl { admitted: atomic<u32>, overflow: atomic<u32>, }
@group(2) @binding(0) var<storage, read_write> qaRequestGatherControl: QaRequestGatherControl;
@group(2) @binding(1) var<storage, read_write> qaRequestGatherRecords: array<QaRequestGatherRecord>;
var<private> qaRequestGatherPixel: vec2u;
fn qaRequestGatherPublish(origin: vec3f, direction: vec3f, sample: u32) {
  let slot = atomicAdd(&qaRequestGatherControl.admitted, 1u);
  if (slot >= arrayLength(&qaRequestGatherRecords)) {
    atomicAdd(&qaRequestGatherControl.overflow, 1u);
    return;
  }
  qaRequestGatherRecords[slot] = QaRequestGatherRecord(vec4f(origin, 0.0),
    vec4f(direction, 1e12), vec4u(qaRequestGatherPixel, sample, 0x41514752u), vec4u(0u));
}
`);
  selector.selectStageModuleSource(result, 'atmosphereMain');
  return {source: result, recordBytes: 64, controlBytes: 8,
    scope: 'bounded-segment-retained-sun-visibility'};
}
