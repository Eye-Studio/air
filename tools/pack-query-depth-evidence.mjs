import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { zipSync, unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import {SEGMENT_BODY_IDS,stripLocalSegmentInserts,verifyLocalSegmentProbe} from './helpers/direct-local-segment-proof.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MODES = [0, .5, 1.5, 2, 2.5, 3, -1];
const BANKS = ['baseline', 'candidate'];
const ORIGINAL_SHA = '2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810';
const DEMAND_SHA = '79950fc97de950620fe032759991e912f29291d4148ac2003532de95a35edc81';
const INHERITED_LOCAL_SHA = 'a7a1f6e5e1d5c004886ec0627d20aa31bf06597e7eca5032290aeb2482b5b24b';
const PHASE_SHA = 'c8417d46eabf7d95745fecb7dc45c3af0eb565a37372fddb41ceac473566fff4';
const CANONICAL = ['directPrepare', 'directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose'];
const LOCAL_RESET = '  for (var i = 0u; i < 5u; i++) { directLocalStoreSample(recordIndex, i, DirectShadowSample()); }';
const SCHEDULE = ['directPrepare', 'directSkyViewBody', 'directSkySunPrepare', 'directSkySunBody',
  'directSkyResolve', 'directShadowPrepare', 'directShadowBody', 'directShadowCharacter',
  'directShadowBody', 'directShadowReduce', 'directLighting', 'directSunShadowPrepare',
  'directSunShadowBody', 'directSunShadowCharacter', 'directSolarVisibility',
  'directSolarAirPrepare', 'directSolarAirBody', 'directSolarLighting', 'directCompose'];
const median = values => { const sorted = [...values].sort((a, b) => a - b); return (sorted[1] + sorted[2]) / 2; };
const launched = dispatches => dispatches.reduce((sum, [x, y, z]) => sum + x * y * z * 64, 0);

async function priorDemandEvidence() {
  const bytes = await readFile(new URL('../docs/evidence/direct-query-demand-20261110/qualification.zip', import.meta.url));
  assert.equal(sha(bytes), DEMAND_SHA);
  const blobs = unzipSync(bytes), index = JSON.parse(Buffer.from(blobs['index.json']));
  return key => {
    const pin = index.entries[key]; assert.ok(pin, key);
    const data = Buffer.from(blobs['blobs/' + pin.sha256]);
    assert.equal(data.length, pin.bytes); assert.equal(sha(data), pin.sha256);
    return data;
  };
}

async function inheritedLocalEvidence() {
  const bytes = await readFile(new URL('../docs/evidence/direct-query-initialization-20261110/qualification.zip', import.meta.url));
  assert.equal(sha(bytes), INHERITED_LOCAL_SHA);
  const blobs = unzipSync(bytes), index = JSON.parse(Buffer.from(blobs['index.json']));
  return key => {
    const pin = index.entries[key]; assert.ok(pin, key);
    const data = Buffer.from(blobs['blobs/' + pin.sha256]);
    assert.equal(data.length, pin.bytes); assert.equal(sha(data), pin.sha256);
    return data;
  };
}
async function phaseEvidence() {
  const bytes = await readFile(new URL('../docs/evidence/direct-query-phases-20261110/qualification.zip',import.meta.url));
  assert.equal(sha(bytes),PHASE_SHA);
  const blobs = unzipSync(bytes),index = JSON.parse(Buffer.from(blobs['index.json']));
  return key => {
    const pin = index.entries[key]; assert.ok(pin,key);
    const data = Buffer.from(blobs['blobs/'+pin.sha256]);
    assert.equal(data.length,pin.bytes); assert.equal(sha(data),pin.sha256); return data;
  };
}

function verifyLocalConsumers(files) {
  const compact = source => source.replace(/\s+/g, '');
  const fn = (source, name) => {
    const start = source.indexOf('fn ' + name + '('); assert.ok(start >= 0, name);
    const open = source.indexOf('{', start); let depth = 1, end = open + 1;
    for (; depth && end < source.length; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}') depth--;
    }
    assert.equal(depth, 0, name + ': complete function required');
    return compact(source.slice(start, end));
  };
  const body = fn(files.directShadowBody, 'directMain'), character = fn(files.directShadowCharacter, 'directMain');
  const start = body.indexOf('if(directStageRecords[recordIndex].skyActive==2u){');
  const end = body.indexOf('}elseif(directStageRecords[recordIndex].skyActive==3u)', start);
  assert.ok(start >= 0 && end > start, 'Local body branch required');
  const local = body.slice(start, end);
  assert.match(local, /skyPhase!=directStageRecords\[recordIndex\]\.skyViewReady\+1u/);
  assert.match(local, /lane>=directStageRecords\[recordIndex\]\.skyExpected\|\|lane>=5u/);
  assert.match(local, /skyQueries\[lane\]\.state!=2u\)\{return;\}/);
  const guard = local.indexOf('{return;}'); assert.ok(guard >= 0);
  assert.doesNotMatch(local.slice(0, guard), /skyQueries\[lane\]\.(?:origin|position|root)|directLocalLoad\(/);
  assert.ok(body.indexOf('intersectGravityBody(origin,direction)') > end);
  const count = 'if(lane>=directStageRecords[recordIndex].skyExpected||lane>=select(5u,10u,sunQuery)){return;}';
  const pending = 'if(sample.state!=3u){return;}';
  const countAt = character.indexOf(count), pendingAt = character.indexOf(pending);
  assert.ok(countAt >= 0 && pendingAt > countAt);
  assert.doesNotMatch(character.slice(0, countAt + count.length), /directLocalLoad\(|letquery=/);
  assert.doesNotMatch(character.slice(0, pendingAt + pending.length), /characterShadowBlocked\(|sample\.(?:origin|direction|distance)/);
  const store = fn(files.directShadowPrepare, 'directShadowStore');
  assert.match(store, /if\(kind>=2u&&distance<=0.04\)\{directStageRecords\[index\]\.skyQueries\[lane\]\.state=4u;return;\}/);
  assert.match(store, /directLocalStoreSample\(index,lane,DirectShadowSample\(origin,state,direction,distance\)\)/);
  assert.match(fn(files.directShadowPrepare, 'directMain'), /skyExpected=0u;/);
  const reducer = fn(files.directShadowReduce, 'directMain');
  assert.match(reducer, /if\(count>0u\)/);
  assert.match(reducer, /skyQueries\[i\]\.state/);
  assert.doesNotMatch(reducer, /directLocalLoad\(|\.(?:origin|position|distance|root)\b/);
}

function prunedSchedule(schedule) {
  let emitter = -1, body = 0;
  return schedule.filter(id => {
    if (id === 'directShadowPrepare') { emitter++; body = 0; }
    return id !== 'directShadowBody' || (++body === (emitter === 0 ? 2 : 1));
  });
}

function verifyInitializationManifest(candidate, previous, storage = false, phase = false, segment = false) {
  if (segment) {
    const {localReliefSegment,...rest} = candidate;
    assert.deepEqual(localReliefSegment,{version:1,naturalSteps:true}); candidate = rest;
  }
  if (phase) {
    const {queryPhasePruning, ...rest} = candidate;
    assert.deepEqual(queryPhasePruning, {version:1, headlampFirstBody:false, lineSecondBody:false});
    const schedule = prunedSchedule(previous.executionStageIds);
    assert.deepEqual(rest.executionStageIds, schedule);
    assert.deepEqual(rest.stageOrder, schedule.map(id => id.slice(6).replace(/^./, c => c.toLowerCase())));
    candidate = {...rest, executionStageIds:previous.executionStageIds, stageOrder:previous.stageOrder};
  }
  const {localQueryInitialization, ...remaining} = candidate;
  assert.deepEqual(localQueryInitialization, {version:1, resetSamples:false});
  if (storage) {
    const {queryStorageInitialization, ...rest} = remaining;
    assert.deepEqual(queryStorageInitialization, {version:1, primaryQueries:false, sunQueries:false});
    assert.deepEqual(rest, previous, 'Storage initialization changed another manifest field');
  } else assert.deepEqual(remaining, previous, 'Initialization changed another manifest field');
}

function verifyInitializationShader(id, actual, previous, storage = false) {
  const source = previous.toString();
  if (id === 'directShadowPrepare') {
    assert.equal(LOCAL_RESET.length, 97);
    assert.equal(source.split(LOCAL_RESET).length, 2);
    assert.equal(actual.toString(), source.replace(LOCAL_RESET, ''), 'Only the exact local reset may change');
  } else if (storage && id === 'directPrepare') {
    const initial = `  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0,
    -1.0, select(2u, 1u, viewPending), 0u, skyRequested, 0u, 0u, array<DirectSkyQuery, 13>());`;
    const metadata = `  directStageRecords[recordIndex].color = color;
  directStageRecords[recordIndex].solarVisibility = 1.0;
  directStageRecords[recordIndex].skyViewRoot = -1.0;
  directStageRecords[recordIndex].skyViewReady = select(2u, 1u, viewPending);
  directStageRecords[recordIndex].skyPhase = 0u;
  directStageRecords[recordIndex].skyActive = skyRequested;
  directStageRecords[recordIndex].skyError = 0u;
  directStageRecords[recordIndex].skyExpected = 0u;`;
    assert.equal(source.split(initial).length, 2);
    assert.equal(actual.toString(), source.replace(initial, metadata), 'Only the exact primary metadata initialization may change');
  } else if (storage && id === 'directSunShadowPrepare') {
    const reset = '  for (var lane = 0u; lane < 10u; lane++) { directStageRecords[recordIndex].skyQueries[lane] = DirectSkyQuery(); }';
    assert.equal(source.split(reset).length, 2);
    assert.equal(actual.toString(), source.replace(reset, ''), 'Only the exact Sun query reset may change');
  } else assert.deepEqual(actual, previous, 'Initialization changed shader: ' + id);
}

function demandMask(policy, manifest, demand) {
  const rules = policy.getQueryDemandRules(manifest);
  assert.ok(rules); assert.equal(rules.version, 1);
  assert.equal(rules.headlampUniformIndex, 35); assert.equal(rules.lineCountUniformIndex, 90);
  assert.equal(rules.headlampDisabledAtOrBelow, Math.fround(.001)); assert.equal(rules.maxLineCount, 8);
  assert.deepEqual(Array.from(rules.optionalStageIds), ['directShadowBody', 'directShadowCharacter']);
  const finiteF32 = value => typeof value === 'number' && Number.isFinite(value)
    && Number.isFinite(Math.fround(value)) ? Math.fround(value) : null;
  const head = finiteF32(demand.headlampIntensity), lines = finiteF32(demand.lineCount);
  const knownLines = lines !== null && Number.isInteger(lines) && lines >= 0 && lines <= 8;
  let emitter = -1;
  const sources = [], expected = manifest.executionStageIds.map(id => {
    if (id === 'directShadowPrepare') emitter++;
    const optional = id === 'directShadowBody' || id === 'directShadowCharacter';
    sources.push(optional ? emitter : null);
    return !optional || (emitter === 0 ? !(head !== null && head <= Math.fround(.001))
      : !knownLines || emitter <= lines);
  });
  assert.deepEqual(Array.from(rules.sourceByOccurrence), sources);
  const resolved = policy.resolveQueryDispatchMask(rules, demand);
  const actual = resolved == null ? expected.map(() => true) : Array.from(resolved);
  assert.deepEqual(actual, expected, 'Demand policy disagrees with independent F32 source bounds');
  return actual;
}

async function verifyLineEvidence(read, policy = null, initialization = null, phase = false) {
  const demand = policy !== null;
  const json = async name => JSON.parse(await read('line/' + name));
  const owner = await json('owner.json'), report = await json('probe/report.json');
  const cases = await json('probe/cases.json');
  // Reuse A's immutable INPUT/reference packets, not its old GPU execution.
  const phaseReference = phase ? await inheritedLocalEvidence() : null;
  if (phaseReference) {
    assert.deepEqual(cases, JSON.parse(phaseReference('line/probe/cases.json')));
    for (const name of ['reference.wgsl','spheres.bin','boxes.bin','lights.bin','hit0.bin','hit1.bin','hit2.bin','hit3.bin'])
      assert.deepEqual(await read('line/probe/' + name), phaseReference('line/probe/' + name));
  }
  assert.equal(owner.code, 0); assert.equal(owner.passed, true); assert.equal(owner.deadlineExpired, false);
  assert.deepEqual(report.errors, []); assert.equal(report.packed, true);
  assert.equal(report.stride, 464); assert.equal(report.lineLighting, true);
  assert.equal(cases.length, initialization ? 32 : demand ? 29 : 25);
  assert.equal(report.records.length, initialization ? 32 : demand ? 29 : 25);
  const expectedNames = ['mode-0', 'mode-1', 'mode-1.5', 'mode-2', 'mode-2.5', 'mode-3',
    'mode-0.5', 'mode-1.5001', 'mode-2.5001', 'off', 'head-only', 'line-only', 'no-lights',
    'max-eight-lines', 'max-eight-analytic', 'max-eight-off', 'body-blocker', 'body-disabled',
    'triangle-bvh', 'missing-second-body', 'missing-producer', 'missing-character',
    'missing-first-body', 'invalid-state', 'invalid-count'];
  if (demand) expectedNames.splice(9, 0, 'head-threshold', 'head-above-threshold',
    'head-rounded-threshold', 'fractional-lines');
  if (initialization) expectedNames.splice(expectedNames.indexOf('off'), 0,
    'near-line-below', 'near-line-boundary', 'near-line-above');
  assert.deepEqual(cases.map(c => c.name), expectedNames);
  assert.deepEqual(report.records.map(r => r.name), expectedNames);
  const negatives = { 'missing-second-body': 'omitBody', 'missing-producer': 'omitPrepare',
    'missing-character': 'omitCharacter', 'missing-first-body': 'omitFirstBody',
    'invalid-state': 'invalidState', 'invalid-count': 'invalidCount' };
  const references = new Map(), summaries = [];
  const manifest = demand ? await json('probe/manifest.json') : null;
  if (demand) {
    assert.equal(manifest.shadowQueries.emitters, 9);
    assert.equal(manifest.executionStageIds.length, phase ? 50 : 59);
    assert.equal(manifest.bytesPerPixel, 464);
  }
  if (initialization) {
    verifyInitializationManifest(manifest, JSON.parse(initialization('line/probe/manifest.json')), phase, phase);
    const files = {};
    for (const stage of manifest.stageCatalog.filter(s => s.id.startsWith('directShadow') || s.id === 'directLighting')) {
      const actual = Buffer.from(await read('line/probe/' + stage.id + '.wgsl'));
      verifyInitializationShader(stage.id, actual, initialization('line/probe/' + stage.id + '.wgsl'));
      files[stage.id] = actual.toString();
    }
    verifyLocalConsumers(files);
  }
  let exactCases = 0, negativeCases = 0;
  for (const [index, c] of cases.entries()) {
    if (phaseReference) for (const suffix of ['frame.bin','character.bin','lights.bin','reference.bin']) {
      const key = `line/probe/${c.name}-${suffix}`;
      assert.deepEqual(await read(key), phaseReference(key), 'Phase input/reference changed: ' + key);
    }
    for (const flag of ['omitBody', 'omitPrepare', 'omitCharacter', 'omitFirstBody', 'invalidState', 'invalidCount']) {
      assert.equal(Boolean(c[flag]), negatives[c.name] === flag, 'Unexpected negative-control flags');
    }
    assert.ok(!c.omitReduce, 'Unplanned reducer omission');
    if (c.name.startsWith('mode-')) {
      assert.equal(c.mode, Number(c.name.slice(5)));
      assert.equal(c.shadows, true); assert.equal(c.head, true); assert.equal(c.lines, 3);
    }
    const a = Buffer.from(await read(`line/probe/${c.name}-reference.bin`));
    const b = Buffer.from(await read(`line/probe/${c.name}-candidate.bin`));
    assert.equal(a.length, 91 * 16); assert.equal(b.length, 91 * 464);
    references.set(c.name, a);
    const bad = Boolean(c.omitBody || c.omitPrepare || c.omitCharacter
      || c.omitFirstBody && report.lineLighting || c.invalidCount || c.invalidState);
    let queryErrors = 0, maxError = 0, positiveChannels = 0;
    for (let i = 0; i < 91; i++) {
      if (b.readUInt32LE(i * 464 + 32) !== 0) queryErrors++;
      for (let k = 0; k < 3; k++) {
        const x = a.readFloatLE(i * 16 + k * 4), y = b.readFloatLE(i * 464 + k * 4);
        assert.ok(Number.isFinite(x) && Number.isFinite(y));
        if (x > 0) positiveChannels++;
        maxError = Math.max(maxError, Math.abs(x - y));
        if (!bad) assert.equal(a.readUInt32LE(i * 16 + k * 4), b.readUInt32LE(i * 464 + k * 4),
          c.name + ': exact RGB F32 words required');
      }
    }
    const record = report.records[index];
    if (initialization) {
      const near = {'near-line-below':.039, 'near-line-boundary':.04, 'near-line-above':.041};
      const isNear = Object.hasOwn(near, c.name);
      assert.equal(Object.hasOwn(c, 'nearLine'), isNear);
      const frame = Buffer.from(await read(`line/probe/${c.name}-frame.bin`));
      const camera = [4,5,6,7].map(i => frame.readFloatLE(i * 4));
      assert.deepEqual(camera, isNear ? [0,0,-8,0] : [0,3,-8,60]);
      const lights = Buffer.from(await read(`line/probe/${c.name}-lights.bin`));
      const expectedLights = Buffer.from(await read('line/probe/lights.bin'));
      if (isNear) {
        assert.deepEqual(c, {name:c.name, mode:3, shadows:true, head:false, lines:1, nearLine:near[c.name]});
        [-1,c.nearLine,0,.12,1,c.nearLine,0,4,1,.2,.1,0].forEach((value, i) => expectedLights.writeFloatLE(value, i * 4));
      }
      assert.deepEqual(lights, expectedLights, c.name + ': uploaded line geometry');
      let clearPoisonWitnesses = 0;
      if (isNear) for (let i = 0; i < 91; i++) {
        const lane = i * 464 + 48 + 2 * 32;
        if (b.readUInt32LE(lane + 28) === 4
            && [0,4,8,16,20,24].every(offset => b.readUInt32LE(lane + offset) === 0x7fc01234)
            && b.readUInt32LE(i * 464 + 48 + 7 * 32 + 12) === 0x7fc01234) clearPoisonWitnesses++;
      }
      assert.equal(record.clearPoisonWitnesses, clearPoisonWitnesses, c.name + ': raw poison witnesses');
      assert.equal(clearPoisonWitnesses > 0, c.name === 'near-line-boundary');
    }
    if (demand && !bad) {
      const frame = Buffer.from(await read(`line/probe/${c.name}-frame.bin`));
      const mode = frame.readFloatLE(14 * 4), head = frame.readFloatLE(35 * 4), lines = frame.readFloatLE(90 * 4);
      assert.equal(mode, Math.fround(c.mode));
      assert.equal(head, Math.fround(c.headIntensity ?? (c.head ? 4 : 0)));
      assert.equal(lines, Math.fround(c.lines ?? 0));
      const boundaries = {
        'head-threshold': [.001, 0, true, 2],
        'head-above-threshold': [.001001, 0, true, 2],
        'head-rounded-threshold': [.00100000001, 0, true, 2],
        'fractional-lines': [undefined, 3.49, false, 3],
      };
      if (Object.hasOwn(boundaries, c.name)) {
        assert.deepEqual([c.headIntensity, c.lines, c.head, c.mode], boundaries[c.name]);
      }
      const mask = demandMask(policy, manifest, { headlampIntensity: head, lineCount: lines });
      const depths = Array.from(policy.resolveQueryDispatchDepths(policy.getQueryDispatchRules(manifest), mode));
      const catalog = new Map(manifest.stageCatalog.map(stage => [stage.id, stage.workgroupsZ ?? 1]));
      let emitter = -1;
      const independent = manifest.executionStageIds.map(id => {
        if (id === 'directShadowPrepare') emitter++;
        if (id === 'directShadowBody' || id === 'directShadowCharacter') return emitter === 0
          ? mode < .5 ? 1 : mode < 2.5 ? 4 : 1
          : mode < .5 ? 1 : mode <= 1.5 ? 1 : mode <= 2.5 ? 3 : 5;
        if (id === 'directSunShadowBody' || id === 'directSunShadowCharacter') return mode < .5 ? 1 : mode < 2.5 ? 10 : 1;
        return catalog.get(id);
      });
      assert.deepEqual(depths, independent, 'Line dispatch depth policy mismatch');
      const expected = manifest.executionStageIds.flatMap((id, stageIndex) =>
        (id.startsWith('directShadow') || id === 'directLighting') && mask[stageIndex]
          ? [{ id, stageIndex, depth: depths[stageIndex] }] : []);
      assert.deepEqual(record.dispatches, expected, c.name + ': actual occurrence/depth/mask mismatch');
    }
    assert.equal(record.queryErrors, queryErrors); assert.equal(record.maxError, maxError);
    assert.equal(record.positiveChannels, positiveChannels); assert.ok(positiveChannels > 0);
    if (bad) { assert.ok(queryErrors > 0); negativeCases++; }
    else { assert.equal(queryErrors, 0); assert.equal(maxError, 0); exactCases++; }
    summaries.push({ ...c, queryErrors, maxError, positiveChannels, exact: !bad,
      ...(initialization ? {clearPoisonWitnesses:record.clearPoisonWitnesses} : {}) });
  }
  assert.equal(exactCases, initialization ? 26 : demand ? 23 : 19); assert.equal(negativeCases, 6);
  const witness = (higher, lower) => {
    let count = 0;
    for (let i = 0; i < 91; i++) for (let k = 0; k < 3; k++) {
      if (references.get(higher).readFloatLE(i * 16 + k * 4)
        - references.get(lower).readFloatLE(i * 16 + k * 4) > .001) count++;
    }
    return count;
  };
  const bodyWitnessChannels = witness('body-disabled', 'body-blocker');
  const additionalLightWitnessChannels = witness('max-eight-off', 'off');
  assert.equal(bodyWitnessChannels, 204); assert.equal(additionalLightWitnessChannels, 204);
  assert.equal(report.bodyWitnessChannels, bodyWitnessChannels);
  assert.equal(report.additionalLightWitnessChannels, additionalLightWitnessChannels);
  return { exactCases, negativeCases, bodyWitnessChannels, additionalLightWitnessChannels,
    cases: summaries, compiles: report.compiles,
    scope: 'Controlled line-emitter RGB F32/protocol proof, not full-frame line performance or game acceptance' };
}

// Parent-relative owner.json/probe/... plus required line/owner.json and line/probe/...
export async function verifyQueryDepthEvidence(read) {
  const owner = JSON.parse(await read('owner.json'));
  assert.equal(owner.code, 0); assert.equal(owner.passed, true); assert.equal(owner.deadlineExpired, false);
  const report = JSON.parse(await read('probe/report.json'));
  assert.ok(['directional-depth', 'directional-demand', 'directional-init-cost', 'directional-storage-cost', 'directional-phase-cost', 'directional-segment-cost'].includes(report.variant)); assert.equal(report.passed, true);
  const segment = report.variant === 'directional-segment-cost';
  const phase = report.variant === 'directional-phase-cost' || segment;
  const storage = report.variant === 'directional-storage-cost' || phase;
  const initialization = report.variant === 'directional-init-cost' || storage;
  const demand = report.variant === 'directional-demand' || initialization;
  const previousDemand = initialization ? await priorDemandEvidence() : null;
  assert.deepEqual(report.errors, []); assert.equal(report.width, 320); assert.equal(report.height, 192);
  assert.ok(report.pins && Object.keys(report.pins).length > 0);
  const pinned = new Map();
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.ok(name && !name.includes('..') && !/[\\/]/.test(name), 'Flat probe pin required');
    const bytes = Buffer.from(await read('probe/' + name));
    assert.equal(bytes.length, pin.bytes, name); assert.equal(sha(bytes), pin.sha256, name);
    pinned.set(name, bytes);
  }
  const get = name => { assert.ok(pinned.has(name), 'Missing pin: ' + name); return pinned.get(name); };
  const json = name => JSON.parse(get(name));
  const originalBytes = await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip', import.meta.url));
  assert.equal(sha(originalBytes), ORIGINAL_SHA);
  const original = unzipSync(originalBytes);
  for (const binding of [0, 1, 2, 3]) {
    assert.deepEqual(get(`primary-${binding}.bin`), Buffer.from(original[`primary-${binding}.bin`]));
  }

  // Replay the captured policy, not a potentially newer working-tree implementation.
  const context = vm.createContext({ window: {} });
  for (const file of ['ray-direct-shadow-query-builder.js', 'ray-direct-sky-query-builder.js', 'ray-direct-query-composer.js']) {
    vm.runInContext(get('source-shaders__webgpu__' + file).toString(), context, { timeout: 1000 });
  }
  const policy = context.window.EngineDirectQueryComposer;
  const baseline = json('baseline-manifest.json'), candidate = json('candidate-manifest.json');
  if (initialization) {
    assert.deepEqual(baseline, JSON.parse(Buffer.from(original['baseline-manifest.json'])));
    verifyInitializationManifest(candidate, JSON.parse(previousDemand('probe/candidate-manifest.json')), storage, phase, segment);
    assert.equal(baseline.bytesPerPixel, 16);
    assert.equal(baseline.stages.length, 5);
    for (const id of CANONICAL)
      assert.deepEqual(get('baseline-' + id + '.wgsl'), Buffer.from(original['baseline-' + id + '.wgsl']),
        'Canonical baseline changed: ' + id);
  } else assert.deepEqual(candidate, baseline, 'Policy-only banks must have identical manifests');
  const schedule = phase ? prunedSchedule(SCHEDULE) : SCHEDULE;
  assert.deepEqual(candidate.executionStageIds, schedule);
  assert.deepEqual(candidate.stageOrder, schedule.map(id => id.slice(6).replace(/^./, c => c.toLowerCase())));
  assert.equal(candidate.stageCatalog.length, 18);
  assert.equal(candidate.shadowQueries.emitters, 1);
  assert.equal(candidate.bytesPerPixel, 464);
  assert.deepEqual(candidate.workgroupSize, [8, 8, 1]);
  const rules = policy.getQueryDispatchRules(candidate);
  assert.ok(rules); assert.equal(rules.uniformIndex, 14); assert.equal(rules.rounding, 'f32');
  const catalog = new Map(candidate.stageCatalog.map(stage => [stage.id, stage]));
  assert.equal(catalog.size, 18);
  assert.deepEqual(candidate.stages, candidate.stageCatalog.map(stage => stage.file));
  const shaderHashes = {};
  const candidateSources = {};
  for (const stage of candidate.stageCatalog) {
    const bytes = initialization ? previousDemand('probe/candidate-' + stage.id + '.wgsl')
      : get('baseline-' + stage.id + '.wgsl');
    assert.ok(bytes.length > 0);
    const actual = get('candidate-' + stage.id + '.wgsl');
    if (initialization) verifyInitializationShader(stage.id,
      segment && SEGMENT_BODY_IDS.includes(stage.id) ? Buffer.from(stripLocalSegmentInserts(actual.toString())) : actual, bytes, storage);
    else assert.deepEqual(actual, bytes, 'Shader changed: ' + stage.id);
    candidateSources[stage.id] = actual.toString();
    shaderHashes[stage.id] = sha(actual);
  }
  if (initialization) verifyLocalConsumers(candidateSources);
  const staticDepths = schedule.map(id => catalog.get(id).workgroupsZ ?? 1);
  for (const depth of staticDepths) assert.ok(Number.isSafeInteger(depth) && depth >= 1);
  const depthsByMode = new Map();
  const masksByMode = new Map();
  for (const mode of MODES) {
    const frame = get(`mode-${mode}-frame.bin`);
    const expectedFrame = Buffer.from(original['mode-0-frame.bin']);
    assert.equal(frame.length, expectedFrame.length);
    expectedFrame.writeFloatLE(Math.max(mode, 0), 14 * 4);
    expectedFrame.writeFloatLE(mode === -1 ? 0 : 4, 35 * 4);
    assert.deepEqual(frame, expectedFrame, 'Uploaded frame changed beyond mode/headlamp');
    if ([0, 2, 3, -1].includes(mode)) assert.deepEqual(frame, Buffer.from(original[`mode-${mode}-frame.bin`]));
    const uploadedMode = frame.readFloatLE(14 * 4);
    const effective = Array.from(policy.resolveQueryDispatchDepths(rules, uploadedMode));
    assert.equal(effective.length, schedule.length);
    // Independent shader thresholds: hard / soft / analytic headlamp and Sun.
    const head = uploadedMode < .5 ? 1 : uploadedMode < 2.5 ? 4 : 1;
    const sun = uploadedMode < .5 ? 1 : uploadedMode < 2.5 ? 10 : 1;
    const independent = schedule.map((id, index) => {
      if (['directShadowBody', 'directShadowCharacter'].includes(id)) return head;
      if (['directSunShadowBody', 'directSunShadowCharacter'].includes(id)) return sun;
      return staticDepths[index];
    });
    assert.deepEqual(effective, independent, 'Policy thresholds disagree with independent headlamp/Sun bounds');
    effective.forEach((depth, index) => assert.ok(Number.isSafeInteger(depth) && depth >= 1 && depth <= staticDepths[index]));
    depthsByMode.set(mode, effective);
    if (demand) {
      const mask = demandMask(policy, candidate, {
        headlampIntensity: frame.readFloatLE(35 * 4), lineCount: frame.readFloatLE(90 * 4),
      });
      assert.deepEqual(mask, schedule.map(id => mode !== -1 || !['directShadowBody', 'directShadowCharacter'].includes(id)));
      masksByMode.set(mode, mask);
    }
  }

  assert.equal(report.records.length, 56);
  const seen = new Set(), outputs = new Map(), samples = new Map();
  for (const record of report.records) {
    assert.ok(MODES.includes(record.mode)); assert.ok(BANKS.includes(record.name));
    assert.ok(Number.isInteger(record.sample) && record.sample >= 0 && record.sample < 4);
    assert.equal(record.exact, true);
    for (const key of ['gpuMs', 'encodeMs', 'submitMs']) assert.ok(Number.isFinite(record[key]) && record[key] >= 0);
    assert.ok(record.gpuMs > 0);
    const key = `${record.mode}:${record.name}:${record.sample}`;
    assert.ok(!seen.has(key), 'Duplicate record: ' + key); seen.add(key);
    const stem = `mode-${record.mode}-${record.name}-${record.sample}`;
    const ticks = get(stem + '-timestamps.bin'); assert.equal(ticks.length, 16);
    const begin = ticks.readBigUInt64LE(0), end = ticks.readBigUInt64LE(8);
    assert.ok(end > begin); assert.equal(Number(end - begin) / 1e6, record.gpuMs);
    const bytes = get(stem + '.bin'); assert.equal(bytes.length, 320 * 192 * 8);
    let positive = 0;
    for (let i = 0; i < 320 * 192; i++) for (let channel = 0; channel < 4; channel++) {
      const value = decodeHalf(bytes.readUInt16LE(i * 8 + channel * 2));
      assert.ok(Number.isFinite(value) && value >= 0);
      if (channel === 3) assert.equal(value, 1); else if (value > 1e-5) positive++;
    }
    assert.ok(positive > 100); assert.equal(positive, record.positive);
    if (outputs.has(record.mode)) assert.deepEqual(bytes, outputs.get(record.mode), 'Full per-mode output mismatch');
    else outputs.set(record.mode, bytes);
    if ([0, 2, 3, -1].includes(record.mode)) {
      assert.deepEqual(bytes, Buffer.from(original[`mode-${record.mode}-baseline-0.bin`]));
    }
    const depths = initialization && record.name === 'baseline' ? CANONICAL.map(() => 1)
      : !demand && record.name === 'baseline' ? staticDepths : depthsByMode.get(record.mode);
    const mask = demand && record.name === 'candidate' ? masksByMode.get(record.mode) : null;
    const expected = [32, 8].flatMap(x => depths.flatMap((depth, index) => mask?.[index] === false ? [] : [[x, 24, depth]]));
    assert.equal(record.dispatches.length, initialization && record.name === 'baseline' ? 10
      : demand && record.name === 'candidate' && record.mode === -1 ? 32 : schedule.length * 2);
    assert.deepEqual(record.dispatches, expected, 'Actual dispatch schedule/depth mismatch: ' + key);
    const sampleKey = `${record.mode}:${record.name}`;
    if (!samples.has(sampleKey)) samples.set(sampleKey, []);
    samples.get(sampleKey).push(record);
  }
  const modes = MODES.map(mode => {
    const roles = Object.fromEntries(BANKS.map(bank => {
      const records = samples.get(`${mode}:${bank}`); assert.equal(records?.length, 4);
      return [bank, { launchedInvocations: launched(records[0].dispatches),
        gpuMedianMs: median(records.map(r => r.gpuMs)), gpuMinMs: Math.min(...records.map(r => r.gpuMs)),
        gpuMaxMs: Math.max(...records.map(r => r.gpuMs)) }];
    }));
    const savedInvocations = roles.baseline.launchedInvocations - roles.candidate.launchedInvocations;
    if (!initialization) assert.ok(savedInvocations >= 0);
    return { mode, uploadedMode: Math.max(mode, 0), ...roles, savedInvocations,
      reductionFraction: savedInvocations / roles.baseline.launchedInvocations };
  });
  let headlampWitnessChannels = 0;
  for (let i = 0; i < 320 * 192; i++) for (let c = 0; c < 3; c++) {
    if (outputs.get(0).readUInt16LE(i * 8 + c * 2) !== outputs.get(-1).readUInt16LE(i * 8 + c * 2)) headlampWitnessChannels++;
  }
  assert.ok(headlampWitnessChannels > 100);
  assert.equal(json('local-light-witness.json').headlampWitnessChannels, headlampWitnessChannels);
  const witnesses = json('witnesses.json');
  assert.equal(witnesses.passed, true);
  assert.ok(witnesses.skyPixels > 0 && witnesses.floorPixels > 100 && witnesses.matchedHousePixels > 0);

  assert.deepEqual(report.stageProfiles.map(p => p.name), BANKS);
  const stageProfiles = report.stageProfiles.map(profile => {
    const profileSchedule = initialization && profile.name === 'baseline' ? CANONICAL : schedule;
    assert.equal(profile.stages.length, profileSchedule.length * 2);
    const ticks = get(profile.name + '-stage-profile.bin'); assert.equal(ticks.length, profileSchedule.length * 2 * 16);
    let totalMs = 0, previousEnd = 0n;
    for (const [index, stage] of profile.stages.entries()) {
      assert.equal(stage.id, profileSchedule[index % profileSchedule.length]); assert.equal(stage.tile, Math.floor(index / profileSchedule.length));
      const begin = ticks.readBigUInt64LE(index * 16), end = ticks.readBigUInt64LE(index * 16 + 8);
      assert.ok(begin >= previousEnd && end >= begin, 'Nonmonotonic stage timestamps');
      const ms = Number(end - begin) / 1e6; assert.ok(Number.isFinite(ms) && ms >= 0);
      assert.equal(stage.ms, ms); totalMs += ms; previousEnd = end;
    }
    assert.ok(Number.isFinite(totalMs) && totalMs > 0);
    return { ...profile, totalMs };
  });
  let lineRead = read;
  let segmentProbe = null;
  if (segment) {
    const inherited = await phaseEvidence();
    segmentProbe = verifyLocalSegmentProbe(get,inherited('probe/candidate-directShadowBody.wgsl').toString(),candidateSources.directShadowBody);
    for (const id of ['directShadowPrepare','directShadowCharacter','directShadowReduce','directLighting'])
      assert.equal(candidateSources[id],inherited('probe/candidate-'+id+'.wgsl').toString());
    lineRead = key => inherited(key);
  }
  if (storage && !phase) {
    const inherited = await inheritedLocalEvidence();
    const localStages = candidate.stageCatalog.filter(stage => stage.id.startsWith('directShadow') || stage.id === 'directLighting');
    assert.equal(localStages.length, 5);
    for (const stage of localStages)
      assert.equal(candidateSources[stage.id], inherited('probe/candidate-' + stage.id + '.wgsl').toString(),
        'Captured local kernel differs from inherited A evidence: ' + stage.id);
    lineRead = key => inherited(key);
  }
  const line = await verifyLineEvidence(lineRead, demand ? policy : null, previousDemand, phase);
  return { variant: report.variant, records: 56, canonicalSha256: ORIGINAL_SHA, shaderHashes, line,
    ...(segment ? {segmentProbe,inheritedLocalEvidenceSha256:PHASE_SHA,
      localEvidenceScope:'Inherited phase line32 protocol baseline; changed relief body separately executed in full headlamp graph and real-relief segment matrix, not new line-frame GPU proof'} : {}),
    ...(storage && !phase ? {inheritedLocalEvidenceSha256:INHERITED_LOCAL_SHA,
      localEvidenceScope:'Inherited A-pass line32 GPU evidence; five captured full-frame local kernels byte-exact, not a new line GPU execution'} : {}),
    ...(initialization ? {previousDemandSha256:DEMAND_SHA, baselineSchedule:CANONICAL} : {}),
    schedule, dispatchesPerRecord: demand ? { baseline: initialization ? 10 : schedule.length * 2, candidate: { default: schedule.length * 2, noSource: 32 } } : schedule.length * 2,
    modes, witnesses, headlampWitnessChannels,
    compiles: report.compiles, stageProfiles, promotionAccepted: false,
    limits: 'Launched invocations, not active rays, instruction counts, FPS eligibility or speedup. Controlled complete Direct plus line microcases; no full-frame line performance, game, startup, native-window or MetalFX acceptance.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, destination, lineRoot] = process.argv.slice(2);
  assert.ok(input && destination && lineRoot, 'Input, destination and lineRoot required');
  const root = resolve(input), lineDirectory = resolve(lineRoot);
  const read = key => key.startsWith('line/')
    ? readFile(join(lineDirectory, key.slice(5))) : readFile(join(root, key));
  const summary = await verifyQueryDepthEvidence(read), entries = {}, blobs = {};
  for (const [scope, directory] of [['', root], ['line/', lineDirectory]])
    for (const prefix of ['', 'probe/']) for (const name of await readdir(join(directory, prefix))) {
    if (!prefix && !['owner.json', 'stdout.log', 'stderr.log', 'gpu-before.json', 'gpu-after.json'].includes(name)) continue;
    const key = scope + prefix + name, bytes = await read(key), hash = sha(bytes);
    entries[key] = { sha256: hash, bytes: bytes.length }; blobs['blobs/' + hash] = new Uint8Array(bytes);
  }
  blobs['index.json'] = new TextEncoder().encode(JSON.stringify({ version: 1, entries, summary }, null, 2));
  const archive = zipSync(blobs, { level: 6 }); await mkdir(resolve(destination), { recursive: true });
  await writeFile(join(resolve(destination), 'qualification.zip'), archive, { flag: 'wx' });
  console.log(JSON.stringify({ bytes: archive.length, sha256: sha(archive), summary }, null, 2));
}
