import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createCharacterSkinWGSL } from '../shaders/webgpu/character-skin.mjs';

test('shared pose shader retains affine order, immutable mask and tightly packed raster outputs', () => {
  const code = createCharacterSkinWGSL();
  assert.equal(createCharacterSkinWGSL(), code);
  assert.match(code, /position:vec3f, mask:u32/);
  assert.equal((code.match(/@binding\(/g) || []).length, 5);
  assert.match(code, /@workgroup_size\(64\)/);
  assert.match(code, /v\.mask & \(1u<<j\)/);
  assert.doesNotMatch(code, /weight\s*</);
  assert.match(code, /skinPoint\(skinPose\.meshWorld,skinPoint\(skinPose\.bindInverse,p\)\)/);
  assert.match(code, /skinDirection\(skinPose\.meshWorld,skinDirection\(skinPose\.bindInverse,n\)\)/);
  assert.match(code, /let at=i\*3u/);
  assert.doesNotMatch(code, /atomic|texture|uBodyCenter|modelMatrix/);
  const assembler = readFileSync(new URL('../native/tools/assemble-shaders.mjs', import.meta.url), 'utf8');
  assert.match(assembler, /import \{ createCharacterSkinWGSL \} from '..\/..\/shaders\/webgpu\/character-skin.mjs'/);
  assert.match(assembler, /'character-skin.wgsl'\), createCharacterSkinWGSL\(\)/);
});
test('actual shared pose source validates with an explicit Naga host', t => {
  const host = process.env.AIR_WGSL_VALIDATE;
  if (!host || !existsSync(host)) return t.skip('Explicit Naga host unavailable; not GPU evidence');
  const r = spawnSync(host, [], { input: createCharacterSkinWGSL(), encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
