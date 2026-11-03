import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildSpecularWorkloadFixture() {
  const scope = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-specular-workload.js', import.meta.url), 'utf8'), scope);
  const api = scope.window.EngineSpecularWorkload;
  const { manifest, ray } = await loadRayTransport('specular');
  const graph = manifest.buildSpecularTransportWGSL(ray, { primaryWater: false, maxSpheres: 32 });
  const layouts = graph.manifest.layouts, stride = graph.manifest.bytesPerPixel;
  const at = (type, name) => layouts[type].members.find(m => m.name === name).offset;
  const base = at('SpecularCompactPixel', 'base'), primary = base + at('SpecularStageBase', 'primaryHit');
  const leaf = at('SpecularCompactPixel', 'leaf'), secondary = leaf + at('SpecularContinuationLeaf', 'hit');
  const expected = Object.fromEntries(api.names.map(name => [name, 0]));
  const kinds = ['Character', 'Body', 'Sphere', 'Other'];
  const tiles = [];
  for (const [x, width] of [[0, 5], [5, 5], [10, 3]]) {
    const values = new Float32Array(width * 5 * stride / 4); values.fill(NaN);
    for (let y = 0; y < 5; y++) for (let dx = 0; dx < width; dx++) {
      const i = y * width + dx, n = y * 13 + x + dx;
      const put = (byte, value) => { values[(i * stride + byte) / 4] = value; };
      expected.pixels++;
      put(at('SpecularCompactPixel', 'isSpecular'), n % 11 < 3 ? 0 : 1);
      if (n % 11 < 3) continue;
      expected.specular++;
      put(base + at('SpecularStageBase', 'applyReflection'), n % 11 < 5 ? 0 : 1);
      if (n % 11 < 5) { expected.inactive++; continue; }
      expected.applied++;
      const p = n % 4, s = (n + 1) % 4;
      const hit = (offset, kind) => {
        put(offset + at('Hit', 'isCharacter'), Number(kind === 0));
        put(offset + at('Hit', 'isGravityBody'), Number(kind === 1));
        put(offset + at('Hit', 'sphereId'), kind === 2 ? 2 : -1);
      };
      hit(primary, p); expected['primary' + kinds[p]]++;
      const roughness = [0, .1, .8][n % 3]; put(primary + at('Hit', 'roughness'), roughness);
      expected[['mirror', 'glossy', 'rough'][n % 3]]++;
      put(secondary + at('Hit', 't'), n % 3 === 0 ? -1 : 2);
      if (n % 3 === 0) { expected.sky++; expected['skyFrom' + kinds[p]]++; continue; }
      expected.geometry++; expected['secondary' + kinds[s]]++; hit(secondary, s);
      put(leaf + at('SpecularContinuationLeaf', 'useShaded'), n % 2);
      put(secondary + at('Hit', 'emission'), n % 7 === 0 ? 1 : 0);
      expected.unshaded += Number(n % 2 === 0); expected.emissive += Number(n % 7 === 0);
    }
    tiles.push({ x, y: 0, width, height: 5, words: [...new Uint32Array(values.buffer)] });
  }
  return { source: api.buildSource(graph), stride, width: 13, height: 5, expected, tiles,
    scope: 'Actual workload kernel/owner and production ABI over synthetic records; not ordinary workload or FPS' };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  writeFileSync(process.argv[2], JSON.stringify(await buildSpecularWorkloadFixture()), { flag: 'wx' });
}
