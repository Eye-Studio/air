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
  }

  document.addEventListener('DOMContentLoaded', wire);

  window.EngineSceneMenu = {
    show,
    hide,
    pickScene,
    returnToMenu,
  };
})();
