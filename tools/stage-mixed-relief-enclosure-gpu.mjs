import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import vm from 'node:vm';
import { decodeTransportWorkload, extractSpecularTileRays } from './candidates/transport-workload-binary.mjs';
import { POINT_SEGMENT_DOMAIN_WGSL } from './candidates/point-segment-domain-wgsl.mjs';
const [capturePath, rangesPath, destination, mode = 'field', ...extra] = process.argv.slice(2);
if (!capturePath || !rangesPath || !destination || extra.length || !['field', 'point-domain'].includes(mode)) throw Error('Expected raw capture, CPU ranges report, new fixture directory, optional field/point-domain mode');
const bytes = await readFile(resolve(capturePath));
if (bytes.length > 128 * 1024 * 1024) throw Error('Capture budget');
const sha = data => createHash('sha256').update(data).digest('hex');
const capture = await decodeTransportWorkload(bytes);
const rangesBytes = await readFile(resolve(rangesPath));
const ranges = JSON.parse(rangesBytes);
if (ranges.workloadSHA256 !== sha(bytes) || ranges.cases?.length !== 408
  || ranges.summaries?.some(s => s.witnessViolations || s.enclosures !== 204)) throw Error('Verified actual CPU enclosure report required');
const { rays } = extractSpecularTileRays({ scratch: capture.sections.scratch,
  tile: capture.sections.tile, manifest: capture.metadata.manifest });
const cases = new Float32Array(ranges.cases.length * 12);
for (let i = 0; i < ranges.cases.length; i++) {
  const c = ranges.cases[i];
  if (!Number.isInteger(c.index) || c.index < 0 || c.index >= rays.length / 8
    || ![c.lo, c.hi, ...c.field].every(Number.isFinite) || c.lo < 0 || c.hi <= c.lo || c.field[0] > c.field[1]) throw Error('Case range/identity');
  cases.set([...rays.slice(c.index * 8, c.index * 8 + 3), c.lo,
    ...rays.slice(c.index * 8 + 4, c.index * 8 + 7), c.hi,
    c.field[0], c.field[1], c.error, i], i * 12);
}
const context = { window: {} }; vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const original = new TextDecoder('utf-8', { fatal: true }).decode(capture.sections.expand);
const field = selector.functionRange(original, 'globalReliefField');
let hash = 2166136261;
for (const ch of field.text) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
if (hash !== 0x59e9b086 || original.includes('mixedEnclosure')) throw Error('Canonical field body drift');
const entry = mode === 'field' ? `
struct MixedEnclosureCase { ro:vec4f,rd:vec4f,field:vec4f }
@group(3) @binding(0) var<storage,read> mixedEnclosureCases:array<MixedEnclosureCase>;
@group(3) @binding(1) var<storage,read_write> mixedEnclosureResults:array<vec4f>;
@compute @workgroup_size(32)
fn mixedEnclosureMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&mixedEnclosureCases)*17u){return;}
 let c=mixedEnclosureCases[id.x/17u];
 let t=mix(c.ro.w,c.rd.w,f32(id.x%17u)/16.0);
 let pos=c.ro.xyz+c.rd.xyz*t;
 let actual=globalReliefField(pos);
 // Omitted-height negative control must not masquerade as the real field.
 let control=globalReliefRadialAltitude(pos);
 mixedEnclosureResults[id.x]=vec4f(actual,
   select(0.0,1.0,actual>=c.field.x&&actual<=c.field.y),
   select(0.0,1.0,control<c.field.x||control>c.field.y),1234.0);
}` : `
struct MixedEnclosureCase { ro:vec4f,rd:vec4f,field:vec4f }
@group(3) @binding(0) var<storage,read> mixedEnclosureCases:array<MixedEnclosureCase>;
@group(3) @binding(1) var<storage,read_write> mixedEnclosureResults:array<vec4f>;
@compute @workgroup_size(32)
fn mixedEnclosureMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&mixedEnclosureCases)*17u){return;}
 let c=mixedEnclosureCases[id.x/17u];
 let frame=globalReliefPointFrame();
 let bounds=pointSegmentCoordinateRange(frame,c.ro.xyz+c.rd.xyz*c.ro.w,c.ro.xyz+c.rd.xyz*c.rd.w,c.field.z);
 let t=mix(c.ro.w,c.rd.w,f32(id.x%17u)/16.0);
 let actual=pointHeightCoordinate(frame,c.ro.xyz+c.rd.xyz*t);
 let valid=uGravityBodyRadius()>0.5&&bounds.x<=bounds.y&&bounds.z<=bounds.w;
 mixedEnclosureResults[id.x*2u]=vec4f(actual,
   select(0.0,1.0,valid&&actual.x>=bounds.x&&actual.x<=bounds.y&&actual.y>=bounds.z&&actual.y<=bounds.w),1234.0);
 mixedEnclosureResults[id.x*2u+1u]=bounds;
}`;
const code = selector.selectStageModuleSource(original + (mode === 'point-domain' ? POINT_SEGMENT_DOMAIN_WGSL : '') + entry, 'mixedEnclosureMain');
const out = resolve(destination);
await mkdir(out); // A fresh directory preserves prior fixture provenance.
const inputs = { uniforms: capture.sections.uniforms, relief: capture.sections.relief,
  cases: new Uint8Array(cases.buffer) };
for (const [name, data] of Object.entries(inputs)) await writeFile(join(out, name + '.bin'), data, { flag: 'wx' });
const count = ranges.cases.length * 17;
const strideWords = mode === 'point-domain' ? 8 : 4;
const fixture = { schema: 1, entryPoint: 'mixedEnclosureMain', code,
  buffers: [{ id: 'uniforms', path: 'uniforms.bin', kind: 'uniform' },
    { id: 'relief', path: 'relief.bin', kind: 'storage' },
    { id: 'cases', path: 'cases.bin', kind: 'storage' },
    { id: 'output', size: count * strideWords * 4, kind: 'storage' }],
  groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 18, buffer: 'relief' }], [], [],
    [{ binding: 0, buffer: 'cases' }, { binding: 1, buffer: 'output' }]],
  dispatch: [Math.ceil(count / 32), 1, 1], output: 'output', outputBytes: count * strideWords * 4,
  completion: { strideWords, offsetWords: 3, value: 1150959616 } };
const fixtureBytes = JSON.stringify(fixture);
await writeFile(join(out, 'fixture.json'), fixtureBytes, { flag: 'wx' });
const receipt = { schema: 1, mode, scope: mode === 'field'
  ? 'Actual captured WGSL field at CPU-bounded segment witnesses. Not GPU interval construction, root traversal, current frame cost or portable f32 certification.'
  : 'GPU point-coordinate interval construction against actual stored WGSL projection witnesses. Empirical allowances, not continuous f32 certification, complete field skipping or FPS.',
  workloadSHA256: sha(bytes), rangesSHA256: sha(rangesBytes), fixtureSHA256: sha(fixtureBytes),
  codeSHA256: sha(code), inputSHA256: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, sha(v)])),
  cases: ranges.cases.length, samplesPerCase: 17, outputs: count, byteCount: count * strideWords * 4 };
await writeFile(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(receipt));
