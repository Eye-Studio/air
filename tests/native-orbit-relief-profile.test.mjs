import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const assembler = readFileSync(new URL('../native/tools/assemble-shaders.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
// Evaluate only the declarative profile catalog, never the assembler or shader builders.
const declarations = 'const primarySkyQueryExport = undefined;\n'
  + assembler.slice(assembler.indexOf('const MAX_SPHERES ='), assembler.indexOf('function resolveOutDir'));
const profiles = vm.runInNewContext(`${declarations}\nJSON.stringify([{id: 'full', params: DEFAULT_PARAMS}, ...NATIVE_PROFILES])`);
const catalog = JSON.parse(profiles);

test('Orbit relief uses the accepted shared overview specialization without changing legacy profiles', () => {
  assert.deepEqual(catalog, [
    { id: 'full', params: { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: true } },
    { id: 'lab', params: { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: true } },
    { id: 'world-dry', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false } },
    { id: 'world-dry-lit', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: true,
      orbitalGeometry: false } },
    { id: 'world-dry-relief', params: { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false,
      globalRelief: true, reliefSourceCapability: 'overview-v1' } },
    { id: 'world-water', params: { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: false } },
    { id: 'forest', params: { maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false, lineLighting: false } },
  ]);
});

test('generated relief capability table is separate and records strict false for every legacy profile', () => {
  const start = assembler.indexOf("  '// Generated from native scene capability profiles.");
  const end = assembler.indexOf('\n\nconsole.log', start);
  assert.ok(start >= 0 && end > start);
  const expression = assembler.slice(start, end).trim().replace(/\);$/, '');
  const generated = vm.runInNewContext(`${declarations}\nconst profileSourceFiles = [];\n${expression}`);
  assert.match(generated, /CAPABILITIES: &\[\(&str, bool, bool, bool\)\]/);
  const table = generated.split('pub const GLOBAL_RELIEF_CAPABILITIES:')[1]?.split('];')[0];
  assert.ok(table);
  for (const { id } of catalog) {
    assert.ok(table.includes(`("${id}", ${id === 'world-dry-relief'}),`));
  }
});

test('orbital geometry has a separate strict table; forest and dry-lit explicitly remove it',()=>{
  const start=assembler.indexOf("  '// Generated from native scene capability profiles.");
  const expression=assembler.slice(start,assembler.indexOf('\n\nconsole.log',start)).trim().replace(/\);$/,'');
  const generated=vm.runInNewContext(`${declarations}\nconst profileSourceFiles=[];\n${expression}`);
  const table=generated.split('pub const ORBITAL_GEOMETRY_CAPABILITIES:')[1]?.split('];')[0];assert.ok(table);
  for(const {id,params}of catalog){
    const absent=id==='forest'||id==='world-dry-lit';
    assert.ok(table.includes(`("${id}", ${!absent}),`));
    if(absent)assert.equal(params.orbitalGeometry,false);
    else assert.equal(Object.hasOwn(params,'orbitalGeometry'),false,'Legacy params remain unchanged');}
  for(const value of ['null','0','1',"'false'",'[]','{}'])
    assert.throws(()=>vm.runInNewContext(`${declarations}\norbitalGeometryCapability({orbitalGeometry:${value}})`),/must be boolean/);
  assert.equal(vm.runInNewContext(`${declarations}\norbitalGeometryCapability({})`),true);
});
