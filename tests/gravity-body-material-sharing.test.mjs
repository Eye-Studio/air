import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, source, window, manifest } = await loadRayTransport('specular');
const sha = value => createHash('sha256').update(value).digest('hex');
const baseline = '88198d1dd1fa6146eaa0079805063c36f591d50d78c29460fb44469377828ad6';

test('material extraction leaves the ENTIRE canonical scene WGSL byte-identical', () => {
  const scene = ray.createRaySceneWGSL();
  assert.equal(sha(scene), baseline);
  const body = ray.createGravityBodyMaterialBodyWGSL();
  const helper = ray.createGravityBodyMaterialHelperWGSL();
  assert.equal(scene.split(body).length, 2);
  assert.equal(helper.split(body).length, 2);
  assert.ok(helper.startsWith('fn shadeGravityBodyHit(ro: vec3f, rd: vec3f, bodyHit: GravityBodyHit) -> Hit {'));
  assert.match(helper, /var hit = makeHit\(\);\s*let tBody = bodyHit.t;/);
  assert.match(helper, /hit\.reflectivity = 0\.0;\s*hit\.roughness = 0\.82;/);
  assert.match(helper, /hit\.isGravityBody = 1\.0;/);
  assert.match(helper, /hit\.sphereId = -1\.0;/);
  assert.doesNotMatch(helper, /intersectGravityBody|traceScene|textureStore/);
  assert.notEqual(sha(scene.replace('hit.color = groundTex * 0.68;', 'hit.color = groundTex * 0.69;')), baseline);
});

test('shared helper dependencies contain material resources, not intersection ownership', () => {
  const text = source + '\n' + ray.createGravityBodyMaterialHelperWGSL();
  const selected = window.EngineWgslModuleSelector.selectStageModuleSource(text, 'shadeGravityBodyHit');
  assert.match(selected, /fn sampleGroundTexture\(/);
  assert.match(selected, /fn shadeGravityBodyHit\(/);
  assert.doesNotMatch(selected, /fn intersectGlobalReliefDistance\(|fn traceOpaqueSceneResult\(/);
});

test('all active passes and transport graphs retain exact bytes across four scene capabilities', () => {
  const original = gunzipSync(readFileSync(new URL('../docs/evidence/gravity-material-baseline-20261105.js.gz', import.meta.url)));
  assert.equal(sha(original), 'a2dd8c514f269b0cb7e961384a1f5b21854b7410117b9c9bc16bcbb5c4d70564');
  const context = { window: {} }; vm.runInNewContext(original.toString(), context);
  const oldRay = { ...ray, createRaySceneWGSL: context.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL };
  const profiles = [
    { worldGeometry: false, primaryWater: false, lineLighting: true },
    { worldGeometry: true, globalRelief: false, primaryWater: false, lineLighting: false },
    { worldGeometry: true, globalRelief: true, primaryWater: false, lineLighting: false },
    { worldGeometry: true, globalRelief: true, primaryWater: true, lineLighting: false },
  ];
  for (const p of profiles) {
    const params = { maxSpheres: 32, ...p };
    for (const pass of manifest.listRayPasses().filter(p => p.status === 'active'))
      assert.equal(manifest.buildRayPassWGSL(ray, pass.id, params),
        manifest.buildRayPassWGSL(oldRay, pass.id, params), `${JSON.stringify(p)}:${pass.id}`);
    for (const kind of ['Direct', 'Glass', 'Specular', 'Glossy']) {
      const build = manifest[`build${kind}TransportWGSL`];
      assert.equal(JSON.stringify(build(ray, params)), JSON.stringify(build(oldRay, params)), kind);
    }
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('new shared material helper validates in actual scene type/resource context',
  { skip: !validator || !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: source + '\n' + ray.createGravityBodyMaterialHelperWGSL(),
      encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''));
  });
