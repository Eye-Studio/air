(function () {
  function resolve({ requested = 'cpu', hasCharacter, override = null }) {
    if (!['cpu', 'gpu'].includes(requested)) throw new TypeError('Unknown character shadow backend');
    if (typeof hasCharacter !== 'boolean') throw new TypeError('Character presence must be boolean');
    if (override !== null && typeof override !== 'boolean') throw new TypeError('Character shadow override must be boolean or null');
    return hasCharacter && (override ?? (requested === 'gpu'));
  }
  window.EngineCharacterShadowBackend = Object.freeze({ resolve });
})();
