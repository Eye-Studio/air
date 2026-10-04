import { createProceduralAudioHost } from './procedural-audio.mjs';

export function createGameAudioHost({ createHost = createProceduralAudioHost } = {}) {
  const host = createHost();
  let origin = null;
  const xyz = value => [value.x, value.y, value.z];
  const local = value => [value.x - origin.x, value.y - origin.y, value.z - origin.z];
  return {
    unlock: () => host.unlock(),
    update(state) {
      if (!state?.listener) return false;
      // Stable scene-local anchor also keeps existing transient panners coherent.
      origin ??= { ...state.listener.position };
      return host.update({
        dt: state.dt,
        listener: {
          position: local(state.listener.position),
          forward: xyz(state.listener.forward),
          up: xyz(state.listener.up),
        },
        pressurePa: state.pressurePa,
        grounded: state.grounded,
        speedMps: state.speedMps,
        footPosition: local(state.footPosition ?? state.listener.position),
        inSuit: state.inSuit,
        listenerContact: false,
      });
    },
    playCollision(event) {
      if (!origin) return false;
      return host.impact({ position: local(event.position), intensity: event.intensity, listenerContact: false });
    },
    dispose: () => host.dispose(),
  };
}

if (typeof window !== 'undefined') window.EngineAudioHost = { createGameAudioHost };
