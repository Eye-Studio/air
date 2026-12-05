import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const direct = await loadRayTransport('direct');
const specular = await loadRayTransport('specular');
const glass = await loadRayTransport('glass');
const { functionRange, selectStageModuleSource } = direct.window.EngineWgslModuleSelector;

const dryRocket = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: true,
  globalRelief: true,
  reliefSourceCapability: 'point-pair-v3-v4',
};

function irradianceBody(source) {
  return functionRange(source, 'lineLightIrradiance').text;
}

function stageMain(graph, entry, file) {
  return selectStageModuleSource(graph.files[file], entry);
}

test('rocketLineLoopQA URL gate is Rocket-only exact match', () => {
  const source = readFileSync(resolve(root, 'rhi/webgpu.js'), 'utf8');
  const start = source.indexOf('function framePerfGpuTimingRequested()');
  const end = source.indexOf('window.EngineWebGPUFrameTiming');
  assert.ok(start >= 0 && end > start);
  const context = { location: undefined, URLSearchParams };
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)};globalThis.rocketPairedLineLoopRequested = rocketPairedLineLoopRequested;`, context);
  const { rocketPairedLineLoopRequested } = context;
  assert.equal(rocketPairedLineLoopRequested('?scene=rocket&rocketLineLoopQA=1'), true);
  for (const search of [
    '',
    '?scene=earth&rocketLineLoopQA=1',
    '?scene=rocket',
    '?scene=rocket&rocketLineLoopQA=0',
    '?scene=rocket&rocketLineLoopQA=1&qa=planet-shadows',
  ]) assert.equal(rocketPairedLineLoopRequested(search), false);

  const host = readFileSync(resolve(root, 'env/browser/app.js'), 'utf8');
  const sceneSelection = host.split('\n').filter(line =>
    /^const (rocketMission|selectedScene|ACTIVE_SCENE) =/.test(line)).join('\n');
  const hostGate = host.match(/rocketPairedLineLoop:\s*([\s\S]+?Requested\(location.search\)),/)?.[1];
  assert.ok(hostGate, 'browser startup must pass an explicit paired-loop option');
  const flag = '?scene=rocket&rocketLineLoopQA=1';
  for (const [rawSelectedScene, hostname, search, expected] of [
    ['rocket', 'localhost', flag, true],
    ['earth', 'localhost', flag, false],
    ['rocket', 'airengine.tech', flag, false],
    ['rocket', 'localhost', '?scene=rocket', false],
    ['rocket', 'localhost', `${flag}&rocketLineLoopQA=0`, false],
  ]) {
    const [scene, enabled] = vm.runInNewContext(`${sceneSelection}; [ACTIVE_SCENE, ${hostGate}]`, {
      rawSelectedScene, location: { hostname, search }, window: {
        EngineWebGPUFrameTiming: { rocketPairedLineLoopRequested },
      },
    });
    assert.equal(scene, 'earth');
    assert.equal(enabled, expected);
  }
});

test('paired loop is scoped to direct-lighting and specular-lighting module sources', () => {
  const controlDirect = direct.manifest.buildDirectTransportWGSL(direct.ray, { ...dryRocket, rocketPairedLineLoop: false });
  const pairedDirect = direct.manifest.buildDirectTransportWGSL(direct.ray, { ...dryRocket, rocketPairedLineLoop: true });
  const controlSpecular = specular.manifest.buildSpecularTransportWGSL(specular.ray, { ...dryRocket, rocketPairedLineLoop: false });
  const pairedSpecular = specular.manifest.buildSpecularTransportWGSL(specular.ray, { ...dryRocket, rocketPairedLineLoop: true });

  const baselineGlass = glass.manifest.buildGlassTransportWGSL(glass.ray, dryRocket);
  assert.equal(JSON.stringify(glass.manifest.buildGlassTransportWGSL(glass.ray, dryRocket)), JSON.stringify(baselineGlass));

  const controlDirectMain = stageMain(controlDirect, 'directMain', 'direct-lighting.wgsl');
  const pairedDirectMain = stageMain(pairedDirect, 'directMain', 'direct-lighting.wgsl');
  const controlSpecularMain = stageMain(controlSpecular, 'specularMain', 'specular-lighting.wgsl');
  const pairedSpecularMain = stageMain(pairedSpecular, 'specularMain', 'specular-lighting.wgsl');

  assert.notEqual(controlDirectMain, pairedDirectMain);
  assert.notEqual(controlSpecularMain, pairedSpecularMain);

  for (const file of Object.keys(controlDirect.files)) {
    if (file !== 'direct-lighting.wgsl') assert.equal(controlDirect.files[file], pairedDirect.files[file]);
  }
  for (const file of Object.keys(controlSpecular.files)) {
    if (file !== 'specular-lighting.wgsl') assert.equal(controlSpecular.files[file], pairedSpecular.files[file]);
  }

  assert.match(irradianceBody(pairedDirectMain), /for \(var si = 0u; si < sampleCount/);
  assert.match(irradianceBody(pairedSpecularMain), /let multiSample = u\.flags0\.z > 1\.5/);
  assert.doesNotMatch(irradianceBody(controlDirectMain), /for \(var si = 0u; si < sampleCount/);
  assert.match(irradianceBody(controlDirectMain), /} else if \(u\.flags0\.z > 1\.5\)/);

  assert.throws(() => direct.manifest.buildRayPassWGSL(direct.ray, 'glass',
    { maxSpheres: 32, rocketPairedLineLoop: true }), /only admitted on direct and specular/);
});
