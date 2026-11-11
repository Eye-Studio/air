import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { loadAuthenticatedCapture } from './helpers/authenticated-capture.mjs';
import { createReliefPrimaryTailModules, RELIEF_PRIMARY_TAIL_ABI } from '../shaders/webgpu/relief-primary-tail.mjs';

const h = await loadRayTransport('glass');
const selector = h.window.EngineWgslModuleSelector;
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), {
  window: h.window, GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 },
});
const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
const groups = [{ entries: contracts.sceneLayout }, { entries: contracts.layouts.primary }, { entries: [] }];
const capture = loadAuthenticatedCapture('docs/evidence/rocket-primary-parent-paired-20261111');
const records = capture.json('paired', 'probe/primary-paired-module-records.json').filter(r => r.trace);
const fixtures = records.map(record => ({
  record,
  source: capture.file('paired', `probe/primary-paired-module-${record.sha256}.wgsl`).toString(),
}));
const compact = code => selector.maskStageComments(code).replace(/\s+/g, '');
const fn = (code, name) => selector.functionRange(code, name).text;
const body = (module, name = module.entryPoint) => compact(fn(module.code, name));
const kinds = ['seed', 'prepare', 'advance', 'finish'];
const validator = fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
const build = source => createReliefPrimaryTailModules(source, selector, groups);

test('primary-tail inputs authenticate both archived traces, without repinning old GPU evidence', () => {
  assert.deepEqual(records.map(r => r.primaryParentDirectionalBounds), [false, true]);
  for (const { record, source } of fixtures) {
    assert.equal(createHash('sha256').update(source).digest('hex'), record.sha256);
    assert.equal(source.length, record.bytes);
    assert.match(fn(source, 'intersectGlobalReliefDistance'), /^  let stepLimit = 1024;$/m);
    assert.equal(source.includes('fn parentERPDirectionalTrace'), record.primaryParentDirectionalBounds);
    assert.equal(fn(source, 'traceMain').split('  storePrimaryHit(pixel, hit);').length, 2);
  }
});

test('primary-tail exported ABI is the exact 16-byte header, 112-byte record and 16-byte parameters', () => {
  assert.deepEqual(RELIEF_PRIMARY_TAIL_ABI, {
    headerBytes: 16, recordBytes: 112, paramsBytes: 16, workgroupSize: 64,
  });
  assert.ok(Object.isFrozen(RELIEF_PRIMARY_TAIL_ABI));
});

test('primary-tail rejects malformed inputs, namespace reuse, changed root ceiling and ambiguous primary stores', () => {
  const source = fixtures[0].source;
  const fresh = /Fresh primary source, selector and three layouts required/;
  for (const invalid of [null, {}, 17]) assert.throws(() => build(invalid), fresh);
  assert.throws(() => createReliefPrimaryTailModules(source, null, groups), fresh);
  for (const layouts of [null, [], groups.slice(0, 2), [...groups, groups[0]]]) {
    assert.throws(() => createReliefPrimaryTailModules(source, selector, layouts), fresh);
  }
  assert.throws(() => build(source + '\nvar<private> reliefTailCollision:u32;'), fresh);
  const root = fn(source, 'intersectGlobalReliefDistance');
  assert.throws(() => build(source.replace(root, root.replace('let stepLimit = 1024;', 'let stepLimit = 2048;'))),
    /Specialized v3 primary root required/);
  const entry = fn(source, 'traceMain');
  for (const replacement of ['', '  storePrimaryHit(pixel, hit);\n  storePrimaryHit(pixel, hit);']) {
    assert.throws(() => build(source.replace(entry, entry.replace('  storePrimaryHit(pixel, hit);', replacement))),
      /Canonical primary store required/);
  }
});

test('experimental camera continuation is strict opt-in and rejects unknown options',()=>{
  for(const options of [null,[],{cameraContinuation:1},{other:true}])assert.throws(()=>createReliefPrimaryTailModules(fixtures[0].source,selector,groups,options),/Strict cameraContinuation/);
  assert.equal(createReliefPrimaryTailModules(fixtures[0].source,selector,groups,{cameraContinuation:false}).advance.code,build(fixtures[0].source).advance.code);
});

for (const { record, source } of fixtures) {
  const label = record.primaryParentDirectionalBounds ? 'parent' : 'original-field';
  // Assembly failures remain test failures, not skips or replacement shader inputs.
  let assembled;
  const modules = () => (assembled ??= build(source));

  test(`${label}: camera continuation changes only advance and requires exact regenerated ray identity`,()=>{
    const camera=createReliefPrimaryTailModules(source,selector,groups,{cameraContinuation:true});
    for(const kind of ['seed','prepare','finish'])assert.equal(camera[kind].code,modules()[kind].code);
    const advance=body(camera.advance,'advanceReliefRoot');
    assert.ok(advance.includes('letro=uCamPos();'));
    assert.ok(advance.includes('letrd=proCameraRay(proScreenUv(pixel,vec2u(uResolution())),vec2f(0.0),0.0);'));
    assert.ok(advance.includes('if(any(ro!=state.rayOrigin.xyz)||any(rd!=state.rayDirection.xyz))'));
    assert.ok(advance.includes('mismatch.control.x=3u;returnmismatch;'));
    assert.deepEqual(camera.advance.bindGroups,modules().advance.bindGroups);
  });
  test(`${label}: camera continuation Naga validates without qualifying GPU cost`,{skip:!existsSync(validator)},()=>{
    const code=createReliefPrimaryTailModules(source,selector,groups,{cameraContinuation:true}).advance.code;
    const checked=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
    assert.ifError(checked.error);assert.equal(checked.status,0,checked.stderr);assert.match(checked.stdout,/PASS Naga/);
  });

  test(`${label}: all four actual stages expose exact dependency-pruned resource layouts and ABI`, () => {
    const stages = modules();
    assert.deepEqual(Object.keys(stages), kinds);
    for (const kind of kinds) {
      const module = stages[kind];
      assert.equal(module.entryPoint, `reliefTail${kind[0].toUpperCase()}${kind.slice(1)}Main`);
      const code = compact(module.code);
      const workgroup = kind === 'seed' ? '8,8' : kind === 'prepare' ? '1' : '64';
      assert.ok(code.includes(`@compute@workgroup_size(${workgroup})fn${module.entryPoint}(`));
      assert.equal((code.match(/@compute\b/g) || []).length, 1);
      assert.equal(module.bindGroups.length, 4);
      const bindings = [...code.matchAll(/@group\((\d+)\)@binding\((\d+)\)/g)]
        .map(([, group, binding]) => `${group}:${binding}`).sort();
      assert.equal(new Set(bindings).size, bindings.length);
      assert.deepEqual(module.bindGroups.flatMap((g, index) => g.entries.map(e => `${index}:${e.binding}`)).sort(), bindings);
      for (let index = 0; index < 3; index++) {
        for (const entry of module.bindGroups[index].entries) {
          assert.deepEqual(entry, structuredClone(groups[index].entries.find(e => e.binding === entry.binding)));
        }
      }
      assert.deepEqual(module.bindGroups[3].entries, [
        { binding: 0, visibility: 4, buffer: { type: 'storage', minBindingSize: 128 } },
        kind === 'prepare'
          ? { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 12 } }
          : { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } },
      ]);
      for (const declaration of [
        'struct ReliefRootState { rayOrigin:vec4f, rayDirection:vec4f, interval:vec4f, trace:vec4f, cursor:vec4f, control:vec4u, }',
        'struct ReliefTailRecord { pixel:vec4u, root:ReliefRootState, }',
        'struct ReliefTailQueue { count:atomic<u32>, overflow:atomic<u32>, pending:atomic<u32>, invalid:atomic<u32>, records:array<ReliefTailRecord>, }',
      ]) assert.ok(code.includes(compact(declaration)), `${kind}: ${declaration}`);
    }
  });

  test(`${label}: seed preserves canonical camera, scene query and primary store; queues only pending roots`, () => {
    const { seed } = modules();
    const canonical = fn(source, 'traceMain').replace('fn traceMain(', 'fn reliefTailSeedMain(');
    const admission = `
      if(reliefTailMode==1u&&reliefTailRoot.control.x==0u){
        let slot=atomicAdd(&reliefTailQueue.count,1u);
        if(slot>=arrayLength(&reliefTailQueue.records)){atomicAdd(&reliefTailQueue.overflow,1u);return;}
        reliefTailQueue.records[slot]=ReliefTailRecord(vec4u(vec2u(pixel),reliefTailParams.xy),reliefTailRoot);
        atomicAdd(&reliefTailQueue.pending,1u);
      }`;
    assert.equal(body(seed), compact(canonical.replace('  storePrimaryHit(pixel, hit);',
      '  storePrimaryHit(pixel, hit);' + admission)));
    assert.equal(body(seed, 'intersectGlobalReliefDistance'), compact(`
      fn intersectGlobalReliefDistance(ro:vec3f,rd:vec3f,minT:f32,maxT:f32)->f32 {
        if(reliefTailMode==2u){return reliefTailRoot.cursor.z;}
        reliefTailRoot=seedReliefRoot(ro,rd,minT,maxT,reliefTailParams.x,reliefTailParams.y);
        reliefTailMode=1u;return reliefTailRoot.cursor.z;
      }`));
    const root = fn(seed.code, 'seedReliefRoot');
    assert.match(root, /let stepLimit = 1024;/);
    assert.doesNotMatch(root, /beginReliefRoot\(|advanceReliefRoot\(/);
  });

  test(`${label}: prepare clamps queue capacity and writes exactly three indirect dispatch lanes`, () => {
    assert.equal(body(modules().prepare), compact(`fn reliefTailPrepareMain(){
      if(arrayLength(&reliefTailDispatch)<3u){return;}
      let count=min(atomicLoad(&reliefTailQueue.count),arrayLength(&reliefTailQueue.records));
      reliefTailDispatch[0]=(count+63u)/64u;reliefTailDispatch[1]=1u;reliefTailDispatch[2]=1u;
    }`));
  });

  test(`${label}: advance bounds access, advances only pending records and accounts terminal/invalid states once`, () => {
    assert.equal(body(modules().advance), compact(`
      fn reliefTailAdvanceMain(@builtin(global_invocation_id) gid:vec3u){
        let count=min(atomicLoad(&reliefTailQueue.count),arrayLength(&reliefTailQueue.records));
        if(gid.x>=count){return;}
        let record=reliefTailQueue.records[gid.x];if(record.root.control.x!=0u){return;}
        let next=advanceReliefRoot(record.root,1024u,reliefTailParams.x,reliefTailParams.y);
        reliefTailQueue.records[gid.x].root=next;
        if(next.control.x!=0u){atomicAdd(&reliefTailQueue.pending,0xffffffffu);}
        if(next.control.x==3u){atomicAdd(&reliefTailQueue.invalid,1u);}
      }`));
    const advance = body(modules().advance, 'advanceReliefRoot');
    assert.match(advance, /control\.z!=expectedEpoch\|\|state\.control\.w!=expectedView/);
    assert.match(advance, /returnsaveReliefRoot\(state,t,f,trace,retryConservative,-1\.0,0u,steps\);\}$/);
  });

  test(`${label}: finish rejects overflow/pending/invalid and stale/out-of-view records before canonical stores`, () => {
    const { seed, finish } = modules();
    assert.equal(body(finish), compact(`
      fn reliefTailFinishMain(@builtin(global_invocation_id) gid:vec3u){
        if(atomicLoad(&reliefTailQueue.overflow)!=0u||atomicLoad(&reliefTailQueue.pending)!=0u||atomicLoad(&reliefTailQueue.invalid)!=0u){return;}
        let count=min(atomicLoad(&reliefTailQueue.count),arrayLength(&reliefTailQueue.records));
        if(gid.x>=count){return;}
        let record=reliefTailQueue.records[gid.x];
        if(any(record.pixel.zw!=reliefTailParams.xy)||any(record.pixel.xy>=reliefTailParams.zw)||
          record.root.control.z!=reliefTailParams.x||record.root.control.w!=reliefTailParams.y||
          !(record.root.control.x==1u||record.root.control.x==2u)){
          atomicAdd(&reliefTailQueue.invalid,1u);return;
        }
        reliefTailMode=2u;reliefTailRoot=record.root;
        let hit=traceScene(record.root.rayOrigin.xyz,record.root.rayDirection.xyz);
        storePrimaryHit(vec2i(record.pixel.xy),hit);
      }`));
    for (const module of [seed, finish]) {
      for (const name of ['traceScene', 'storePrimaryHit', 'globalReliefField', 'globalReliefTraceSample']) {
        assert.equal(fn(module.code, name), fn(source, name), `${module.entryPoint}: canonical ${name}`);
      }
    }
  });

  for (const kind of kinds) {
    test(`${label}: actual assembled ${kind} passes Naga parsing/validation, not GPU execution`, {
      skip: existsSync(validator) ? false : 'Existing Naga executable unavailable; no build requested',
    }, () => {
      const module = modules()[kind];
      const checked = spawnSync(validator, [], {
        input: module.code, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
      });
      assert.ifError(checked.error);
      assert.equal(checked.status, 0, `${module.entryPoint}: ${checked.stderr || checked.stdout}`);
      assert.match(checked.stdout, /PASS Naga/);
    });
  }
}
