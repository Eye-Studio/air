import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { encodeTransportWorkload, extractSpecularTileRays } from './candidates/transport-workload-binary.mjs';
import { buildActualReliefReplay } from './candidates/actual-relief-replay.mjs';
import { applyBlendERPDirectionalSource } from './candidates/blend-erp-directional.mjs';

const ROWS = 4100, MAX_WORDS = 8 * ROWS * 4;
const HEADER = ['tEnter,tExit,tangentSpeed,stepLimit', 'initialTrace',
  'initialBranch,reserved,reserved,reserved', 'terminal,acceptedProbes,retries,queries'];
const STEP = ['iteration,t,tNext,f', 'fNext,tolerance,rate,factor',
  'bound,reach,directional,branchNegativeIfRejected', 'nextTrace'];
const BRANCHES = { 0: 'other-unclassified', 1: 'parent-only', 2: 'point-directional', 3: 'point-blend', 4: 'point-global-fallback' };
const TERMINALS = { 0: 'early-miss', 1: 'initial-hit', 2: 'tolerance-hit', 3: 'bracket-hit', 4: 'shell-exit', 5: 'budget-exhausted' };

function own(object, key) {
  const d = object && Object.getOwnPropertyDescriptor(object, key);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Own data required: ' + key);
  return d.value;
}
function jsonCopy(input) {
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 32768 || depth > 16) throw RangeError('JSON complexity budget');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.length <= 65536) return value;
    if (!value || typeof value !== 'object') throw TypeError('Finite plain JSON required');
    if (Array.isArray(value)) {
      if (value.length > 8192 || Reflect.ownKeys(value).length !== value.length + 1) throw TypeError('Dense bounded array required');
      return Array.from({ length: value.length }, (_, i) => copy(own(value, i), depth + 1));
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) throw TypeError('Plain JSON object required');
    const keys = Reflect.ownKeys(value), out = {};
    if (keys.length > 4096) throw RangeError('JSON keys budget');
    for (const key of keys) {
      if (typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key)) throw TypeError('Unsafe JSON key');
      out[key] = copy(own(value, key), depth + 1);
    }
    return out;
  }
  return copy(input, 0);
}
function wordCopy(input, length) {
  if (!(input instanceof Uint32Array) && !Array.isArray(input)) throw TypeError('Raw u32 array required');
  if (input.length !== length || length > MAX_WORDS) throw RangeError('Trace word extent');
  if (Array.isArray(input) && Reflect.ownKeys(input).length !== length + 1) throw TypeError('Dense trace words required');
  const result = new Uint32Array(length);
  for (let i = 0; i < length; i++) {
    const v = own(input, i);
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw TypeError('Raw u32 word required');
    result[i] = v;
  }
  return result;
}
function snapshotCapture(capture) {
  const metadata = jsonCopy(own(capture, 'metadata')), input = own(capture, 'sections'), sections = {};
  if (new TextEncoder().encode(JSON.stringify(metadata)).length > 65536) throw RangeError('Metadata budget');
  const limits = { scratch: 32 * 1024 ** 2, tile: 16, uniforms: 65536, relief: 80 * 1024 ** 2,
    prepare: 2 * 1024 ** 2, expand: 2 * 1024 ** 2 };
  let total = 0;
  for (const [name, limit] of Object.entries(limits)) {
    const bytes = own(input, name);
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit
      || name === 'tile' && bytes.length !== 16
      || ['uniforms', 'relief'].includes(name) && bytes.length % 4) throw TypeError('Capture section budget/type: ' + name);
    total += bytes.length;
    if (total > 128 * 1024 ** 2) throw RangeError('Capture total budget');
    sections[name] = bytes.slice();
  }
  return { metadata, sections };
}
function snapshotInputs(capture, traceDump) {
  const ownedCapture = snapshotCapture(capture);
  const extracted = extractSpecularTileRays({ ...ownedCapture.sections, manifest: ownedCapture.metadata.manifest });
  const trace = jsonCopy(own(traceDump, 'trace'));
  if (!trace || trace.rowsPerRay !== ROWS || !Array.isArray(trace.indices) || !trace.indices.length || trace.indices.length > 8
    || new Set(trace.indices).size !== trace.indices.length
    || trace.indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= extracted.rays.length / 8)) throw Error('Trace selection/row budget');
  const layout = trace.layout;
  if (!layout || JSON.stringify(layout.header) !== JSON.stringify(HEADER) || JSON.stringify(layout.step) !== JSON.stringify(STEP)
    || JSON.stringify(layout.branches) !== JSON.stringify(BRANCHES) || JSON.stringify(layout.terminals) !== JSON.stringify(TERMINALS)) {
    throw Error('Explicit branch layout required');
  }
  const workloadSHA256 = own(traceDump, 'workloadSHA256');
  if (typeof workloadSHA256 !== 'string' || !/^[0-9a-f]{64}$/.test(workloadSHA256)) throw TypeError('Workload SHA-256 required');
  const n = trace.indices.length;
  const words = wordCopy(own(traceDump, 'words'), n * 4);
  const traceWords = wordCopy(own(traceDump, 'traceWords'), n * ROWS * 4);
  const values = new Float32Array(traceWords.buffer), results = new Float32Array(words.buffer);
  const selected = [], branchCounts = [0, 0, 0, 0, 0];
  let queriesTotal = 0;
  for (let ray = 0; ray < n; ray++) {
    const base = ray * ROWS * 4, footer = base + 12, q = results[ray * 4 + 1];
    const terminal = values[footer], accepted = values[footer + 1], retries = values[footer + 2];
    if (results[ray * 4 + 3] !== 1234 || !Number.isInteger(q) || q < 0 || q > 1025
      || !Number.isFinite(results[ray * 4]) || !Number.isInteger(terminal) || terminal < 0 || terminal > 5
      || !Number.isInteger(accepted) || accepted < 0 || !Number.isInteger(retries) || retries < 0
      || values[footer + 3] !== q || accepted + retries !== Math.max(0, q - 1)) throw Error('Trace footer/query coherence');
    if ((terminal === 0 && q !== 0) || (terminal === 1 && q !== 1) || (terminal >= 2 && q < 2)
      || (terminal === 5 && q !== 1025) || (terminal >= 4 && results[ray * 4] !== -1)
      || (terminal >= 1 && terminal <= 3 && results[ray * 4] < 0)) throw Error('Trace terminal coherence');
    queriesTotal += q;
    if (!q) continue;
    if (![...values.subarray(base, base + 8)].every(Number.isFinite) || values[base + 3] !== 1024
      || values[base] < Math.fround(.01) || values[base + 1] < values[base]
      || values[base + 2] < 0 || values[base + 5] <= 0 || values[base + 6] <= 0
      || ![0, 1].includes(values[base + 7]) || !Number.isInteger(values[base + 8])
      || values[base + 8] < 0 || values[base + 8] > 4) throw Error('Trace initial header');
    let tWord = traceWords[base], fieldWord = traceWords[base + 4];
    let boundWords = traceWords.slice(base + 5, base + 8), branch = values[base + 8], rejectedTotal = 0;
    for (let step = 0; step < q - 1; step++) {
      const at = base + (4 + step * 4) * 4;
      const v = values.subarray(at, at + 16), tag = v[11];
      const rejected = (traceWords[at + 11] >>> 31) !== 0, kind = Math.abs(tag);
      if (![...v].every(Number.isFinite) || v[0] !== step || v[2] < v[1]
        || v[5] < Math.fround(.05) || v[6] <= 0 || ![1, 1.5].includes(v[7])
        || v[8] <= 0 || v[9] <= 0 || ![0, 1].includes(v[10])
        || v[13] <= 0 || v[14] <= 0 || ![0, 1].includes(v[15])
        || !Number.isInteger(kind) || kind > 4 || traceWords[at + 1] !== tWord || traceWords[at + 3] !== fieldWord
        || boundWords.some((word, i) => word !== traceWords[at + 8 + i])
        || branch !== null && kind !== branch || traceWords[at + 4] !== traceWords[at + 12]) throw Error('Trace step/state coherence');
      branchCounts[kind]++;
      if (kind === 3) selected.push({ ray, eligibleIndex: trace.indices[ray], step, tWord, rejected });
      if (rejected) { rejectedTotal++; branch = kind; }
      else {
        tWord = traceWords[at + 2]; fieldWord = traceWords[at + 4];
        boundWords = traceWords.slice(at + 13, at + 16); branch = null;
      }
    }
    if (rejectedTotal !== retries) throw Error('Trace rejection count');
  }
  if (!selected.length) throw Error('No original point-blend steps');
  return { capture: ownedCapture, extracted, trace, selected, workloadSHA256, queriesTotal, branchCounts };
}

const ENTRY = `
fn blendERPEnclosureFinite(v:f32)->bool{return (bitcast<u32>(v)&0x7f800000u)!=0x7f800000u;}
@compute @workgroup_size(32)
fn blendERPEnclosureMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&capturedReliefRays)||id.x>=arrayLength(&capturedReliefResults)){return;}
 let ray=capturedReliefRays[id.x];
 var admitted=0.0; var maxExcess=0.0; var violations=0.0;
 let rdLen=length(ray.direction.xyz);
 if(blendERPEnclosureFinite(rdLen)&&rdLen>1e-12){
  let bodyRayOrigin=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+ray.origin.xyz-uCamPos();
  let tangentSpeed=min(rdLen,length(cross(bodyRayOrigin,ray.direction.xyz))/(uGravityBodyRadius()+globalRelief[4]));
  let pos=ray.origin.xyz+ray.direction.xyz*ray.origin.w;
  let trace=globalReliefTraceSample(pos,ray.direction.xyz,tangentSpeed);
  if(blendERPEnclosureFinite(trace.x)&&blendERPEnclosureFinite(trace.y)&&blendERPEnclosureFinite(trace.z)
   &&blendERPEnclosureFinite(trace.w)&&trace.w>0.5&&trace.y>0.0&&trace.z>0.0){
   let total=trace.z/rdLen;
   if(blendERPEnclosureFinite(total)&&total>0.0){
    admitted=1.0;
    let samples=u32(clamp(ray.direction.w,2.0,17.0));
    let rate=select(trace.y,0.0,(id.x&1u)==1u);
    for(var i=1u;i<=samples;i++){
     let dt=total*(f32(i)/f32(samples));
     let nextPosition=ray.origin.xyz+ray.direction.xyz*(ray.origin.w+dt);
     let nextField=globalReliefField(nextPosition);
     if(!blendERPEnclosureFinite(nextField)) {maxExcess=1e30;violations+=1.0;}
     else {
      let excess=max(abs(nextField-trace.x)-rate*rdLen*dt,0.0);
      if(!blendERPEnclosureFinite(excess)){maxExcess=1e30;violations+=1.0;}
      else {maxExcess=max(maxExcess,excess);if(excess>0.001){violations+=1.0;}}
     }
    }
   }
  }
 }
 capturedReliefResults[id.x]=vec4f(admitted,maxExcess,violations,1234.0);
}
`;

/** Sampled enclosure diagnostic only: pair 2*i is normal, 2*i+1 zero-rate
 * negative control. Inputs and trace state are validated/copied before await.
 * Seventeen finite samples do NOT prove a continuous or portable f32 bound.
 */
export async function buildBlendERPEnclosureFixture(capture, traceDump) {
  const snapshot = snapshotInputs(capture, traceDump);
  const encoded = await encodeTransportWorkload(snapshot.capture);
  if (createHash('sha256').update(encoded).digest('hex') !== snapshot.workloadSHA256) throw Error('Trace/capture workload SHA-256 mismatch');
  const replay = await buildActualReliefReplay(snapshot.capture, { sourceTransform: applyBlendERPDirectionalSource });
  const cases = new Float32Array(snapshot.selected.length * 2 * 8), bits = new Uint32Array(cases.buffer);
  const rayBits = new Uint32Array(snapshot.extracted.rays.buffer), pixelIds = new Uint32Array(snapshot.selected.length * 4), labels = [];
  for (let i = 0; i < snapshot.selected.length; i++) {
    const row = snapshot.selected[i];
    for (let control = 0; control < 2; control++) {
      const index = i * 2 + control, from = row.eligibleIndex * 8;
      bits.set(rayBits.subarray(from, from + 8), index * 8);
      bits[index * 8 + 3] = row.tWord; cases[index * 8 + 7] = 17;
      pixelIds.set(snapshot.extracted.pixelIds.subarray(row.eligibleIndex * 2, row.eligibleIndex * 2 + 2), index * 2);
      labels.push(Object.freeze({ eligibleIndex: row.eligibleIndex, traceRay: row.ray, step: row.step,
        rejected: row.rejected, tBits: row.tWord, control: control === 1 }));
    }
  }
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const source = context.window.EngineWgslModuleSelector.selectStageModuleSource(replay.source + ENTRY, 'blendERPEnclosureMain');
  return { source, entryPoint: 'blendERPEnclosureMain', casesFloat32: cases, pixelIds, labels: Object.freeze(labels),
    uniforms: replay.uniforms, relief: replay.relief,
    counts: Object.freeze({ selectedRays: snapshot.trace.indices.length, sourceBlendSteps: snapshot.selected.length,
      cases: labels.length, normal: labels.length / 2, controls: labels.length / 2, sampleCount: 17,
      sourceQueries: snapshot.queriesTotal, branchSteps: Object.freeze(snapshot.branchCounts.slice()) }),
    scope: 'Actual original branch-3 committed states; sampled 17-point candidate enclosure with paired zero-rate controls. Require nonzero normal admission and coupled control sensitivity. NOT continuous/portable proof, geometry equivalence, timing or FPS.' };
}
