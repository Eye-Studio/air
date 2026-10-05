const q = [0, 0, 0, 1];
const dims = [.04, .043, .12, .003];

function fixture(name, { start, velocity, previous = [0, 0, 0], current = previous,
  dt = .01, floor = null, mode = 0, expectedLinear = [0, 0, 0],
  expectedMoment = [0, 0, 0], accepted = true }) {
  return { name, input: new Float32Array([...start, 0, ...velocity, 0,
    ...previous, floor ?? 0, ...q, ...current, floor === null ? 0 : 1,
    ...q, ...dims, dt, .004, .000001, mode]),
  expectedLinear, expectedMoment, accepted };
}

export function makeGlassContactReactionFixtures() {
  return [
    fixture('free-flight', { start: [0, .06, 0], velocity: [.1, 0, 0] }),
    fixture('bottom-impact', { start: [.015, .010, 0], velocity: [0, -1, 0],
      expectedLinear: [0, -1, 0], expectedMoment: [0, 0, -.015] }),
    fixture('inner-wall-impact', { start: [.025, .06, 0], velocity: [1, 0, 0],
      dt: .02, expectedLinear: [1, 0, 0], expectedMoment: [0, 0, -.06] }),
    fixture('floor-is-not-vessel', { start: [.1, .012, 0], velocity: [0, -1, 0],
      floor: 0, dt: .02 }),
    fixture('moving-bottom', { start: [1.015, .010, 0], velocity: [0, -1, 0],
      previous: [1, 0, 0], current: [1, .002, 0], expectedLinear: [0, -1.2, 0],
      expectedMoment: [0, 0, -1.218] }),
    fixture('solver-origin-moment', { start: [1.015, .260, -.5], velocity: [0, -1, 0],
      previous: [1, .25, -.5], expectedLinear: [0, -1, 0],
      expectedMoment: [-.5, 0, -1.015] }),
    fixture('final-wall-projection', { start: [.036, .06, 0], velocity: [1, 0, 0],
      mode: 1, expectedLinear: [1, 0, 0], expectedMoment: [0, 0, -.06] }),
    fixture('final-floor-projection', { start: [.1, .004, 0], velocity: [0, -1, 0],
      floor: 0, mode: 1 }),
    fixture('failed-overlap-has-no-reaction', { start: [.041, .06, 0],
      velocity: [1, 0, 0], accepted: false }),
    fixture('two-events-use-distinct-impact-points', { start: [.025, .020, 0],
      velocity: [1, -1, 0], dt: .02, expectedLinear: [1, -1, 0],
      expectedMoment: [0, 0, -.044996] }),
    fixture('partial-contact-budget-failure-is-zero', { start: [.025, .020, 0],
      velocity: [1, -1, 0], dt: .02, mode: 2, accepted: false }),
  ];
}

export const glassContactReactionEntry = `
@group(0) @binding(0) var<storage, read> probeInput: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> probeOutput: array<vec4f>;
@compute @workgroup_size(1)
fn contactReactionProbe() {
  let control = probeInput[7];
  let motion = GlassMotion(probeInput[2].xyz, probeInput[3], probeInput[4].xyz,
    probeInput[5], probeInput[6]);
  let floor = vec2f(probeInput[2].w, probeInput[4].w);
  var result: GlassContactResult;
  if (control.w == 1.0) {
    let derived = glassDeriveMotion(motion, control.x, control.z);
    result = liquidWorldProjectFinalVelocity(probeInput[0].xyz, probeInput[1].xyz,
      derived, glassParseDims(probeInput[6]), control.y, control.z, 0u, floor);
  } else {
    result = resolveLiquidWorldContact(probeInput[0].xyz, probeInput[1].xyz,
      control.x, control.y, motion, control.z, select(4096u, 1u, control.w == 2.0), floor);
  }
  probeOutput[0] = vec4f(result.position, f32(result.ok));
  probeOutput[1] = vec4f(result.velocity, f32(result.work));
  probeOutput[2] = vec4f(result.reactionDeltaVelocity, 0.0);
  probeOutput[3] = vec4f(result.reactionMoment, 0.0);
}
`;

export function validateGlassContactReaction(fixture, actual) {
  if (!(actual instanceof Float32Array) || actual.length !== 16
    || !Array.from(actual).every(Number.isFinite)) throw Error(`${fixture.name}: invalid output`);
  if (actual[3] !== Number(fixture.accepted)) throw Error(`${fixture.name}: wrong acceptance`);
  for (const [base, expected, name] of [[8, fixture.expectedLinear, 'linear'],
    [12, fixture.expectedMoment, 'moment']]) {
    for (let k = 0; k < 3; k++) {
      const tolerance = expected[k] === 0 ? 2e-7 : 2e-5 * Math.max(.01, Math.abs(expected[k]));
      if (Math.abs(actual[base + k] - expected[k]) > tolerance)
        throw Error(`${fixture.name}: ${name}[${k}] ${actual[base + k]} != ${expected[k]}`);
    }
    if (actual[base + 3] !== 0) throw Error(`${fixture.name}: nonzero padding`);
  }
  if (!fixture.accepted && [...actual.slice(8)].some(x => x !== 0))
    throw Error(`${fixture.name}: failed contact leaked reaction`);
  return { name: fixture.name, passed: true, accepted: fixture.accepted,
    linear: Array.from(actual.slice(8, 11)), moment: Array.from(actual.slice(12, 15)),
    position: Array.from(actual.slice(0, 3)), velocity: Array.from(actual.slice(4, 7)), work: actual[7] };
}
