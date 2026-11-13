import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadHeadlessRhiHost } from './helpers/headless-rhi-host.mjs';

const [sourceRoot, validator, policy = 'plane'] = process.argv.slice(2);
assert.ok(sourceRoot && validator, 'Supply isolated candidate checkout and WGSL validator');
assert.ok(['plane', 'horizontal'].includes(policy));
const host = await loadHeadlessRhiHost({ sourceRoot, gpu: {
  requestAdapter() { throw Error('Source audit must not request a GPU'); },
  getPreferredCanvasFormat() { return 'bgra8unorm'; },
} });
const { EngineRayPassManifest: manifest, EngineAerialField: field,
  EngineWgslModuleSelector: selector, EngineShaderChunks: chunks } = host.window;
const provider = manifest.createRuntimeRaySourceProvider(chunks.webgpuRay);
let validated = 0;
for (const globalRelief of [false, true]) for (const cloudTransport of [false, true]) {
  const source = manifest.buildRayPassWGSL(provider, 'atmosphere', {
    maxSpheres: 32, worldGeometry: true, primaryWater: false,
    primarySkyDeferred: false, pruneStageFunctions: false, globalRelief, cloudTransport, lineLighting: true,
  });
  const built = field.build(source);
  if (policy === 'plane') {
    const support = selector.functionRange(built.producer, 'aerialQuadPlaneSupport').text;
    assert.match(support, /abs\(hit.w - predicted\) <= residualLimit/);
    assert.match(support, /abs\(hit.w - leader.w\) <= relativeLimit/);
  } else {
    const entry = selector.functionRange(built.producer, 'aerialFieldMain').text;
    assert.match(entry, /let base = vec2u\(gid.x \* 2u, gid.y\)/);
    assert.match(entry, /y < 1u/);
    assert.match(entry, /dot\(hit.xyz, leader.xyz\) >= 0.9999/);
    assert.match(entry, /abs\(hit.w - leader.w\) <= tolerance/);
    assert.doesNotMatch(built.producer, /aerialQuadPlaneSupport/);
  }
  for (const name of ['integrateAtmosphereToResolvedSurface', 'opticalDepthToSun'])
    assert.equal(selector.functionRange(built.producer, name).text, selector.functionRange(source, name).text);
  assert.doesNotMatch(built.resolve, /aerialQuadPlaneSupport/);
  for (const [kind, entry] of [['producer', 'aerialFieldMain'], ['resolve', 'atmosphereMain']])
    for (const module of [built[kind], selector.selectStageModuleSource(built[kind], entry)]) {
      const child = spawnSync(validator, [], { input: module, encoding: 'utf8', timeout: 30000 });
      assert.ifError(child.error);
      assert.equal(child.status, 0, `${kind}: ${child.stdout}\n${child.stderr}`);
      validated++;
    }
}
console.log(JSON.stringify({ validated, policy, gpuRequested: false,
  scope: 'Runtime RGB full/pruned WGSL validation and unchanged integration bodies, not image or cost acceptance' }));
