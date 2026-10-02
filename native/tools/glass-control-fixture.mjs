import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../../engine/game/glass-control-frame.mjs';
import { validateGlassSequence } from './glass-sequence-contract.mjs';

export function makeGlassControlFixture() {
  const scene = createGlassLiquidScene();
  const packets = prepareGlassControlFrame(scene, {
    linearVelocity: { x: .12, y: .15, z: .08 },
    angularVelocity: { x: .71, y: .23, z: .37 },
  }, .025);
  return packets.map((parameters, i) => ({
    name: `control-glass-${i}`, observeOnly: true, parameters: Array.from(parameters),
    limits: [scene.count, scene.density.maxWork, 0, 0], positions: Array.from(scene.positions),
    velocities: Array.from(scene.velocities), vesselState: Array.from(scene.initialVessel),
    density: { ...scene.density, bucketCount: 4096 }, expected: [],
    ...(i ? { previousName: `control-glass-${i - 1}` } : {}),
  }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.length === 3) {
    fs.writeFileSync(process.argv[2], JSON.stringify(makeGlassControlFixture()));
  } else if (process.argv.length === 4) {
    console.log(JSON.stringify(validateGlassSequence(JSON.parse(fs.readFileSync(process.argv[2])),
      JSON.parse(fs.readFileSync(process.argv[3])), createGlassLiquidScene().count)));
  } else throw new Error('glass-control-fixture <fixtures.json> [results.json]');
}
