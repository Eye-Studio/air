import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const factory = readFileSync(new URL('../shaders/webgpu/local-shadow-method.js', import.meta.url), 'utf8');
const dead = `  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
`;
const methods = [0, .5, 2, 2.5, 3];
const fixtures = [];
for (const kind of ['direct', 'specular']) {
  const h = await loadRayTransport(kind), w = h.window;
  const build = w.EngineRayPassManifest[`build${kind === 'direct' ? 'Direct' : 'Specular'}TransportWGSL`];
  for (const wet of [false, true]) {
    const params = {maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: wet,
      lineLighting: true, globalRelief: true, cloudTransport: false, proPrimarySkyMiss: true,
      reliefDirectionalBounds: !wet, solarParentDirectionalBounds: !wet,
      reliefSourceCapability: wet ? 'full' : 'point-pair-v3-v4', cooperativeAtmosphere: false};
    const ray = h.manifest.createRuntimeRaySourceProvider(h.ray), graph = build(ray, params);
    fixtures.push({kind, wet, w, graph, build, ray, params,
      source: graph.files[`${kind}-lighting.wgsl`], entry: `${kind}Main`});
  }
  vm.runInNewContext(factory, {window: w});
}

// Renaming only the internal local-shade symbol bypasses the new cleanup,
// reproducing the previous method-only specialization for an exact comparison.
function methodOnly(f, source = f.source) {
  return f.w.EngineLocalShadowMethod.specialize(source.replace(/\bshadeLocalInternal\b/g, 'retainedLocalInternal'), 3, f.entry)
    .replace(/\bretainedLocalInternal\b/g, 'shadeLocalInternal');
}
function declarations(source, selector) {
  for (const match of [...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)].reverse()) {
    const range = selector.functionRange(source, match[1]);
    source = source.slice(0, range.start) + source.slice(range.end);
  }
  return source.replace(/\s+/g, ' ').trim();
}

for (const f of fixtures) test(`${f.kind} wet=${f.wet}: exact dead block only, live body/ABI/defaults preserved`, t => {
  const api = f.w.EngineLocalShadowMethod, selector = f.w.EngineWgslModuleSelector;
  const baseline = methodOnly(f), output = api.specialize(f.source, 3, f.entry);
  const originalShade = selector.functionRange(baseline, 'shadeLocalInternal').text;
  assert.ok(originalShade.includes(dead));
  assert.equal(selector.functionRange(output, 'shadeLocalInternal').text, originalShade.replace(dead, ''));
  assert.equal(output, selector.selectStageModuleSource(baseline.replace(dead, ''), f.entry));
  assert.equal(declarations(output, selector), declarations(baseline, selector));
  const beforeNames = [...selector.maskStageComments(baseline).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  const afterNames = [...selector.maskStageComments(output).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  for (const name of afterNames) if (name !== 'shadeLocalInternal') {
    assert.equal(selector.functionRange(output, name).text, selector.functionRange(baseline, name).text, name);
  }
  assert.ok(selector.functionRange(output, 'shadeLocalInternal').text.includes('let pos = ro + rd * hit.t;'));
  for (const method of methods) {
    const specialized = api.specialize(f.source, method, f.entry);
    assert.doesNotMatch(selector.maskStageComments(selector.functionRange(specialized, 'shadeLocalInternal').text), /\bgroundSurface\b/);
    assert.equal(selector.selectStageModuleSource(specialized, f.entry), specialized);
  }
  assert.deepEqual(f.build(f.ray, f.params), f.graph, 'canonical builders stay byte-exact and unmodified');
  const removed = beforeNames.filter(name => !afterNames.includes(name));
  t.diagnostic(JSON.stringify({kind: f.kind, wet: f.wet, method: 3,
    beforeBytes: Buffer.byteLength(baseline), afterBytes: Buffer.byteLength(output),
    removedBytes: Buffer.byteLength(baseline) - Buffer.byteLength(output), removedFunctions: removed}));
});

test('exact known block mutation, partial deletion, duplication and live-reference drift reject', () => {
  for (const f of fixtures) {
    const api = f.w.EngineLocalShadowMethod, range = f.w.EngineWgslModuleSelector.functionRange(f.source, 'shadeLocalInternal');
    const replaceShade = text => f.source.slice(0, range.start) + text + f.source.slice(range.end);
    for (const mutation of [
      dead.replace('2.0, 12.0', '2.0, 13.0'),
      dead.replace('0.5, 4.0', '0.5, 5.0'),
      dead.replace('hit.isCharacter > 0.5', 'hit.isCharacter >= 0.5'),
      dead.replace('  var groundSurface', '  let groundSurface'),
      dead.replace('heightAboveGravityBody(pos)', 'heightAboveGravityBody(ro)'),
      dead.replace('  if (hit.isCharacter > 0.5) {', '  if (hit.isCharacter > 0.5) { /* drift */'),
      dead.slice(0, dead.indexOf('  if (')),
      dead + dead,
    ]) assert.throws(() => api.specialize(replaceShade(range.text.replace(dead, mutation)), 3, f.entry), /groundSurface.*drift/);
    for (const live of ['  let reader = groundSurface;\n', '  outCol += vec3f(groundSurface);\n',
      '  if (groundSurface > 0.5) { return outCol; }\n']) {
      const changed = range.text.replace('  return outCol;', live + '  return outCol;');
      assert.notEqual(changed, range.text);
      assert.throws(() => api.specialize(replaceShade(changed), 3, f.entry), /groundSurface has live references/);
    }
  }
});

test('comments are not references, but an exact block hidden in a comment cannot authorize removal', () => {
  const f = fixtures[0], api = f.w.EngineLocalShadowMethod;
  const commented = f.source.replace(dead, dead + '  // groundSurface is intentionally unused\n');
  assert.ok(api.specialize(commented, 3, f.entry).includes('// groundSurface is intentionally unused'));
  const hidden = f.source.replace(dead, '/*\n' + dead + '*/\n' + dead.replace('12.0', '13.0'));
  assert.throws(() => api.specialize(hidden, 3, f.entry), /groundSurface block drift/);
});

test('no local-shade function or no ground helper is a no-op; selector absence rejects', () => {
  const w = {EngineWgslModuleSelector: fixtures[0].w.EngineWgslModuleSelector};
  vm.runInNewContext(factory, {window: w});
  const api = w.EngineLocalShadowMethod;
  for (const source of ['fn base() {}', 'fn shadeLocalInternal() -> f32 { return 1.0; }',
    '// fn shadeLocalInternal() { groundSurface }\nfn base() {}']) {
    const entry = source.includes('-> f32') ? 'shadeLocalInternal' : 'base';
    assert.equal(api.specialize(source, 3, entry), source, 'no canonical chunk factories required without their functions');
  }
  const isolated = `struct Hit { isCharacter: f32, }
fn heightAboveGravityBody(pos: f32) -> f32 { return pos; }
fn shadeLocalInternal(hit: Hit, pos: f32) -> f32 {
${dead}  return 1.0;
}`;
  const result = api.specialize(isolated, 3, 'shadeLocalInternal');
  assert.doesNotMatch(result, /heightAboveGravityBody|groundSurface/);
  w.EngineWgslModuleSelector = null;
  assert.throws(() => api.specialize('fn base() {}', 3, 'base'), /requires WGSL selector/);
});
