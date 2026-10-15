/**
 * createProceduralAudioHost({AudioContext?, eventTarget?, masterGain=0.5,
 * maxTransientVoices=8, strideMeters=0.75, absorptionFilterProvider?}) returns
 * {unlock, update, impact, dispose}. Pass AudioContext:null for a silent/no-context host.
 * Call/await unlock() ONLY inside a user gesture; construction, update and impact never
 * create/resume a context. unlock resolves false when unavailable/failed/disposed.
 * update({dt, listener:{position,forward,up}, pressurePa, grounded, speedMps,
 * footPosition, shoreSource, shoreIntensity, inSuit, listenerContact, atmosphere})
 * uses xyz arrays, seconds, meters, Pa. Defaults are stationary vacuum, no suit.
 * shoreIntensity (or waveIntensity) is a provided [0,1] wave envelope, not an ocean
 * simulation. Positions use caller-local meter coordinates, not planet-scale GPS.
 * Grounded speed drives bounded gait cadence; airborne/inaudible updates reset it.
 * At most one step per update; missed beats are not replayed as a burst.
 * impact({position, intensity, listenerContact:false}) schedules one short filtered-noise
 * collision voice from the shared buffer/voice cap. Returns false when not unlocked,
 * disposed, suspended, or without a successful update policy. Active calls validate
 * finite position/intensity; intensity 0 schedules nothing. Positive air pressure routes
 * air. Vacuum airborne gain stays exactly 0; solid routing needs per-event
 * listenerContact:true AND last policy solidContactGain > 0 (never default world
 * contacts to listener contact). lastPolicy is stored only after a successful update
 * and cleared on dispose. Synthesized one-second noise (at most 48,000 samples) is
 * shared by all sources (no assets/downloads); WebAudio resamples higher-rate devices.
 * Air + solid-contact + internal suit + breath buses are independent. Vacuum
 * immediately zeros/stops airborne voices; contact-only steps require explicit
 * listenerContact:true. Empirical envelopes/filters are not atmospheric physics.
 * dispose() is idempotent, also called on pagehide; host owns/closes its context.
 * No native audio backend or app integration. Mock evidence:
 * node --test tests/procedural-audio.test.mjs tests/audio-medium-policy.test.mjs
 */
import { evaluateAudioMedium, finiteRange } from '../../engine/audio/medium-policy.mjs';
import { footstepRateHz, synthesizeFootstep } from '../../engine/audio/footsteps.mjs';

function vector(value, fallback, name) {
  const result = value ?? fallback;
  if ((!Array.isArray(result) && !ArrayBuffer.isView(result)) || result.length !== 3 ||
      !Array.from(result).every(Number.isFinite)) throw new RangeError(`${name} needs three finite coordinates`);
  return Array.from(result);
}

function setVector(node, prefix, values, legacy) {
  if (node[`${prefix}X`]) {
    ['X', 'Y', 'Z'].forEach((axis, i) => { node[`${prefix}${axis}`].value = values[i]; });
  } else node[legacy]?.(...values);
}

export function createProceduralAudioHost({
  AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext,
  eventTarget = globalThis.window,
  masterGain = 0.5, maxTransientVoices = 8, strideMeters = 0.75,
  absorptionFilterProvider,
} = {}) {
  finiteRange(masterGain, 'masterGain', 0, 1);
  finiteRange(maxTransientVoices, 'maxTransientVoices', 1, 32);
  if (!Number.isInteger(maxTransientVoices)) throw new RangeError('maxTransientVoices must be an integer');
  finiteRange(strideMeters, 'strideMeters', 0.1, 10);
  let context, graph, noise, footstepBuffer, unlocking, disposed = false, stepPhase = 0, elapsed = 0;
  let lastPolicy = null;
  const voices = new Set();
  const loops = new Map();
  const nodes = new Set();
  const track = node => { nodes.add(node); return node; };

  function cleanup(voice) {
    voice.source.onended = null;
    for (const node of voice.nodes) { node.disconnect(); nodes.delete(node); }
    voices.delete(voice);
  }
  function stop(voice) {
    try { voice.source.stop(); } catch { /* Already ended sources need no second stop. */ }
    cleanup(voice);
  }
  function stopLoop(key) {
    const voice = loops.get(key);
    if (voice) { loops.delete(key); stop(voice); }
  }
  function source(route, { loop = false, position, cutoff = 1000, amplitude = 1,
    buffer = noise, duration = 0.12 } = {}) {
    const sample = track(context.createBufferSource());
    const filter = track(context.createBiquadFilter());
    const gain = track(context.createGain());
    sample.buffer = buffer;
    sample.loop = loop;
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(cutoff, context.sampleRate / 2);
    gain.gain.value = amplitude;
    sample.connect(filter); filter.connect(gain);
    const owned = [sample, filter, gain];
    let panner;
    if (position) {
      panner = track(context.createPanner());
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1; panner.maxDistance = 100; panner.rolloffFactor = 1;
      setVector(panner, 'position', position, 'setPosition');
      gain.connect(panner); panner.connect(graph[route]); owned.push(panner);
    } else gain.connect(graph[route]);
    const voice = { source: sample, gain, filter, panner, route, nodes: owned };
    sample.onended = () => cleanup(voice);
    if (!loop) voices.add(voice);
    sample.start(context.currentTime);
    if (!loop) {
      gain.gain.setValueAtTime(amplitude, context.currentTime);
      gain.gain.linearRampToValueAtTime(0, context.currentTime + duration);
      sample.stop(context.currentTime + duration + 0.01);
    }
    return voice;
  }
  function loop(key, route, active, settings) {
    if (!active) { stopLoop(key); return; }
    let voice = loops.get(key);
    if (!voice) { voice = source(route, { ...settings, loop: true }); loops.set(key, voice); }
    voice.gain.gain.value = settings.amplitude;
    voice.filter.frequency.value = Math.min(settings.cutoff, context.sampleRate / 2);
    if (settings.position) setVector(voice.panner, 'position', settings.position, 'setPosition');
  }

  async function unlock() {
    if (disposed || !AudioContext) return false;
    if (unlocking) return unlocking;
    unlocking = (async () => {
      try {
        context ??= new AudioContext();
        if (context.state !== 'running') await context.resume();
        if (disposed || context.state !== 'running') return false;
        if (!graph) {
          graph = {};
          graph.master = track(context.createGain());
          graph.master.gain.value = masterGain;
          graph.master.connect(context.destination);
          for (const bus of ['air', 'solid', 'suit', 'breath']) {
            graph[bus] = track(context.createGain());
            graph[bus].gain.value = 0;
            graph[bus].connect(graph.master);
          }
          const noiseRate = Math.min(48000, finiteRange(context.sampleRate, 'sampleRate', 8000));
          noise = context.createBuffer(1, Math.floor(noiseRate), noiseRate);
          const data = noise.getChannelData(0);
          let seed = 0x12345678;
          for (let i = 0; i < data.length; i++) {
            seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
            data[i] = (seed >>> 0) / 0x80000000 - 1;
          }
          const footstepSamples = synthesizeFootstep(noiseRate);
          footstepBuffer = context.createBuffer(1, footstepSamples.length, noiseRate);
          footstepBuffer.getChannelData(0).set(footstepSamples);
        }
        return true;
      } catch {
        dispose();
        return false;
      }
    })();
    try { return await unlocking; } finally { unlocking = undefined; }
  }

  function update({
    dt = 0, listener = {}, pressurePa = 0, grounded = false, speedMps = 0,
    footPosition, shoreSource, shoreIntensity, waveIntensity = 0,
    inSuit = false, listenerContact = false, atmosphere,
  } = {}) {
    if (disposed) return false;
    finiteRange(dt, 'dt', 0);
    finiteRange(speedMps, 'speedMps', 0);
    const traveled = dt * speedMps;
    const stepAdvance = dt * footstepRateHz(speedMps, strideMeters);
    if (!Number.isFinite(traveled) || !Number.isFinite(stepAdvance + stepPhase)) {
      throw new RangeError('distance traveled and gait phase must be finite');
    }
    const intensity = finiteRange(shoreIntensity ?? waveIntensity, 'shoreIntensity', 0, 1);
    const position = vector(listener.position, [0, 0, 0], 'listener.position');
    const forward = vector(listener.forward, [0, 0, -1], 'listener.forward');
    const up = vector(listener.up, [0, 1, 0], 'listener.up');
    const foot = vector(footPosition, position, 'footPosition');
    const shore = shoreSource == null ? null : vector(shoreSource, position, 'shoreSource');
    const policy = evaluateAudioMedium({ pressurePa, inSuit, listenerContact, atmosphere }, absorptionFilterProvider);
    if (!graph || context.state !== 'running') { stepPhase = 0; return false; }
    lastPolicy = policy;
    setVector(context.listener, 'position', position, 'setPosition');
    if (context.listener.forwardX) {
      setVector(context.listener, 'forward', forward);
      setVector(context.listener, 'up', up);
    } else context.listener.setOrientation?.(...forward, ...up);
    graph.air.gain.value = policy.externalGain;
    graph.solid.gain.value = policy.solidContactGain;
    graph.suit.gain.value = policy.suitGain;
    graph.breath.gain.value = policy.breathGain;
    for (const voice of [...voices]) {
      if ((voice.route === 'air' && policy.externalGain === 0) ||
          (voice.route === 'solid' && policy.solidContactGain === 0)) stop(voice);
    }
    elapsed = (elapsed + dt % 60) % 60;
    loop('suit', 'suit', policy.suitGain > 0, { amplitude: 1, cutoff: 350 });
    loop('breath', 'breath', policy.breathGain > 0, {
      amplitude: 0.15 + 0.85 * (0.5 + 0.5 * Math.sin(elapsed * Math.PI / 2)), cutoff: 900,
    });
    loop('shore', 'air', policy.externalGain > 0 && intensity > 0 && shore !== null, {
      amplitude: intensity * 0.12, cutoff: Math.min(1800, policy.lowpassHz), position: shore,
    });
    const route = policy.externalGain > 0 ? 'air' : policy.solidContactGain > 0 ? 'solid' : null;
    if (grounded !== true || !route || speedMps < 0.05) { stepPhase = 0; return true; }
    stepPhase += stepAdvance;
    const crossed = Math.floor(stepPhase);
    const steps = Math.min(crossed, 1);
    stepPhase = crossed > 1 ? 0 : stepPhase - crossed;
    for (let i = 0; i < steps; i++) {
      if (voices.size >= maxTransientVoices) stop(voices.values().next().value);
      source(route, { position: foot, cutoff: route === 'solid' ? 300 : Math.min(900, policy.lowpassHz),
        amplitude: 0.42, buffer: footstepBuffer, duration: 0.24 });
    }
    return true;
  }

  function impact({ position, intensity, listenerContact = false } = {}) {
    if (disposed || !graph || !context || context.state !== 'running' || !lastPolicy) return false;
    const pos = vector(position, undefined, 'position');
    const amount = finiteRange(intensity, 'intensity', 0, 1);
    if (amount === 0) return true;
    let route = null;
    if (lastPolicy.externalGain > 0) route = 'air';
    else if (listenerContact === true && lastPolicy.solidContactGain > 0) route = 'solid';
    if (!route) return false;
    if (voices.size >= maxTransientVoices) stop(voices.values().next().value);
    const amplitude = amount * (route === 'solid' ? 0.18 : 0.22);
    const cutoff = route === 'solid' ? 400 : Math.min(1600, lastPolicy.lowpassHz);
    source(route, { position: pos, cutoff, amplitude });
    return true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    lastPolicy = null;
    eventTarget?.removeEventListener?.('pagehide', dispose);
    for (const key of [...loops.keys()]) stopLoop(key);
    for (const voice of [...voices]) stop(voice);
    for (const node of nodes) node.disconnect();
    nodes.clear(); graph = undefined; noise = undefined; footstepBuffer = undefined;
    try { context?.close()?.catch?.(() => {}); } catch { /* Context may already be closed. */ }
  }
  eventTarget?.addEventListener?.('pagehide', dispose);
  return { unlock, update, impact, dispose };
}
