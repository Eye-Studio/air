import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildOneSidedReliefFixture } from './relief-one-sided-fixture.mjs';
import { appendPointTraceSummaries, installPointTraceSummary } from './candidates/point-trace-summary.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

export function buildPointTraceSummaryFixture({ real = false } = {}) {
  const base = buildOneSidedReliefFixture();
  if (real) {
    const root = new URL('../assets/world/terrain/copernicus-dem-30m/windows/Copernicus_DSM_COG_10_N55_00_E037_00_DEM/', import.meta.url);
    const metadata = JSON.parse(readFileSync(new URL('1232-644-513.json', root), 'utf8'));
    const bytes = readFileSync(new URL('1232-644-513.bin', root));
    if (bytes.length !== metadata.bytes || createHash('sha256').update(bytes).digest('hex') !== metadata.sha256) throw Error('Real DSM integrity');
    const field = createPointHeightField(bytes, metadata, { blendCells: 32 });
    const R = 6371000, rad = Math.PI / 180;
    const position = (lat, lon, r) => [r*Math.cos(lat*rad)*Math.sin(lon*rad), r*Math.sin(lat*rad), r*Math.cos(lat*rad)*Math.cos(lon*rad)];
    // Preserve the reference fixture's camera origin and quadrature environment.
    const eye = position(55.8, 37.5, R + 5000);
    const parent = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8).fill(100)));
    const packet = createPointRelief(parent, field, { radius: R }).gpuPacket(R, { bodyCenter: [0,0,0], renderOrigin: eye });
    base.scenarios.push({ shape: 'moscow-real-dsm-synthetic-parent', packet: Array.from(packet), source: { key: metadata.key, sha256: metadata.sha256, width: field.width, height: field.height } });
    for (const [x,y] of [[0,0],[-.44,0],[.44,0],[0,-.44],[0,.44],[-.49,.49],[.6,0]]) {
      const lat = field.center[1] + y*(field.height-1)*Math.abs(field.step[1]);
      const lon = field.center[0] + x*(field.width-1)*field.step[0];
      const altitude = field.sample(lat,lon)?.height ?? 100;
      const up = position(lat,lon,1), east = [Math.cos(lon*rad),0,-Math.sin(lon*rad)];
      for (const h of [-3,.2,3,100]) for (const [e,u] of [[0,1],[.5,1],[1,.01],[-1,.01],[0,-1],[.5,-1]]) {
        const p = position(lat,lon,R+altitude+h), d = up.map((v,i)=>v*u+east[i]*e), len = Math.hypot(...d);
        base.cases.push([...p.map((v,i)=>v-eye[i]),0,...d.map(v=>v/len),0]);
        base.labels.push({ source:'real-dsm',x,y,height:h,direction:[e,u] });
      }
    }
  }
  const original = base.sources[0];
  const candidate = installPointTraceSummary(original);
  // Counts retain the original trace-step instrumentation. Third component is
  // no longer an interval certificate: record actual summary-path executions.
  const instrumented = candidate.replace('  let heights = vec2f(globalRelief[summary]',
    '  certificateCount++;\n  let heights = vec2f(globalRelief[summary]');
  return {
    schema: 1, sources: [original, instrumented], cases: base.cases, labels: base.labels,
    scenarios: base.scenarios.map(s => ({ shape: s.shape,
      originalFloats: s.packet.length,
      originalPacket: s.packet,
      source: s.source ?? null,
      packet: Array.from(appendPointTraceSummaries(new Float32Array(s.packet))) })),
    scope: 'Exact cached 4x4 point-node reductions on actual shared v3 relief queries; ' + (real ? 'includes SHA-verified Copernicus DSM nodes with a synthetic parent; ' : 'synthetic fields; ') + 'not whole-game FPS or native acceptance',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = buildPointTraceSummaryFixture({ real: process.argv.includes('--real') });
  if (process.argv.includes('--stage')) {
    const dir = new URL('../dist/tests/', import.meta.url);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL('point-trace-summary-fixture.json', dir), JSON.stringify(fixture));
    await copyFile(new URL('../tests/point-trace-summary-gpu.html', import.meta.url), new URL('point-trace-summary-gpu.html', dir));
    console.log(JSON.stringify({ staged: true, cases: fixture.cases.length,
      packets: fixture.scenarios.map(s => ({ shape: s.shape, originalFloats: s.originalFloats, summaryFloats: s.packet.length - s.originalFloats })) }));
  } else process.stdout.write(JSON.stringify(fixture));
}
