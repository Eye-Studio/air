(function () {
  function fitTextureSize(width, height, maxSize) {
    const safeMax = Math.max(1, maxSize || 8192);
    const scale = Math.min(1, safeMax / Math.max(width, height));
    return {
      width: Math.max(1, Math.floor(width * scale)),
      height: Math.max(1, Math.floor(height * scale)),
      scaled: scale < 1,
    };
  }

  function createResizeCanvas(width, height) {
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(width, height);
    }
    const resizeCanvas = document.createElement('canvas');
    resizeCanvas.width = width;
    resizeCanvas.height = height;
    return resizeCanvas;
  }

  function drawResizedImage(source, width, height) {
    const resizeCanvas = createResizeCanvas(width, height);
    const ctx = resizeCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
    return resizeCanvas;
  }

  function normalize3(v) {
    const len = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  function cross3(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function fallbackCameraBasis(yawDeg = 0, pitchDeg = 0, rollDeg = 0) {
    const yaw = yawDeg * Math.PI / 180;
    const pitch = pitchDeg * Math.PI / 180;
    const roll = rollDeg * Math.PI / 180;
    const forward = normalize3({
      x: Math.cos(pitch) * Math.sin(yaw),
      y: Math.sin(pitch),
      z: Math.cos(pitch) * Math.cos(yaw),
    });
    let right = normalize3({ x: forward.z, y: 0, z: -forward.x });
    let up = normalize3(cross3(right, forward));
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    right = normalize3({
      x: right.x * cr + up.x * sr,
      y: right.y * cr + up.y * sr,
      z: right.z * cr + up.z * sr,
    });
    up = normalize3(cross3(right, forward));
    return { forward, right, up };
  }

  function viewCameraBasis(view) {
    if (view.camForward && view.camRight && view.camUp) {
      return {
        forward: normalize3(view.camForward),
        right: normalize3(view.camRight),
        up: normalize3(view.camUp),
      };
    }
    return fallbackCameraBasis(view.camYaw, view.camPitch, view.camRoll || 0);
  }

  async function limitBitmapForTexture(bitmap, maxSize, label) {
    const target = fitTextureSize(bitmap.width, bitmap.height, maxSize);
    if (!target.scaled) return bitmap;

    console.info(`${label} texture ${bitmap.width}x${bitmap.height} exceeds GPU limit ${maxSize}; downscaling to ${target.width}x${target.height}.`);
    const resizeCanvas = drawResizedImage(bitmap, target.width, target.height);
    if (bitmap.close) bitmap.close();
    return createImageBitmap(resizeCanvas);
  }

  window.EngineRHIUtils = {
    fitTextureSize,
    createResizeCanvas,
    drawResizedImage,
    normalize3,
    cross3,
    fallbackCameraBasis,
    viewCameraBasis,
    limitBitmapForTexture,
  };
})();
