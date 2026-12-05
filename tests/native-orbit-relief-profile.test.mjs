import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const assembler = readFileSync(new URL('../native/tools/assemble-shaders.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
// Evaluate only the declarative profile catalog, never the assembler or shader builders.
const declarations = assembler.slice(assembler.indexOf('const MAX_SPHERES ='), assembler.indexOf('function resolveOutDir'));
const profiles = vm.runInNewContext(`${declarations}\nJSON.stringify([{id: 'full', params: DEFAULT_PARAMS}, ...NATIVE_PROFILES])`);
const catalog = JSON.parse(profiles);

test('Orbit relief uses the accepted shared overview specialization without changing legacy profiles', () => {
  assert.deepEqual(catalog, [
    { id: 'full', params: { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: true } },
    { id: 'lab', params: { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: true } },
    { id: 'world-dry', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false } },
    {
      id: 'world-dry-lit',
      params: {
        maxSpheres: 32,
        worldGeometry: true,
        primaryWater: false,
        lineLighting: true,
        orbitalGeometry: false,
      },
    },
    {
      id: 'world-dry-relief',
      params: {
        maxSpheres: 32,
        worldGeometry: true,
        primaryWater: false,
        lineLighting: false,
        globalRelief: true,
        reliefSourceCapability: 'overview-v1',
      },
    },
    {
      id: 'world-dry-regional-relief',
      params: {
        maxSpheres: 32,
        worldGeometry: true,
        primaryWater: false,
        lineLighting: false,
        globalRelief: true,
        reliefSourceCapability: 'regional-v1',
      },
    },
    { id: 'world-water', params: { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: false } },
    { id: 'forest', params: { maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false, lineLighting: false } },
  ]);
});

test('generated relief capability table is separate and records strict false for every legacy profile', () => {
  const start = assembler.indexOf("  '// Generated from native scene capability profiles.");
  const end = assembler.indexOf('\n\nconst nativeProfileIds', start);
  assert.ok(start >= 0 && end > start);
  const expression = assembler.slice(start, end).trim().replace(/\);$/, '');
  const generated = vm.runInNewContext(`${declarations}\nconst profileSourceFiles = [];\n${expression}`);
  assert.match(generated, /CAPABILITIES: &\[\(&str, bool, bool, bool\)\]/);
  assert.match(generated, /RELIEF_SOURCE_CAPABILITIES: &\[\(&str, Option<&str>\)\]/);
  const globalTable = generated.split('pub const GLOBAL_RELIEF_CAPABILITIES:')[1];
  const sourceTable = generated.split('pub const RELIEF_SOURCE_CAPABILITIES:')[1];
  assert.ok(globalTable && sourceTable);
  for (const { id, params } of catalog) {
    const globalRelief = params.globalRelief === true;
    assert.ok(globalTable.includes(`("${id}", ${globalRelief}),`));
    const capability = params.reliefSourceCapability;
    const exportValue = capability ? `Some("${capability}")` : 'None';
    assert.ok(sourceTable.includes(`("${id}", ${exportValue}),`));
  }
});