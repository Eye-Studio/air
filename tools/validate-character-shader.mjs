import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const validator = resolve(process.argv[2] || join(root, '.air-agents/validate-liquid-helper.exe'));
const context = { window: {} };
for (const file of ['shaders/webgpu/ray-header.js', 'shaders/webgpu/character.js']) {
  vm.runInNewContext(readFileSync(join(root, file), 'utf8'), context, { filename: file });
}
const source = context.window.EngineCharacterShaders.surface;
if (!source.includes('fn characterReflectionFramebufferUv')) throw new Error('Expected production viewport helper');
mkdirSync(join(root, '.air-agents'), { recursive: true });
const dir = mkdtempSync(join(root, '.air-agents/character-wgsl-'));
const positive = join(dir, 'character.wgsl');
const negative = join(dir, 'reserved-keyword.wgsl');
try {
  writeFileSync(positive, source);
  writeFileSync(negative, source.replace(/\btextureSize\b/g, 'target'));
  const result = execFileSync(validator, [positive, '--module'], { encoding: 'utf8' });
  if (!result.includes('PASS WGSL parse/validation and SPIR-V generation')) {
    throw new Error('Validator did not confirm compiler acceptance');
  }
  let rejected = false;
  try {
    execFileSync(validator, [negative, '--module'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    if (!Number.isInteger(error.status) || !/target.*reserved|reserved.*target/i.test(String(error.stderr))) throw error;
    rejected = true;
  }
  if (!rejected) throw new Error('Compiler accepted the intentionally broken reserved-keyword control');
  process.stdout.write(result);
  console.log('PASS reserved-keyword negative control rejected; not GPU execution');
} finally {
  for (const path of [positive, negative]) unlinkSync(path);
  rmdirSync(dir);
}
