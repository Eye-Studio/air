import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-scene.js', import.meta.url), 'utf8'), context);
const scene = context.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL;
test('unspecified and explicit enabled ray geometry retain byte-identical canonical scene source', () => {
  assert.equal(scene(), scene({ characterRayGeometry: true }));
  assert.equal(createHash('sha256').update(scene()).digest('hex'), '88198d1dd1fa6146eaa0079805063c36f591d50d78c29460fb44469377828ad6');
});
test('disabled capability removes only the guarded ray actor call, never body/props/water', () => {
  const block = '  if (uCharacterPrimaryVisible() > 0.5) {\n    let charHit = traceCharacter(ro, rd);\n    if (charHit.t > 0.0 && (hit.t < 0.0 || charHit.t < hit.t)) {\n      hit = charHit;\n    }\n  }';
  assert.equal(scene({ characterRayGeometry: false }), scene().replace(block, ''));
  for (const bad of [null, 0, 1, 'false', {}, []]) assert.throws(() => scene({ characterRayGeometry: bad }), /must be boolean/);
});
test('all complete transport stages remove inactive linear geometry but retain real BVH lighting', async () => {
  const loaded = await loadRayTransport('specular');
  const shadow = loaded.ray.createRayCharacterWGSL();
  for (const kind of ['Direct', 'Specular', 'Glass', 'Glossy']) {
    for (const water of [false, true]) {
      const graph = loaded.manifest['build' + kind + 'TransportWGSL'](loaded.ray, {
        maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: water,
        characterRayGeometry: false,
      });
      for (const code of Object.values(graph.files)) {
        assert.doesNotMatch(code, /fn traceCharacter\(/);
        assert.doesNotMatch(code, /fn applyCharacterNormal\(/);
        if (code.includes('fn characterBvhQuery(')) {
          assert.equal(loaded.builder.functionRange(code, 'characterBvhQuery').text,
            loaded.builder.functionRange(shadow, 'characterBvhQuery').text);
        }
      }
      assert.ok(Object.values(graph.files).some(code => code.includes('fn characterBvhQuery(')), 'full mesh shadows remain reachable');
    }
  }
  for (const bad of [null, 0, 1, 'false', {}, []]) assert.throws(() => loaded.manifest.buildRayPassWGSL(loaded.ray, 'trace', { characterRayGeometry: bad }), /must be boolean/);
});
test('browser explicitly requests raster-only source and disabled RHI rejects a conflicting frame before mutation', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /characterRayGeometry: false,/);
  assert.deepEqual([...app.matchAll(/\bcharacterInRayScene\s*=\s*([^;\n]+)/g)].map(m => m[1].trim()), ['false', 'characterInRayScene']);
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const guard = rhi.match(/if \(nextFrame\.characterInRayScene && !characterRayGeometry\) throw Error\([^\r\n]+;/)?.[0];
  assert.ok(guard);
  for (const enabled of [false, true]) {
    const begin = new Function('characterRayGeometry', 'nextFrame', guard + '\nreturn true;').bind(null, enabled);
    assert.equal(begin({ characterInRayScene: false }), true);
    if (enabled) assert.equal(begin({ characterInRayScene: true }), true);
    else assert.throws(() => begin({ characterInRayScene: true }), /recreate the renderer/);
  }
  const native = readFileSync(new URL('../native/src/gfx/uniforms.rs', import.meta.url), 'utf8');
  assert.match(native, /\(abi::CAMERA_UP, vector\(up, 0\.0\)\)/);
});

const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
test('actual Naga validates complete disabled transport stages and native profile choices', { skip: !existsSync(validator) }, async () => {
  const { ray, manifest } = await loadRayTransport('specular');
  let modules = 0;
  for (const kind of ['Direct', 'Specular', 'Glass', 'Glossy']) for (const water of [false, true]) {
    const graph = manifest['build' + kind + 'TransportWGSL'](ray, { maxSpheres: 32, worldGeometry: true,
      globalRelief: true, primaryWater: water, characterRayGeometry: false });
    for (const [name, code] of Object.entries(graph.files)) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', timeout: 30000, windowsHide: true });
      assert.equal(result.status, 0, kind + '/' + name + ': ' + result.stderr); modules++;
    }
  }
  assert.ok(modules >= 32);
  const assembly = readFileSync(new URL('../native/tools/assemble-shaders.mjs', import.meta.url), 'utf8');
  assert.equal([...assembly.matchAll(/characterRayGeometry: false/g)].length, 3);
});
