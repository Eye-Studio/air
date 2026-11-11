import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const moduleURL = new URL('../shaders/webgpu/relief-root-continuation.mjs', import.meta.url);
const available = existsSync(moduleURL);
const api = available ? await import(moduleURL.href) : null;
const h = await loadRayTransport('glass');
const range = h.window.EngineWgslModuleSelector.functionRange;
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const graph = h.manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, orbitalGeometry: false, reliefSourceCapability: 'single-point-v3',
  pointSampleFusion: true, reliefDirectionalBounds: true, solarParentDirectionalBounds: true });
const source = graph.files['specular-solar-lighting.wgsl'];
const rootName = 'intersectGlobalReliefDistance';
const original = range(source, rootName).text;
const build = (code = source, locator = range) => api.createReliefRootContinuationWGSL(code, locator);
const compact = code => code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').replace(/\s+/g, '');
const options = { skip: available ? false : 'Generator not present; prerequisite test fails explicitly' };

test('shared relief-root continuation generator is present', () => {
  assert.ok(available, 'Missing shaders/webgpu/relief-root-continuation.mjs; no continuation acceptance evidence');
  assert.equal(typeof api.createReliefRootContinuationWGSL, 'function');
});

test('ABI is exactly 96 bytes with six ordered 16-byte members and unique entrypoints', options, () => {
  assert.deepEqual(api.ROOT_CONTINUATION_ABI, {
    stateBytes: 96, maxChunkSteps: 1024,
    status: { pending: 0, hit: 1, miss: 2, invalid: 3 },
  });
  const code = build();
  assert.equal(typeof code, 'string');
  const structs = [...code.matchAll(/\bstruct\s+ReliefRootState\s*\{([^}]+)\}/g)];
  assert.equal(structs.length, 1);
  assert.equal(compact(structs[0][1]).replace(/,$/, ''),
    'rayOrigin:vec4f,rayDirection:vec4f,interval:vec4f,trace:vec4f,cursor:vec4f,control:vec4u');
  assert.match(compact(range(code, 'beginReliefRoot').text),
    /^fnbeginReliefRoot\(ro:vec3f,rd:vec3f,minT:f32,maxT:f32,epoch:u32,view:u32\)->ReliefRootState\{/);
  assert.match(compact(range(code, 'advanceReliefRoot').text),
    /^fnadvanceReliefRoot\([^,]+:ReliefRootState,\w+:u32,expectedEpoch:u32,expectedView:u32\)->ReliefRootState\{/);
});

test('output appends only: canonical root and every original source byte remain intact', options, () => {
  const code = build();
  assert.ok(code.startsWith(source), 'Generator must append, not rewrite the production shader');
  assert.equal(range(code, rootName).text, original);
  for (const fn of ['globalReliefTraceSample', 'globalReliefField']) {
    assert.equal(range(code, fn).text, range(source, fn).text, fn);
  }
  assert.throws(() => build(code), 'Repeated generation must reject namespace reuse');
});

test('begin preserves canonical prefix equations and advance preserves root equations', options, () => {
  const code = build();
  const begin = compact(range(code, 'beginReliefRoot').text);
  const advance = compact(range(code, 'advanceReliefRoot').text);
  const equations = [
    'let R = uGravityBodyRadius();', 'let maxH = globalRelief[5];',
    'let shell = intersectGravityBodyShellRange(ro, rd, R + maxH);',
    'var tEnter = max(minT, shell.x);', 'let tExit = min(maxT, shell.y);',
    'if (tEnter < 0.0) { tEnter = 0.0; }',
    'let rdLen = length(rd);', 'var tangentSpeed = 0.0;',
    'let bodyRayOrigin = normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos();',
    'tangentSpeed = min(rdLen, length(cross(bodyRayOrigin, rd)) / (R + globalRelief[4]));',
    'var t = tEnter;', 'var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);',
    'var f = trace.x;',
  ];
  for (const equation of equations) {
    assert.ok(compact(original).includes(compact(equation)), `Fixture drift: ${equation}`);
    assert.ok(begin.includes(compact(equation)), `Prefix equation changed: ${equation}`);
  }
  const loopEquations = [
    'var rate = trace.y * rdLen;',
    'rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);',
    'let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);',
    'let stepT = min(abs(f) / rate * factor, trace.z / rdLen);',
    'var tNext = min(t + stepT, tExit);',
    'let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);',
    'let fNext = nextTrace.x;',
    'if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0 && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001))',
    'let tol = max(0.05, abs(tNext) * 1.0e-6);',
    'let denom = fNext - f;', 'var tHit = tNext;',
    'tHit = t - f * (tNext - t) / denom;', 'tHit = clamp(tHit, tEnter, tExit);',
    't = tNext;', 'f = fNext;', 'trace = nextTrace;',
  ];
  for (const equation of loopEquations) {
    assert.ok(compact(original).includes(compact(equation)), `Fixture drift: ${equation}`);
    assert.ok(advance.includes(compact(equation)), `Root equation changed: ${equation}`);
  }
  assert.ok(advance.includes('retryConservative=true;'));
  assert.ok(advance.includes('retryConservative=false;'));
  assert.match(advance, /cursor[.=]/);
  assert.match(advance, /trace[.=]/);
});

test('ownership guards precede terminal reuse; zero budget and terminal paths return unchanged', options, () => {
  const fn = compact(range(build(), 'advanceReliefRoot').text);
  const epoch = fn.search(/control\.z(?:!=expectedEpoch|==expectedEpoch)/);
  const view = fn.search(/control\.w(?:!=expectedView|==expectedView)/);
  const terminal = fn.search(/if\([^{}]*control\.x[^{}]*\)\{return\w+;\}/);
  assert.ok(epoch >= 0 && view >= 0, 'Both epoch and view tags must be checked');
  assert.ok(terminal > epoch && terminal > view, 'Tags must be checked before completed-state reuse');
  assert.match(fn.slice(0, terminal), /control\.x=3u/);
  assert.match(fn, /if\([^{}]*\bstepBudget==0u\)\{returnstate;\}/);
  assert.match(fn, /min\(stepBudget,1024u\)/);
  assert.doesNotMatch(fn, /stepLimit|GLOBAL_RELIEF_MAX_STEPS/,
    'Legacy scalar exhaustion must not turn a pending continuation into a miss');
  assert.match(fn, /returnsaveReliefRoot\(state,t,f,trace,retryConservative,-1\.0,0u,steps\);\}$/);
});

test('state save maps cursor and control lanes without overwriting ray, interval or ownership', options, () => {
  const code = build();
  const save = compact(range(code, 'saveReliefRoot').text);
  assert.ok(save.includes('varnext=state;'));
  assert.ok(save.includes('next.trace=trace;'));
  assert.ok(save.includes('next.cursor=vec4f(t,f,result,select(0.0,1.0,retry));'));
  assert.ok(save.includes('next.control.x=status;next.control.y=steps;returnnext;'));
  assert.doesNotMatch(save, /next\.(?:rayOrigin|rayDirection|interval|control\.[zw])=/);
  const begin = compact(range(code, 'beginReliefRoot').text);
  assert.ok(begin.includes('vec4u(2u,0u,epoch,view)'));
  assert.ok(begin.includes('state.interval=vec4f(tEnter,tExit,rdLen,tangentSpeed);'));
  const advance = compact(range(code, 'advanceReliefRoot').text);
  for (const restore of ['vartrace=state.trace;', 'vart=state.cursor.x;', 'varf=state.cursor.y;',
    'varretryConservative=state.cursor.w>0.5;', 'varsteps=state.control.y;']) {
    assert.ok(advance.includes(restore), restore);
  }
  assert.ok(advance.includes('steps++;'));
});

test('all canonical terminal predicates survive and budget exhaustion stays pending', options, () => {
  const code = build();
  const begin = compact(range(code, 'beginReliefRoot').text);
  const advance = compact(range(code, 'advanceReliefRoot').text);
  for (const predicate of ['!globalReliefEnabled()', 'R<0.5', '!(tEnter<=tExit)', '!(rdLen>1.0e-12)',
    'abs(f)<=max(0.05,abs(t)*1.0e-6)']) assert.ok(begin.includes(predicate), predicate);
  for (const predicate of ['abs(fNext)<=tol', 'f*fNext<=0.0', 'tNext>=tExit-1.0e-12']) {
    assert.ok(advance.includes(predicate), predicate);
  }
  assert.ok(begin.includes('retryConservative,t,1u,0u)'));
  assert.ok(advance.includes('retryConservative,tNext,1u,steps)'));
  assert.ok(advance.includes('retryConservative,tHit,1u,steps)'));
  assert.ok(advance.includes('retryConservative,-1.0,2u,steps)'));
  const tail = advance.slice(advance.lastIndexOf('trace=nextTrace;'));
  assert.doesNotMatch(tail, /control\.x=[123]u|control=vec4u\([123]u,/,
    'Exhausted chunk must save state and remain pending, not report miss');
});

test('namespace, canonical anchor and dishonest range mutations fail closed', options, () => {
  for (const declaration of ['struct ReliefRootState { x: u32, }',
    'fn beginReliefRoot() {}', 'fn advanceReliefRoot() {}']) {
    assert.throws(() => build(source + '\n' + declaration), declaration);
  }
  for (const anchor of ['var retryConservative = false;', 'return t;',
    'return tNext;', 'return tHit;', 'return miss;']) {
    assert.ok(original.includes(anchor), `Fixture drift: ${anchor}`);
    const changed = original.replace(anchor, anchor.replace(';', ' + 0;'));
    assert.throws(() => build(source.replace(original, changed)), anchor);
  }
  for (const change of [r => ({ ...r, start: r.start + 1 }),
    r => ({ ...r, end: r.end - 1 }), r => ({ ...r, text: r.text + ' ' })]) {
    assert.throws(() => build(source, (code, name) => change(range(code, name))));
  }
  assert.throws(() => build(source.replace(original, '')));
  assert.throws(() => build(source + '\n' + original));
  assert.throws(() => build(source, null));
});

const validator = fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
test('seed retains canonical loop limit and computes initialization and first chunk in one function',options,()=>{
  const code=build(),seed=range(code,'seedReliefRoot').text;
  assert.ok(seed.includes(original.match(/^  let stepLimit = [^;\n]+;$/m)[0]));
  assert.ok(compact(seed).includes('for(vari=0;i<stepLimit;i=i+1)'));
  for(const expression of ['let rdLen = length(rd);','var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);',
    'let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);'])assert.ok(seed.includes(expression));
  assert.doesNotMatch(seed,/beginReliefRoot\(|advanceReliefRoot\(/);
  assert.throws(()=>build(source+'\nfn seedReliefRoot() {}'));
});
test('actual assembled continuation passes Naga parsing and validation (not GPU execution)',
  { skip: !available ? options.skip : !existsSync(validator) ? 'Existing Naga executable unavailable; no build requested' : false }, () => {
    const checked = spawnSync(validator, [], {
      input: build(), encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, checked.stderr || checked.stdout);
    assert.match(checked.stdout, /PASS Naga/);
  });
