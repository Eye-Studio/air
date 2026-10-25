(function () {
  /**
   * Per-frame data package from Game Engine to Environment presenters.
   * Render and Audio consume this; they do not call Physics directly.
   */
  function createFramePacket() {
    return {
      render: {
        baseFrame: null,
        scene: null,
        views: [],
        characterDraw: null,
        rigidDraw: null,
        skipSceneRender: false,
        pathSampleCount: null,
      },
      audio: {
        listener: null,
        state: null,
        collisionEvents: [],
      },
      gameplay: {
        hudCamera: null,
        hudClock: null,
      },
    };
  }

  function applyAudioFromPhysics(packet, physicsResult) {
    if (!packet?.audio) return;
    for (const contact of physicsResult?.contacts ?? []) {
      if (!Number.isFinite(contact.impact) || contact.impact <= 0.01) continue;
      packet.audio.collisionEvents.push({
        position: contact.position,
        intensity: Math.max(0, Math.min(1, contact.impact)),
      });
    }
  }

  function flushAudio(packet, audioLayer) {
    if (!packet?.audio || !audioLayer) return;
    if (packet.audio.state) {
      audioLayer.update(packet.audio.state);
    }
    for (const event of packet.audio.collisionEvents.splice(0)) {
      audioLayer.playCollision(event);
    }
  }

  window.EngineFramePacket = {
    createFramePacket,
    applyAudioFromPhysics,
    flushAudio,
  };
})();
