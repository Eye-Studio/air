/** Current-view COST admission only: not eligible-quad coverage, visibility,
 * radiance-error or quality certification. No scene names or temporal history.
 * Rejected views must retain canonical atmosphere, not disable the effect.
 * atmosphereThickness is the dimensionless atmosphereColor.x scale; heights
 * and worldRadius are metres. The 0.1m floor matches the canonical shell.
 */
export function chooseAerialField({ enabled, prepared, cameraHeight, atmosphereThickness,
  atmosphereEnabled, cloudsEnabled, waterEnabled, worldRadius, bodyCoverage }) {
  for (const [name, value] of Object.entries({ enabled, prepared, atmosphereEnabled, cloudsEnabled, waterEnabled })) {
    if (typeof value !== 'boolean') throw TypeError(`Aerial field ${name} must be boolean`);
  }
  for (const [name, value] of Object.entries({ cameraHeight, atmosphereThickness, worldRadius, bodyCoverage })) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw TypeError(`Aerial field ${name} must be finite`);
  }
  if (bodyCoverage < 0 || bodyCoverage > 1) throw RangeError('Aerial field body coverage must be in 0..1');
  const scaledThickness = 100000 * atmosphereThickness;
  if (!Number.isFinite(scaledThickness)) throw RangeError('Aerial field scaled thickness overflow');
  const shellHeight = Math.max(scaledThickness, 0.1);
  return enabled && prepared && atmosphereEnabled && !cloudsEnabled && !waterEnabled
    && worldRadius > 0.5 && cameraHeight >= 0 && cameraHeight < shellHeight
    && bodyCoverage >= 0.75;
}
