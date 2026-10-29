(function () {
  const STORAGE_KEY = 'glActiveScene';
  const teardownJobs = new Set();
  let teardownError = null;
  let leaving = false;
  let navigationRevision = 0;
  function trackTeardown(promise) {
    const job = Promise.resolve(promise);
    teardownJobs.add(job);
    job.then(() => teardownJobs.delete(job), error => {
      teardownError = error;
      teardownJobs.delete(job);
    });
    return job;
  }
  async function whenIdle() {
    while (teardownJobs.size) await Promise.allSettled([...teardownJobs]);
    if (teardownError) throw teardownError;
  }
  const SCENES = new Set(['earth', 'rocket', 'orbit', 'lake', 'lab-room', 'glass-liquid']);
  const groundRoute = /^\/ground(?:\/|$)/.test(location.pathname);
  const initialUrl = new URL(location.href);
  const documentOwnsGlass = initialUrl.searchParams.get('scene') === 'glass-liquid'
    || (!groundRoute && sessionStorage.getItem(STORAGE_KEY) === 'glass-liquid');
  if (groundRoute) {
    const scene = initialUrl.searchParams.get('scene');
    if (SCENES.has(scene)) sessionStorage.setItem(STORAGE_KEY, scene);
    else sessionStorage.removeItem(STORAGE_KEY);
  }

  // Restore before app reads inputs. Menu settings use the same controls without
  // starting a renderer; only registered non-secret settings are persisted.
  const settingsUI = window.EngineSettingsUI.createSettingsUI();
  const settingIds = new Set([
    ...window.EngineSettingsRegistry.SETTING_BINDINGS.map(binding => binding.id),
    ...window.EngineWaterWeatherControls.CONTROLS.map(control => control.id),
    'physicsBackend',
  ]);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('groundSettings') || '{}') || {}; } catch {}
  if (typeof saved !== 'object' || Array.isArray(saved)) saved = {};
  for (const id of settingIds) {
    const input = document.getElementById(id);
    const value = saved[id];
    if (!input || value === undefined) continue;
    if (input.type === 'checkbox') {
      if (typeof value === 'boolean') input.checked = value;
    } else if (input.tagName === 'SELECT') {
      if ([...input.options].some(option => option.value === value)) input.value = value;
    } else if (input.type === 'range' && Number.isFinite(Number(value))) {
      input.value = String(Math.max(Number(input.min), Math.min(Number(input.max), Number(value))));
    }
    input.dispatchEvent(new Event('input'));
  }
  const saveSetting = event => {
    const input = event.target;
    if (!settingIds.has(input.id)) return;
    saved[input.id] = input.type === 'checkbox' ? input.checked : input.value;
    localStorage.setItem('groundSettings', JSON.stringify(saved));
    if (input.id === 'physicsBackend') localStorage.setItem('physicsBackendMode', input.value);
    if (input.id === 'targetFps') localStorage.setItem('targetFps', input.value);
  };
  settingsUI.elements.controlsPanel.addEventListener('input', saveSetting);
  settingsUI.elements.controlsPanel.addEventListener('change', saveSetting);

  function show() {
    const menu = document.getElementById('sceneMenu');
    if (menu) menu.classList.remove('hidden');
    document.body.classList.add('menu-mode');
    document.querySelector('[data-scene-id]')?.focus({ preventScroll: true });
  }

  function hide() {
    const menu = document.getElementById('sceneMenu');
    if (menu) menu.classList.add('hidden');
    document.body.classList.remove('menu-mode');
  }

  async function navigateAfterTeardown(navigate, link) {
    if (leaving) return;
    leaving = true;
    const status = document.getElementById('sceneExitStatus');
    returnToMenu();
    const revision = navigationRevision;
    let completed = false;
    link?.setAttribute('aria-busy', 'true');
    status.textContent = 'Завершаем работу GPU перед переходом…';
    try {
      await whenIdle();
      if (revision !== navigationRevision) return;
      await navigate(() => revision === navigationRevision);
      completed = true;
    } catch (error) {
      status.textContent = 'Ошибка завершения GPU. Переход отменён, чтобы не выгружать занятое устройство.';
      console.error('Scene exit failed:', error);
    } finally {
      leaving = false;
      link?.removeAttribute('aria-busy');
      if (completed && revision === navigationRevision) status.textContent = '';
    }
  }
  function pickScene(sceneId) {
    if (!SCENES.has(sceneId)) return;
    return navigateAfterTeardown(async canStart => {
      sessionStorage.setItem(STORAGE_KEY, sceneId);
      if (groundRoute) {
        const url = new URL(location.href);
        // Menu choices leave fixed QA views; geographic inputs belong only to Earth.
        url.searchParams.delete('qa');
        if (sceneId !== 'earth') {
          for (const key of ['spawnLat', 'spawnLon', 'geoLat', 'geoLon', 'geoHeight', 'geoSun']) {
            url.searchParams.delete(key);
          }
        }
        url.searchParams.set('scene', sceneId);
        const host = window.EngineBrowserSceneHost;
        // Glass still owns a separate auto-starting host and GPU lifetime.
        if (!documentOwnsGlass && sceneId !== 'glass-liquid' && host?.start) {
          history.replaceState(null, '', url.href);
          await host.start({ canStart });
        } else location.assign(url.href);
      } else location.reload();
    });
  }

  function returnToMenu() {
    navigationRevision += 1;
    sessionStorage.removeItem(STORAGE_KEY);
    if (groundRoute) {
      const url = new URL(location.href);
      url.searchParams.delete('scene');
      history.replaceState(null, '', url.href);
    }
    show();
    window.dispatchEvent(new Event('air:return-to-menu'));
  }

  function wire() {
    document.getElementById('leaveGroundBtn')?.addEventListener('click', async event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const link = event.currentTarget;
      await navigateAfterTeardown(() => location.assign(link.href), link);
    });
    document.getElementById('menuSettingsBtn')?.addEventListener('click', () => {
      settingsUI.elements.settingsBtn.click();
      settingsUI.elements.closeSettingsBtn.focus();
    });
    document.addEventListener('keydown', event => {
      if (event.code === 'Escape' && !settingsUI.elements.controlsPanel.classList.contains('hidden')) {
        settingsUI.elements.closeSettingsBtn.click();
        document.getElementById('menuSettingsBtn')?.focus();
      }
    });
    document.querySelectorAll('[data-scene-id]').forEach((btn) => {
      btn.addEventListener('click', () => pickScene(btn.dataset.sceneId));
    });
    const backBtn = document.getElementById('backToMenuBtn');
    if (backBtn) backBtn.addEventListener('click', returnToMenu);
    // The experimental host skips ordinary app boot, including its HUD setup.
    // Keep the exit available even when GPU initialization fails.
    if (sessionStorage.getItem(STORAGE_KEY) === 'glass-liquid') {
      backBtn?.classList.remove('hidden');
      for (const button of document.querySelectorAll('#hudTop > button')) {
        if (button !== backBtn) button.classList.add('hidden');
      }
      for (const id of ['cameraHud', 'fpsHud', 'terrainDebugHud', 'clockHud']) {
        document.getElementById(id)?.classList.add('hidden');
      }
      document.addEventListener('keydown', event => {
        if (event.code === 'Escape' && !event.repeat) {
          event.preventDefault();
          returnToMenu();
        }
      });
    }
  }

  document.addEventListener('DOMContentLoaded', wire);

  window.EngineSceneMenu = {
    trackTeardown,
    whenIdle,
    show,
    hide,
    pickScene,
    returnToMenu,
  };
})();
