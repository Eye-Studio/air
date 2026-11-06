// QA foundation for persistent ray work. No renderer registration or GPU queue.
const fields = Object.freeze({ miss: 'f32', ro: 'vec3f', rd: 'vec3f', tEnter: 'f32', tExit: 'f32',
  rdLen: 'f32', tangentSpeed: 'f32', stepLimit: 'i32', t: 'f32', trace: 'vec4f', f: 'f32', retryConservative: 'bool' });
const names = Object.keys(fields);
const token = new RegExp(`\\b(${names.join('|')})\\b`, 'g');
const loopAnchor = 'for (var i = 0; i < stepLimit; i = i + 1) {';
const helpers = ['GlobalReliefStepperState', 'initGlobalReliefStepper', 'advanceGlobalReliefStepper', 'intersectGlobalReliefStepped'];
const check = (ok, message) => { if (!ok) throw Error(message); };

export function maskWgslComments(code) {
  const chars = code.split('');
  let depth = 0, line = false;
  for (let i = 0; i < code.length; i++) {
    const pair = code.slice(i, i + 2), c = code[i];
    if (line) { if (c === '\n') line = false; else chars[i] = ' '; continue; }
    if (pair === '/*') { depth++; chars[i] = chars[++i] = ' '; continue; }
    if (depth) {
      if (pair === '*/') { depth--; chars[i] = chars[++i] = ' '; }
      else if (c !== '\n') chars[i] = ' ';
      continue;
    }
    if (pair === '//') { line = true; chars[i] = chars[++i] = ' '; }
  }
  check(depth === 0, 'Unterminated root comment');
  return chars.join('');
}
function blockEnd(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    if (code[i] === '}' && --depth === 0) return i;
  }
  throw Error('Unterminated root block');
}

export function redirectGlobalReliefStepperCalls(source, functionRange) {
  const range = functionRange(source, 'intersectGlobalReliefDistance');
  check(range && source.slice(range.start, range.end) === range.text, 'Canonical root range required');
  const name = 'intersectGlobalReliefDistance';
  const calls = [...maskWgslComments(source).matchAll(/\bintersectGlobalReliefDistance\s*\(/g)]
    .filter(match => match.index < range.start || match.index >= range.end);
  check(calls.length > 0, 'Actual root caller required');
  let result = source;
  for (const match of calls.reverse()) {
    result = result.slice(0, match.index) + 'intersectGlobalReliefStepped' + result.slice(match.index + name.length);
  }
  return result;
}

/** Derive both phases from the canonical function, without a second root formula. */
export function createGlobalReliefStepper(source, functionRange) {
  check(typeof source === 'string' && typeof functionRange === 'function', 'Root source and functionRange required');
  check(!helpers.some(name => new RegExp(`\\b${name}\\b`).test(source)), 'Fresh root source required');
  const range = functionRange(source, 'intersectGlobalReliefDistance');
  check(range && source.slice(range.start, range.end) === range.text, 'Canonical root range required');
  const code = maskWgslComments(range.text);
  check(code.startsWith('fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {'), 'Canonical root signature');
  check(code.split(loopAnchor).length === 2, 'Canonical bounded root loop required');
  const start = code.indexOf(loopAnchor), open = start + loopAnchor.length - 1, end = blockEnd(code, open);
  check(/^\s*return miss;\s*}\s*$/.test(code.slice(end + 1)), 'Canonical root exhaustion required');
  let prefix = code.slice(code.indexOf('{') + 1, start);
  let body = code.slice(open + 1, end);
  check(!/\b(?:for|while|loop|break|i)\b/.test(body), 'Nested root loops or iteration-dependent body unsupported');
  check(!/\b(?:state|result|done|iteration)\b/.test(prefix + body), 'Reserved stepper local collision');
  for (const [, name] of prefix.matchAll(/\b(?:var|let)\s+(\w+)\b/g)) {
    if (new RegExp(`\\b${name}\\b`).test(body)) check(names.includes(name), `Unspecified persistent root local: ${name}`);
  }
  const declarations = new RegExp(`\\b(?:var|let)\\s+(${names.join('|')})\\s*=`, 'g');
  prefix = prefix.replace(declarations, '$1 =').replace(token, name => `state.${name}`)
    .replace(/\breturn\s+([^;]+);/g, (_, expression) => `state.result = ${expression}; state.done = 1u; return state;`);
  body = body.replace(token, name => `(*state).${name}`)
    .replace(/\breturn\s+([^;]+);/g, (_, expression) => `(*state).result = ${expression}; (*state).done = 1u; return;`)
    .replace(/\bcontinue\s*;/g, 'return;');
  return source + `
struct GlobalReliefStepperState {
  ${Object.entries(fields).map(([name, type]) => `${name}: ${type},`).join('\n  ')}
  iteration: i32, done: u32, result: f32,
}
fn initGlobalReliefStepper(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> GlobalReliefStepperState {
  var state: GlobalReliefStepperState;
  state.ro = ro; state.rd = rd;
  ${prefix}
  state.result = state.miss;
  return state;
}
fn advanceGlobalReliefStepper(state: ptr<function, GlobalReliefStepperState>) {
  if ((*state).done != 0u) { return; }
  if ((*state).iteration >= (*state).stepLimit) { (*state).done = 1u; return; }
  (*state).iteration = (*state).iteration + 1;
  ${body}
}
fn intersectGlobalReliefStepped(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  var state = initGlobalReliefStepper(ro, rd, minT, maxT);
  loop {
    if (state.done != 0u) { break; }
    advanceGlobalReliefStepper(&state);
  }
  return state.result;
}
`;
}
