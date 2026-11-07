import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertCompileArms, assertRejectedFirstControl } from './helpers/dawn-compile-evidence.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { transformSkySunCallFusion } from '../tools/sky-sun-call-fusion.mjs';

test('shared camera/volume call fails fixed compiler gate on current source, without runtime admission', async () => {
  const base = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
  const report = assertCompileArms(new URL('../docs/evidence/sky-sun-call-fusion-20261107/', import.meta.url),
    '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f', {sourceVariantBaseSha256:base});
  const host = await loadRayTransport('specular');
  const original = host.manifest.buildSpecularTransportWGSL(host.ray,CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
  const candidate = transformSkySunCallFusion(original,host.window.EngineWgslModuleSelector);
  const sha = code => createHash('sha256').update(code).digest('hex');
  assert.equal(sha(original),base); assert.equal(report.arms.before.selectedCodeSHA256,base);
  assert.equal(report.arms.candidate.selectedCodeSHA256,sha(candidate));
  assert.equal(report.arms.before.metadataSHA256,report.arms.candidate.metadataSHA256);
  assertRejectedFirstControl(report,25217.2625,30593.3717);
});
