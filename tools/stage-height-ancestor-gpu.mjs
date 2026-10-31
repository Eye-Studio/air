import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { decodeTransportWorkload, extractSpecularTileRays } from './candidates/transport-workload-binary.mjs';
import { boundParentSegment } from './candidates/parent-segment-domain.mjs';
import { boundPointSegmentCoordinates } from './candidates/point-segment-domain.mjs';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { prepareHeightRangeQuery } from '../engine/terrain/height-range-query.mjs';
import { packHeightRangePyramids } from '../engine/terrain/height-range-pack.mjs';
import { createHeightRangeAncestorWGSL } from '../shaders/webgpu/height-range-ancestor.mjs';

const [capturePath, reportPath, destination, ...extra] = process.argv.slice(2);
if (!capturePath || !reportPath || !destination || extra.length) throw Error('Expected raw capture, shared ancestor report, new fixture directory');
const bytes = await readFile(resolve(capturePath)), reportBytes = await readFile(resolve(reportPath));
if (bytes.length > 128 * 1024 * 1024 || reportBytes.length > 4 * 1024 * 1024) throw Error('Input budget');
const sha = data => createHash('sha256').update(data).digest('hex');
const report = JSON.parse(reportBytes), capture = await decodeTransportWorkload(bytes);
if (report.workloadSHA256 !== sha(bytes) || report.queryMode !== 'ancestor' || report.cases?.length !== 408
  || report.summaries.some(s => s.witnessViolations)) throw Error('Verified actual ancestor domains required');
const { rays } = extractSpecularTileRays({ scratch: capture.sections.scratch,
  tile: capture.sections.tile, manifest: capture.metadata.manifest });
const floats = section => new Float32Array(section.buffer.slice(section.byteOffset, section.byteOffset + section.byteLength));
const relief = floats(capture.sections.relief), u = floats(capture.sections.uniforms), d = relief[15];
if (relief[0] !== 3 || relief[d] !== 1 || relief[9] !== 2332816 || relief[10] !== 602
  || relief[d + 11] !== 513 || relief[d + 15] !== 513) throw Error('Actual v3/parent1/fine602/point513 required');
const entries = [
  { pyramid: buildHeightRangePyramid(relief.slice(relief[9], relief[9] + 602 * 602), 602, 602), nodeWidth: 602, nodeHeight: 602 },
  { pyramid: buildHeightRangePyramid(relief.slice(relief[d + 2], relief[d + 2] + 513 * 513), 513, 513), nodeWidth: 513, nodeHeight: 513 },
];
const packed = packHeightRangePyramids(entries);
const queries = entries.map(e => prepareHeightRangeQuery(e.pyramid, e.nodeWidth, e.nodeHeight));
const treeVector = t => [t.levelOffset, t.levelCount, t.cellWidth, t.cellHeight];
const camera = Array.from(u.slice(4, 7)), center = Array.from(u.slice(56, 59)), radius = u[89];
const rawUp = camera.map((v, i) => v - center[i]);
const cameraBody = rawUp.map(v => v / Math.hypot(...rawUp) * (radius + u[59]));
const body = p => p.map((v, i) => cameraBody[i] + v - camera[i]);
const pointFrame = { anchor: body(Array.from(relief.slice(d + 4, d + 7))), anchorRadius: relief[d + 7],
  east: Array.from(relief.slice(d + 8, d + 11)), north: Array.from(relief.slice(d + 12, d + 15)),
  up: Array.from(relief.slice(d + 16, d + 19)), gridOrigin: Array.from(relief.slice(d + 20, d + 22)),
  gridScale: Array.from(relief.slice(d + 22, d + 24)), sinLatitude: relief[d + 24], cosLatitude: relief[d + 25] };
const floatBits = new Uint32Array(1), floatValue = new Float32Array(floatBits.buffer);
const bits = value => { floatValue[0] = value; return floatBits[0]; };
const requests = [], labels = [];
function add(tree, rectangle, expected, label) {
  requests.push(...tree, ...rectangle, bits(expected.min), bits(expected.max), expected.level, expected.valid);
  labels.push(label);
}
function actual(treeIndex, bounds, c) {
  const expected = queries[treeIndex].ancestor(bounds);
  add(treeVector(packed.trees[treeIndex]), [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY],
    { ...expected, valid: 1 }, { type: treeIndex ? 'actual-point' : 'actual-parent', ray: c.index,
      step: c.step, reach: c.reach, positionErrorMetres: c.error });
}
for (const c of report.cases) {
  if (!Number.isInteger(c.index) || c.index < 0 || c.index >= rays.length / 8
    || ![c.lo, c.hi, c.error].every(Number.isFinite) || c.hi <= c.lo) throw Error('Actual request identity');
  const origin = body(Array.from(rays.slice(c.index * 8, c.index * 8 + 3)));
  const direction = Array.from(rays.slice(c.index * 8 + 4, c.index * 8 + 7));
  const at = t => origin.map((v, i) => v + direction[i] * t);
  const start = at(c.lo), end = at(c.hi);
  const parent = boundParentSegment({ start, end, radius, west: -180 + relief[11] * 5,
    north: 90 - relief[12] * 5, positionErrorMetres: c.error });
  const point = boundPointSegmentCoordinates({ ...pointFrame, start, end, positionErrorMetres: c.error });
  if (!parent || !point) throw Error('Source domain drift');
  actual(0, parent.cells, c);
  if (point.x[1] < 0 || point.x[0] > 512 || point.y[1] < 0 || point.y[0] > 512) continue;
  const cell = a => [Math.min(511, Math.floor(Math.max(0, a[0]))), Math.min(512, Math.floor(Math.min(512, a[1])) + 1)];
  const x = cell(point.x), y = cell(point.y);
  actual(1, { minX: x[0], minY: y[0], maxX: x[1], maxY: y[1] }, c);
}
const actualCount = labels.length;
const unknown = { min: 1e30, max: -1e30, level: 0, valid: 0 };
const baseTree = treeVector(packed.trees[0]);
for (const [tree, rect, label] of [
  [baseTree, [0, 0, 0, 1], 'empty-x'], [baseTree, [0, 0, 1, 0], 'empty-y'],
  [baseTree, [0, 0, 602, 1], 'outside-width'], [baseTree, [0, 0, 1, 602], 'outside-height'],
  [[0xffffffff, ...baseTree.slice(1)], [0, 0, 1, 1], 'level-pointer-overflow'],
  [[baseTree[0], 0, ...baseTree.slice(2)], [0, 0, 1, 1], 'zero-level-count'],
  [[...baseTree.slice(0, 2), 0, baseTree[3]], [0, 0, 1, 1], 'zero-cell-width'],
  [baseTree, [0xffffffff, 0, 0xffffffff, 1], 'unsigned-edge'],
]) add(tree, rect, unknown, { type: 'invalid', label });

const levels = Array.from(packed.levels), ranges = Array.from(packed.ranges);
for (const [word, value, label] of [[3, 2, 'bad-base-span'], [0, 602, 'bad-base-width'],
  [2, packed.ranges.length / 2 + 1, 'outside-level-data']]) {
  const offset = levels.length / 4, clone = Array.from(packed.levels.slice(0, baseTree[1] * 4));
  clone[word] = value; levels.push(...clone);
  add([offset, ...baseTree.slice(1)], [0, 0, 1, 1], unknown, { type: 'invalid', label });
}
for (const [low, high, label] of [[NaN, 10, 'nan-node'], [10, 1, 'reversed-node'],
  [-12001, 10001, 'out-of-range-node'], [0, -0, 'reversed-zero-node']]) {
  const pair = ranges.length / 2, offset = levels.length / 4;
  ranges.push(low, high); levels.push(1, 1, pair, 1);
  add([offset, 1, 1, 1], [0, 0, 1, 1], unknown, { type: 'invalid', label });
}
const zeroPair = ranges.length / 2, zeroLevel = levels.length / 4;
ranges.push(-0, 0); levels.push(1, 1, zeroPair, 1);
add([zeroLevel, 1, 1, 1], [0, 0, 1, 1], { min: -0, max: 0, level: 0, valid: 1 }, { type: 'signed-zero' });
const code = `
@group(0) @binding(0) var<storage,read> heightAncestorRanges:array<vec2f>;
@group(0) @binding(1) var<storage,read> heightAncestorLevels:array<vec4u>;
struct AncestorRequest{tree:vec4u,rectangle:vec4u,expected:vec4u}
@group(0) @binding(2) var<storage,read> ancestorRequests:array<AncestorRequest>;
@group(0) @binding(3) var<storage,read_write> ancestorOutput:array<vec4f>;
${createHeightRangeAncestorWGSL()}
fn ancestorMatches(value:vec4f,expected:vec4u)->bool{
 return bitcast<u32>(value.x)==expected.x&&bitcast<u32>(value.y)==expected.y
  &&u32(value.w)==expected.z&&u32(value.z)==expected.w;
}
@compute @workgroup_size(32) fn ancestorMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&ancestorRequests)){return;}
 let request=ancestorRequests[id.x];
 let value=heightRangeAncestor(request.tree,request.rectangle);
 var control=value;
 if(value.z>0.5){control.x=0.0;control.y=0.0;}
 ancestorOutput[id.x*2u]=vec4f(value.xy,select(0.0,1.0,ancestorMatches(value,request.expected)),1234.0);
 ancestorOutput[id.x*2u+1u]=vec4f(value.zw,select(0.0,1.0,ancestorMatches(control,request.expected)),1234.0);
}`;
const inputBytes = { ranges: new Uint8Array(Float32Array.from(ranges).buffer),
  levels: new Uint8Array(Uint32Array.from(levels).buffer), requests: new Uint8Array(Uint32Array.from(requests).buffer) };
const fixture = { schema: 1, entryPoint: 'ancestorMain', code,
  buffers: [...Object.keys(inputBytes).map(id => ({ id, path: id + '.bin', kind: 'storage' })),
    { id: 'output', size: labels.length * 32, kind: 'storage' }],
  groups: [[{ binding: 0, buffer: 'ranges' }, { binding: 1, buffer: 'levels' },
    { binding: 2, buffer: 'requests' }, { binding: 3, buffer: 'output' }]],
  dispatch: [Math.ceil(labels.length / 32), 1, 1], output: 'output', outputBytes: labels.length * 32,
  completion: { strideWords: 8, offsetWords: 3, value: 1150959616 } };
const out = resolve(destination); await mkdir(out);
for (const [name, data] of Object.entries(inputBytes)) await writeFile(join(out, name + '.bin'), data, { flag: 'wx' });
const fixtureBytes = JSON.stringify(fixture);
await writeFile(join(out, 'fixture.json'), fixtureBytes, { flag: 'wx' });
const receipt = { schema: 1, scope: 'GPU one-ancestor min/max lookup from actual mixed-segment rectangles plus malformed-data controls. No GPU interval/root traversal, frame cost or production ABI acceptance.',
  workloadSHA256: sha(bytes), cpuReportSHA256: sha(reportBytes), fixtureSHA256: sha(fixtureBytes), codeSHA256: sha(code),
  inputSHA256: Object.fromEntries(Object.entries(inputBytes).map(([name, data]) => [name, sha(data)])),
  actualRequests: actualCount, totalRequests: labels.length, packedPairs: packed.ranges.length / 2,
  packedLevelRecords: packed.levels.length / 4, labels };
await writeFile(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ scope: receipt.scope, actualRequests: actualCount, totalRequests: labels.length,
  inputBytes: Object.fromEntries(Object.entries(inputBytes).map(([k, v]) => [k, v.length])) }));
