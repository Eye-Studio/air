(function () {
  function createAudioLayer({ collisionUrl }) {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) {
      return { setListener() {}, playCollision() {}, warm() {} };
    }

    let ctx = null;
    let collisionBufferPromise = null;

    function ensureContext() {
      if (!ctx) ctx = new AudioContextCtor();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }

    async function loadBuffer(url) {
      const audio = ensureContext();
      const response = await fetch(url, { cache: 'force-cache' });
      if (!response.ok) throw new Error(`Audio load failed: ${url}`);
      return audio.decodeAudioData(await response.arrayBuffer());
    }

    function getCollisionBuffer() {
      if (!collisionBufferPromise) {
        collisionBufferPromise = loadBuffer(collisionUrl).catch((error) => {
          collisionBufferPromise = null;
          console.warn(error);
          return null;
        });
      }
      return collisionBufferPromise;
    }

    function setParam(param, value, time) {
      if (param?.setValueAtTime) param.setValueAtTime(value, time);
    }

    function setListener({ position, forward, up }) {
      const audio = ensureContext();
      const listener = audio.listener;
      const t = audio.currentTime;
      if (listener.positionX) {
        setParam(listener.positionX, position.x, t);
        setParam(listener.positionY, position.y, t);
        setParam(listener.positionZ, position.z, t);
        setParam(listener.forwardX, forward.x, t);
        setParam(listener.forwardY, forward.y, t);
        setParam(listener.forwardZ, forward.z, t);
        setParam(listener.upX, up.x, t);
        setParam(listener.upY, up.y, t);
        setParam(listener.upZ, up.z, t);
      } else {
        listener.setPosition(position.x, position.y, position.z);
        listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      }
    }

    async function playCollision({ position, intensity = 1 }) {
      const audio = ensureContext();
      const buffer = await getCollisionBuffer();
      if (!buffer || audio.state !== 'running') return;

      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.channelCountMode = 'max';
      source.channelInterpretation = 'speakers';

      const panner = audio.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.2;
      panner.maxDistance = 120.0;
      panner.rolloffFactor = 1.15;
      panner.coneInnerAngle = 360;
      panner.coneOuterAngle = 360;

      const t = audio.currentTime;
      if (panner.positionX) {
        setParam(panner.positionX, position.x, t);
        setParam(panner.positionY, position.y, t);
        setParam(panner.positionZ, position.z, t);
      } else {
        panner.setPosition(position.x, position.y, position.z);
      }

      const gain = audio.createGain();
      const level = Math.max(0, Math.min(1, intensity));
      gain.gain.setValueAtTime(level, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(1.2, buffer.duration + 0.08));

      source.connect(panner);
      panner.connect(gain);
      gain.connect(audio.destination);
      source.start(t);
      source.onended = () => {
        source.disconnect();
        panner.disconnect();
        gain.disconnect();
      };
    }

    function warm() {
      ensureContext();
      getCollisionBuffer();
    }

    window.addEventListener('pointerdown', warm, { once: true, passive: true });
    window.addEventListener('keydown', warm, { once: true });

    return { setListener, playCollision, warm };
  }

  window.EngineAudio = { createAudioLayer };
})();
