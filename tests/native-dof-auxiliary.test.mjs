import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const aux = { outputRadiance: 'outputRadianceMain', outputResolved: 'outputMain', focusMetadata: 'focusMetadataMain' };
const old = ['resolve', 'indirect', 'atmosphere', 'output', 'outputDof'];
const expected = [
  ['full', { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: true }],
  ['lab', { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: true }],
  ['world-dry', { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false }],
  ['world-dry-lit', { maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:true,orbitalGeometry:false }],
  ['world-dry-relief', { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false, globalRelief: true, reliefSourceCapability: 'overview-v1' }],
  ['world-water', { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: false }],
  ['forest', { maxSpheres:32, worldGeometry:true, orbitalGeometry:false, primaryWater:false, lineLighting:false }],
];

test('per-profile optical auxiliary exports reproduce shared sources without default graph activation', { timeout: 90000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'air-dof-aux-'));
  try {
    const result = spawnSync(process.execPath, [join(root, 'native/tools/assemble-shaders.mjs'), '--out-dir', directory],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stderr + result.stdout);
    const exported = file => readFileSync(join(directory, file), 'utf8');
    const catalog = JSON.parse(exported('ray-native-profiles.json'));
    const full = JSON.parse(exported('ray-atomic-manifest.json'));
    const staged = JSON.parse(exported('ray-staged-manifest.json'));
    const { ray: rawRay, manifest, window } = await loadRayTransport('glass');
    const ray = manifest.createRuntimeRaySourceProvider(rawRay);
    const build = (id, params) => manifest.buildRayPassWGSL(ray, id, { ...params });
    // Snapshot the legacy atomic consumers before requesting any auxiliaries.
    // This is a current-generator/export invariance test, not a historical GPU oracle.
    const originals = new Map(expected.map(([id, params]) => [id, old.map(pass => build(pass, params))]));
    await t.test('all six profiles export eight atomic passes with their own exact capability parameters', () => {
      assert.deepEqual(catalog.profiles.map(p => p.id), expected.slice(1).map(([id]) => id));
      assert.deepEqual(staged.params, expected[0][1]);
      for (const [id, params] of expected) {
        const profile = id === 'full' ? full : catalog.profiles.find(p => p.id === id);
        if (id !== 'full') assert.deepEqual(profile.params, params);
        assert.deepEqual(profile.passes.map(p => p.id), [...old, ...Object.keys(aux)]);
        const embedded = exported(id === 'full' ? 'ray-atomic-sources.rs' : 'ray-native-profiles.rs');
        for (const [pass, entry] of Object.entries(aux)) {
          const record = profile.passes.find(p => p.id === pass);
          assert.equal(record.file, id === 'full' ? `ray-${pass}.wgsl` : `ray-profiles/${id}/ray-${pass}.wgsl`);
          assert.equal(record.entryPoint, entry);
          assert.ok(embedded.includes(JSON.stringify(record.file)));
          const source = exported(record.file);
          assert.equal(source, build(pass, params), `${id}/${pass}`);
          assert.equal((source.match(/@compute/g) || []).length, 1);
          assert.ok(source.includes(`fn ${entry}(`));
        }
      }
    });
    await t.test('auxiliary scene/target declarations match shared ABI and finish contract for every profile', () => {
      const selector = window.EngineWgslModuleSelector;
      const targets = { outputRadiance: [0, 2, 5, 6], outputResolved: [0, 1, 2, 3, 5, 6, 7], focusMetadata: [0, 1, 2, 3, 7] };
      const contract = JSON.parse(exported('ray-resource-contract.json'));
      const finish = contract.layouts.finish.map(entry => entry.binding);
      for (const [id] of expected) {
        const profile = id === 'full' ? full : catalog.profiles.find(p => p.id === id);
        for (const pass of Object.keys(aux)) {
          const source = selector.maskStageComments(exported(profile.passes.find(p => p.id === pass).file));
          const frame = /struct FrameUniforms\s*\{([^}]+)\}/.exec(source);
          assert.ok(frame); assert.equal((frame[1].match(/:\s*vec4f/g) || []).length, 31);
          const bindings = [...source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => [Number(m[1]), Number(m[2])]);
          assert.deepEqual(bindings.filter(([g]) => g === 0).map(([, b]) => b), Array.from({ length: 18 }, (_, i) => i));
          const targetBindings = bindings.filter(([g]) => g === 1).map(([, b]) => b);
          assert.deepEqual(targetBindings, targets[pass]);
          assert.equal(contract.passLayouts[pass], 'finish');
          targetBindings.forEach(b => assert.ok(finish.includes(b)));
          assert.equal(new Set(bindings.map(b => b.join(':'))).size, bindings.length);
        }
      }
    });
    await t.test('legacy atomic export bytes remain equal before and after auxiliary generation', () => {
      for (const [id, params] of expected) {
        const profile = id === 'full' ? full : catalog.profiles.find(p => p.id === id);
        old.forEach((pass, i) => {
          assert.equal(exported(profile.passes.find(p => p.id === pass).file), originals.get(id)[i]);
          assert.equal(build(pass, params), originals.get(id)[i]);
        });
      }
    });
    await t.test('native enum routes auxiliaries but startup and OptionalKind do not request them', () => {
      const image = read('native/src/gfx/pro_image_pass.rs');
      for (const [variant, pass] of [['SourceRadiance', 'outputRadiance'], ['ResolvedOutput', 'outputResolved'], ['FocusMetadata', 'focusMetadata']])
        assert.ok(image.includes(`Self::${variant} => "${pass}"`));
      const graph = read('native/src/gfx/pro_frame.rs'), renderer = read('native/src/gfx/renderer.rs');
      const optional = /pub enum OptionalKind\s*\{([^}]+)\}/.exec(graph);
      assert.ok(optional); assert.doesNotMatch(optional[1], /SourceRadiance|ResolvedOutput|FocusMetadata/);
      assert.doesNotMatch(graph, /ImagePassKind::(?:SourceRadiance|ResolvedOutput|FocusMetadata)|progress\.queue\("(?:outputRadiance|outputResolved|focusMetadata)"\)/);
      assert.doesNotMatch(renderer, /ImagePassKind::(?:SourceRadiance|ResolvedOutput|FocusMetadata)/);
      for (const pass of Object.keys(aux)) assert.ok(!Array.from(manifest.PRO_RENDER_PASS_ORDER).includes(pass));
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
