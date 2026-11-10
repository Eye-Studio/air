import { createHistoricalRadiometricV2Provider } from './historical-radiometric-provider.mjs';

/** Captured RGB runtime before zero-source demand; never use in real hosts. */
export function createHistoricalRgbProvider(host) {
  return host.window.EngineAtmosphereTransport.createProvider(createHistoricalRadiometricV2Provider(host.ray));
}
