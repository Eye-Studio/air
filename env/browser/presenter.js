(function () {
  /**
   * Environment presenter — takes FramePacket and drives RHI + audio output.
   * Layer 1: no simulation logic.
   */
  function presentFrame(rhi, packet, options = {}) {
    if (!rhi || !packet?.render?.baseFrame) return;

    const { baseFrame, scene, views, characterDraw, skipSceneRender } = packet.render;
    const graphicsCompare = options.graphicsCompare;
    const enableStereo = options.enableStereo ?? false;
    const renderWidth = options.renderWidth ?? 1;
    const renderHeight = options.renderHeight ?? 1;

    rhi.beginFrame(baseFrame);

    if (!skipSceneRender && scene) {
      rhi.setScene(scene);

      if (!enableStereo) {
        const baseView = views[0] ?? {
          camPos: { x: 0, y: 0, z: 0 },
          camForward: { x: 0, y: 0, z: -1 },
          camRight: { x: 1, y: 0, z: 0 },
          camUp: { x: 0, y: 1, z: 0 },
        };
        const compareBaseFrame = { ...baseFrame };
        const compareItems = graphicsCompare?.makeViews
          ? graphicsCompare.makeViews(baseView, renderWidth, renderHeight)
          : [{ view: baseView }];
        for (const item of compareItems) {
          if (graphicsCompare?.state?.enabled) {
            Object.assign(baseFrame, graphicsCompare.apply(compareBaseFrame, item.frameSide));
          }
          rhi.drawView(item.view);
        }
      } else {
        for (const view of views) {
          rhi.drawView(view);
        }
      }
    }

    if (characterDraw && rhi.drawCharacter && !packet.render.characterInRayScene) {
      rhi.drawCharacter(
        characterDraw.state,
        characterDraw.viewport,
        characterDraw.lighting,
        characterDraw.shadow || null,
      );
    }

    rhi.endFrame();
  }

  window.EnginePresenter = {
    LAYER: 'environment',
    presentFrame,
  };
})();
