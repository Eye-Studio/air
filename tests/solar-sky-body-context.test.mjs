import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applySolarComposedERPSource } from '../tools/candidates/solar-composed-erp.mjs';
import { applySolarSkyBodyDirectionalSource } from '../tools/candidates/solar-sky-body-directional.mjs';
import { applySolarSkyBodyContextSource as applySource, applySolarSkyBodyContextGraph as applyGraph,
  SKY_CAMERA_CONTEXT as flag } from '../tools/candidates/solar-sky-body-context.mjs';

const { manifest, ray, builder, window: host } = await loadRayTransport('specular');
const range = builder.functionRange, selector = host.EngineWgslModuleSelector;
const file = 'specular-solar-lighting.wgsl';
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, lineLighting: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params), source = graph.files[file];
const changed = applyGraph(graph, range), output = changed.files[file];
const composed = applySolarComposedERPSource(source, range);
const touched = ['globalReliefTraceSample', 'globalReliefPointLocalTrace', 'getSkyColorInternal'];
const bodyCall = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
const declaration = `var<private> ${flag}: bool = false;\n`;

function contextBlock(text) {
  const token = `  if (${flag}) {`, start = text.indexOf(token);
  assert.ok(start >= 0); assert.equal(text.indexOf(token, start + 1), -1);
  const masked = selector.maskStageComments(text), open = text.indexOf('{', start);
  let depth = 1, end = open + 1;
  while (depth && end < masked.length) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); assert.equal(text[end], '\n');
  // scopedDelta puts the old lines immediately after the complete guarded block.
  assert.equal(text[open + 1], '\n'); assert.equal(text.slice(end - 4, end), '\n  }');
  return { start, end: end + 1, body: text.slice(open + 2, end - 4) };
}

test('one original chain, only Solar changed, and unrelated original helpers remain byte-identical', () => {
  assert.equal(changed.manifest, graph.manifest);
  assert.deepEqual(Object.keys(changed.files), Object.keys(graph.files));
  for (const [name, text] of Object.entries(graph.files)) if (name !== file) assert.equal(changed.files[name], text);
  assert.doesNotMatch(output, /solarSkyBody_/);
  assert.ok(output.startsWith(declaration)); assert.equal(output.split(declaration).length, 2);
  const oldNames = [...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  const newNames = [...selector.maskStageComments(output).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  assert.equal(new Set(newNames).size, newNames.length);
  assert.deepEqual([...newNames].sort(), [...oldNames, 'parentERPDirectionalTrace'].sort());
  for (const name of oldNames) {
    if (!touched.includes(name)) assert.equal(range(output, name).text, range(source, name).text, name);
  }
  for (const name of ['intersectGlobalReliefDistance', 'intersectGravityBodyDistanceHit',
    'intersectGravityBody', 'globalReliefField', 'atmosphereDensity', 'opticalDepthToSun', 'integrateAtmosphereSegment']) {
    assert.equal(output.split(`fn ${name}(`).length, 2, 'exactly one ' + name);
    assert.equal(range(output, name).text, range(source, name).text);
  }
  const helper = range(composed, 'parentERPDirectionalTrace').text;
  assert.equal(range(output, 'parentERPDirectionalTrace').text, helper);
  let restored = output.slice(declaration.length);
  assert.ok(restored.endsWith('\n' + helper + '\n'));
  restored = restored.slice(0, -('\n' + helper + '\n').length);
  for (const name of touched) restored = restored.replace(range(restored, name).text, range(source, name).text);
  assert.equal(restored, source, 'no other declarations, ABI or expressions changed');
});

test('false-context projection is exact original; true-context projection is exact composed including parent fallback', () => {
  const parentFallback = '      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),\n'
    + '        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);';
  for (const name of touched.slice(0, 2)) {
    const text = range(output, name).text, block = contextBlock(text);
    const prefix = text.slice(0, block.start), suffix = text.slice(block.end);
    assert.equal(prefix + suffix, range(source, name).text, 'false branch: ' + name);
    let trueSuffix = suffix;
    if (name === 'globalReliefTraceSample') {
      assert.ok(suffix.startsWith(parentFallback + '\n'));
      trueSuffix = suffix.slice(parentFallback.length + 1);
      assert.match(block.body, /let parentField = globalReliefRadialAltitude\(pos\) - globalReliefSampleHeight/);
      assert.ok(block.body.endsWith('      return vec4f(parentField, parentBound, distance, 0.0);'),
        'true path includes complete fallback and never re-evaluates original parent height');
    } else {
      assert.match(block.body, /let blendERPParent = parentERPDirectionalTrace/);
      assert.match(block.body, /return vec3f\(blendERPBound, blendERPReach, 1.0\)/);
    }
    assert.equal(prefix + block.body + '\n' + trueSuffix, range(composed, name).text, 'true branch: ' + name);
  }
});

test('getSky scopes the flag around exactly the initial body query and restores before all solar/integral calls', () => {
  const sky = range(output, 'getSkyColorInternal').text;
  const fragment = `  let previousSkyCameraContext = ${flag};\n  ${flag} = true;\n${bodyCall}\n  ${flag} = previousSkyCameraContext;`;
  assert.equal(sky.split(fragment).length, 2);
  assert.equal(sky.replace(fragment, bodyCall), range(source, 'getSkyColorInternal').text);
  const restored = sky.indexOf(`  ${flag} = previousSkyCameraContext;`);
  for (const token of ['sunVisibilityFromCamera(', 'opticalDepthToSun(', 'integrateAtmosphereSegment(']) {
    assert.ok(sky.indexOf(token) > restored, token);
  }
  assert.equal(sky.split(bodyCall).length, 2);
});

test('exact generated state fragment executes sky -> Sun -> sky without leakage and restores prior true', () => {
  const sky = range(output, 'getSkyColorInternal').text;
  const first = sky.indexOf('  let previousSkyCameraContext = ');
  const last = `  ${flag} = previousSkyCameraContext;`, end = sky.indexOf(last, first) + last.length;
  assert.ok(first >= 0 && end > first);
  const fragment = sky.slice(first, end);
  const state = { [flag]: false, observed: [], uCamPos: () => 0, SURFACE_RAY_BIAS: 2 };
  state.intersectGravityBody = () => { state.observed.push(state[flag]); return 17; };
  vm.createContext(state);
  // Scalar geometry stubs permit the unchanged WGSL statement fragment to run
  // as JS. This verifies state lifetime only, not vector/terrain arithmetic.
  vm.runInContext(`function sky(){const localUp=1,rd=0;\n${fragment}\nreturn bodyBlockRay;}
    function sun(){return intersectGravityBody(0,0);}
    sky();sun();sky();`, state);
  assert.deepEqual(state.observed, [true, false, true]); assert.equal(state[flag], false);
  state[flag] = true; state.observed.length = 0;
  assert.equal(vm.runInContext('sky()', state), 17);
  assert.deepEqual(state.observed, [true]); assert.equal(state[flag], true);
  state[flag] = false; vm.runInContext('sun()', state);
  assert.deepEqual(state.observed, [true, false]);
});

test('unknown/colliding/already-transformed source, pins, ranges, manifest and sky reentry fail closed', () => {
  for (const input of [null, '', 'fn unrelated() {}', output, source + `\n// ${flag}`,
    applySolarSkyBodyDirectionalSource(source, range), composed]) assert.throws(() => applySource(input, range));
  for (const name of ['getSkyColorInternal', 'specularSolarLight', 'globalReliefField',
    'globalReliefPointLocalTrace', 'globalReliefTraceSample', 'intersectGlobalReliefDistance',
    'intersectGravityBodyDistanceHit', 'intersectGravityBody']) {
    const text = range(source, name).text;
    assert.throws(() => applySource(source.replace(text, text.replace('{', '{\n// drift')), range), /drift/);
  }
  assert.throws(() => applySource(source + '\n' + range(source, 'globalReliefField').text, range));
  assert.throws(() => applySource(source, () => ({ start: -1, end: 0, text: '' })));
  for (const invalid of [null, {}, { ...graph, files: {} },
    { ...graph, manifest: { ...graph.manifest, primaryWater: true } },
    { ...graph, manifest: { ...graph.manifest, recordType: 'WrongRecord' } },
    { ...graph, manifest: { ...graph.manifest, entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyGraph(invalid, range), /Dry SpecularSolarLighting/);
  }
  const terrain = range(source, 'intersectTerrainPatch').text;
  const recursive = source.replace(terrain, terrain.replace('{', '{\n  let diagnosticSky = getSkyColorInternal(rd, 0.0);'));
  assert.throws(() => applySource(recursive, range), /reenters sky/);
});

test('actual Naga optionally validates complete dry context Solar with line lighting off/on',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
    for (const lineLighting of [false, true]) {
      const g = manifest.buildSpecularTransportWGSL(ray, { ...params, lineLighting });
      const code = applyGraph(g, range).files[file];
      const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  });
