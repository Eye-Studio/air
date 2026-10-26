import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {buildRocketContactFixture} from '../tools/rocket-contact-fixture.mjs';
import {rocketContactCloud} from '../engine/physics/rocket-pad-contacts.mjs';
import {ROCKET_MESH_PIVOT, ROCKET_SIMULATION_STEP} from '../engine/game/rocket-mission-spec.mjs';
import {ROCKET_PAD_HALF_EXTENT_M} from '../engine/physics/rocket-contact-world.mjs';

const run = promisify(execFile);
const toolURL = new URL('../tools/rocket-contact-fixture.mjs', import.meta.url);
const fixture = await buildRocketContactFixture();
const byName = name => fixture.cases.find(entry => entry.name === name);
function finiteVector(value, size) {
  assert.equal(value.length, size);
  assert.ok(value.every(v => typeof v === 'number' && Number.isFinite(v)));
}

test('fixture preserves actual 9040-triangle source cloud without normalization', async () => {
  const packet = JSON.parse(await readFile(new URL('../assets/models/rocket/flight-mesh.json', import.meta.url), 'utf8'));
  assert.equal(packet.triangleCount, 9040);
  assert.equal(packet.meshes[0].indices.length / 3, 9040);
  assert.equal(fixture.schema_version, 1);
  assert.equal(fixture.parts.length, 1);
  assert.ok(fixture.parts[0].length > 1000);
  assert.deepEqual(fixture.parts[0], rocketContactCloud(packet.meshes[0], ROCKET_MESH_PIVOT));
  for (const point of fixture.parts[0]) finiteVector(point, 3);
  assert.equal(Math.min(...fixture.parts[0].map(p => p[1])), -22.5);
});

test('cases have strict finite schema and real touch/miss outcomes', () => {
  assert.equal(fixture.cases.length, 7);
  assert.equal(new Set(fixture.cases.map(c => c.name)).size, 7);
  for (const entry of fixture.cases) {
    assert.deepEqual(Object.keys(entry).sort(), ['name', 'dt', 'position', 'rotation', 'velocity', 'mass_kg', 'expected'].sort());
    assert.equal(entry.dt, ROCKET_SIMULATION_STEP);
    finiteVector(entry.position, 3);
    finiteVector(entry.rotation, 4);
    finiteVector(entry.velocity, 3);
    assert.ok(Number.isFinite(entry.mass_kg) && entry.mass_kg > 0);
    assert.ok(Math.abs(Math.hypot(...entry.rotation) - 1) < 1e-12);
    assert.deepEqual(Object.keys(entry.expected).sort(), ['position', 'touching', 'velocity']);
    finiteVector(entry.expected.position, 3);
    finiteVector(entry.expected.velocity, 3);
    assert.equal(typeof entry.expected.touching, 'boolean');
  }
  assert.ok(fixture.cases.some(c => c.expected.touching));
  assert.ok(fixture.cases.some(c => !c.expected.touching));
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)), fixture);
});

test('source contact, CCD, lift, finite pad, rotated source support and mass cases', () => {
  const down = byName('source-hull-downward');
  assert.deepEqual(down.position, [0, 22.5, 0]);
  assert.deepEqual(down.velocity, [0, -1, 0]);
  assert.ok(down.expected.touching);
  assert.ok(down.expected.velocity[1] > -0.1);
  const ccd = byName('high-speed-downward-ccd');
  assert.ok(ccd.position[1] + ccd.velocity[1] * ccd.dt < 0);
  assert.ok(ccd.expected.position[1] >= 22.49);
  assert.ok(ccd.expected.velocity[1] > -1);
  const lift = byName('up-lift');
  assert.ok(lift.expected.position[1] > lift.position[1]);
  assert.ok(lift.expected.velocity[1] > 9.9);
  const miss = byName('far-outside-pad-miss');
  assert.equal(ROCKET_PAD_HALF_EXTENT_M, 512);
  assert.ok(Math.min(...fixture.parts[0].map(p => p[0] + miss.position[0])) > ROCKET_PAD_HALF_EXTENT_M);
  assert.equal(miss.expected.touching, false);
  assert.ok(Math.abs(miss.expected.position[1] - (miss.position[1] - miss.dt)) < 1e-5);
  assert.deepEqual(miss.expected.velocity, miss.velocity);
  const tilted = byName('tilted-25deg-source-bottom');
  const [,, z, w] = tilted.rotation;
  assert.ok(Math.abs(2 * Math.atan2(z, w) - 25 * Math.PI / 180) < 1e-12);
  const minY = Math.min(...fixture.parts[0].map(([x, y]) => 2 * z * w * x + (1 - 2 * z * z) * y));
  assert.ok(Math.abs(tilted.position[1] + minY) < 1e-12);
  assert.ok(tilted.expected.position[1] + minY >= -0.01);
  assert.equal(byName('changed-mass-100000').mass_kg, 100000);
  assert.notEqual(down.mass_kg, 100000);
});

test('fresh isolated solver runs are deterministic', async () => {
  assert.deepEqual(await buildRocketContactFixture(), fixture);
});

test('import is silent; CLI emits only reference JSON from an unrelated cwd', async () => {
  const options = {cwd: fileURLToPath(new URL('..', toolURL)), maxBuffer: 4 * 1024 * 1024, timeout: 60000};
  const imported = await run(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(toolURL.href)})`], options);
  assert.equal(imported.stdout, '');
  assert.equal(imported.stderr, '');
  const cli = await run(process.execPath, [fileURLToPath(toolURL)], {...options, cwd: fileURLToPath(new URL('../tests/', toolURL))});
  assert.equal(cli.stderr, '');
  assert.deepEqual(JSON.parse(cli.stdout), fixture);
});
