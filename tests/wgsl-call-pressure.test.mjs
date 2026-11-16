import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {inspectWgslCallPressure} from '../tools/helpers/wgsl-call-pressure.mjs';
const host = await loadRayTransport('direct');
const selector = host.window.EngineWgslModuleSelector;
test('counts shared descendants by call sites, excluding comments and dead functions', () => {
  const source = `fn leaf() {} fn shared() { leaf(); leaf(); }
    fn dead() { shared(); } fn main() { shared(); shared(); /* leaf(); */ }`;
  const report = inspectWgslCallPressure(source, selector, 'main');
  assert.equal(report.unreachableFunctions, 1);
  assert.equal(report.rows.find(row => row.name === 'leaf').staticCopies, '4');
  assert.equal(report.rows.find(row => row.name === 'shared').staticCopies, '2');
  assert.match(report.limitations, /Not compile time/);
});
test('fails closed on recursive, missing and duplicate entry functions', () => {
  assert.throws(() => inspectWgslCallPressure('fn a(){a();}', selector, 'a'), /Recursive/);
  assert.throws(() => inspectWgslCallPressure('fn a(){}', selector, 'main'), /Missing/);
  assert.throws(() => inspectWgslCallPressure('fn a(){} fn a(){}', selector, 'a'));
});
test('actual dry Direct lighting exposes reachable shadow dependencies', () => {
  const runtime = host.manifest.createRuntimeRaySourceProvider(host.ray);
  const graph = host.manifest.buildDirectTransportWGSL(runtime, {
    maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false, cloudTransport:false,
  });
  const report = inspectWgslCallPressure(graph.files['direct-lighting.wgsl'], selector, 'directMain');
  assert.ok(report.rows.some(row => row.name === 'shadeLocalInternal'));
  assert.ok(report.rows.some(row => row.name === 'headlampShadow'));
  assert.ok(BigInt(report.expandedSourceChars) > BigInt(report.sourceChars));
});
