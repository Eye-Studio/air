import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import vm from 'node:vm';
import { decodeTransportWorkload } from './candidates/transport-workload-binary.mjs';
import { buildActualReliefReplay } from './candidates/actual-relief-replay.mjs';
import { applyBlendERPDirectionalSource } from './candidates/blend-erp-directional.mjs';
import { createMixedIntervalRoot } from './candidates/mixed-interval-root.mjs';
import { POINT_SEGMENT_DOMAIN_WGSL } from './candidates/point-segment-domain-wgsl.mjs';
import { MIXED_SEGMENT_INTERVAL_WGSL } from './candidates/mixed-segment-interval-wgsl.mjs';
import { createHeightRangeAncestorWGSL } from '../shaders/webgpu/height-range-ancestor.mjs';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { packHeightRangePyramids } from '../engine/terrain/height-range-pack.mjs';

const [capturePath, referencePath, destination, ...extra] = process.argv.slice(2);
if (!capturePath || !referencePath || !destination || extra.length) throw Error('Expected actual raw capture, current composed rows, new fixture directory');
const bytes = await readFile(resolve(capturePath)), referenceBytes = await readFile(resolve(referencePath));
if (bytes.length > 128 * 1024 * 1024 || referenceBytes.length > 4 * 1024 * 1024) throw Error('Input budget');
const sha = b => createHash('sha256').update(b).digest('hex');
const capture = await decodeTransportWorkload(bytes), reference = JSON.parse(referenceBytes);
if (reference.workloadSHA256 !== sha(bytes) || reference.words?.length !== 5052 * 4) throw Error('Current composed generation required');
const replay = await buildActualReliefReplay(capture, { sourceTransform: applyBlendERPDirectionalSource });
if (replay.rays.length !== 5052 * 8) throw Error('Complete actual caller set required');
const context = { window: {} }; vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const values = new Float32Array(replay.relief.buffer.slice(replay.relief.byteOffset, replay.relief.byteOffset + replay.relief.byteLength));
const d = values[15];
if (values[0] !== 3 || values[d] !== 1 || values[9] !== 2332816 || values[10] !== 602
  || values[d + 11] !== 513 || values[d + 15] !== 513) throw Error('Actual typed source required');
const packed = packHeightRangePyramids([
  { pyramid: buildHeightRangePyramid(values.slice(values[9], values[9] + 602 * 602), 602, 602), nodeWidth: 602, nodeHeight: 602 },
  { pyramid: buildHeightRangePyramid(values.slice(values[d + 2], values[d + 2] + 513 * 513), 513, 513), nodeWidth: 513, nodeHeight: 513 },
]);
const levels = new Uint32Array(packed.levels.length + 8);
packed.trees.forEach((t, i) => levels.set([t.levelOffset + 2, t.levelCount, t.cellWidth, t.cellHeight], i * 4));
levels.set(packed.levels, 8);
const helper = createMixedIntervalRoot(replay.source, selector.functionRange);
const entry = `
@group(3) @binding(2) var<storage,read> heightAncestorRanges:array<vec2f>;
@group(3) @binding(3) var<storage,read> heightAncestorLevels:array<vec4u>;
@compute @workgroup_size(32) fn mixedRootMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&capturedReliefRays)){return;}
 let ray=capturedReliefRays[id.x];
 capturedReliefQueries=0u;
 let baseline=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,0.01,1e12);
 let baselineQueries=capturedReliefQueries;
 capturedReliefQueries=0u;
 let candidate=mixedIntervalDistance(ray.origin.xyz,ray.direction.xyz,0.01,1e12);
 capturedReliefResults[id.x*3u]=vec4f(baseline,f32(baselineQueries),0.0,1234.0);
 capturedReliefResults[id.x*3u+1u]=vec4f(candidate,f32(capturedReliefQueries),f32(mixedIntervalSkips),1234.0);
 capturedReliefResults[id.x*3u+2u]=vec4f(f32(mixedIntervalAttempts),f32(mixedIntervalRepairs),
   select(0.0,1.0,bitcast<u32>(baseline)==bitcast<u32>(candidate)),1234.0);
}`;
const code = selector.selectStageModuleSource(replay.source + POINT_SEGMENT_DOMAIN_WGSL
  + createHeightRangeAncestorWGSL() + MIXED_SEGMENT_INTERVAL_WGSL + helper + entry, 'mixedRootMain');
const inputs = { uniforms: replay.uniforms, relief: replay.relief,
  rays: new Uint8Array(replay.rays.buffer, replay.rays.byteOffset, replay.rays.byteLength),
  nodes: new Uint8Array(packed.ranges.buffer), levels: new Uint8Array(levels.buffer) };
const count = replay.rays.length / 8;
const fixture = { schema: 1, entryPoint: 'mixedRootMain', code,
  buffers: Object.keys(inputs).map(id => ({ id, path: id + '.bin', kind: id === 'uniforms' ? 'uniform' : 'storage' }))
    .concat({ id: 'output', size: count * 48, kind: 'storage' }),
  groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 18, buffer: 'relief' }], [], [],
    [{ binding: 0, buffer: 'rays' }, { binding: 1, buffer: 'output' },
      { binding: 2, buffer: 'nodes' }, { binding: 3, buffer: 'levels' }]],
  dispatch: [Math.ceil(count / 32), 1, 1], output: 'output', outputBytes: count * 48,
  completion: { strideWords: 12, offsetWords: 3, value: 1150959616 } };
const out = resolve(destination); await mkdir(out);
for (const [name, data] of Object.entries(inputs)) await writeFile(join(out, name + '.bin'), data, { flag: 'wx' });
const fixtureBytes = JSON.stringify(fixture);
await writeFile(join(out, 'fixture.json'), fixtureBytes, { flag: 'wx' });
const receipt = { schema: 1, scope: 'Instrumented all5052 actual global-root numeric gate against CURRENT composed ERP; no timing, whole-frame, ordinary host or continuous certificate claim.',
  workloadSHA256: sha(bytes), referenceSHA256: sha(referenceBytes), fixtureSHA256: sha(fixtureBytes), codeSHA256: sha(code),
  sourceBytes: Buffer.byteLength(code), rays: count, positionErrorMetres: 2, proposalMetres: 64, attemptEvery: 4,
  inputSHA256: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, sha(v)])) };
await writeFile(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(receipt));
