import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import init, {RocketFlight, step_rocket_attitude} from '../assets/physics/rocket-flight/rocket-flight.js';
import initJolt from 'jolt-physics';
import {createRocketMissionSpec, ROCKET_SITE} from '../engine/game/rocket-mission-spec.mjs';
import {createRocketControlStep} from '../engine/game/rocket-controls-kernel.mjs';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
import {createRocketFlightSession} from '../engine/game/rocket-flight-session.mjs';
import {createRocketPadContacts, rocketContactCloud} from '../engine/physics/rocket-pad-contacts.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const vector = ([x, y, z]) => ({x, y, z});
const sourcePaths = [
  'engine/world.js', 'engine/bodies.js', 'engine/scene.js',
  'engine/game/rocket-mission-spec.mjs', 'engine/game/rocket-flight-runtime.mjs',
  'engine/game/rocket-flight-session.mjs', 'engine/game/rocket-controls-kernel.mjs',
  'engine/game/rocket-flight-controls.mjs', 'engine/physics/rocket-pad-contacts.mjs',
  'engine/physics/rocket-contact-world.mjs', 'assets/physics/rocket-flight/rocket-flight.js',
  'assets/physics/rocket-flight/rocket-flight_bg.wasm', 'assets/models/rocket/flight-mesh.json',
];

export function summarizeMs(samples) {
  if (!Array.isArray(samples) || samples.some(n => !Number.isFinite(n) || n < 0)) {
    throw TypeError('Timing samples must be finite nonnegative milliseconds');
  }
  const sorted = samples.slice().sort((a, b) => a - b);
  const quantile = q => sorted.length ? sorted[Math.ceil(q * sorted.length) - 1] : null;
  return {calls: sorted.length, medianMs: quantile(.5), p95Ms: quantile(.95),
    totalMs: samples.reduce((sum, value) => sum + value, 0)};
}

export function validateBudget({warmupFrames = 60, sampleFrames = 60} = {}) {
  if (!Number.isInteger(warmupFrames) || warmupFrames < 1 ||
      !Number.isInteger(sampleFrames) || sampleFrames < 1 ||
      2 * (warmupFrames + sampleFrames) > 240) {
    throw RangeError('Require positive integer warmup/sample frames and <=240 total frames');
  }
  return {warmupFrames, sampleFrames};
}

/** CPU-only production simulation owners; no renderer, DOM, child process or native substitute. */
export async function profileRocketIdle(options = {}) {
  const {warmupFrames, sampleFrames} = validateBudget(options);
  const bytes = new Map();
  const hashes = {};
  for (const path of sourcePaths) {
    const data = await readFile(new URL('../' + path, import.meta.url));
    bytes.set(path, data);
    hashes[path] = sha256(data);
  }
  const joltURL = import.meta.resolve('jolt-physics');
  hashes.joltModule = sha256(await readFile(new URL(joltURL)));
  const context = vm.createContext({window: {}});
  for (const name of ['world', 'bodies', 'scene']) {
    vm.runInContext(bytes.get(`engine/${name}.js`).toString(), context);
  }
  const {EngineWorld: world, EngineBodies: bodies, EngineScene: scenes} = context.window;
  const body = bodies.createDefaultWorld().primaryContext;
  const scene = scenes.createDefaultScene({sceneMode: 'earth', spawnMode: 'surface', maxSpheres: 32,
    playerIndex: 0, bodyCenter: body.center, bodyRadius: body.radius,
    normalize3: world.normalize3, sceneSeed: 0x414952});
  const anchor = scene.localSurfacePoint(...ROCKET_SITE.vehicle);
  const up = world.getUpAt(anchor, body.center);
  const right = world.normalize3(world.projectOnTangent(scene.startFrame.east, up));
  const mission = createRocketMissionSpec({body, anchor, up, right});
  const packet = JSON.parse(bytes.get('assets/models/rocket/flight-mesh.json'));
  if (packet.triangleCount !== 9040 || packet.meshes[0].indices.length !== 9040 * 3) {
    throw Error('Requires actual 9040-triangle rocket mesh');
  }
  // Same full authored-pivot cloud as tools/rocket-contact-fixture.mjs, not a box proxy.
  const cloud = rocketContactCloud(packet.meshes[0], mission.contact.pivot);
  if (cloud.length <= 1000) throw Error('Requires full source contact cloud');
  await init({module_or_path: bytes.get('assets/physics/rocket-flight/rocket-flight_bg.wasm')});
  const Jolt = await initJolt();
  const cases = [];
  for (const running of [false, true]) {
    let samples = {}, counts = {}, collecting = false;
    const measure = (name, fn) => {
      if (!collecting) return fn();
      const start = performance.now();
      try { return fn(); }
      finally { (samples[name] ??= []).push(performance.now() - start); }
    };
    const count = name => { counts[name] = (counts[name] ?? 0) + 1; };
    // Wrap only this injected interface's owned instance, never shared Jolt prototypes.
    const injectedJolt = Object.create(Jolt);
    injectedJolt.JoltInterface = new Proxy(Jolt.JoltInterface, {
      construct(target, args) {
        const instance = new target(...args);
        const step = instance.Step;
        instance.Step = function(...stepArgs) {
          return measure('joltStep', () => {
            const result = step.apply(this, stepArgs);
            count('successfulJoltSteps');
            return result;
          });
        };
        return instance;
      },
    });
    class MeasuredFlight extends RocketFlight {
      advance(...args) {
        return measure('wasmAdvance', () => {
          const result = super.advance(...args);
          count('successfulFlightSteps');
          return result;
        });
      }
      snapshot() { return measure('wasmSnapshot', () => super.snapshot()); }
      components() { return measure('wasmComponents', () => super.components()); }
    }
    const contacts = createRocketPadContacts({Jolt: injectedJolt, parts: [cloud],
      massKg: mission.contact.mass_kg, origin: mission.contact.origin,
      right: mission.right, up: mission.forward});
    const controls = createRocketControlStep(step_rocket_attitude);
    let runtime, session;
    try {
      runtime = createRocketFlightRuntime({RocketFlight: MeasuredFlight,
        controlStep: (...args) => measure('wasmControls', () => controls(...args)),
        body: mission.body, state: mission.state, components: mission.components,
        aerodynamics: mission.aerodynamics, maxAngularSpeed: mission.max_angular_speed,
        orientation: {right: vector(mission.right), forward: vector(mission.forward), up: vector(mission.up)},
        contacts: {dispose: () => contacts.dispose(), resolve(args) {
          return measure('contactsResolve', () => {
            count('contactAttempts');
            const result = contacts.resolve(args);
            if (result !== null) count('touchingCorrections');
            return result;
          });
        }}});
      session = createRocketFlightSession({runtime: {
        advance: (...args) => measure('runtimeAdvance', () => runtime.advance(...args)),
        snapshot: () => runtime.snapshot(), dispose: () => runtime.dispose(),
      }});
      session.setRunning(running);
      session.tick(0); // Establish clock without spending a simulation step.
      const initial = session.snapshot();
      const frameMs = 1000 / 60;
      let warmupCounts;
      for (let frame = 1; frame <= warmupFrames + sampleFrames; frame++) {
        if (frame === warmupFrames + 1) {
          warmupCounts = {...counts}; counts = {}; samples = {}; collecting = true;
        }
        measure('sessionTick', () => session.tick(frame * frameMs));
        measure('sessionSnapshot', () => session.snapshot());
        measure('runtimeSnapshot', () => runtime.snapshot());
      }
      collecting = false;
      const final = session.snapshot();
      const snapshot = final.frame.vehicle.snapshot;
      // Double body-relative subtraction before projection to pad-local coordinates.
      const localPosition = [mission.right, mission.forward].map(axis =>
        axis.reduce((sum, value, i) => sum + value * (snapshot[1 + i] - mission.contact.origin[i]), 0));
      cases.push({name: running ? 'running-throttle-zero-pad' : 'paused-idle',
        warmupCounts, measuredCounts: counts,
        timings: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summarizeMs(values)])),
        rawSamples: samples,
        initialTimeSeconds: initial.frame.timeSeconds, finalTimeSeconds: final.frame.timeSeconds,
        initialFuelKg: initial.frame.vehicle.components[2], finalFuelKg: final.frame.vehicle.components[2],
        finalRunning: final.running, finalPausedReason: final.pausedReason,
        finalPadRightM: localPosition[0], finalPadHeightM: localPosition[1],
        finalSpeedMps: Math.hypot(...snapshot.slice(4, 7)),
        finalSnapshot: [...snapshot], finalComponents: [...final.frame.vehicle.components]});
    } finally {
      if (session) session.dispose();
      else if (runtime) runtime.dispose();
      else contacts.dispose();
    }
  }
  return {schemaVersion: 1, environment: {node: process.version, platform: process.platform,
    arch: process.arch, joltModuleURL: joltURL}, hashes,
    input: {seed: 0x414952, missionHash: sha256(JSON.stringify(mission)),
      cloudHash: sha256(JSON.stringify(cloud)), triangles: packet.triangleCount, cloudPoints: cloud.length,
      warmupFrames, sampleFrames, totalFrames: 2 * (warmupFrames + sampleFrames),
      frameDtSeconds: 1 / 60, simulationDtSeconds: mission.step, throttle: 0},
    cases, tolerances: {supportHeightM: .01, residualSpeedMps: .1, timeSeconds: 1e-12,
      fuelKg: 0}, limitations: [
      'Inclusive nested timings include instrumentation overhead; do not sum them.',
      'Headless Node simulation only: no DOM, plume, render capture, GPU, native or browser frame costs.',
      'No attribution of the reported 3 FPS; native comparison and actual view belong to coordinator.',
    ], sourceNotes: [
      'Paused tick and session.snapshot each structuredClone the accepted frame (rocket-flight-session.mjs publish).',
      'Running runtime publishes a clone and session publishes another; each contact propagation reads before/predicted WASM snapshots.',
      'Contact world resubmits pose/velocity, scales mass, activates body and allocates four Jolt vectors each step even at zero throttle.',
    ]};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  profileRocketIdle().then(report => process.stdout.write(JSON.stringify(report) + '\n')).catch(error => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
