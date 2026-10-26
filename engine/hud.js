(function () {
  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatSimulationDate(date) {
    return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()} ` +
      `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  function skyRotationFromDate(date) {
    const seconds =
      date.getUTCHours() * 3600 +
      date.getUTCMinutes() * 60 +
      date.getUTCSeconds() +
      date.getUTCMilliseconds() / 1000;
    return (seconds / 86164.0905) * Math.PI * 2;
  }

  function renderCameraHud(target, {
    virtualFStop,
    virtualApertureMm,
    virtualISO,
    virtualFocalMm,
    meteredLuminance,
    viewCamPos,
    bodyCenter,
    bodyRadius,
    playerVelocity,
    freeVelocity,
    formatDistance,
  }) {
    if (!target) return;
    const ballSpeed = Math.hypot(playerVelocity.x, playerVelocity.y, playerVelocity.z);
    const freeSpeed = Math.hypot(freeVelocity.x, freeVelocity.y, freeVelocity.z);
    const height = Math.hypot(
      viewCamPos.x - bodyCenter.x,
      viewCamPos.y - bodyCenter.y,
      viewCamPos.z - bodyCenter.z
    ) - bodyRadius;
    target.innerHTML =
      `Aperture f/${virtualFStop.toFixed(1)} / ${virtualApertureMm.toFixed(1)} mm<br>` +
      `ISO ${Math.round(virtualISO)}<br>` +
      `Focal ${virtualFocalMm.toFixed(0)} mm<br>` +
      `Height ${formatDistance(height)}<br>` +
      `Ball ${(ballSpeed * 3.6).toFixed(1)} km/h<br>` +
      `Free ${(freeSpeed * 3.6).toFixed(1)} km/h` +
      (Number.isFinite(meteredLuminance) ? `<br>Meter HDR ${meteredLuminance.toPrecision(3)}` : '');
  }

  function renderClockHud(target, simulationDate, timeScale) {
    if (!target) return;
    target.innerHTML = `${formatSimulationDate(simulationDate)}<br>Time x${timeScale.toFixed(2)}`;
  }

  function renderFpsHud(target, { fps, targetFps, rayFps, presentFps, raySkipped, backend }) {
    if (!target) return;
    const fpsText = fps > 0 ? fps.toFixed(1) : '—';
    const capText = targetFps > 0 ? String(targetFps) : '∞';
    let extra = '';
    if (backend === 'webgpu') {
      if (rayFps > 0) {
        extra = `<br>Ray ${rayFps.toFixed(1)}${raySkipped ? ' (hold)' : ''}`;
      }
      if (presentFps > 0 && Math.abs(presentFps - fps) > 2) {
        extra += `<br>Present ${presentFps.toFixed(1)}`;
      }
    }
    target.innerHTML = `FPS ${fpsText}<br>Sim cap ${capText}${extra}`;
  }

  window.EngineHud = {
    formatSimulationDate,
    skyRotationFromDate,
    renderCameraHud,
    renderClockHud,
    renderFpsHud,
  };
})();
