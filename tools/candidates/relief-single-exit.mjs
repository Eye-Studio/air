// Capture-only control-flow experiment. No ordinary shader factory imports it.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const context = { window: {} };
runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const sha = s => createHash('sha256').update(s).digest('hex');
const loop = '  for (var i = 0; i < stepLimit; i = i + 1) {\n';
const retry = '    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0\n';

export function reliefSingleExit(source) {
  if (typeof source !== 'string' || source.includes('airReliefRootDone')) throw Error('Fresh captured Solar source required');
  const range = selector.functionRange(source, 'intersectGlobalReliefDistance');
  if (sha(range.text) !== 'cb6c751867d1f761e9fd4da8e241e811ab79cb20e1bb218844bc1b7040925b21')
    throw Error('Captured root source drift');
  const at = range.text.indexOf(loop), branch = range.text.indexOf(retry, at);
  if (at < 0 || branch < at) throw Error('Root loop seams');
  const before = range.text.slice(0, at);
  const iteration = range.text.slice(at + loop.length, branch);
  const changed = before + `  var airReliefRootDone = false;
  var airReliefRootResult = miss;
  for (var i = 0; i < stepLimit && !airReliefRootDone; i = i + 1) {
` + iteration + `    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
    } else {
      retryConservative = false;
      let tol = max(0.05, abs(tNext) * 1.0e-6);
      if (abs(fNext) <= tol) {
        airReliefRootResult = tNext;
        airReliefRootDone = true;
      } else if (f * fNext <= 0.0) {
        let denom = fNext - f;
        var tHit = tNext;
        if (abs(denom) > 1.0e-30) {
          tHit = t - f * (tNext - t) / denom;
        }
        tHit = clamp(tHit, tEnter, tExit);
        airReliefRootResult = tHit;
        airReliefRootDone = true;
      } else if (tNext >= tExit - 1.0e-12) {
        airReliefRootDone = true;
      } else {
        t = tNext;
        f = fNext;
        trace = nextTrace;
      }
    }
  }
  return airReliefRootResult;
}`;
  return source.slice(0, range.start) + changed + source.slice(range.end);
}
