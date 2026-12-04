import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reflectionDemandMasks, reflectionDemandRust } from '../native/tools/export-reflection-demand.mjs';

test('native demand table exports all sixteen canonical feature combinations', async () => {
  const masks = await reflectionDemandMasks();
  assert.deepEqual(masks, [0, 4, 0, 5, 6, 6, 6, 7, 4, 4, 4, 5, 6, 6, 6, 7]);
  assert.equal(await reflectionDemandRust(), '// Generated from engine/render/reflection-demand.js; do not edit.\n'
    + '// Input bits: reflections, blur, indirect-demand, water. Output: glossy, indirect, specular.\n'
    + `pub const MASKS: [u8; 16] = [${masks.join(', ')}];\n`);
});

test('Cargo regenerates demand from canonical JS and host uses it for admission', async () => {
  const build = await readFile(new URL('../native/build.rs', import.meta.url), 'utf8');
  for (const source of ['tools/export-reflection-demand.mjs', '../engine/render/reflection-demand.js']) {
    assert.ok(build.includes(`"${source}"`));
  }
  assert.match(build, /arg\("tools\/export-reflection-demand\.mjs"\)/);
  const frame = await readFile(new URL('../native/src/gfx/pro_frame.rs', import.meta.url), 'utf8');
  assert.match(frame, /let mask = shared::MASKS\[facts\]/);
  assert.match(frame, /if use_specular \{\s*specular_pass\.encode/);
  assert.match(frame, /else \{ &r\.atmosphere_glass \}/);
  const renderer = await readFile(new URL('../native/src/gfx/renderer.rs', import.meta.url), 'utf8');
  assert.match(
    renderer,
    /let reflections = reflection_optional_demand\(\s*options,\s*graph\.profile,\s*self\.transmission_admission_qa,\s*self\.admit_primary_glass,\s*\)/,
  );
  assert.match(
    frame,
    /if transmission_admission_qa[\s\S]*!admit_primary_glass[\s\S]*return options\.encode_specular\(profile\.capabilities\(\)\.primary_water\)/,
  );
  assert.match(frame, /let use_specular = options\.encode_specular\(self\.profile\.capabilities\(\)\.primary_water\)/);
});
