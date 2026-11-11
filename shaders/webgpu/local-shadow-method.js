/** Explicit CPU-only source specialization; never installed in a pass builder.
 * Requires EngineWgslModuleSelector and the canonical local/line chunk factories.
 * A host MUST NOT activate a specialized pipeline unless its uploaded FrameUBO
 * method has the same classify(Math.fround(method)).key. Recompile/cache by key,
 * not by rounded integer quality. No bindings, units, resources or passes change.
 */
(function () {
  function classify(method) {
    if (typeof method !== 'number' || !Number.isFinite(method) || method < 0 || method > 3) {
      throw new Error('Local shadow method requires a finite number in [0, 3]');
    }
    const value = Math.fround(method);
    const headlamp = value < 0.5 ? 'hard' : value < 2.5 ? 'sampled4' : 'analytic';
    const line = value > 2.5 ? 'analytic' : value > 1.5 ? 'sampled3' : 'single';
    return Object.freeze({ headlamp, line, key: `${headlamp}/${line}` });
  }

  function specialize(source, method, entryPoint) {
    const choice = classify(method);
    if (typeof source !== 'string' || typeof entryPoint !== 'string' || !/^[A-Za-z_]\w*$/.test(entryPoint)) {
      throw new Error('Local shadow specialization requires source and entry point');
    }
    const selector = window.EngineWgslModuleSelector;
    if (!selector?.functionRange || !selector?.maskStageComments || !selector?.selectStageModuleSource) {
      throw new Error('Local shadow specialization requires WGSL selector');
    }
    const { functionRange, maskStageComments, selectStageModuleSource } = selector;
    // Validate the complete input (including unused declarations) before folding.
    selectStageModuleSource(source, entryPoint);
    const ray = window.EngineShaderChunks?.webgpuRay;
    let output = source;
    let changed = false;
    for (const [name, factory, fold] of [
      ['headlampShadow', 'createRayShadowLocalWGSL', foldHeadlamp],
      ['lineLightIrradiance', 'createRayLineLightShadingWGSL', foldLine],
    ]) {
      if (!new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(maskStageComments(output))) continue;
      if (typeof ray?.[factory] !== 'function') throw new Error(`Missing canonical chunk: ${factory}`);
      const range = functionRange(output, name);
      const canonical = functionRange(ray[factory](), name).text;
      if (range.text !== canonical) throw new Error(`Local shadow source/guard drift: ${name}`);
      const replacement = fold(range.text, choice, maskStageComments);
      output = output.slice(0, range.start) + replacement + output.slice(range.end);
      changed = true;
    }
    const cleaned = removeDeadLocalGround(output, selector);
    changed ||= cleaned !== output;
    output = cleaned;
    return changed ? selectStageModuleSource(output, entryPoint) : source;
  }

  function removeDeadLocalGround(source, { functionRange, maskStageComments }) {
    if (!/\bfn\s+shadeLocalInternal\s*\(/.test(maskStageComments(source))) return source;
    const range = functionRange(source, 'shadeLocalInternal');
    const syntax = maskStageComments(range.text);
    if (!/\b(?:groundSurface|heightAboveGravityBody)\b/.test(syntax)) return source;
    // The local/solar split leaves this exact pure computation without a reader.
    // Retain pos and every live lighting operation in their original order.
    const dead = `  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
`;
    const at = syntax.indexOf(dead);
    if (at < 0 || syntax.indexOf(dead, at + 1) >= 0 || range.text.slice(at, at + dead.length) !== dead)
      throw new Error('Local shadow dead groundSurface block drift');
    const replacement = range.text.slice(0, at) + range.text.slice(at + dead.length);
    if (/\bgroundSurface\b/.test(maskStageComments(replacement)))
      throw new Error('Local shadow groundSurface has live references');
    return source.slice(0, range.start) + replacement + source.slice(range.end);
  }

  // Only recognize these exact guards. Balanced blocks retain the chosen source
  // verbatim, including nested early returns, visibility tests and sample counts.
  function block(text, guard, mask) {
    const syntax = mask(text);
    const start = syntax.indexOf(guard);
    if (start < 0 || syntax.indexOf(guard, start + 1) >= 0) throw new Error(`Local shadow guard drift: ${guard}`);
    const open = start + guard.length - 1;
    if (syntax[open] !== '{') throw new Error('Local shadow block drift');
    let depth = 1, end = open + 1;
    for (; end < syntax.length && depth; end++) {
      if (syntax[end] === '{') depth++;
      if (syntax[end] === '}') depth--;
    }
    if (depth) throw new Error('Unclosed local shadow block');
    return { start, end, body: text.slice(open + 1, end - 1) };
  }

  function foldHeadlamp(text, choice, mask) {
    const hard = block(text, 'if (u.flags0.z < 0.5) {', mask);
    const sampled = block(text, 'if (u.flags0.z < 2.5) {', mask);
    if (hard.end > sampled.start || text.slice(hard.end, sampled.start).trim()) {
      throw new Error('Local shadow headlamp branch drift');
    }
    const analytic = text.slice(sampled.end, text.lastIndexOf('}'));
    const selected = choice.headlamp === 'hard' ? hard.body
      : choice.headlamp === 'sampled4' ? sampled.body : analytic;
    return text.slice(0, hard.start) + '{' + selected + '\n  }\n}';
  }

  function foldLine(text, choice, mask) {
    const outer = block(text, 'if (allowShadows > 0.5 && u.flags0.y >= 0.5) {', mask);
    const analytic = block(text, 'if (u.flags0.z > 2.5) {', mask);
    const sampled = block(text, 'if (u.flags0.z > 1.5) {', mask);
    const single = block(text, 'else {', mask);
    if (text.slice(analytic.end, sampled.start).trim() !== 'else'
      || text.slice(sampled.end, single.start).trim()
      || text.slice(outer.start + 'if (allowShadows > 0.5 && u.flags0.y >= 0.5) {'.length, analytic.start).trim()
      || text.slice(single.end, outer.end - 1).trim()) {
      throw new Error('Local shadow line branch drift');
    }
    const selected = choice.line === 'analytic' ? analytic.body
      : choice.line === 'sampled3' ? sampled.body : single.body;
    return text.slice(0, analytic.start) + '{' + selected + '\n    }'
      + text.slice(single.end);
  }

  window.EngineLocalShadowMethod = Object.freeze({ classify, specialize });
})();
