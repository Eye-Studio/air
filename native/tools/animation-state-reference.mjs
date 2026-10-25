import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Execute the production selector, not a second JS implementation of it.
const source = readFileSync(new URL('../../engine/character/index.js', import.meta.url), 'utf8');
const start = source.indexOf('let locomotionMode =');
const end = source.indexOf('\nfunction dot3', start);
if (start < 0 || end < 0) throw new Error('Character animation selector not found');
const constants = ['WALK_ENTER_SPEED', 'WALK_EXIT_SPEED'].map(name => {
  const declaration = source.match(new RegExp(`const ${name} = [^;]+;`));
  if (!declaration) throw new Error(`Missing ${name}`);
  return declaration[0];
}).join('\n');
const context = vm.createContext({});
vm.runInContext(`${constants}\n${source.slice(start, end)}\nthis.select = resolveAnimState;`, context);
const sequences = [];
for (const dt of [1/30, 1/60, 1/120, 1/240]) {
  vm.runInContext("locomotionMode = 'idle';", context);
  let airTime = 0, boost = 0;
  const frames = [];
  const add = ({grounded = true, moving = true, sprint = false, vertical = 0, speed = 0, jump = false}) => {
    if (jump) boost = 0.45;
    boost = Math.max(0, boost - dt);
    airTime = grounded ? 0 : airTime + dt;
    const expected = context.select({isGrounded: grounded, hasMoveInput: moving, isSprinting: sprint,
      verticalSpeed: vertical, horizontalSpeed: speed, jumpBoostActive: boost > 0, airTime});
    frames.push({dt, grounded, moving, sprint, vertical, speed, jump, expected});
  };
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const speed of [0, .12, .45, .450001, .3, .12, .119999, 1.2, 1.200001, 4]) {
      for (const sprint of [false, true]) add({speed, sprint});
    }
    // Standing and running jumps, descent, loss of support, then landing below entry speed.
    for (const speed of [0, 1.2, 1.200001, 4]) {
      for (let i = 0; i < Math.ceil(0.9/dt); i++) {
        add({grounded: false, speed, jump: i === 0, vertical: 2.5 - i*dt*8});
      }
      add({speed: .3});
      add({speed: .5});
      add({speed: .2});
      add({speed: 2, moving: false});
    }
  }
  sequences.push(frames);
}
console.log(JSON.stringify(sequences));
