(function () {
  function needsGlossy(frame, { forceGlossy = false } = {}) {
    if (typeof forceGlossy !== 'boolean') throw new TypeError('Glossy force must be boolean');
    return forceGlossy || !(Math.fround(frame.enableReflections) < 0.5
      || Math.fround(frame.reflectionBlurMethod) < 0.5);
  }
  function needsIndirect(frame) {
    if (!(Math.fround(frame.renderSolverMode || 0) > 0.5)) return false;
    // Match uniform packing and the shader's f32 addition before i32 conversion.
    const count = Math.trunc(Math.fround(Math.fround(frame.lineLightCount || 0) + 0.5));
    if (!Number.isFinite(count) || count < -2147483648 || count > 2147483647) return true;
    return count < 1;
  }

  function needsCharacterShadow(frame) {
    // Match flags0.y packing; indirect sunlight queries ignore the shadow toggle.
    return !(Math.fround(frame.enableShadows) < 0.5) || needsIndirect(frame);
  }

  function needsSpecular(frame, { primaryWater = true, forceGlossy = false, forceIndirect = false } = {}) {
    if ([primaryWater, forceGlossy, forceIndirect].some(value => typeof value !== 'boolean')) {
      throw new TypeError('Specular capabilities must be boolean');
    }
    // Only an explicitly disabled, dry, non-GI path is an identity operation.
    return primaryWater || forceGlossy || forceIndirect || needsIndirect(frame)
      || !(Math.fround(frame.enableReflections) < 0.5);
  }

  function foldColorPasses(passIds, { skipGlossy = false, skipIndirect = false } = {}) {
    if (!Array.isArray(passIds) || !passIds.every(id => typeof id === 'string')) {
      throw new TypeError('pass list must be strings');
    }
    if (typeof skipGlossy !== 'boolean' || typeof skipIndirect !== 'boolean') {
      throw new TypeError('reflection demand must be boolean');
    }
    const result = [];
    for (let i = 0; i < passIds.length; i++) {
      const id = passIds[i];
      // Only adjacent inverse copies cancel: never cross an unknown consumer.
      if (skipGlossy && skipIndirect && id === 'glossy' && passIds[i + 1] === 'indirect') {
        i++;
      } else if (skipGlossy && id === 'glossy') {
        result.push('glossyCopy');
      } else if (skipIndirect && id === 'indirect') {
        result.push('indirectCopy');
      } else {
        result.push(id);
      }
    }
    return result;
  }
  window.EngineReflectionDemand = Object.freeze({ needsGlossy, needsIndirect, needsCharacterShadow, needsSpecular, foldColorPasses });
})();
