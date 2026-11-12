import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { AERIAL_HDR_STATES } from '../tools/verify-aerial-rgb-rhi.mjs';

test('valid evidence with no speed gain exits unsuccessfully, not green', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-cost-rejected-'));
  try {
    const hdr = loadRocketEvidence(new URL('../docs/evidence/aerial-rgb-full-rhi-20261112/', import.meta.url), []);
    const files = hdr.archive.cases.rhi.files;
    const read = name => JSON.parse(hdr.blob(files['probe/' + name]).toString('utf8'));
    await mkdir(join(root, 'probe'));
    const json = (name, value) => writeFile(join(root, name), JSON.stringify(value));
    await json('owner.json', { passed: true, code: 0, deadlineExpired: false });
    await json('probe/input-settings.json', { ...read('input-settings.json'), aerialRgbHDRComparison: false,
      aerialRgbCost: true, aerialHdrEvidenceSha256: hdr.manifest.sha256 });
    await json('probe/source-provenance.json', read('source-provenance.json'));
    await json('probe/final-progress.json', { errors: [], diagnostics: [], assets: read('final-progress.json').assets });
    const sequence = ['canonical', 'candidate', 'candidate', 'canonical', 'canonical', 'candidate'];
    await json('probe/aerial-rgb-cost.json', { schema: 1, sequence, warmFrames: 8, measuredFrames: 32,
      errors: [], diagnostics: [], cohorts: sequence.map((role, index) => ({ index, enabled: role === 'candidate',
        states: AERIAL_HDR_STATES.map(name => ({ name, frames: Array.from({ length: 40 }, () => {
          const active = role === 'candidate';
          return { core: { state: 'ready' }, reflections: { base: 'ready', baseError: null },
            relief: { current: 'point-pair-v3-v4' }, cpu: { submitMs: 1, fencedMs: 11 },
            gpu: { gpuFrameMs: 10, gpuPassTruncated: false, gpuPassMs: active
              ? { 'aerial-field-produce': 1, 'aerial-field-resolve': 1 } : { 'pro-atmosphere': 2 } },
            counters: { buffers: 0, textures: 0, writeTextureCalls: 0 },
            totals: { buffers: 1, textures: 1, writeTextureCalls: 1 },
            aerial: { selection: { requested: active, active } } };
        }) })) })) });
    const image = Buffer.alloc(1024 * 640 * 4);
    for (const name of AERIAL_HDR_STATES) for (const role of [0, 1])
      await writeFile(join(root, 'probe', `aerial-cost-image-${role}-${name}.rgba`), image);
    const child = spawnSync(process.execPath, ['tools/verify-aerial-rgb-cost.mjs', root],
      { encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
    assert.ifError(child.error);
    assert.equal(child.stderr, '');
    const result = JSON.parse(child.stdout);
    assert.equal(result.evidenceValid, true);
    assert.equal(result.displayAccepted, true);
    assert.equal(result.costAccepted, false);
    assert.equal(result.accepted, false);
    assert.equal(child.status, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
