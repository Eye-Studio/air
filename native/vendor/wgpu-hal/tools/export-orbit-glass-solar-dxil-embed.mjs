import { exportOrbitGlassSolarDxilEmbed, ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_ENV } from '../../../../tools/helpers/dx12-orbit-glass-solar-dxil-embed.mjs';

const outDir = process.argv[2];
if (!outDir) {
  throw new Error('Usage: node export-orbit-glass-solar-dxil-embed.mjs OUT_DIR');
}
const embedSource = process.env[ORBIT_GLASS_SOLAR_DXIL_EMBED_BUILD_ENV]?.trim() || '';
const receipt = exportOrbitGlassSolarDxilEmbed(outDir, embedSource || null);
if (receipt.active) {
  process.stdout.write(`orbit glassSolar DXIL embed active: dxil_bytes=${receipt.dxilByteLength}\n`);
} else {
  process.stdout.write('orbit glassSolar DXIL embed stub (build env unset)\n');
}