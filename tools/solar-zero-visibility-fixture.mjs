import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSplitLightingFixture } from './split-lighting-fixture.mjs';

const guarded = `      // A fully occluded solar term contributes nothing; retain the night tail below.
      if (sunShadow != 0.0) {
        var sunColor = vec3f(1.0);
        if (u.atmosphereParams.z > 0.5) {
          sunColor = sunAtmosphereColor(pos);
        }
        outCol = outCol + hit.color * sunColor * sunDiff * sunShadow * solarDiffuseRadianceScale(u.sunDirIntensity.w);
      }`;
const reference = `      var sunColor = vec3f(1.0);
      if (u.atmosphereParams.z > 0.5) {
        sunColor = sunAtmosphereColor(pos);
      }
      outCol = outCol + hit.color * sunColor * sunDiff * sunShadow * solarDiffuseRadianceScale(u.sunDirIntensity.w);`;
const visibility = 'fn directionalShadow(pos:vec3f,n:vec3f,s:vec3f,g:f32)->f32{return .3;}';

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Solar zero fixture policy drift');
  return source.replace(before, after);
}

// Preserve frozen older oracles without repinning their shader hashes. Only the
// independently GPU-checked block may be inverted; changed/duplicate guards fail.
export function restoreSolarZeroVisibilityHistory(source) {
  const compact = text => text.replace(/\s+/g, '');
  const text = compact(source), current = compact(guarded);
  if (text.split(current).length > 2) throw Error('Duplicate zero solar history block');
  if (text.includes('if(sunShadow!=0.0)') && !text.includes(current)) {
    throw Error('Changed zero solar history block');
  }
  return text.replace(current, compact(reference));
}

export async function buildSolarZeroVisibilityFixtures() {
  const fixtures = [];
  for (const kind of ['direct', 'glass', 'specular']) {
    const base = await buildSplitLightingFixture(kind);
    const candidate = base.shaders[0];
    const original = replaceOnce(candidate, guarded, reference);
    // Zero, partial, full, tiny and negative values prove this is an exact zero
    // guard, not an epsilon cutoff or clamping of the visibility input.
    for (const shadow of ['0.0', '.3', '1.0', '1.0e-8', '-.3']) {
      const apply = source => replaceOnce(source, visibility,
        visibility.replace('return .3;', `return ${shadow};`));
      fixtures.push({ ...base, kind: `${kind}/shadow=${shadow}`,
        shaders: [apply(original), apply(candidate)], visibilityWords: [], sequences: [[0], [1]],
        scope: 'Actual canonical shade/leaf/entry before versus exact-zero guard; finite deterministic external inputs, not scene/FPS acceptance.' });
    }
  }
  return fixtures;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh fixture output path required');
  writeFileSync(process.argv[2], JSON.stringify(await buildSolarZeroVisibilityFixtures()), { flag: 'wx' });
}
