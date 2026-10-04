(function () {
  const STORAGE_KEY = 'glActiveScene';

  function show() {
    const menu = document.getElementById('sceneMenu');
    if (menu) menu.classList.remove('hidden');
    document.body.classList.add('menu-mode');
  }

  function hide() {
    const menu = document.getElementById('sceneMenu');
    if (menu) menu.classList.add('hidden');
    document.body.classList.remove('menu-mode');
  }

  function pickScene(sceneId) {
    sessionStorage.setItem(STORAGE_KEY, sceneId);
    location.reload();
  }

  function returnToMenu() {
    sessionStorage.removeItem(STORAGE_KEY);
    location.reload();
  }

  function wire() {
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
    show,
    hide,
    pickScene,
    returnToMenu,
  };
})();
