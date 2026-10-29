(function () {
  /**
   * Browser environment host (Layer 1).
   * Owns DOM/canvas/input/settings presentation; delegates simulation to engine code in app.js.
   * Future: env/metal-host, env/vulkan-host with the same surface API.
   */
  function createWebHost() {
    return {
      layer: window.EngineLayers?.ENVIRONMENT ?? 'environment',
      platform: 'browser',
      bootApp() {
        if (typeof window.__glBrowserAppBoot !== 'function') {
          throw new Error('Engine app bootstrap is not registered');
        }
        return window.__glBrowserAppBoot();
      },
    };
  }

  function bindCharacterAnimUI({ elements, playerCtrl, getThirdPerson, signal }) {
    const wrap = elements.characterAnimWrap || document.getElementById('characterAnimWrap');
    const select = elements.characterAnimSelect || document.getElementById('characterAnimSelect');
    if (!wrap || !select) return;

    function syncVisibility() {
      const show = !!getThirdPerson() && !!playerCtrl.characterLayer?.ready;
      wrap.classList.toggle('hidden', !show);
    }

    function applyPreview() {
      const layer = playerCtrl.characterLayer;
      if (!layer?.setPreviewAnimation) return;
      layer.setPreviewAnimation(select.value || null);
    }

    select.addEventListener('change', applyPreview, { signal });

    return {
      syncVisibility,
      applyPreview,
      setThirdPersonGetter(fn) {
        getThirdPerson = fn;
      },
    };
  }

  function wireSettingsFromEngine(state, elements, hooks = {}) {
    window.EngineSettingsRegistry.bindSettingsToState(state, elements, (field, value) => {
      hooks.onSettingChange?.(field, value);
      if (field === 'thirdPerson') hooks.onThirdPersonChange?.(value);
      if (field === 'characterPreviewAnim') hooks.onCharacterAnimChange?.(value);
    });
  }

  window.EngineBrowserHost = {
    createWebHost,
    bindCharacterAnimUI,
    wireSettingsFromEngine,
  };
})();
