(function () {
  /**
   * Immutable ENGINE-LAYER linear wave spectrum and energy bounds.
   * Shared by WGSL builder, CPU sampleWaves, and Lake spawn crest.
   * Four directional bands / fixed 12m dispersion — not a full storm spectrum.
   */
  const DISPERSION_DEPTH_M = 12;
  const ENERGY = Object.freeze({ base: 0.2, stormScale: 1.8, referenceWindSpeed: 4, maxWindFactor: 3 });
  const BANDS = Object.freeze([
    Object.freeze({ wavelength: 4, amplitude: 0.035, angle: -0.6, phase: 0.7 }),
    Object.freeze({ wavelength: 12, amplitude: 0.09, angle: 0.35, phase: 2.1 }),
    Object.freeze({ wavelength: 35, amplitude: 0.18, angle: -0.2, phase: 4.2 }),
    Object.freeze({ wavelength: 80, amplitude: 0.24, angle: 0.05, phase: 1.3 }),
  ]);

  function waveEnergy(storm, windSpeed) {
    return (ENERGY.base + ENERGY.stormScale * storm)
      * Math.min(windSpeed / ENERGY.referenceWindSpeed, ENERGY.maxWindFactor);
  }

  // Constructive crest at max GPU-capped energy: storm=1, windSpeed/4 capped at 3.
  const MAX_WAVE_ENERGY = waveEnergy(1, ENERGY.referenceWindSpeed * ENERGY.maxWindFactor);
  const BAND_AMPLITUDE_SUM = BANDS.reduce((sum, band) => sum + band.amplitude, 0);
  const SLOPE_BOUND_COEFF = BANDS.reduce(
    (sum, band) => sum + band.amplitude * 2 * Math.PI / band.wavelength, 0);
  const CURVATURE_BOUND_COEFF = BANDS.reduce(
    (sum, band) => sum + band.amplitude * (2 * Math.PI / band.wavelength) ** 2, 0);
  const HIGHEST_WAVE_CREST = BAND_AMPLITUDE_SUM * MAX_WAVE_ENERGY;

  function bandWaveNumber(band) {
    return 2 * Math.PI / band.wavelength;
  }

  function bandOmega(band) {
    const k = bandWaveNumber(band);
    return Math.sqrt(9.81 * k * Math.tanh(k * DISPERSION_DEPTH_M));
  }

  window.EngineWaterWaveModel = Object.freeze({
    BANDS,
    ENERGY,
    DISPERSION_DEPTH_M,
    waveEnergy,
    bandWaveNumber,
    bandOmega,
    MAX_WAVE_ENERGY,
    BAND_AMPLITUDE_SUM,
    SLOPE_BOUND_COEFF,
    CURVATURE_BOUND_COEFF,
    HIGHEST_WAVE_CREST,
    highestWaveCrest() { return HIGHEST_WAVE_CREST; },
  });
})();
