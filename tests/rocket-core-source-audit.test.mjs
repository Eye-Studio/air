import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runOwnedProcess } from '../tools/helpers/owned-process-deadline.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const variant of ['query', 'headlamp-off', 'body-query']) {
  test(`compile diagnostic ${variant} transforms actual lower-case stage id, never silently baseline`, async () => {
    const temporaryRoot = resolve(tmpdir());
    const out = await mkdtemp(join(temporaryRoot, 'air-rocket-audit-'));
    try {
      const result = await runOwnedProcess(process.execPath,
        [join(root, 'tools/rocket-core-source-audit.mjs'), root, out, variant], { deadlineMs: 20000 });
      assert.equal(result.passed, true);
      const audit = JSON.parse(await readFile(join(out, 'audit.json'), 'utf8'));
      assert.equal(audit.variant, variant);
      for (const entry of audit.results) {
        const changed = entry.requests.filter(r => r.transformed);
        assert.equal(changed.length, 1);
        assert.equal(changed[0].id, 'directLighting');
        const code = await readFile(join(out, changed[0].name + '.wgsl'), 'utf8');
        if (variant === 'query') {
          assert.match(code, /color = vec3f\(intersectGravityBody\(camPos, rd\)\)/);
          assert.doesNotMatch(code, /fn shadeLocalInternal\(/);
        } else if (variant === 'headlamp-off') {
          assert.match(code, /fn headlampShadow\(pos:vec3f,normal:vec3f\)->f32 \{ return 1\.0; \}/);
        } else {
          assert.equal(changed[0].entryPoint, 'bodyQueryMain');
          assert.match(code, /bodyQueryResults\[gid.x\] = intersectGravityBody/);
          assert.doesNotMatch(code, /fn (directMain|shadeLocalInternal)\(/);
        }
      }
    } finally {
      const inside = relative(temporaryRoot, resolve(out));
      assert.ok(inside && !inside.startsWith('..') && !isAbsolute(inside));
      await rm(out, { recursive: true });
    }
  });
}
