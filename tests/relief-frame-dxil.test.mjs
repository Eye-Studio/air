import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractDawnHlsl } from '../tools/extract-dawn-hlsl.mjs';
import { analyzeReliefFrameDxil, analyzeReliefFrameCfg, analyzeReliefRootContextDxil } from '../tools/analyze-relief-frame-dxil.mjs';

let retained;
function fixture() {
  return retained ??= gunzipSync(readFileSync(new URL(
    '../docs/evidence/relief-frame-uniform-20261106/compiler-dump.log.gz', import.meta.url)),
  { maxOutputLength: 16 * 1024 * 1024 });
}
const wrap = body => 'define void @dawn_entry_point() {\n' + body + '\n}\n';

test('candidate dump retains a cyclic fallback descriptor load; context is not universal hoisting', () => {
  const bytes = gunzipSync(readFileSync(new URL(
    '../docs/evidence/relief-root-context-20261106/candidate-compiler-stdout.log.gz', import.meta.url)),
  { maxOutputLength: 16 * 1024 * 1024 });
  const r = analyzeReliefRootContextDxil(bytes);
  assert.equal(r.aliases.length, 13); assert.equal(r.scalarLoadSites, 313); assert.equal(r.cyclicLoadSites, 167);
  assert.deepEqual(r.descriptorWord15Sites.map(s => [s.ssa, s.block, s.cyclic]), [['128', '127', false], ['8798', '8796', true]]);
  assert.equal(r.performanceAccepted, false); assert.equal(r.fullSceneAccepted, false);
  assert.match(r.scope, /not dynamic executions/);
  assert.throws(() => analyzeReliefRootContextDxil(fixture()), /pinned root-context dump/);
});

test('actual pinned dump reproduces 28 affine sites in 1899 blocks with zero structurally cyclic sites', () => {
  const result = analyzeReliefFrameDxil(fixture());
  assert.equal(result.dumpSHA256, 'c2576ad1a7fd4a25983c20bfdda0c985bb3c3832f47eff59bba22b64f10342a6');
  assert.equal(result.hlslSHA256, '5402de42d8c70f6442edf65d37db97eb0499d8c8b0e139c08a14d16b7740a5e9');
  assert.deepEqual(result.association, { hlslResource: 'v_3', register: 't2', rawHandle: 3, annotatedHandle: 40, binding: 2,
    descriptorWord: 15, descriptorByteOffset: 60, descriptorSsaChain: [128, 129, 130, 140, 141, 142] });
  assert.equal(result.blocks, 1899);
  assert.equal(result.matchedSites, 28);
  assert.equal(result.cyclicSites, 0);
  assert.equal(result.unreachableSites, 0);
  assert.equal(result.unclassifiedHandle40Loads, 52);
  assert.equal(result.unclassifiedCyclicSites, 0);
  assert.deepEqual(result.reliefHandleAliases, ['40', '1288', '2379', '3376', '4875', '5753', '6955', '8056']);
  assert.equal(result.allReliefLoadSites, 314);
  assert.equal(result.allReliefCyclicSites, 167);
  assert.equal(result.allReliefSites.length, 314);
  assert.deepEqual(result.loopActorDescriptor, { loadSsa: '4876', descriptorSsa: '4881',
    block: '4858', cyclic: true, descriptorWord: 15 });
  assert.equal(result.loopActorSites.length, 27);
  assert.ok(result.loopActorSites.every(site => site.cyclic && site.reachable));
  assert.deepEqual([...new Set(result.loopActorSites.map(site => site.descriptorByteOffset))].sort((a, b) => a - b),
    [8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100, 144]);
  assert.ok(result.allReliefSites.every(site => result.reliefHandleAliases.includes(site.handle) && site.reachable));
  assert.deepEqual(result.uniqueOffsets, [16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60,
    64, 68, 72, 76, 80, 84, 88, 92, 96, 100, 128, 132]);
  assert.equal(result.uniqueOffsets.length, 24, 'not all 32 frame words are identified');
  assert.ok(result.sites.every(site => site.mask === 1 && site.reachable && !site.cyclic));
  assert.match(result.scope, /not SASS, runtime timing, spills or complete metadata coverage/);
  for (const key of ['sourceAccepted', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(result[key], false);
  assert.deepEqual(analyzeReliefFrameDxil(fixture()), result);
});

test('actual site line/SSA/block/offset associations are derived from the dump, not a hardcoded count', () => {
  const expected = [
    [259, '155', '145', 44], [263, '159', '145', 60], [297, '185', '183', 128], [305, '191', '189', 132],
    [435, '287', '277', 44], [439, '291', '277', 60], [473, '317', '315', 128], [481, '323', '321', 132],
    [726, '526', '490', 16], [730, '530', '490', 20], [734, '534', '490', 24],
    [1923, '1465', '1463', 28], [1927, '1469', '1463', 32], [1931, '1473', '1463', 36],
    [1935, '1477', '1463', 40], [1939, '1481', '1463', 48], [1943, '1485', '1463', 52],
    [1947, '1489', '1463', 56], [1951, '1493', '1463', 64], [1955, '1497', '1463', 68],
    [1959, '1501', '1463', 72], [1963, '1505', '1463', 76], [1967, '1509', '1463', 84],
    [1971, '1513', '1463', 88], [1975, '1517', '1463', 92], [1979, '1521', '1463', 96],
    [1983, '1525', '1463', 100], [1998, '1538', '1536', 80],
  ];
  const result = analyzeReliefFrameDxil(fixture());
  assert.deepEqual(result.sites.map(site => [site.line, site.ssa, site.block, site.offset]), expected);
  const { dxil } = extractDawnHlsl(fixture());
  const cfg = analyzeReliefFrameCfg(dxil), byId = new Map(cfg.blocks.map(block => [block.id, block]));
  for (const site of result.sites) {
    const instruction = byId.get(site.block).instructions.find(line => line.line === site.line);
    assert.ok(instruction.text.startsWith(`%${site.ssa} = call %dx.types.ResRet.i32 @dx.op.rawBufferLoad.i32(`));
    assert.ok(instruction.text.includes('%dx.types.Handle %40,'));
  }
  const cycles = new Set(cfg.cyclicBlocks);
  for (const site of result.allReliefSites) {
    const instruction = byId.get(site.block).instructions.find(line => line.line === site.line);
    assert.ok(instruction.text.startsWith(`%${site.ssa} = call %dx.types.ResRet.i32 @dx.op.rawBufferLoad.i32(`));
    assert.ok(instruction.text.includes(`%dx.types.Handle %${site.handle}, i32 ${site.address},`));
    assert.equal(site.cyclic, cycles.has(site.block));
  }
});

test('fixed dump pin rejects source, handle, descriptor-chain and apparent cycle mutations', () => {
  const source = fixture().toString('utf8');
  for (const [before, after] of [['ByteAddressBuffer v_3 : register(t2);', 'ByteAddressBuffer v_3 : register(t3);'],
    ['%142 = fptoui float %141 to i32', '%142 = fptoui float %130 to i32'],
    ['%dx.types.Handle %40, i32 60,', '%dx.types.Handle %40, i32 64,'],
    ['%dx.types.Handle %3, %dx.types.ResourceProperties', '%dx.types.Handle %4, %dx.types.ResourceProperties'],
    ['br i1 %17, label %18, label %12703', 'br i1 %17, label %0, label %12703']]) {
    assert.ok(source.includes(before), before);
    assert.throws(() => analyzeReliefFrameDxil(Buffer.from(source.replace(before, after))), /pinned raw stdout SHA/);
  }
  assert.throws(() => analyzeReliefFrameDxil(Buffer.concat([fixture(), fixture()])), /Exactly one/);
  assert.throws(() => analyzeReliefFrameDxil(Buffer.alloc(16 * 1024 * 1024 + 1)), /Bounded dump/);
  assert.throws(() => analyzeReliefFrameDxil(new Uint8Array(1)), /Bounded dump/);
});

test('CFG diamond has explicit branch edges, implicit zero and no false cycle from predecessor comments', () => {
  const graph = analyzeReliefFrameCfg(wrap(`  br i1 %99, label %1, label %2
; <label>:1 ; preds = %3, %999
  br label %3
2:
  br label %3
3:
  ret void`));
  assert.deepEqual(graph.blocks.map(b => [b.id, b.successors]), [['0', ['1', '2']], ['1', ['3']], ['2', ['3']], ['3', []]]);
  assert.deepEqual([...graph.reachableBlocks].sort(), ['0', '1', '2', '3']);
  assert.deepEqual(graph.cyclicBlocks, []);
});

test('CFG SCC detects reachable multi-block and self cycles but not their exit successors', () => {
  const graph = analyzeReliefFrameCfg(wrap(`  br label %1
1:
  br label %2
2:
  br i1 %7, label %1, label %3, !llvm.loop !12
3:
  br label %4
4:
  br i1 %8, label %4, label %5
5:
  ret void`));
  assert.deepEqual([...graph.cyclicBlocks].sort(), ['1', '2', '4']);
  assert.deepEqual([...graph.reachableCyclicBlocks].sort(), ['1', '2', '4']);
});

test('CFG separates unreachable cyclic blocks from entry-reachable cycles', () => {
  const graph = analyzeReliefFrameCfg(wrap(`  br label %1
1:
  ret void
9:
  br label %10
10:
  br label %9`));
  assert.deepEqual([...graph.cyclicBlocks].sort(), ['10', '9']);
  assert.deepEqual(graph.reachableCyclicBlocks, []);
  assert.deepEqual(graph.reachableBlocks, ['0', '1']);
});

test('CFG isolates the exact entry rather than parsing unrelated functions', () => {
  const other = 'define void @other() {\n  switch i32 0, label %4 []\n}\n';
  const graph = analyzeReliefFrameCfg(other + wrap('  ret void') + other);
  assert.equal(graph.blocks.length, 1);
  assert.deepEqual(graph.blocks[0].successors, []);
  assert.throws(() => analyzeReliefFrameCfg(wrap('  ret void') + wrap('  ret void')), /one exact/);
  assert.throws(() => analyzeReliefFrameCfg(other), /one exact/);
});

test('unsupported LLVM terminators, missing targets and ambiguous block bodies fail closed', () => {
  for (const text of ['switch i32 0, label %1 []', 'indirectbr i8* %9, [label %1]',
    '%8 = invoke i32 @f() to label %1 unwind label %2', '%8 = callbr i32 @f() to label %1 []',
    '%named = invoke i32 @f() to label %1 unwind label %2', '%"named result" = callbr i32 @f() to label %1 []',
    'resume i32 %1', 'catchret from %1 to label %2', 'cleanupret from %1 unwind to caller']) {
    assert.throws(() => analyzeReliefFrameCfg(wrap('  ' + text)), /unsupported control flow/);
  }
  for (const [text, error] of [['  br label %900', /missing branch target/],
    ['  br label %1\n1:\n ret void\n1:\n ret void', /duplicate block/],
    ['  %1 = add i32 1, 2\n2:\n ret void', /unterminated block/],
    ['  ret void\n %1 = add i32 1, 2', /after terminator/],
    ['  %1 = add i32 1, 2', /unterminated block/], ['entry:\n ret void', /nonnumeric label/],
    ['  br i1 %1, label %named, label %2', /unsupported branch/]]) {
    assert.throws(() => analyzeReliefFrameCfg(wrap(text)), error);
  }
});

test('CFG text bounds and incomplete entry bodies reject', () => {
  assert.throws(() => analyzeReliefFrameCfg('x'.repeat(16 * 1024 * 1024 + 1)), /bounded/);
  assert.throws(() => analyzeReliefFrameCfg(null), /bounded/);
  assert.throws(() => analyzeReliefFrameCfg('define void @dawn_entry_point() {\n ret void'), /complete isolated/);
});
