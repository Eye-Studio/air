/**
 * Shared opt-in Direct LOCAL method-3 WGSL transform (ordinary dry Rocket).
 * Specialized-first browser admission: eligible method3 never compiles generic
 * Direct before the first specialized pipeline. Default remains OFF.
 * Faithful fold of selected headlamp/line arithmetic; not a whole-stage copy.
 */
(function () {
  const METHOD3_VARIANT = 'analytic/analytic';
  const RELIEF_CAPABILITY = 'single-point-v3';
  const ENTRY_POINT = 'directMain';
  const PASS_ID = 'directLighting';

  function classifyLocalShadowMethod(method) {
    if (typeof method !== 'number' || !Number.isFinite(method) || method < 0 || method > 3) {
      throw new Error('Local shadow method requires a finite number in [0, 3]');
    }
    const value = Math.fround(method);
    const headlamp = value < 0.5 ? 'hard' : value < 2.5 ? 'sampled4' : 'analytic';
    const line = value > 2.5 ? 'analytic' : value > 1.5 ? 'sampled3' : 'single';
    return Object.freeze({ headlamp, line, key: `${headlamp}/${line}`, methodF32: value });
  }

  function isExactMethod3(method) {
    return typeof method === 'number' && Number.isFinite(method)
      && method === 3 && Math.fround(method) === Math.fround(3);
  }

  function assertExplicitMethod3Admission({ method, variant, admitted } = {}) {
    if (admitted !== true) {
      throw new Error('Method3 specialization requires explicit admitted:true');
    }
    if (!isExactMethod3(method)) {
      throw new Error('Exact method=3 required; hard/sampled/near-3 stay generic');
    }
    const choice = classifyLocalShadowMethod(method);
    if (typeof variant !== 'string' || variant !== METHOD3_VARIANT || variant !== choice.key) {
      throw new Error(`Exact variant ${METHOD3_VARIANT} required (got ${variant})`);
    }
    return choice;
  }

  /** Ordinary dry Rocket Direct LOCAL profile gate (active bank + host demand). */
  function isEligibleOrdinaryDryRocketDirect(profile = {}) {
    if (!profile || profile.optedIn !== true) return false;
    if (profile.primaryWater !== false) return false;
    if (profile.lineLighting !== true) return false;
    if (profile.cloudTransport !== false) return false;
    if (profile.reliefSourceCapability !== RELIEF_CAPABILITY) return false;
    if (profile.cooperativeAtmosphere !== false) return false;
    if (profile.glassSkyStage !== false) return false;
    if (profile.worldGeometry !== true || profile.orbitalGeometry !== true) return false;
    if (profile.globalRelief !== true) return false;
    return true;
  }

  function shouldSpecializeBootstrap({ optedIn = false, profile = null, method = undefined } = {}) {
    return optedIn === true
      && isEligibleOrdinaryDryRocketDirect({ ...profile, optedIn: true })
      && isExactMethod3(method);
  }

  /**
   * Specialized-first publication decision for the uploaded FrameUBO method.
   * Never mixes a specialized bank with a non-3 upload; holds prior bank or
   * last frame while the needed alternate compiles.
   */
  function choosePublishedDirectLighting({
    optedIn = false,
    profile = null,
    method = undefined,
    genericPipeline = null,
    specializedPipeline = null,
    specializedReady = false,
    genericReady = false,
    published = null,
    failed = false,
    disposed = false,
  } = {}) {
    if (disposed === true || failed === true) {
      return Object.freeze({
        pipeline: null,
        key: published || null,
        drawAllowed: false,
        holdLastFrame: true,
        wantSpecialize: false,
        wantGeneric: false,
        pending: disposed ? 'disposed' : 'failed',
        reason: disposed ? 'owner disposed' : 'owner failed',
      });
    }
    const eligible = optedIn === true && isEligibleOrdinaryDryRocketDirect({ ...profile, optedIn: true });
    const exact = isExactMethod3(method);
    if (eligible && exact) {
      if (specializedReady && specializedPipeline) {
        return Object.freeze({
          pipeline: specializedPipeline,
          key: 'method3',
          drawAllowed: true,
          holdLastFrame: false,
          wantSpecialize: false,
          wantGeneric: false,
          pending: null,
          reason: null,
        });
      }
      return Object.freeze({
        pipeline: null,
        key: published === 'method3' ? 'method3' : null,
        drawAllowed: false,
        holdLastFrame: published != null,
        wantSpecialize: true,
        wantGeneric: false,
        pending: 'specialized',
        reason: 'specialized pending',
      });
    }
    if (genericReady && genericPipeline) {
      return Object.freeze({
        pipeline: genericPipeline,
        key: 'generic',
        drawAllowed: true,
        holdLastFrame: false,
        wantSpecialize: false,
        wantGeneric: false,
        pending: null,
        reason: !optedIn ? 'opt-in off'
          : !eligible ? 'profile ineligible'
            : 'method not exact 3',
      });
    }
    return Object.freeze({
      pipeline: null,
      key: published || null,
      drawAllowed: false,
      holdLastFrame: published != null || specializedReady,
      wantSpecialize: false,
      wantGeneric: true,
      pending: 'generic',
      reason: specializedReady
        ? 'hold specialized until generic ready'
        : 'generic pending',
    });
  }

  /**
   * Mockable specialized-first Direct compile timeline.
   * compilePipeline is invoked for real device/mock pipeline creation order.
   */
  function createSpecializedFirstOwner({
    optedIn = false,
    getProfile = () => ({}),
    specializeSource,
    compilePipeline,
    isOpen = () => true,
  } = {}) {
    if (typeof specializeSource !== 'function' || typeof compilePipeline !== 'function') {
      throw new TypeError('specializeSource and compilePipeline required');
    }
    let authoredMethod = undefined;
    let specialized = null;
    let generic = null;
    let published = null;
    let pending = null;
    let failed = false;
    let failure = null;
    let disposed = false;
    let holdLastFrame = false;
    let lastUploadedMethod = undefined;
    const compileOrder = [];
    let genericCompileCount = 0;
    let specializedCompileCount = 0;
    let genericCompilePromise = null;
    let specializedCompilePromise = null;

    function statusNote(extra = {}) {
      return Object.freeze({
        optedIn,
        eligible: optedIn && isEligibleOrdinaryDryRocketDirect({ ...getProfile(), optedIn: true }),
        authoredMethod,
        lastUploadedMethod,
        published,
        pending,
        holdLastFrame,
        drawAllowed: extra.drawAllowed ?? false,
        key: extra.key ?? published,
        pipeline: extra.pipeline ?? null,
        compiling: Boolean(genericCompilePromise || specializedCompilePromise),
        failed,
        disposed,
        error: failure ? String(failure?.message ?? failure) : null,
        compileOrder: Object.freeze(compileOrder.slice()),
        genericCompileCount,
        specializedCompileCount,
        specializedFirstBootstrap: shouldSpecializeBootstrap({
          optedIn, profile: { ...getProfile(), optedIn: true }, method: authoredMethod,
        }),
        note: 'CPU/RHI admission only; not GPU/visual/FPS acceptance',
        ...extra,
      });
    }

    function fail(reason) {
      failed = true;
      failure = reason instanceof Error ? reason : new Error(String(reason));
      pending = 'failed';
      holdLastFrame = true;
    }

    function setInitialAuthoredMethod(method) {
      if (disposed || failed) return statusNote();
      if (typeof method !== 'number' || !Number.isFinite(method)) {
        throw new TypeError('authored method must be a finite number');
      }
      authoredMethod = method;
      return statusNote();
    }

    async function ensureSpecialized(canonicalSource) {
      if (disposed || !isOpen()) throw new Error('owner disposed');
      if (failed) throw failure;
      if (specialized) return specialized;
      if (specializedCompilePromise) return specializedCompilePromise;
      specializedCompilePromise = (async () => {
        const result = await specializeSource(canonicalSource);
        if (!result || result.status !== 'specialized' || typeof result.source !== 'string') {
          throw new Error(result?.reason || 'specialize no-op');
        }
        specializedCompileCount += 1;
        compileOrder.push('specialized');
        const pipeline = await compilePipeline({ code: result.source, kind: 'specialized' });
        if (disposed || !isOpen()) throw new Error('owner disposed');
        specialized = pipeline;
        return pipeline;
      })();
      try {
        return await specializedCompilePromise;
      } catch (error) {
        fail(error);
        throw error;
      } finally {
        specializedCompilePromise = null;
      }
    }

    async function ensureGeneric(canonicalSource) {
      if (disposed || !isOpen()) throw new Error('owner disposed');
      if (failed) throw failure;
      if (generic) return generic;
      if (genericCompilePromise) return genericCompilePromise;
      if (genericCompileCount > 0 && !generic) {
        throw new Error('generic compile already consumed');
      }
      genericCompilePromise = (async () => {
        genericCompileCount += 1;
        compileOrder.push('generic');
        const pipeline = await compilePipeline({ code: canonicalSource, kind: 'generic' });
        if (disposed || !isOpen()) throw new Error('owner disposed');
        generic = pipeline;
        return pipeline;
      })();
      try {
        return await genericCompilePromise;
      } catch (error) {
        fail(error);
        throw error;
      } finally {
        genericCompilePromise = null;
      }
    }

    /** First Direct compile: specialized when eligible method3, else generic unchanged. */
    async function prepareInitialDirect(canonicalSource) {
      if (disposed || !isOpen()) throw new Error('owner disposed');
      if (failed) throw failure;
      if (typeof canonicalSource !== 'string') throw new TypeError('canonical Direct source required');
      const bootstrap = shouldSpecializeBootstrap({
        optedIn, profile: { ...getProfile(), optedIn: true }, method: authoredMethod,
      });
      if (bootstrap) {
        try {
          const pipeline = await ensureSpecialized(canonicalSource);
          published = 'method3';
          pending = null;
          holdLastFrame = false;
          return Object.freeze({ pipeline, key: 'method3', specializedFirst: true });
        } catch (error) {
          // Transform/pipeline failure: compile generic once as fallback.
          failed = false;
          failure = null;
          pending = 'generic';
          const pipeline = await ensureGeneric(canonicalSource);
          published = 'generic';
          pending = null;
          holdLastFrame = false;
          return Object.freeze({
            pipeline, key: 'generic', specializedFirst: false,
            reason: `specialized failed: ${error?.message ?? error}`,
          });
        }
      }
      const pipeline = await ensureGeneric(canonicalSource);
      published = 'generic';
      pending = null;
      holdLastFrame = false;
      return Object.freeze({ pipeline, key: 'generic', specializedFirst: false });
    }

    function publishAtDraw(uploadedMethod, { canonicalSource = null } = {}) {
      lastUploadedMethod = uploadedMethod;
      if (disposed || !isOpen()) {
        disposed = true;
        return statusNote({
          drawAllowed: false, holdLastFrame: true, pending: 'disposed', pipeline: null,
        });
      }
      if (failed) {
        return statusNote({
          drawAllowed: false, holdLastFrame: true, pending: 'failed', pipeline: null,
        });
      }
      const choice = choosePublishedDirectLighting({
        optedIn,
        profile: { ...getProfile(), optedIn: true },
        method: uploadedMethod,
        genericPipeline: generic,
        specializedPipeline: specialized,
        specializedReady: Boolean(specialized),
        genericReady: Boolean(generic),
        published,
        failed,
        disposed,
      });
      pending = choice.pending;
      holdLastFrame = choice.holdLastFrame;
      if (choice.drawAllowed && choice.pipeline) {
        published = choice.key;
        return statusNote({
          drawAllowed: true,
          holdLastFrame: false,
          pending: null,
          key: choice.key,
          pipeline: choice.pipeline,
          reason: choice.reason,
        });
      }
      if (choice.wantGeneric && canonicalSource != null && !generic && !genericCompilePromise) {
        ensureGeneric(canonicalSource).catch(() => {});
      }
      if (choice.wantSpecialize && canonicalSource != null && !specialized && !specializedCompilePromise) {
        ensureSpecialized(canonicalSource).catch(() => {});
      }
      return statusNote({
        drawAllowed: false,
        holdLastFrame: choice.holdLastFrame,
        pending: choice.pending,
        key: choice.key,
        pipeline: null,
        reason: choice.reason,
        wantGeneric: choice.wantGeneric,
        wantSpecialize: choice.wantSpecialize,
      });
    }

    /**
     * Production compilePass adopts the live GPU pipeline after specializing
     * (or not) in-place. Still records compile order for timeline checks.
     */
    function adoptPipeline(kind, pipeline) {
      if (disposed || !isOpen()) throw new Error('owner disposed');
      if (failed) throw failure;
      if (kind !== 'specialized' && kind !== 'generic') {
        throw new TypeError('kind must be specialized|generic');
      }
      if (!pipeline) throw new TypeError('pipeline required');
      if (kind === 'specialized') {
        if (!specialized) {
          specializedCompileCount += 1;
          compileOrder.push('specialized');
        }
        specialized = pipeline;
        published = 'method3';
      } else {
        if (!generic) {
          genericCompileCount += 1;
          compileOrder.push('generic');
        }
        generic = pipeline;
        if (published !== 'method3') published = 'generic';
      }
      pending = null;
      holdLastFrame = false;
      return statusNote({
        drawAllowed: true, key: published, pipeline,
      });
    }

    function dispose() {
      disposed = true;
      pending = 'disposed';
      holdLastFrame = true;
      return statusNote({ drawAllowed: false, holdLastFrame: true, pending: 'disposed' });
    }

    function getStatus() {
      return statusNote({
        drawAllowed: published != null && !holdLastFrame && !failed && !disposed,
        pipeline: published === 'method3' ? specialized : published === 'generic' ? generic : null,
      });
    }

    return Object.freeze({
      setInitialAuthoredMethod,
      shouldSpecializeBootstrap: () => shouldSpecializeBootstrap({
        optedIn, profile: { ...getProfile(), optedIn: true }, method: authoredMethod,
      }),
      prepareInitialDirect,
      publishAtDraw,
      ensureGeneric,
      ensureSpecialized,
      adoptPipeline,
      dispose,
      getStatus,
      get specialized() { return specialized; },
      get generic() { return generic; },
    });
  }

  function block(text, guard, mask) {
    const syntax = mask(text);
    const start = syntax.indexOf(guard);
    if (start < 0 || syntax.indexOf(guard, start + 1) >= 0) {
      throw new Error(`Local shadow guard drift: ${guard}`);
    }
    const open = start + guard.length - 1;
    if (syntax[open] !== '{') throw new Error('Local shadow block drift');
    let depth = 1;
    let end = open + 1;
    for (; end < syntax.length && depth; end++) {
      if (syntax[end] === '{') depth++;
      if (syntax[end] === '}') depth--;
    }
    if (depth) throw new Error('Unclosed local shadow block');
    return { start, end, body: text.slice(open + 1, end - 1) };
  }

  function foldHeadlamp(text, choice, mask) {
    const hard = block(text, 'if (u.flags0.z < 0.5) {', mask);
    const sampled = block(text, 'if (u.flags0.z < 2.5) {', mask);
    if (hard.end > sampled.start || text.slice(hard.end, sampled.start).trim()) {
      throw new Error('Local shadow headlamp branch drift');
    }
    const analytic = text.slice(sampled.end, text.lastIndexOf('}'));
    const selected = choice.headlamp === 'hard' ? hard.body
      : choice.headlamp === 'sampled4' ? sampled.body : analytic;
    return text.slice(0, hard.start) + '{' + selected + '\n  }\n}';
  }

  function foldLine(text, choice, mask) {
    const outer = block(text, 'if (allowShadows > 0.5 && u.flags0.y >= 0.5) {', mask);
    const analytic = block(text, 'if (u.flags0.z > 2.5) {', mask);
    const sampled = block(text, 'if (u.flags0.z > 1.5) {', mask);
    const single = block(text, 'else {', mask);
    if (text.slice(analytic.end, sampled.start).trim() !== 'else'
        || text.slice(sampled.end, single.start).trim()
        || text.slice(outer.start + 'if (allowShadows > 0.5 && u.flags0.y >= 0.5) {'.length, analytic.start).trim()
        || text.slice(single.end, outer.end - 1).trim()) {
      throw new Error('Local shadow line branch drift');
    }
    const selected = choice.line === 'analytic' ? analytic.body
      : choice.line === 'sampled3' ? sampled.body : single.body;
    return text.slice(0, analytic.start) + '{' + selected + '\n    }' + text.slice(single.end);
  }

  function removeDeadLocalGround(source, selector) {
    const { functionRange, maskStageComments } = selector;
    if (!/\bfn\s+shadeLocalInternal\s*\(/.test(maskStageComments(source))) return source;
    const range = functionRange(source, 'shadeLocalInternal');
    const syntax = maskStageComments(range.text);
    if (!/\b(?:groundSurface|heightAboveGravityBody)\b/.test(syntax)) return source;
    const dead = `  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
`;
    const at = syntax.indexOf(dead);
    if (at < 0 || syntax.indexOf(dead, at + 1) >= 0 || range.text.slice(at, at + dead.length) !== dead) {
      throw new Error('Local shadow dead groundSurface block drift');
    }
    const replacement = range.text.slice(0, at) + range.text.slice(at + dead.length);
    if (/\bgroundSurface\b/.test(maskStageComments(replacement))) {
      throw new Error('Local shadow groundSurface has live references');
    }
    return source.slice(0, range.start) + replacement + source.slice(range.end);
  }

  function specialize(source, {
    method, variant = METHOD3_VARIANT, admitted, selector, ray, entryPoint = ENTRY_POINT,
  } = {}) {
    const choice = assertExplicitMethod3Admission({ method, variant, admitted });
    if (typeof source !== 'string' || !selector?.functionRange || !selector?.maskStageComments
        || !selector?.selectStageModuleSource || typeof ray?.createRayShadowLocalWGSL !== 'function'
        || typeof ray?.createRayLineLightShadingWGSL !== 'function') {
      throw new Error('Specialize requires live Direct source, selector, and ray chunk factories');
    }
    selector.selectStageModuleSource(source, entryPoint);
    let output = source;
    let changed = false;
    const mask = selector.maskStageComments.bind(selector);
    for (const [name, factory, fold] of [
      ['headlampShadow', () => ray.createRayShadowLocalWGSL(), foldHeadlamp],
      ['lineLightIrradiance', () => ray.createRayLineLightShadingWGSL(true), foldLine],
    ]) {
      if (!new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(mask(output))) {
        throw new Error(`Missing ${name}; refusing incomplete Direct LOCAL specialize`);
      }
      const range = selector.functionRange(output, name);
      const canonical = selector.functionRange(factory(), name).text;
      if (range.text !== canonical) throw new Error(`Local shadow source/guard drift: ${name}`);
      const replacement = fold(range.text, choice, mask);
      output = output.slice(0, range.start) + replacement + output.slice(range.end);
      changed = true;
    }
    const cleaned = removeDeadLocalGround(output, selector);
    changed ||= cleaned !== output;
    output = cleaned;
    if (!changed) return { status: 'no-op', reason: 'Specialization erased nothing meaningful', source };
    const specialized = selector.selectStageModuleSource(output, entryPoint);
    if (specialized === source) {
      return { status: 'no-op', reason: 'Specialization erased nothing meaningful', source };
    }
    return { status: 'specialized', choice, source: specialized };
  }

  window.EngineDirectLocalShadowMethod3 = Object.freeze({
    METHOD3_VARIANT,
    RELIEF_CAPABILITY,
    ENTRY_POINT,
    PASS_ID,
    classifyLocalShadowMethod,
    isExactMethod3,
    assertExplicitMethod3Admission,
    isEligibleOrdinaryDryRocketDirect,
    shouldSpecializeBootstrap,
    choosePublishedDirectLighting,
    createSpecializedFirstOwner,
    specialize,
  });
})();
