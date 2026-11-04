import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyFineParentTraceBounds } from '../shaders/webgpu/fine-parent-trace-bounds.mjs';

const loaded = await loadRayTransport('specular');
loaded.window.EngineFineParentTraceBounds = Object.freeze({ applyFineParentTraceBounds });
const cases = ['full', 'overview-v1', 'single-point-v3', 'point-pair-v3-v4'].map(reliefSourceCapability => ({
  maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  lineLighting: false, cloudTransport: false, reliefSourceCapability,
}));
cases.push({ ...cases[2], pointSampleFusion: true, reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true });
const candidates = [];

test('actual primary and transport modules apply the domain extension after canonical rewrites', () => {
  for (const params of cases) {
    const sources = options => {
      const result = Object.fromEntries(['trace', 'atmosphere', 'output', 'preview', 'indirect'].map(role =>
        [role, loaded.manifest.buildRayPassWGSL(loaded.ray, role, options)]));
      for (const role of ['Direct', 'Glass', 'Specular', 'Glossy']) {
        const graph = loaded.manifest[`build${role}TransportWGSL`](loaded.ray, options);
        for (const [file, code] of Object.entries(graph.files)) result[`${role}/${file}`] = code;
      }
      return result;
    };
    const original = sources(params), disabled = sources({ ...params, fineParentDomain: false });
    assert.deepEqual(disabled, original, params.reliefSourceCapability);
    const enabled = sources({ ...params, fineParentDomain: true });
    for (const [file, code] of Object.entries(original)) {
      const expected = code.includes('fn globalReliefHeaderOk(')
        ? applyFineParentTraceBounds(code, { enabled: true, capability: params.reliefSourceCapability }) : code;
      assert.equal(enabled[file], expected, `${params.reliefSourceCapability}/${file}`);
      candidates.push({ file: `${params.reliefSourceCapability}/${params.pointSampleFusion ? 'fused/' : ''}${file}`, code: enabled[file] });
    }
  }
});

test('enabled actual modules pass Naga when the validation host is available', t => {
  const exe = process.env.AIR_WGSL_VALIDATE || resolve('native/target/debug/wgsl-validate.exe');
  if (!existsSync(exe)) return t.skip('Naga validation host unavailable; source assembly is not GPU validation');
  assert.equal(candidates.length, 130, 'Every capability must finish generation before validation');
  for (const { file, code } of candidates) {
    const result = spawnSync(exe, [], { input: code, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, `${file}: ${result.error || ''}${result.stdout}${result.stderr}`);
  }
  t.diagnostic(`${candidates.length} generated modules validated; no GPU pipeline or dispatch`);
});

test('incompatible world flags and missing shared generator fail before pipeline creation', () => {
  for (const patch of [{ globalRelief: false }, { worldGeometry: false }, { fineParentDomain: 1 }]) {
    assert.throws(() => loaded.manifest.buildRayPassWGSL(loaded.ray, 'trace', {
      ...cases[0], fineParentDomain: true, ...patch,
    }), /Fine parent domain/);
  }
  const bridge = loaded.window.EngineFineParentTraceBounds;
  delete loaded.window.EngineFineParentTraceBounds;
  try {
    assert.throws(() => loaded.manifest.buildRayPassWGSL(loaded.ray, 'trace', {
      ...cases[0], fineParentDomain: true,
    }), /Shared fine parent domain generator missing/);
  } finally { loaded.window.EngineFineParentTraceBounds = bridge; }
});
