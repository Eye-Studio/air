import { writeFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const packetHash = packet => sha(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength));

export async function runFineReliefRenderLodFixture({ out } = {}) {
  if (!out || !path.isAbsolute(out)) throw Error('Supply --out=<new absolute JSON file>');
  for (let current = path.dirname(path.resolve(out)); ; current = path.dirname(current)) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
    if (current === path.dirname(current)) break;
  }
  const { source, base, field, tileBytes, radius, x, y, provenance } = await loadReliefLodSource();
  const before = packetHash(field.gpuPacket(radius));
  const baselineCommit = 'ae8f179d2c97d3ee3697661c956f7df9cf25b7cf';
  const baselineSource = execFileSync('git', ['show', `${baselineCommit}:engine/terrain/fine-relief.mjs`],
    { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', windowsHide: true });
  const importedSource = baselineSource.replace("'./relief-tile.mjs'",
    JSON.stringify(new URL('../engine/terrain/relief-tile.mjs', import.meta.url).href));
  if (importedSource === baselineSource) throw Error('Baseline module import was not resolved');
  const legacyModule = await import(`data:text/javascript;base64,${Buffer.from(importedSource).toString('base64')}`);
  const legacy = legacyModule.createFineRelief(base, tileBytes, { radius, x, y });
  const baselinePacket = packetHash(legacy.gpuPacket(radius));
  if (baselinePacket !== before) throw Error('Legacy canonical GPU packet changed');
  const edges = [-1, 0, 1e-12, 1e-9, 1e-6, .001, .01, .1, .25, .49, .5,
    1, 2, 5, 9, 9.5, 9.51, 9.75, 9.9, 9.99, 9.999, 9.999999, 10 - 1e-9, 10, 10.1, 11, 359.9999];
  const locations = [];
  for (const east of edges) for (const south of edges.filter(n => n < 100)) locations.push([east, south]);
  for (let j = 0; j <= 80; j++) for (let i = 0; i <= 80; i++) locations.push([i / 8, j / 8]);
  const report = { schema: 'air-fine-render-lod-blend-v1', status: 'CPU-blend-only-not-runtime-admitted',
    provenance, canonicalPacketBefore: before, baselineCommit, baselineSourceSha256: sha(baselineSource),
    baselinePacketSha256: baselinePacket, baselineExactSamples: 0, levels: [], limits: ['No WGSL geographic blend/root/normal or GPU frame proof',
      'Canonical physics/raster/shadow source not replaced', 'Point/dual-window composition and RHI upload remain open',
      'Sampled F64 bounds with engineering guards, not formal interval proof or FPS result'] };
  for (const levelIndex of [0, 1, 5, 10]) {
    const cooked = await createReliefLodAsset(source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
    const lod = await createFineReliefRenderLod(field, asset);
    if (lod.sourceGeneration !== provenance.sourceHeightSha256 || lod.canonicalPacketSha256 !== before
      || lod.gpuPacket !== undefined) throw Error('Unexpected blended source identity/packet');
    let maximumDifferenceM = 0, maximumBoundM = 0, outsideParent = 0, samples = 0, weighted = 0;
    for (const [east, south] of locations) {
      const lat = 90 - y * 5 - south, lon = -180 + x * 5 + east;
      const canonical = field.sampleHeight(lat, lon), result = lod.sampleHeightWithBound(lat, lon);
      if (!Object.is(canonical, legacy.sampleHeight(lat, lon))) throw Error('Legacy canonical CPU sample changed');
      report.baselineExactSamples++;
      const actual = Math.abs(result.height - canonical);
      if (actual > result.errorBoundM || !Number.isFinite(result.height) || result.errorBoundM < 0) {
        throw Error(`LOD${levelIndex} blend bound violation at ${lat},${lon}: ${actual}>${result.errorBoundM}`);
      }
      if (!result.weight) {
        outsideParent++;
        if (result.height !== base.sampleHeight(lat, lon) || result.errorBoundM !== 0) throw Error('Outside parent changed');
      } else weighted++;
      if (!levelIndex && !Object.is(result.height, canonical)) throw Error('Canonical L0 identity changed');
      maximumDifferenceM = Math.max(maximumDifferenceM, actual); maximumBoundM = Math.max(maximumBoundM, result.errorBoundM);
      samples++;
    }
    report.levels.push({ levelIndex, width: asset.width, height: asset.height, samples, outsideParent, weighted,
      maximumDifferenceM, maximumBoundM, sourceGeneration: lod.sourceGeneration,
      artifactSha256: asset.artifactSha256, canonicalPacketSha256: lod.canonicalPacketSha256,
      blendRoundoffM: lod.blendRoundoffM });
  }
  report.canonicalPacketAfter = packetHash(field.gpuPacket(radius));
  if (before !== report.canonicalPacketAfter) throw Error('Canonical GPU/contact source mutated');
  await writeFile(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const match = process.argv.slice(2).join(' ').match(/^--out=(.+)$/);
  if (!match) throw Error('Expected --out=<new absolute JSON file>');
  const report = await runFineReliefRenderLodFixture({ out: match[1] });
  console.log(JSON.stringify({ status: report.status, packetUnchanged: report.canonicalPacketBefore === report.canonicalPacketAfter,
    levels: report.levels }, null, 2));
}
