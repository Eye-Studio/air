import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validateLiquidRayResults } from './liquid-ray-fixture.mjs';

/** Linear scalar on a wide grid; independent analytic plane intersections. */
export function makeLargeLiquidRayFixtures() {
  const nx = 257, ny = 2, nz = 2, count = nx * ny * nz;
  const field = new Float32Array(32 + count * 4);
  field.set([1,1,nx,ny,nz,4,0,0,0,0,0,.125,.0078125,.125,.125,.001]);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    field[32 + ((z * ny + y) * nx + x) * 4] = 3 + x / 128;
  }
  const rays = [-1,.0625,.0625,0,1,0,0,10,256,0,0,0,
    1.75,.0625,.0625,0,-2,0,0,10,256,0,0,0];
  const expected = [{ t: 2, normal: [-1,0,0], valid: true, exhausted: false, entering: true },
    { t: .375, normal: [-1,0,0], valid: true, exhausted: false, entering: false }];
  const good = { name: 'liquid-large-analytic-plane', field: Array.from(field), rays, expected };
  const excess = structuredClone(good); excess.name = 'liquid-large-total-capacity-rejected';
  excess.field[2] = excess.field[3] = excess.field[4] = 1024;
  excess.expected = expected.map(() => ({ valid: false, exhausted: false }));
  const collapse = structuredClone(good); collapse.name = 'liquid-large-collapsed-lattice-rejected';
  collapse.field[8] = 1; collapse.field[12] = 1e-9;
  collapse.expected = expected.map(() => ({ valid: false, exhausted: false }));
  return [good,excess,collapse];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[3]) console.log(JSON.stringify(validateLiquidRayResults(JSON.parse(fs.readFileSync(process.argv[2])), JSON.parse(fs.readFileSync(process.argv[3])))));
  else fs.writeFileSync(process.argv[2], JSON.stringify(makeLargeLiquidRayFixtures()));
}
