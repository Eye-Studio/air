import { extractDawnHlsl } from './extract-dawn-hlsl.mjs';

const dumpPin = 'c2576ad1a7fd4a25983c20bfdda0c985bb3c3832f47eff59bba22b64f10342a6';
const hlslPin = '5402de42d8c70f6442edf65d37db97eb0499d8c8b0e139c08a14d16b7740a5e9';
const check = (ok, message) => { if (!ok) throw Error(`Relief frame DXIL: ${message}`); };

/** Numeric-label CFG subset only. Cycles are structural, not execution evidence. */
export function analyzeReliefFrameCfg(dxil) {
  check(typeof dxil === 'string' && Buffer.byteLength(dxil) <= 16 * 1024 * 1024, 'bounded DXIL text required');
  const lines = dxil.split('\n');
  const starts = lines.flatMap((line, i) => /^define void @dawn_entry_point\(\) \{$/.test(line) ? [i] : []);
  check(starts.length === 1, 'one exact dawn_entry_point definition required');
  const start = starts[0], end = lines.findIndex((line, i) => i > start && line === '}');
  check(end > start && !lines.slice(start + 1, end).some(line => /^define\b/.test(line)), 'complete isolated entry body required');
  const blocks = [{ id: '0', instructions: [], successors: [], terminated: false }];
  let block = blocks[0];
  for (let i = start + 1; i < end; i++) {
    const raw = lines[i];
    const label = raw.match(/^\s*;\s*<label>:(\d+)\s*(?:;.*)?$/) || raw.match(/^\s*(\d+):\s*(?:;.*)?$/);
    if (label) {
      check(block.terminated, `unterminated block ${block.id}`);
      block = { id: label[1], instructions: [], successors: [], terminated: false };
      blocks.push(block); check(blocks.length <= 8192, 'too many blocks');
      continue;
    }
    const text = raw.split(';', 1)[0].trim();
    if (!text) continue;
    check(!block.terminated, `instruction after terminator in ${block.id}`);
    check(!/^[\w.$-]+:/.test(text), 'unsupported nonnumeric label');
    const opcode = text.replace(/^%(?:[-\w.$]+|"[^"]+")\s*=\s*/, '');
    check(!/^(?:switch|indirectbr|invoke|callbr|resume|catchswitch|catchret|cleanupret)\b/.test(opcode), 'unsupported control flow');
    block.instructions.push({ line: i + 1, text });
    if (/^br\b/.test(text)) {
      const branch = text.replace(/(?:, ![\w.]+ !\d+)+$/, '');
      const unconditional = branch.match(/^br label %(\d+)$/);
      const conditional = branch.match(/^br i1 (?:%\d+|true|false), label %(\d+), label %(\d+)$/);
      check(unconditional || conditional, 'unsupported branch spelling');
      block.successors = [...new Set(unconditional ? [unconditional[1]] : conditional.slice(1))];
      block.terminated = true;
    } else if (text === 'ret void' || text === 'unreachable') block.terminated = true;
  }
  check(block.terminated, `unterminated block ${block.id}`);
  const byId = new Map(blocks.map(b => [b.id, b]));
  check(byId.size === blocks.length, 'duplicate block label');
  for (const b of blocks) for (const target of b.successors) check(byId.has(target), `missing branch target ${target}`);
  const reachable = new Set(), pending = ['0'];
  while (pending.length) {
    const id = pending.pop(); if (reachable.has(id)) continue;
    reachable.add(id); pending.push(...byId.get(id).successors);
  }
  // Iterative Kosaraju avoids recursive JS stack limits. Include unreachable SCCs
  // but report reachability separately rather than treating them as executed.
  const visited = new Set(), order = [];
  for (const b of blocks) {
    if (visited.has(b.id)) continue;
    visited.add(b.id);
    const stack = [{ id: b.id, next: 0 }];
    while (stack.length) {
      const top = stack.at(-1), edges = byId.get(top.id).successors;
      if (top.next === edges.length) { order.push(top.id); stack.pop(); continue; }
      const next = edges[top.next++];
      if (!visited.has(next)) { visited.add(next); stack.push({ id: next, next: 0 }); }
    }
  }
  const reverse = new Map(blocks.map(b => [b.id, []]));
  for (const b of blocks) for (const target of b.successors) reverse.get(target).push(b.id);
  const assigned = new Set(), cyclic = new Set();
  for (const id of order.reverse()) {
    if (assigned.has(id)) continue;
    const component = [], stack = [id]; assigned.add(id);
    while (stack.length) {
      const node = stack.pop(); component.push(node);
      for (const parent of reverse.get(node)) if (!assigned.has(parent)) { assigned.add(parent); stack.push(parent); }
    }
    if (component.length > 1 || byId.get(id).successors.includes(id)) for (const node of component) cyclic.add(node);
  }
  return { entry: '0', blocks, reachableBlocks: [...reachable], cyclicBlocks: [...cyclic],
    reachableCyclicBlocks: [...cyclic].filter(id => reachable.has(id)) };
}

/** Fixed pinned compiler dump, not a general LLVM analyzer or GPU measurement. */
export function analyzeReliefFrameDxil(rawStdout) {
  const extracted = extractDawnHlsl(rawStdout);
  check(extracted.report.dumpSHA256 === dumpPin, 'pinned raw stdout SHA mismatch');
  check(extracted.report.hlslSHA256 === hlslPin, 'pinned HLSL SHA mismatch');
  check((extracted.hlsl.match(/^ByteAddressBuffer v_3 : register\(t2\);$/gm) || []).length === 1,
    'expected HLSL v_3 register(t2) association');
  const cfg = analyzeReliefFrameCfg(extracted.dxil);
  const definitions = new Map();
  for (const block of cfg.blocks) for (const instruction of block.instructions) {
    const match = instruction.text.match(/^%(\d+) = (.*)$/);
    if (!match) continue;
    check(!definitions.has(match[1]), `duplicate SSA ${match[1]}`);
    definitions.set(match[1], { ...instruction, block: block.id, expression: match[2] });
  }
  const expected = {
    3: 'call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 2, i32 2, i32 0, i8 0 }, i32 2, i1 false)',
    40: 'call %dx.types.Handle @dx.op.annotateHandle(i32 216, %dx.types.Handle %3, %dx.types.ResourceProperties { i32 11, i32 0 })',
    128: 'call %dx.types.ResRet.i32 @dx.op.rawBufferLoad.i32(i32 139, %dx.types.Handle %40, i32 60, i32 undef, i8 1, i32 4)',
    129: 'extractvalue %dx.types.ResRet.i32 %128, 0',
    130: 'bitcast i32 %129 to float',
    140: 'call float @dx.op.binary.f32(i32 35, float %130, float 0.000000e+00), !dx.precise !16',
    141: 'call float @dx.op.binary.f32(i32 36, float %140, float 0x41EFFFFFE0000000), !dx.precise !16',
    142: 'fptoui float %141 to i32',
    4876: 'call %dx.types.ResRet.i32 @dx.op.rawBufferLoad.i32(i32 139, %dx.types.Handle %4875, i32 60, i32 undef, i8 1, i32 4)',
    4877: 'extractvalue %dx.types.ResRet.i32 %4876, 0',
    4878: 'bitcast i32 %4877 to float',
    4879: 'call float @dx.op.binary.f32(i32 35, float %4878, float 0.000000e+00), !dx.precise !16',
    4880: 'call float @dx.op.binary.f32(i32 36, float %4879, float 0x41EFFFFFE0000000), !dx.precise !16',
    4881: 'fptoui float %4880 to i32',
  };
  for (const [ssa, expression] of Object.entries(expected)) check(definitions.get(ssa)?.expression === expression, `fixed handle/descriptor chain mismatch at %${ssa}`);
  const handles = new Set([...definitions].filter(([, instruction]) => instruction.expression === expected[40]).map(([ssa]) => ssa));
  const mod = value => BigInt.asUintN(32, value);
  const affineValues = seed => {
    const affine = new Map([[seed, { a: 1n, b: 0n }]]);
    const value = operand => operand.startsWith('%') ? affine.get(operand.slice(1)) : { a: 0n, b: mod(BigInt(operand)) };
    let changed = true;
    while (changed) {
      changed = false;
      for (const [ssa, instruction] of definitions) {
        if (affine.has(ssa)) continue;
        const expression = instruction.expression;
        const add = expression.match(/^add (?:(?:nuw|nsw) )*i32 (%\d+|-?\d+), (%\d+|-?\d+)$/);
        const shift = expression.match(/^shl (?:(?:nuw|nsw) )*i32 (%\d+|-?\d+), (\d+)$/);
        let result;
        if (add) {
          const left = value(add[1]), right = value(add[2]);
          if (left && right) result = { a: mod(left.a + right.a), b: mod(left.b + right.b) };
        } else if (shift && Number(shift[2]) < 32) {
          const input = value(shift[1]), bits = BigInt(shift[2]);
          if (input) result = { a: mod(input.a << bits), b: mod(input.b << bits) };
        }
        if (result) { affine.set(ssa, result); changed = true; }
      }
    }
    return value;
  };
  const value = affineValues('142'), loopValue = affineValues('4881');
  const cyclic = new Set(cfg.cyclicBlocks), reachable = new Set(cfg.reachableBlocks), sites = [], allReliefSites = [];
  const unclassifiedSites = [];
  for (const [ssa, instruction] of definitions) {
    const load = instruction.expression.match(/^call %dx\.types\.ResRet\.i32 @dx\.op\.rawBufferLoad\.i32\(i32 139, %dx\.types\.Handle %(\d+), i32 (%\d+|-?\d+), i32 undef, i8 (\d+), i32 4\)$/);
    if (!load || !handles.has(load[1])) continue;
    allReliefSites.push({ line: instruction.line, ssa, block: instruction.block,
      handle: load[1], address: load[2], mask: Number(load[3]),
      reachable: reachable.has(instruction.block), cyclic: cyclic.has(instruction.block) });
    // Keep the original fixed-handle subset separately from other compiler aliases.
    if (load[1] !== '40') continue;
    const offset = value(load[2]);
    if (!offset) {
      unclassifiedSites.push({ line: instruction.line, ssa, block: instruction.block,
        address: load[2], mask: Number(load[3]), reachable: reachable.has(instruction.block),
        cyclic: cyclic.has(instruction.block) });
      continue;
    }
    if (offset.a !== 4n || offset.b < 16n || offset.b > 140n) continue;
    sites.push({ line: instruction.line, ssa, block: instruction.block, offset: Number(offset.b), mask: Number(load[3]),
      reachable: reachable.has(instruction.block), cyclic: cyclic.has(instruction.block) });
  }
  const uniqueOffsets = [...new Set(sites.map(site => site.offset))].sort((a, b) => a - b);
  const loopActorSites = allReliefSites.flatMap(site => {
    const offset = loopValue(site.address);
    return offset?.a === 4n && offset.b <= 156n ? [{ ...site, descriptorByteOffset: Number(offset.b) }] : [];
  });
  return { scope: 'Fixed optimized DXIL source association; not SASS, runtime timing, spills or complete metadata coverage',
    dumpSHA256: dumpPin, hlslSHA256: hlslPin, entryPoint: 'dawn_entry_point',
    association: { hlslResource: 'v_3', register: 't2', rawHandle: 3, annotatedHandle: 40, binding: 2,
      descriptorWord: 15, descriptorByteOffset: 60, descriptorSsaChain: [128, 129, 130, 140, 141, 142] },
    affinePolicy: 'i32 add/shl modulo 2^32 only; a=4 and b in [16,140] relative to descriptor %142',
    blocks: cfg.blocks.length, reachableBlocks: cfg.reachableBlocks.length, sites, matchedSites: sites.length,
    uniqueOffsets, cyclicSites: sites.filter(site => site.cyclic).length,
    unreachableSites: sites.filter(site => !site.reachable).length,
    unclassifiedHandle40Loads: unclassifiedSites.length, unclassifiedSites,
    unclassifiedCyclicSites: unclassifiedSites.filter(site => site.cyclic).length,
    reliefHandleAliases: [...handles], allReliefSites,
    allReliefLoadSites: allReliefSites.length,
    allReliefCyclicSites: allReliefSites.filter(site => site.cyclic).length,
    loopActorDescriptor: { loadSsa: '4876', descriptorSsa: '4881', block: definitions.get('4876').block,
      cyclic: cyclic.has(definitions.get('4876').block), descriptorWord: 15 },
    loopActorSites,
    sourceAccepted: false, performanceAccepted: false, fullSceneAccepted: false };
}

/** Fixed candidate dump: static resource/CFG locations, never a cost model. */
export function analyzeReliefRootContextDxil(rawStdout) {
  const extracted = extractDawnHlsl(rawStdout);
  check(extracted.report.dumpSHA256 === '78c73ca3cab71326efe178f394a8ac7533f301065db4b96a0ba043aa80e9d7fc',
    'pinned root-context dump required');
  check(extracted.report.hlslSHA256 === 'e2a7cf0ab79806eae3d57c405f4c0d21d0ecbdd6074981992b844aaca31bae07',
    'pinned root-context HLSL required');
  const cfg = analyzeReliefFrameCfg(extracted.dxil), cycles = new Set(cfg.cyclicBlocks);
  const instructions = cfg.blocks.flatMap(block => block.instructions.map(i => ({ ...i, block: block.id })));
  const handle = instructions.find(i => i.text === '%3 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 2, i32 2, i32 0, i8 0 }, i32 2, i1 false)');
  check(handle && extracted.hlsl.includes('ByteAddressBuffer v_3 : register(t2);'), 'root-context resource association drift');
  const aliases = instructions.flatMap(i => {
    const m = i.text.match(/^%(\d+) = call %dx.types.Handle @dx.op.annotateHandle\(i32 216, %dx.types.Handle %3, %dx.types.ResourceProperties \{ i32 11, i32 0 \}\)$/);
    return m ? [m[1]] : [];
  });
  const sites = instructions.flatMap(i => {
    const m = i.text.match(/^%(\d+) = call %dx.types.ResRet.i32 @dx.op.rawBufferLoad.i32\(i32 139, %dx.types.Handle %(\d+), i32 (%\d+|-?\d+), i32 undef, i8 (\d+), i32 4\)$/);
    return m && aliases.includes(m[2]) ? [{ line: i.line, ssa: m[1], handle: m[2], address: m[3],
      mask: Number(m[4]), block: i.block, cyclic: cycles.has(i.block) }] : [];
  });
  return { scope: 'Pinned candidate optimized DXIL static locations, not dynamic executions, SASS, spills or GPU time',
    dumpSHA256: extracted.report.dumpSHA256, hlslSHA256: extracted.report.hlslSHA256,
    aliases, scalarLoadSites: sites.length, cyclicLoadSites: sites.filter(s => s.cyclic).length,
    descriptorWord15Sites: sites.filter(s => s.address === '60'),
    sites, performanceAccepted: false, fullSceneAccepted: false };
}
