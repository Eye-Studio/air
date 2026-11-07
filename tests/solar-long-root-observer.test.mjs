import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { observedSolarLongRootCapture, observedSolarLongRootSource,
  observedSolarLongRootComposeSource, analyzeSolarLongRootObserver } from '../tools/solar-long-root-observer.mjs';

test('integer observer packet rejects missing, fractional, non-target and impossible statuses', () => {
  const bytes=Buffer.alloc(788*559*8),indices=[201964,357523];
  for(const index of indices)[0x6400,0x3c00,0x4600,0].forEach((word,k)=>bytes.writeUInt16LE(word,index*8+k*2));
  const report=analyzeSolarLongRootObserver(bytes);
  assert.deepEqual(report.packets.map(p=>[p.steps,p.sampleIndex,p.termination,p.fixedSteps]),[[1024,0,'budgetExhausted',0],[1024,0,'budgetExhausted',0]]);
  assert.equal(report.rootArgumentsCaptured,false);assert.equal(report.performanceAccepted,false);
  for(const [index,channel,word]of [[0,0,0x3c00],[201964,0,0x3e00],[201964,2,0x4000],
    [201964,1,0],[201964,3,0x7c00],[201964,0,0x6000]]){
    const bad=Buffer.from(bytes);bad.writeUInt16LE(word,index*8+channel*2);assert.throws(()=>analyzeSolarLongRootObserver(bad));
  }
  for(const bad of [Buffer.alloc(0),bytes.subarray(0,-1),Buffer.alloc(bytes.length+8),new Uint8Array(bytes),Buffer.from(new SharedArrayBuffer(bytes.length))]){
    assert.throws(()=>analyzeSolarLongRootObserver(bad));
  }
});

const path = fileURLToPath(new URL('../.air-agents/relief-wrap-217-20261106.airspc', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const available = existsSync(path);
let metadata;
if (available) {
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(16);
    assert.equal(readSync(fd, header, 0, 16, 0), 16);
    assert.equal(header.subarray(0, 8).toString(), 'AIRSPC01');
    assert.ok(header.readUInt32LE(8) <= 16 * 1024 * 1024);
    const json = Buffer.alloc(header.readUInt32LE(8));
    assert.equal(readSync(fd, json, 0, json.length, 16), json.length);
    metadata = JSON.parse(json);
  } finally { closeSync(fd); }
}
const solar = metadata?.manifest.stages[3].code;
const compose = metadata?.manifest.stages[4].code;
const captured = { skip: !available };
const fn = (source, name) => range(source, name).text;
function reverse(source) {
  const end = source.indexOf('\nvar<private> qaLongTarget: bool;');
  assert.ok(end > 0);
  return source.slice(0, end)
    .replace(/qaLongFinish\([1-6]u\); /g, '')
    .replace(/^  qaLongSteps = 0u; qaLongFixed = 0u;\n/gm, '')
    .replace(/^    qaLongSteps \+= 1u;\n/gm, '')
    .replace(/\n    \/\/ qaLong fixed-state observation begin[\s\S]*?    \/\/ qaLong fixed-state observation end/, '')
    .replace(/^    qaLongSample = (?:i|-1);\n/gm, '')
    .replace(/^  qaLong(?:Target|Sample|Steps|BestSteps) = [^\n]*\n/gm, '')
    .replace(/\n  specularStageRecords\[recordIndex\]\.pad = f32\(qaLongBestSteps\n[^\n]*\n  specularStageRecords\[recordIndex\]\.atmosphereDist = f32\(qaLongBestFixed\);/, '');
}

test('untrusted captures and fake sources reject before function extraction', () => {
  const noRange = () => assert.fail('hash admission precedes extraction');
  for (const input of [null, new Uint8Array(16), Buffer.alloc(0), Buffer.from('AIRSPC01fake'),
    Buffer.from(new SharedArrayBuffer(16))]) {
    assert.throws(() => observedSolarLongRootCapture(input, noRange), /Exact post-wrap/);
  }
  for (const input of [null, '', 'fn intersectGlobalReliefDistance() {}', 'var<private> qaLongTarget: bool;']) {
    assert.throws(() => observedSolarLongRootSource(input, noRange), /Pinned post-wrap/);
    assert.throws(() => observedSolarLongRootComposeSource(input, noRange), /Pinned post-wrap/);
  }
});

test('actual pinned Solar instrumentation reverses to every original byte', captured, () => {
  assert.equal(sha(solar), 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad');
  assert.equal(sha(compose), 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57');
  const observed = observedSolarLongRootSource(solar, range);
  assert.equal(reverse(observed), solar);
  const changed = new Set(['intersectGlobalReliefDistance', 'integrateAtmosphereSegment', 'specularMain']);
  for (const match of solar.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (!changed.has(match[1])) assert.equal(fn(observed, match[1]), fn(solar, match[1]), match[1]);
  }
  assert.deepEqual([...observed.matchAll(/@(?:group|binding|compute|workgroup_size)[^\n]*/g)].map(m => m[0]),
    [...solar.matchAll(/@(?:group|binding|compute|workgroup_size)[^\n]*/g)].map(m => m[0]));
});

test('return classes, per-call reset, nonretry fixed state and volume scope are exact', captured, () => {
  const observed = observedSolarLongRootSource(solar, range), root = fn(observed, 'intersectGlobalReliefDistance');
  assert.deepEqual([...root.matchAll(/qaLongFinish\((\d)u\)/g)].map(m => +m[1]), [1, 1, 1, 1, 2, 3, 4, 5, 6]);
  assert.match(root, /qaLongSteps = 0u; qaLongFixed = 0u;\n  let miss/);
  assert.match(root, /for \(var i = 0; i < stepLimit; i = i \+ 1\) \{\n    qaLongSteps \+= 1u;/);
  assert.match(root, /let fNext = nextTrace.x;\n    \/\/ qaLong fixed-state observation begin/);
  assert.match(root, /if \(!retryConservative && abs\(t\) <= 1.0e30 && abs\(tNext\) <= 1.0e30/);
  assert.match(root, /all\(abs\(trace\) <= vec4f\(1.0e30\)\) && all\(abs\(nextTrace\) <= vec4f\(1.0e30\)\)/);
  assert.match(root, /bitcast<u32>\(tNext\) == bitcast<u32>\(t\)/);
  assert.match(root, /all\(bitcast<vec4u>\(nextTrace\) == bitcast<vec4u>\(trace\)\)/);
  assert.match(fn(observed, 'qaLongFinish'), /qaLongTarget && qaLongSample >= 0 && qaLongSteps >= qaLongBestSteps/);
  assert.match(fn(observed, 'qaLongFinish'), /qaLongBestFixed = qaLongFixed;/);
  assert.match(fn(observed, 'integrateAtmosphereSegment'), /qaLongSample = i;\n    let odSun = opticalDepthToSun\(samplePos, sunDir, atmosphereRadius, scaleHeight\);\n    qaLongSample = -1;/);
  assert.doesNotMatch(fn(observed, 'getSkyColorInternal'), /qaLong/);
  const entry = fn(observed, 'specularMain');
  assert.ok(entry.indexOf('qaLongTarget =') < entry.indexOf('  let leaf ='));
  assert.ok(entry.indexOf('.pad = f32(qaLongBestSteps') > entry.indexOf('= specularSolarLight(leaf, false);'));
});

test('Compose publishes only eligible target pixels and integer packets are exact', captured, () => {
  const diagnostic = observedSolarLongRootComposeSource(compose, range), entry = fn(diagnostic, 'specularMain');
  const ordinary = fn(compose, 'specularMain');
  const store = '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));';
  const begin = entry.indexOf('  var diagnostic = vec4f(0.0);');
  assert.ok(begin > 0);
  assert.equal(entry.slice(0, begin), ordinary.slice(0, ordinary.indexOf(store)));
  assert.match(entry, /if \(\(all\(pixel == vec2i\(236, 256\)\) \|\| all\(pixel == vec2i\(559, 453\)\)\)/);
  assert.ok(entry.indexOf('.base.applyReflection > 0.5') < entry.indexOf('let packed ='));
  assert.match(entry, /f32\(packed & 2047u\), f32\(\(packed >> 11u\) & 15u\)/);
  assert.match(entry, /f32\(packed >> 15u\), specularStageRecords\[recordIndex\]\.atmosphereDist/);
  for (let steps = 0; steps <= 1024; steps++) for (let sample = -1; sample < 12; sample++) {
    for (let kind = 0; kind <= 6; kind++) {
      const packet = steps | (((sample + 1) & 15) << 11) | (kind << 15);
      assert.equal(Math.fround(packet), packet);
      assert.deepEqual([packet & 2047, (packet >>> 11) & 15, packet >>> 15], [steps, sample + 1, kind]);
    }
  }
});

test('source and namespace mutants fail closed without extraction; selector drift rejects', captured, () => {
  const noRange = () => assert.fail('source pin before selector');
  for (const changed of [solar + '\n', solar + '\nvar<private> qaLongSample: i32;',
    solar.replace('i < stepLimit', 'i <= stepLimit'), solar.replace('return tNext;', 'return t;'),
    solar + '\nfn consumer() -> f32 { return specularStageRecords[0]. /* comment */ pad; }']) {
    assert.throws(() => observedSolarLongRootSource(changed, noRange), /Pinned post-wrap/);
  }
  assert.throws(() => observedSolarLongRootComposeSource(compose + '\n', noRange), /Pinned post-wrap/);
  assert.throws(() => observedSolarLongRootSource(solar, () => ({ start: 0, end: 1, text: 'fake' })), /function range/);
});

test('actual full capture preserves payload, schedule, inputs and other three stage bytes', captured, () => {
  // One large fixture load/transform only; source tests above read bounded metadata.
  const bytes = readFileSync(path);
  assert.equal(sha(bytes), 'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d');
  const oldSize = bytes.readUInt32LE(8), oldPayloadHash = sha(bytes.subarray(16 + oldSize));
  const result = observedSolarLongRootCapture(bytes, range);
  const size = result.readUInt32LE(8), meta = JSON.parse(result.subarray(16, 16 + size));
  assert.equal(result.readUInt32LE(12), bytes.readUInt32LE(12));
  assert.equal(result.length, 16 + size + bytes.readUInt32LE(12));
  assert.equal(sha(result.subarray(16 + size)), oldPayloadHash);
  assert.equal(sha(bytes), meta.qaDiagnostic.sourceSha256, 'caller bytes unchanged');
  assert.equal(meta.qaDiagnostic.offlineOnly, true);
  assert.equal(meta.qaDiagnostic.performanceAccepted, false);
  assert.equal(meta.qaDiagnostic.qualityAccepted, false);
  assert.deepEqual(meta.qaDiagnostic.targets, [[236, 256], [559, 453]]);
  assert.equal(meta.manifest.stages[3].code, observedSolarLongRootSource(solar, range));
  assert.equal(meta.manifest.stages[4].code, observedSolarLongRootComposeSource(compose, range));
  meta.manifest.stages[3].code = solar; meta.manifest.stages[4].code = compose;
  delete meta.qaDiagnostic;
  assert.deepEqual(meta, metadata);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
test('actual Naga validates observed post-wrap Solar and diagnostic Compose',
  { skip: !available || !validator || !existsSync(validator) }, () => {
    for (const code of [observedSolarLongRootSource(solar, range), observedSolarLongRootComposeSource(compose, range)]) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  });

test('actual retained GPU packets exhaust sample0 with no observed equal-bit transitions', () => {
  const root=new URL('../docs/evidence/solar-long-root-observer-20261107/',import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
  const get=name=>{
    const a=manifest.files.find(x=>x.file===name+'.gz');assert.ok(a);
    const b=gunzipSync(readFileSync(new URL(a.file,root)),{maxOutputLength:4*1024*1024});
    assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);return b;
  };
  const raw=get('report.json');assert.equal(sha(raw),'dbb9cf2148c6e4952ff53de4a3d0934f5e3edd2f102a1ecf1cd6f24fc01a79d9');
  const report=JSON.parse(raw),pixels=get('observer.rgba16float');
  assert.deepEqual(analyzeSolarLongRootObserver(pixels),report.analysis);
  assert.equal(report.repeatsEqual,true);assert.equal(report.repeatHashes.length,2);
  assert.ok(report.repeatHashes.every(hash=>hash===sha(pixels)));assert.equal(report.performanceAccepted,false);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.analysis.rootArgumentsCaptured,false);
  assert.deepEqual(report.analysis.packets.map(x=>[x.pixel,x.steps,x.sampleIndex,x.terminationClass,x.fixedSteps]),[
    [[236,256],1024,0,6,0],[[559,453],1024,0,6,0]]);
  const stages=JSON.parse(get('stages.json')),originalSolar=reverse(stages.solar);
  assert.equal(sha(originalSolar),'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad');
  assert.equal(observedSolarLongRootSource(originalSolar,range),stages.solar);
  const entry=range(stages.compose,'specularMain'),at=entry.text.indexOf('  var diagnostic =');assert.ok(at>0);
  const originalEntry=entry.text.slice(0,at)+'  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));\n}';
  const originalCompose=stages.compose.slice(0,entry.start)+originalEntry+stages.compose.slice(entry.end);
  assert.equal(sha(originalCompose),'d337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57');
  assert.equal(observedSolarLongRootComposeSource(originalCompose,range),stages.compose);
  const rows=get('stdout.log').toString().trim().split(/\r?\n/).map(x=>JSON.parse(x)),samples=rows.filter(x=>Number.isInteger(x.repeat));
  assert.equal(samples.length,2);samples.forEach((row,i)=>{
    assert.equal(row.repeat,i);assert.equal(row.outputSha256,sha(pixels));assert.equal(row.nonfiniteHalfWords,0);
    assert.equal(row.mismatchedHalfWords,1723871);assert.equal(row.exact,false);assert.equal(row.performanceAccepted,false);
  });
  const guard=JSON.parse(get('guard.json').toString().replace(/^\uFEFF/,''));
  assert.equal(guard.childId,29980);assert.equal(guard.exitCode,1);assert.equal(guard.failure,null);
  assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.captureSha256,report.captureSha256);
  assert.equal(guard.clockPolicy,'unaltered');assert.match(get('stderr.log').toString(),/not bit-exact/);
});
