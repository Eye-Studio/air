import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { restorePreStaticSunShadowHost } from './static-sun-shadow-host-revision.mjs';
import { restoreCompilerDetailHost } from './rocket-render-host-revision.mjs';
const sha = text => createHash('sha256').update(text).digest('hex');

// Historical byte authentication only, not retroactive GPU qualification.
export function restorePrePointSkyHost(source) {
  source = restoreCompilerDetailHost(source);
  source = restorePreStaticSunShadowHost(source);
  const solarFog=`        localFogPass.encode({encoder,...targets.getLocalFogTextures(),viewport,view,frame,volume,
          sourceRadiance:[0,0,0]});`;
  if(source.includes(solarFog)){
    assert.equal(source.split(solarFog).length,2);
    source=source.replace(solarFog,`        const up=volume.axes[1],sun=frame.sunDir,altitude=sun?up[0]*sun.x+up[1]*sun.y+up[2]*sun.z:0;
        const sky=frame.enableSun?Math.max(0,(frame.sunIntensity??0)/36)*Math.max(.02,altitude):.01;
        localFogPass.encode({encoder,...targets.getLocalFogTextures(),viewport,view,frame,volume,
          sourceRadiance:[.10*sky+.002,.13*sky+.003,.15*sky+.004]});`);
  }
  const requiredAtlas="const bitmap=await api.loadBitmap(device,limitBitmapForTexture,colorURL,'RigidColor',{signal:rigidLifetime.signal,required:true});";
  if(source.includes(requiredAtlas)){
    assert.equal(source.split(requiredAtlas).length,2);
    source=source.replace(requiredAtlas,requiredAtlas.replace(',required:true',''));
  }
  if (source.includes('    let indirectTechniqueOwner = null, indirectTechniqueRadius = null, indirectExtentGate = null;')) {
    for (const added of [
      '    let indirectTechniqueOwner = null, indirectTechniqueRadius = null, indirectExtentGate = null;\n',
      '      getIndirectTechniqueStatus() { return indirectTechniqueOwner?.getStatus() ?? null; },\n      needsIndirectRealFrame() { return indirectTechniqueOwner?.needsRealFrame() ?? false; },\n',
      '        const indirectTechniqueStopped = indirectTechniqueOwner?.close();\n',
    ]) {
      assert.equal(source.split(added).length, 2); source = source.replace(added, '');
    }
    assert.equal(source.split('adaptiveAerialStopped, indirectTechniqueStopped, transmissionStopped').length, 2);
    source = source.replace('adaptiveAerialStopped, indirectTechniqueStopped, transmissionStopped', 'adaptiveAerialStopped, transmissionStopped');
    const added = `        const indirectRequestedByGame = frame.indirectTechnique === 'reconstructed';
        if (!indirectExtentGate && indirectRequestedByGame && !frame.skipSceneRender)
          indirectExtentGate = window.EngineIndirectTechniqueDemand.createExtentGate(device.limits);
        const indirectEligible = frame.indirectSceneEligible === true && frame.indirectViewEligible === true && frame.opticalFrameRequested !== true
          && proPipelines.isCoreReady() && proPipelines.canUseIndirectContinuationSource()
          && window.EngineReflectionDemand.needsIndirect(frame)
          && Number.isFinite(frame.gravityBodyRadius) && frame.gravityBodyRadius > 0
          && indirectExtentGate?.(frame.renderWidth || canvas.width, frame.renderHeight || canvas.height)
          && (!indirectTechniqueRadius || indirectTechniqueRadius === frame.gravityBodyRadius);
        if (!indirectTechniqueOwner && indirectRequestedByGame && indirectEligible && !frame.skipSceneRender) {
          indirectTechniqueRadius = frame.gravityBodyRadius;
          indirectTechniqueOwner = window.EngineIndirectTechniqueDemand.create({
            async prepare() {
              await proPipelines.compilePass('indirect', { quiet: true });
              if (disposed || signal?.aborted) throw Error('Indirect technique renderer closed');
              await proPipelines.prepareIndirectContinuation({bodyRadius: indirectTechniqueRadius, reconstruction: true});
            },
            setDemand: value => proPipelines.setIndirectContinuationDemand(value),
            publish: () => proPipelines.publishIndirectContinuation(),
            getRuntimeStatus: () => {
              const status = proPipelines.getIndirectContinuationStatus();
              return status?.technique === 'reconstructed' ? status : null;
            },
            isClosed: () => disposed || !!signal?.aborted,
          });
        }
        const indirectChanged = indirectTechniqueOwner
          ? indirectTechniqueOwner.beginFrame({real: !frame.skipSceneRender, requested: indirectRequestedByGame,
            eligible: frame.skipSceneRender ? indirectTechniqueOwner.getStatus().eligible : indirectEligible})
          : frame.indirectTechnique === undefined && !frame.skipSceneRender && proPipelines.publishIndirectContinuation?.();
        if (indirectChanged) {
          frame.frameAlpha = 1; frame.resetMotionBlur = true; exposureMeter?.invalidate();
        }
`;
    assert.equal(source.split(added).length, 2); source = source.replace(added, '');
    const before = '        if (!proPipelines.isCoreReady()) {';
    assert.equal(source.split(before).length, 2);
    source = source.replace(before, `        if (!frame.skipSceneRender && proPipelines.publishIndirectContinuation?.()) {
          frame.frameAlpha = 1; frame.resetMotionBlur = true; exposureMeter?.invalidate();
        }
` + before);
    assert.equal(sha(source), 'eb01bed5eb0da4d507b0b6f41d5021a4233722ed02fbb61994739a55f062e1fe', 'Unreviewed indirect settings host');
  }
  if(sha(source)==='eb01bed5eb0da4d507b0b6f41d5021a4233722ed02fbb61994739a55f062e1fe'){
    const added=`        if (!frame.skipSceneRender && proPipelines.publishIndirectContinuation?.()) {
          frame.frameAlpha = 1; frame.resetMotionBlur = true; exposureMeter?.invalidate();
        }
`;
    assert.equal(source.split(added).length,2);source=source.replace(added,'');
    assert.equal(sha(source),'ab18e1cccfdc78ac091935f9eb43d2230d774f384b3b9c655b016783a1e5d77e');
  }
  if (sha(source) === 'ab18e1cccfdc78ac091935f9eb43d2230d774f384b3b9c655b016783a1e5d77e') {
    const added = "            ? { uniforms: uniformData.slice(), renderOrigin: ['x', 'y', 'z'].map(axis => view.renderOrigin?.[axis] ?? 0),\n              descriptor: frame.pointSkyIndirectInput?.descriptor, maxDistance: frame.pointSkyIndirectInput?.maxDistance } : null;";
    const prior = "            ? { uniforms: uniformData.slice(), renderOrigin: ['x', 'y', 'z'].map(axis => view.renderOrigin?.[axis] ?? 0) } : null;";
    assert.equal(source.split(added).length, 2); source = source.replace(added, prior);
    assert.equal(sha(source), 'f91f2d4d6409ee0d9124f8c4fcc55e062fa17438cb3e57458eca2f0983de6e41');
  }
  if (sha(source) === 'f91f2d4d6409ee0d9124f8c4fcc55e062fa17438cb3e57458eca2f0983de6e41') {
    for (const addition of [
      '        attempt(() => localFogPass?.discard(encoder));\n',
      '        if (!frameSubmitted) localFogPass?.discard(encoder);\n',
      "        localFogPass?.afterSubmit(encoder).catch(error => {\n          if (!disposed) console.error('Local fog retirement failed:', error);\n        });\n",
    ]) {
      assert.equal(source.split(addition).length, 2); source = source.replace(addition, '');
    }
    const fogAbort = 'catch (error) { localFogPass?.discard(encoder); proPipelines.discardSkyIndirect?.(encoder);';
    assert.equal(source.split(fogAbort).length, 2);
    source = source.replace(fogAbort, 'catch (error) { proPipelines.discardSkyIndirect?.(encoder);');
    assert.equal(sha(source), '267152807f42d2ad189367b6d489339b54f685a582d41e444701d9ea27581009');
  }
  if (sha(source) === '267152807f42d2ad189367b6d489339b54f685a582d41e444701d9ea27581009') {
    for (const addition of [
      "          proDispatch.indirectContinuation = proPipelines.getIndirectContinuationStatus?.()?.ready\n            ? { uniforms: uniformData.slice(), renderOrigin: ['x', 'y', 'z'].map(axis => view.renderOrigin?.[axis] ?? 0) } : null;\n",
      '      prepareIndirectContinuation(options) { return proPipelines.prepareIndirectContinuation(options); },\n      getIndirectContinuationStatus() { return proPipelines.getIndirectContinuationStatus(); },\n',
    ]) {
      assert.equal(source.split(addition).length, 2); source = source.replace(addition, '');
    }
    assert.equal(sha(source), '969289e6141287cfe23ba9b53a1e3db3f52bb562436dc0f3c3af980a9e3be070');
  }
  const before = 'b9c644128e722ddcc558f5ab0579724b9bcaf973f28c6020a8afe5099727ae44';
  if (sha(source) === before || sha(source) === '4c810ba22a0b1aed61c429e2955a40ae9165cf32191764a4af2690617c8f099c') return source;
  assert.equal(sha(source), '969289e6141287cfe23ba9b53a1e3db3f52bb562436dc0f3c3af980a9e3be070', 'Unreviewed point-sky host');
  for (const addition of [
    '          proDispatch.pointSkyIndirect = frame.pointSkyIndirectInput && window.EnginePointSkyIndirect.matchesFrame(frame.pointSkyIndirectInput,uniformData,view)\n            ? { ...frame.pointSkyIndirectInput, uniforms: uniformData.slice(), geometry: sceneBuffers.getGeometrySnapshot() } : null;\n',
    '      preparePointSkyIndirect(options) { return proPipelines.preparePointSkyIndirect(options); },\n      getPointSkyIndirectStatus() { return proPipelines.getPointSkyIndirectStatus(); },\n',
  ]) {
    assert.equal(source.split(addition).length, 2); source = source.replace(addition, '');
  }
  assert.equal(sha(source), before); return source;
}
