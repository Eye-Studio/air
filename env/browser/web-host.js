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

  function createSceneHost(createScope, waitForIdle = async () => {}) {
    let current = null;
    let pending = null;
    function start({ canStart = () => true } = {}) {
      if (pending) {
        if (current?.closed) return pending.then(() => start({ canStart }));
        return pending;
      }
      const run = Promise.resolve().then(async () => {
        await waitForIdle();
        if (!canStart()) return { mode: 'cancelled' };
        if (current && !current.closed) return { mode: current.mode };
        const next = createScope();
        current = next;
        await next.ready;
        return { mode: next.mode };
      });
      const settled = run.finally(() => {
        if (pending === settled) pending = null;
      });
      pending = settled;
      return settled;
    }
    return { start };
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
    createSceneHost,
    bindCharacterAnimUI,
    wireSettingsFromEngine,
  };
})();
