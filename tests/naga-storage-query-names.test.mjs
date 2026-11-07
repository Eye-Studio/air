import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const vendor = 'native/vendor/naga/';
const help = read(vendor + 'src/back/hlsl/help.rs');
const writer = read(vendor + 'src/back/hlsl/writer.rs');
const types = read(vendor + 'src/lib.rs');
function functionText(source, name) {
  const start = source.indexOf(`fn ${name}(`); assert.ok(start >= 0, name);
  const open = source.indexOf('{', start); let depth = 1, end = open + 1;
  // These fixed helper bodies contain no brace literals except format strings.
  // Strip strings/comments before balancing so Rust interpolation is irrelevant.
  const masked = source.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*/g, m => ' '.repeat(m.length));
  for (; depth && end < source.length; end++) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
  }
  assert.equal(depth, 0); return source.slice(start, end);
}
const naming = functionText(help, 'write_wrapped_image_query_function_name');

test('storage query names preserve all storage cache-key discriminants at the shared name writer', () => {
  assert.match(help, /struct WrappedImageQuery\s*\{[\s\S]*?dim: crate::ImageDimension,[\s\S]*?arrayed: bool,[\s\S]*?class: crate::ImageClass,[\s\S]*?query: ImageQuery,/);
  assert.match(help, /self.wrapped.image_queries.insert\(wiq\)/);
  assert.match(read(vendor + 'src/back/hlsl/mod.rs'), /image_queries: crate::FastHashSet<help::WrappedImageQuery>/);
  assert.match(naming, /write!\(self.out, "Naga\{class_str\}\{query_str\}\{dim_str\}\{arrayed_str\}"\)\?/);
  assert.match(naming, /if let crate::ImageClass::Storage \{ format, access \} = query.class/);
  assert.match(naming, /write!\(self.out, "_\{format:\?\}_\{\}", access.bits\(\)\)\?/);
  const definition = functionText(help, 'write_wrapped_image_query_function');
  assert.match(definition, /self.write_wrapped_image_query_function_name\(wiq\)\?/);
  assert.match(definition, /self.write_image_type\(wiq.dim, wiq.arrayed, wiq.class\)\?/);
  assert.match(writer, /self.write_wrapped_image_query_function_name\(wrapped_image_query\)\?/);
  assert.match(writer, /let wrapped_image_query = WrappedImageQuery \{\s*dim,\s*arrayed,\s*class,\s*query: query.into\(\),/);
});

test('suffix model is identifier-safe and injective for every vendored storage format/access key', () => {
  const body = /pub enum StorageFormat\s*\{([^}]+)\}/.exec(types)[1].replace(/\/\/[^\n]*/g, '');
  const formats = [...body.matchAll(/\b([A-Za-z][A-Za-z0-9]*)\s*,/g)].map(m => m[1]);
  assert.ok(formats.includes('Rgba16Float') && formats.includes('Rgba32Float') && formats.length >= 40);
  assert.match(types, /const LOAD = 0x1/); assert.match(types, /const STORE = 0x2/); assert.match(types, /const ATOMIC = 0x4/);
  const names = new Set();
  // Name-domain check only: not every cartesian combination is a legal shader.
  for (const dim of ['1D', '2D', '3D', 'Cube']) for (const arrayed of ['', 'Array'])
    for (const query of ['Dimensions', 'MipDimensions', 'NumLevels', 'NumLayers', 'NumSamples'])
      for (const format of formats) for (let access = 0; access < 8; access++) {
        const name = `NagaRW${query}${dim}${arrayed}_${format}_${access}`;
        assert.match(name, /^[A-Za-z_][A-Za-z0-9_]*$/); assert.ok(!names.has(name)); names.add(name);
      }
  // Historical collision: these distinct cache entries share RWTexture2D<float4>
  // after lowering. Access-only differences can likewise duplicate signatures.
  const keys = [['Rgba16Float', 1], ['Rgba32Float', 1], ['Rgba16Float', 2], ['Rgba16Float', 3]];
  assert.equal(new Set(keys.map(() => 'NagaRWDimensions2D')).size, 1);
  assert.equal(new Set(keys.map(([format, access]) => `NagaRWDimensions2D_${format}_${access}`)).size, keys.length);
});

test('actual Full source-radiance shader exercises multiple storage classes in dimensions queries', async () => {
  const { ray, manifest } = await loadRayTransport('glass');
  const source = manifest.buildRayPassWGSL(ray, 'outputRadiance', { maxSpheres: 32 });
  const queried = new Set([...source.matchAll(/textureDimensions\((\w+)\)/g)].map(m => m[1]));
  const classes = [...source.matchAll(/var (\w+): texture_storage_2d<(\w+), (\w+)>/g)]
    .filter(m => queried.has(m[1])).map(m => `${m[2]}/${m[3]}`);
  assert.ok(classes.includes('rgba32float/read')); assert.ok(classes.includes('rgba16float/read'));
  assert.ok(classes.includes('rgba16float/write')); assert.ok(new Set(classes).size >= 3);
  assert.equal((source.match(/@compute/g) || []).length, 1);
});

test('local patch receipt preserves the previous fix and documents storage-query naming separately', () => {
  const receipt = read(vendor + 'AIR-PATCH.md');
  assert.match(receipt, /storage.rs/); assert.match(receipt, /write_type/);
  assert.match(receipt, /help.rs/); assert.match(receipt, /format/i); assert.match(receipt, /access/i);
});
