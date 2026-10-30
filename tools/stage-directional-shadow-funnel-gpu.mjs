import { buildDirectionalShadowFunnelFixture } from './directional-shadow-funnel-fixture.mjs';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
if (process.argv.length !== 3) throw Error('Expected served dist directory');
const target = join(resolve(process.argv[2]), 'tests'); await mkdir(target, { recursive: true });
const fixture = await buildDirectionalShadowFunnelFixture();
await writeFile(join(target, 'directional-shadow-funnel-fixture.json'), JSON.stringify(fixture));
await copyFile(new URL('../tests/directional-shadow-funnel-gpu.html', import.meta.url), join(target, 'directional-shadow-funnel-gpu.html'));
console.log(JSON.stringify({ cases: fixture.caseCount, sourceBytes: fixture.source.length, provenance: fixture.provenance }));
