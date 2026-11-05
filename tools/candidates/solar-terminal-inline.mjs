// Tools-only structural candidate. This is not a production shader selector.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const context = { window: {} };
runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const store = 'specularStageRecords[recordIndex].leaf.color';
const terminal = `  ${store} = specularSolarLight(leaf, false);`;
const skyCall = 'getSkyColor(leaf.rd)';

function requireShape(condition, message) {
  if (!condition) throw new Error(`Solar terminal inline: ${message}`);
}

function parts(source, name) {
  const range = selector.functionRange(source, name);
  const masked = selector.maskStageComments(range.text);
  const open = masked.indexOf('{');
  return { ...range, header: masked.slice(0, open).trim(), body: range.text.slice(open + 1, -1), open };
}

function identifiers(text) {
  return new Set(text.match(/[A-Za-z_]\w*/g) ?? []);
}

function declared(text) {
  return [...text.matchAll(/\b(?:let|var|const)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/g)].map(match => match[1]);
}

function names(source) {
  return [...selector.maskStageComments(source).matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)].map(match => match[1]);
}

export function inlineSolarTerminal(source) {
  requireShape(typeof source === 'string' && source.length > 0, 'expected nonempty WGSL source');
  // Parse the entire original module before any editing, including dead functions.
  selector.selectStageModuleSource(source, 'specularMain');
  const main = parts(source, 'specularMain');
  const helper = parts(source, 'specularSolarLight');
  const wrapper = parts(source, 'getSkyColor');
  requireShape(/^fn specularMain\(\s*@builtin\(global_invocation_id\)\s+gid:\s*vec3u\s*\)$/.test(main.header), 'unexpected entry signature');
  requireShape(/^fn specularSolarLight\(\s*leaf:\s*SpecularContinuationLeaf,\s*waterMode:\s*bool\s*\)\s*->\s*vec3f$/.test(helper.header), 'unexpected helper signature');
  requireShape(/^fn getSkyColor\(\s*rd:\s*vec3f\s*\)\s*->\s*vec3f$/.test(wrapper.header)
    && /^\s*return\s+getSkyColorInternal\(rd,\s*0\.0\);\s*$/.test(selector.maskStageComments(wrapper.body)), 'sky wrapper is not the exact pure forwarding return');

  const mainMask = selector.maskStageComments(main.body);
  const callOffset = mainMask.indexOf(terminal);
  requireShape(callOffset >= 0 && main.body.slice(callOffset, callOffset + terminal.length) === terminal
    && mainMask.indexOf(terminal, callOffset + 1) < 0, 'expected one exact terminal assignment');
  requireShape(!mainMask.slice(callOffset + terminal.length).trim(), 'entry has work after terminal assignment');
  let depth = 0;
  for (const character of mainMask.slice(0, callOffset)) {
    if (character === '{') depth++;
    if (character === '}') depth--;
  }
  requireShape(depth === 0, 'terminal assignment must be top-level');
  requireShape((mainMask.match(/\bspecularSolarLight\b/g) ?? []).length === 1, 'unexpected helper references in entry');
  requireShape((mainMask.match(/\blet leaf = specularStageRecords\[recordIndex\]\.leaf;/g) ?? []).length === 1,
    'entry must snapshot the original leaf value');
  requireShape((mainMask.match(/\blet recordIndex\s*=/g) ?? []).length === 1, 'recordIndex must be immutable');

  const helperMask = selector.maskStageComments(helper.body);
  const helperIds = identifiers(helperMask);
  // The bypass introduces this callee into the helper/entry lexical scope.
  helperIds.add('getSkyColorInternal');
  const mainDeclarations = ['gid', ...declared(mainMask)];
  requireShape(mainDeclarations.filter(name => name === 'leaf').length === 1, 'leaf declaration collision');
  requireShape(!identifiers(mainMask).has('waterMode'), 'waterMode collision in entry');
  requireShape(!helperIds.has('recordIndex') && !helperIds.has('specularStageRecords'), 'helper captures output identifiers');
  for (const name of mainDeclarations) {
    requireShape(name === 'leaf' || !helperIds.has(name), `entry/helper identifier collision: ${name}`);
  }
  requireShape(!declared(helperMask).some(name => name === 'leaf' || name === 'waterMode'), 'helper parameter collision');
  requireShape(!declared(helperMask).includes('getSkyColorInternal'), 'sky internal callee collision');

  const skyCalls = [...helperMask.matchAll(/\bgetSkyColor\b/g)];
  requireShape(skyCalls.length === 2 && skyCalls.every(match =>
    helper.body.slice(match.index, match.index + skyCall.length) === skyCall), 'expected two exact helper sky calls');
  let body = helper.body;
  for (const match of skyCalls.reverse()) {
    body = body.slice(0, match.index) + 'getSkyColorInternal(leaf.rd, 0.0)' + body.slice(match.index + skyCall.length);
  }
  const bodyMask = selector.maskStageComments(body);
  const returns = [...bodyMask.matchAll(/\breturn\b([^;{}]*);/g)];
  requireShape(returns.length === 5 && (bodyMask.match(/\breturn\b/g) ?? []).length === 5
    && returns.every(match => match[1].trim()), 'expected exactly five value returns');
  const last = returns.at(-1);
  requireShape(!bodyMask.slice(last.index + last[0].length).trim(), 'helper must end in a value return');
  for (const match of returns.reverse()) {
    const expression = body.slice(match.index + 'return'.length, match.index + match[0].length - 1);
    body = body.slice(0, match.index) + `{ ${store} =${expression}; return; }` + body.slice(match.index + match[0].length);
  }
  const replacement = `  {\n    let waterMode = false;${body}\n  }`;
  const offset = main.start + main.open + 1 + callOffset;
  const expanded = source.slice(0, offset) + replacement + source.slice(offset + terminal.length);
  const code = selector.selectStageModuleSource(expanded, 'specularMain');
  const remaining = new Set(names(code));
  requireShape(!remaining.has('specularSolarLight'), 'Solar helper remains reachable');
  return {
    code,
    proof: {
      schema: 1,
      kind: 'tools-only-solar-terminal-inline',
      namedBoundaries: ['specularMain', 'specularSolarLight', 'getSkyColor'],
      changedFunctions: ['specularMain'],
      removedFunctions: names(source).filter(name => !remaining.has(name)),
      returnCount: 5,
      skyForwardCount: 2,
      terminalCallCount: 1,
      sourceSha256: createHash('sha256').update(source).digest('hex'),
      codeSha256: createHash('sha256').update(code).digest('hex'),
      limits: 'Structural evidence only; no WGSL compilation, GPU equality, or compile-time benefit established.',
    },
  };
}
