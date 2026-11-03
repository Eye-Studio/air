(function () {
  const MAX_SHADOW_CAPSULES = 24;
  const FLOATS_PER_SHADOW_CAPSULE = 8;
  const SHADOW_BVH_FLOAT_CAPACITY = (16 * 1024 * 1024) / Float32Array.BYTES_PER_ELEMENT;

  function getRayLodConfig() {
    return window.EngineCharacterRayLod || { MAX_TRIS: 4096, FLOATS_PER_TRI: 16 };
  }

  function getTerrainPacketApi() {
    const api = window.EngineTerrainGpuPacket;
    if (!api || typeof api.pack !== 'function' || typeof api.createUploadState !== 'function') {
      throw new Error('EngineWebGPUSceneBuffers: EngineTerrainGpuPacket required');
    }
    return api;
  }

  function getWaterPacketApi() {
    const api = window.EngineWaterGpuPacket;
    if (!api || typeof api.pack !== 'function') {
      throw new Error('EngineWebGPUSceneBuffers: EngineWaterGpuPacket required');
    }
    return api;
  }

  function createWebGPUSceneBuffers(device, { maxSpheres, maxBoxes = 32, maxLineLights = 8, globalRelief = false, diagnosticCopySource = false, planetMeshAggregate = false, pointSeedSourceFactory = null }) {
    if(typeof diagnosticCopySource!=='boolean')throw TypeError('Scene diagnosticCopySource must be boolean');
    if(typeof planetMeshAggregate!=='boolean')throw TypeError('Scene planetMeshAggregate must be boolean');
    const diagnosticUsage=diagnosticCopySource?GPUBufferUsage.COPY_SRC:0;
    let diagnosticGeometryRevision=0;
    const noteGeometry=()=>{if(diagnosticCopySource)diagnosticGeometryRevision++;};
    const rayLod = getRayLodConfig();
    const terrainApi = getTerrainPacketApi();
    let terrainUploads = terrainApi.createUploadState();
    let atlasUploads = terrainApi.createCollectionUploadState?.();
    let terrainUploadMode = 'single';
    const waterApi = getWaterPacketApi();
    const sphereStrideFloats = 16;
    const boxStrideFloats = 24;
    const lineLightStrideFloats = 12;
    const characterTriFloatCapacity = rayLod.MAX_TRIS * rayLod.FLOATS_PER_TRI;
    const characterCapsuleFloatCapacity = MAX_SHADOW_CAPSULES * FLOATS_PER_SHADOW_CAPSULE;
    const shadowBvhOffset = characterTriFloatCapacity + characterCapsuleFloatCapacity;
    const maxCharFloats = shadowBvhOffset + SHADOW_BVH_FLOAT_CAPACITY;
    const sphereData = new Float32Array(maxSpheres * sphereStrideFloats);
    const boxData = new Float32Array(maxBoxes * boxStrideFloats);
    const lineLightData = new Float32Array(maxLineLights * lineLightStrideFloats);
    const characterData = new Float32Array(shadowBvhOffset);
    const sphereBuffer = device.createBuffer({
      size: sphereData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const boxBuffer = device.createBuffer({
      size: boxData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const lineLightBuffer = device.createBuffer({
      size: lineLightData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const characterBuffer = device.createBuffer({
      size: maxCharFloats * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    // Fixed bounded terrain capacity (~1.1 MiB). Bind-group owns this buffer handle.
    let terrainBuffer = device.createBuffer({
      size: terrainApi.CAPACITY_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | diagnosticUsage | (planetMeshAggregate ? GPUBufferUsage.COPY_SRC : 0),
      label: 'terrain-patch',
    });
    const disabledTerrain = terrainApi.packDisabled();
    device.queue.writeBuffer(terrainBuffer, 0, disabledTerrain);
    let planetTransaction = null, planetDisposed = false, planetTicket = 0, activePlanet = null;
    let activePlanetValid = false;
    let initialRetirement = null, initialDestroyed = false;
    const initialTerrain = terrainBuffer;
    const initialOwner = { buffer: initialTerrain, dispose() {
      if(initialDestroyed)return Promise.resolve();
      if(!initialRetirement)initialRetirement=Promise.resolve().then(()=>device.queue.onSubmittedWorkDone()).then(()=>{
        initialTerrain.destroy();initialDestroyed=true;
      },error=>{initialRetirement=null;throw error;});
      return initialRetirement;
    } };
    const terrainOwners = new Set([initialOwner]);
    const retireTerrain = async owner => { await owner.dispose(); terrainOwners.delete(owner); };
    function copyTerrainPrefix(source, target) {
      const encoder=device.createCommandEncoder({label:'planet-terrain-prefix-rollback'});
      encoder.copyBufferToBuffer(source,0,target,0,terrainApi.CAPACITY_BYTES);
      device.queue.submit([encoder.finish()]);
    }
    function allocatePlanetMesh(scene, viewSlots) {
      if(!planetMeshAggregate)throw Error('Planet mesh aggregate capability disabled');
      if(planetTicket>=2**24-1)throw RangeError('Planet mesh ticket exhausted');
      const create=window.EnginePlanetMeshAggregate?.createResource;
      if(typeof create!=='function')throw Error('Shared planet mesh aggregate module required');
      const candidate=create(device,scene,{terrainFloats:terrainApi.CAPACITY_FLOATS,viewSlots,generation:++planetTicket});
      terrainOwners.add(candidate);
      return candidate;
    }
    function preparePlanetMeshScene(scene, { viewSlots = 3 } = {}) {
      if(!planetMeshAggregate)throw Error('Planet mesh aggregate capability disabled');
      if(planetDisposed||planetTransaction||reliefTransaction)throw Error('Planet mesh resource owner unavailable');
      const candidate=allocatePlanetMesh(scene,viewSlots);
      const previous=terrainBuffer,previousPlanet=activePlanet,previousPlanetValid=activePlanetValid;
      const previousOwner=previousPlanet??initialOwner;
      let committed=false,closed=false,retirement=null;
      const check=()=>{if(closed||planetDisposed||planetTransaction!==transaction)throw Error('Planet mesh transaction closed');};
      const transaction=Object.freeze({buffer:candidate.buffer,layout:candidate.layout,
        commit(){check();if(committed)return;candidate.copyTerrainPrefix(previous);terrainBuffer=candidate.buffer;activePlanet=candidate;activePlanetValid=true;committed=true;noteGeometry();},
        rollback(){check();if(!committed)return;copyTerrainPrefix(candidate.buffer,previous);terrainBuffer=previous;activePlanet=previousPlanet;activePlanetValid=previousPlanetValid;committed=false;noteGeometry();},
        dispose(){
          if(retirement)return retirement;closed=true;
          retirement=retireTerrain(committed?previousOwner:candidate).then(()=>{
            if(planetTransaction===transaction)planetTransaction=null;
          },error=>{retirement=null;throw error;});return retirement;
        },
      });
      planetTransaction=transaction;return transaction;
    }
    function writePlanetMeshView(slot,camera,bodyCenter) {
      if(planetDisposed)throw Error('Planet mesh resource owner closed');
      return activePlanetValid ? activePlanet.writeView(slot,camera,bodyCenter) : 0;
    }
    function invalidatePlanetMeshScene() {
      if(planetDisposed)throw Error('Planet mesh resource owner closed');
      const changed=activePlanetValid;activePlanetValid=false;
      if(changed)noteGeometry();return changed;
    }
    // Separate water-surface packet (128 bytes / binding 17). Not terrain slots.
    let waterBuffer = device.createBuffer({
      size: waterApi.CAPACITY_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      label: 'water-surface',
    });
    const disabledWater = waterApi.packDisabled();
    device.queue.writeBuffer(waterBuffer, 0, disabledWater);
    let globalReliefBuffer = device.createBuffer({
      size: globalRelief ? (16 + 2160 * 1080 + 2 * 602 * 602 + 7 + 2 * (40 + 1025 * 1025)) * 4 : 64,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | diagnosticUsage,
      label: 'global-relief',
    });
    device.queue.writeBuffer(globalReliefBuffer, 0, new Float32Array(16));
    let reliefTransaction = null;
    let reliefDisposed = false;
    let pointFrames = [];
    let pointSeedSource = null;
    function packetPointFrames(packet) {
      if (packet[0] !== 3 && packet[0] !== 4) return [];
      const offsets = [packet[15] + 4];
      if (packet[0] === 4) offsets.push(packet[packet[15] + 37] + 4);
      return offsets.map(offset => ({ offset, template: packet.slice(offset, offset + 32) }));
    }
    function validateGlobalRelief(packet) {
      if (packet instanceof Float32Array && packet[0] === 4) {
        const d = packet[15], c = packet[d + 37], moat = packet[d + 38], actorBound = packet[d + 39];
        if (!Number.isInteger(d) || d < 16 + 2160 * 1080 || !Number.isInteger(c)
          || c < d + 40 || c + 40 > packet.length || packet.byteLength > globalReliefBuffer.size
          || !Number.isInteger(moat) || moat < 1 || moat > 64 || !(actorBound >= 1 && actorBound <= packet[6])
          || packet[c] !== packet[d] || packet[c + 1] !== packet[d + 1] || packet[c + 3] !== packet[d + 3]
          || packet[c + 2] !== c + 40) {
          throw RangeError('Global relief GPU packet');
        }
        const primary = packet.slice(0, c);
        primary[0] = 3; primary[6] = actorBound; primary[d + 37] = primary[d + 38] = primary[d + 39] = 0;
        validateGlobalRelief(primary);
        const camera = new Float32Array(d + packet.length - c);
        camera.set(packet.subarray(0, d)); camera.set(packet.subarray(c), d);
        camera[0] = 3; camera[d + 2] = d + 40;
        validateGlobalRelief(camera);
        return;
      }
      if (packet instanceof Float32Array && packet[0] === 3) {
        const d = packet[15];
        if (!Number.isInteger(d) || d < 16 + 2160 * 1080 || d + 40 > packet.length
          || ![1, 2].includes(packet[d]) || packet[d + 2] !== d + 40
          || packet.byteLength > globalReliefBuffer.size || !packet.every(Number.isFinite)) throw RangeError('Global relief GPU packet');
        const f = packet.subarray(d + 4, d + 36), width = f[7], height = f[11];
        if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
          || packet.length !== d + 40 + width * height || f[28] !== 1 || f[29] !== 3855
          || !(f[3] >= 100000 && f[15] >= 1 && f[15] <= Math.min(width - 1, height - 1) / 2)
          || !(f[18] > 0 && f[19] < 0) || f[22] < -12000 || f[23] > 10000 || f[22] > f[23]
          || !(packet[d + 3] >= 1 && packet[d + 3] <= packet[6] && packet[6] <= 10000)
          || !(packet[d + 36] > 0) || packet[d + 37] !== 0 || packet[d + 38] !== 0 || packet[d + 39] !== 0
          || packet[4] > f[22] || packet[5] < f[23]) throw RangeError('Global relief GPU packet');
        const dot = (a, b) => f[a] * f[b] + f[a + 1] * f[b + 1] + f[a + 2] * f[b + 2];
        if ([4, 8, 12].some(i => Math.abs(dot(i, i) - 1) > 1e-5)
          || [[4, 8], [4, 12], [8, 12]].some(([a, b]) => Math.abs(dot(a, b)) > 1e-5)
          || f[16] !== (width - 1) / 2 || f[17] !== (height - 1) / 2
          || Math.abs(f[20] ** 2 + f[21] ** 2 - 1) > 1e-5 || f[21] <= 0
          || f[24] < 0 || f[25] < 0 || [26, 27, 30, 31].some(i => f[i] !== 0)) throw RangeError('Global relief GPU packet');
        const parent = packet.slice(0, d);
        parent[0] = packet[d]; parent[15] = packet[d + 1]; parent[6] = packet[d + 3];
        validateGlobalRelief(parent);
        if (packet.subarray(d + 40).some(value => value < f[22] || value > f[23])) throw RangeError('Global relief GPU packet');
        return;
      }
      const coarseSize = 16 + 2160 * 1080;
      const descriptor = coarseSize + 602 * 602;
      const fine = packet instanceof Float32Array && (packet.length === descriptor || packet.length === descriptor + 7 + 602 * 602)
        && packet[9] === coarseSize && packet[10] === 602
        && Number.isInteger(packet[11]) && packet[11] >= 0 && packet[11] < 72
        && Number.isInteger(packet[12]) && packet[12] >= 1 && packet[12] <= 33
        && packet[13] === .5 && packet[14] === 10800;
      const single = packet instanceof Float32Array && packet[0] === 1 && packet[15] === 0
        && (packet.length === coarseSize && packet[9] === 0 || fine && packet.length === descriptor);
      const dual = fine && packet[0] === 2 && packet[15] === descriptor && packet.length === descriptor + 7 + 602 * 602
        && packet[descriptor] === descriptor + 7 && packet[descriptor + 1] === 602
        && Number.isInteger(packet[descriptor + 2]) && packet[descriptor + 2] >= 0 && packet[descriptor + 2] < 72
        && Number.isInteger(packet[descriptor + 3]) && packet[descriptor + 3] >= 1 && packet[descriptor + 3] <= 33
        && packet[descriptor + 4] === .5 && packet[descriptor + 5] === 10800 && packet[descriptor + 6] === .5;
      if (!(packet instanceof Float32Array) || !(single || dual)
        || packet.byteLength > globalReliefBuffer.size || packet[1] !== 1
        || packet[2] !== 2160 || packet[3] !== 1080 || packet[6] < 1 || packet[6] > 10000
        || packet[4] < -12000 || packet[5] > 10000 || packet[4] > packet[5]
        || !packet.every(Number.isFinite)) throw RangeError('Global relief GPU packet');
    }
    function validateGlobalReliefPacket(packet) { validateGlobalRelief(packet); }
    function uploadGlobalRelief(packet) {
      if (reliefDisposed || reliefTransaction || planetTransaction) throw Error('Global relief owner unavailable');
      validateGlobalRelief(packet);
      const candidateSource = pointSeedSourceFactory?.(packet) ?? null;
      try { device.queue.writeBuffer(globalReliefBuffer, 0, packet); }
      catch (error) { candidateSource?.close(); throw error; }
      pointSeedSource?.close(); pointSeedSource = candidateSource;
      pointFrames = packetPointFrames(packet);
      activePlanetValid = false;
      noteGeometry();
    }
    function prepareGlobalRelief(packet, { planetMeshScene = null, viewSlots = 3 } = {}) {
      if (reliefDisposed || reliefTransaction || planetTransaction) throw Error('Global relief owner unavailable');
      validateGlobalRelief(packet);
      if (planetMeshScene !== null && !planetMeshAggregate) throw Error('Planet mesh aggregate capability disabled');
      const previous = globalReliefBuffer;
      const previousTerrain = terrainBuffer, previousPlanet = activePlanet;
      const previousTerrainOwner = previousPlanet ?? initialOwner;
      const previousPlanetValid = activePlanetValid;
      const previousFrames = pointFrames, candidateFrames = packetPointFrames(packet);
      const previousSource = pointSeedSource, candidateSource = pointSeedSourceFactory?.(packet) ?? null;
      let candidate;
      try {
        candidate = device.createBuffer({ size: previous.size,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | diagnosticUsage,
          label: 'global-relief-candidate' });
      } catch (error) { candidateSource?.close(); throw error; }
      let candidatePlanet = null;
      try {
        device.queue.writeBuffer(candidate, 0, packet);
        if (planetMeshScene !== null) candidatePlanet = allocatePlanetMesh(planetMeshScene, viewSlots);
      }
      catch (error) { candidate.destroy(); candidateSource?.close(); throw error; }
      let committed = false, closed = false, retirement = null;
      function check() {
        if (closed || reliefDisposed || reliefTransaction !== transaction) throw Error('Global relief transaction closed');
      }
      const transaction = Object.freeze({
        buffer: candidate,
        ...(candidatePlanet ? { terrainBuffer: candidatePlanet.buffer, layout: candidatePlanet.layout } : {}),
        commit() {
          check(); if (committed) return;
          // Prepare the copy before changing either live pointer. Queue order
          // makes the latest local terrain prefix visible with the new cover.
          candidatePlanet?.copyTerrainPrefix(previousTerrain);
          globalReliefBuffer = candidate; pointFrames = candidateFrames;
          pointSeedSource = candidateSource;
          if (candidatePlanet) { terrainBuffer = candidatePlanet.buffer; activePlanet = candidatePlanet; }
          activePlanetValid = candidatePlanet !== null; committed = true; noteGeometry();
        },
        rollback() {
          check();
          if (candidatePlanet && committed) copyTerrainPrefix(candidatePlanet.buffer, previousTerrain);
          globalReliefBuffer = previous; pointFrames = previousFrames;
          pointSeedSource = previousSource;
          if (candidatePlanet) { terrainBuffer = previousTerrain; activePlanet = previousPlanet; }
          activePlanetValid = previousPlanetValid; committed = false; noteGeometry();
        },
        dispose() {
          if (retirement) return retirement;
          if (closed && !candidatePlanet) return;
          closed = true;
          (committed ? previousSource : candidateSource)?.close();
          if (candidatePlanet) {
            retirement = retireTerrain(committed ? previousTerrainOwner : candidatePlanet).then(() => {
              (committed ? previous : candidate).destroy();
              if (reliefTransaction === transaction) reliefTransaction = null;
            }, error => { retirement = null; throw error; });
            return retirement;
          }
          (committed ? previous : candidate).destroy();
          if (reliefTransaction === transaction) reliefTransaction = null;
        },
      });
      reliefTransaction = transaction;
      return transaction;
    }

    function updateGlobalReliefPointFrame(frame) {
      if (reliefDisposed || reliefTransaction && !reliefTransaction.terrainBuffer) throw Error('Global relief owner unavailable');
      if (!pointFrames.length) return false;
      // A compound candidate has independent frames and buffers. Rebase only
      // the currently published source while its replacement is preparing;
      // rollback retains these latest old-source templates by reference.
      // Validate EVERY frame before writing either one: malformed camera state
      // cannot leave the actor frame partially rebased.
      if (!(frame instanceof Float32Array) || frame.length !== pointFrames.length * 32 || !frame.every(Number.isFinite)
        || frame.some((value, i) => i % 32 >= 3 && value !== pointFrames[Math.floor(i / 32)].template[i % 32])) {
        throw RangeError('Global relief point frame');
      }
      let changed = false;
      for (let i = 0; i < pointFrames.length; i++) {
        const entry = pointFrames[i], part = frame.subarray(i * 32, i * 32 + 32);
        if (part[0] === entry.template[0] && part[1] === entry.template[1] && part[2] === entry.template[2]) continue;
        device.queue.writeBuffer(globalReliefBuffer, entry.offset * 4, part);
        entry.template = part.slice(); changed = true; noteGeometry();
      }
      return changed;
    }

    function setScene(frame, scene, gpuPlan = null) {
      if (pointFrames.length) updateGlobalReliefPointFrame(scene.globalReliefPointFrame);
      frame.sphereCount = scene.sphereCount;
      frame.boxCount = scene.boxCount || 0;
      frame.lineLightCount = scene.lineLightCount || 0;
      const charTriCapacity = Math.floor(characterTriFloatCapacity / rayLod.FLOATS_PER_TRI);
      frame.characterTriCount = Math.min(scene.characterTris?.triCount || 0, charTriCapacity);
      frame.characterCapsuleCount = Math.min(scene.characterShadowCapsules?.count || 0, MAX_SHADOW_CAPSULES);
      frame.characterCapsuleOffset = characterTriFloatCapacity;
      const shadowBvh = scene.characterShadowBvh;
      if (gpuPlan && shadowBvh) throw new Error('CPU and GPU character shadow packets are mutually exclusive');
      if (gpuPlan) {
        if (!Number.isSafeInteger(gpuPlan.triCount) || gpuPlan.triCount <= 0
          || gpuPlan.nodeCount !== gpuPlan.triCount * 2 - 1
          || gpuPlan.triangleOffset !== gpuPlan.nodeCount * 8
          || gpuPlan.triangleOffset + gpuPlan.triCount * 16 > SHADOW_BVH_FLOAT_CAPACITY) {
          throw new RangeError('GPU character shadow packet exceeds capacity');
        }
        frame.characterCapsuleCount = -gpuPlan.nodeCount;
        frame.characterCapsuleOffset = shadowBvhOffset + gpuPlan.triangleOffset;
      }
      if (shadowBvh) {
        if (!(shadowBvh.data instanceof Float32Array) ||
            shadowBvh.triCount <= 0 || !Number.isInteger(shadowBvh.triCount) ||
            shadowBvh.nodeCount !== shadowBvh.triCount * 2 - 1 ||
            shadowBvh.triangleOffset !== shadowBvh.nodeCount * 8 ||
            shadowBvh.data.length !== shadowBvh.triangleOffset + shadowBvh.triCount * 16 ||
            shadowBvh.data.length > SHADOW_BVH_FLOAT_CAPACITY) {
          throw new RangeError('Invalid or oversized full character shadow BVH');
        }
        // Native ABI uses negative node count and absolute triangle float offset.
        frame.characterCapsuleCount = -shadowBvh.nodeCount;
        frame.characterCapsuleOffset = shadowBvhOffset + shadowBvh.triangleOffset;
      }
      sphereData.fill(0);
      for (let i = 0; i < scene.sphereCount; i++) {
        const base = i * sphereStrideFloats;
        sphereData[base + 0] = scene.centers[i * 3 + 0];
        sphereData[base + 1] = scene.centers[i * 3 + 1];
        sphereData[base + 2] = scene.centers[i * 3 + 2];
        sphereData[base + 3] = scene.radii[i];
        sphereData[base + 4] = scene.colors[i * 3 + 0];
        sphereData[base + 5] = scene.colors[i * 3 + 1];
        sphereData[base + 6] = scene.colors[i * 3 + 2];
        sphereData[base + 7] = scene.refls[i];
        sphereData[base + 8] = scene.roughs[i];
        sphereData[base + 9] = scene.emissions[i];
        // Previous PRESENTED centers (not physics substep prevPos), current origin.
        if (scene.prevCenters) {
          sphereData[base + 12] = scene.prevCenters[i * 3 + 0];
          sphereData[base + 13] = scene.prevCenters[i * 3 + 1];
          sphereData[base + 14] = scene.prevCenters[i * 3 + 2];
        } else {
          sphereData[base + 12] = scene.centers[i * 3 + 0];
          sphereData[base + 13] = scene.centers[i * 3 + 1];
          sphereData[base + 14] = scene.centers[i * 3 + 2];
        }
        sphereData[base + 15] = scene.motionValid ? 1 : 0;
      }
      device.queue.writeBuffer(sphereBuffer, 0, sphereData);

      boxData.fill(0);
      for (let i = 0; i < frame.boxCount; i++) {
        const base = i * boxStrideFloats;
        boxData[base + 0] = scene.boxCenters[i * 3 + 0];
        boxData[base + 1] = scene.boxCenters[i * 3 + 1];
        boxData[base + 2] = scene.boxCenters[i * 3 + 2];
        boxData[base + 3] = scene.boxHalves[i * 3 + 0];
        boxData[base + 4] = scene.boxAxes[i * 9 + 0];
        boxData[base + 5] = scene.boxAxes[i * 9 + 1];
        boxData[base + 6] = scene.boxAxes[i * 9 + 2];
        boxData[base + 7] = scene.boxHalves[i * 3 + 1];
        boxData[base + 8] = scene.boxAxes[i * 9 + 3];
        boxData[base + 9] = scene.boxAxes[i * 9 + 4];
        boxData[base + 10] = scene.boxAxes[i * 9 + 5];
        boxData[base + 11] = scene.boxHalves[i * 3 + 2];
        boxData[base + 12] = scene.boxAxes[i * 9 + 6];
        boxData[base + 13] = scene.boxAxes[i * 9 + 7];
        boxData[base + 14] = scene.boxAxes[i * 9 + 8];
        boxData[base + 15] = scene.boxMaterials[i * 3 + 0];
        boxData[base + 16] = scene.boxColors[i * 3 + 0];
        boxData[base + 17] = scene.boxColors[i * 3 + 1];
        boxData[base + 18] = scene.boxColors[i * 3 + 2];
        boxData[base + 19] = scene.boxMaterials[i * 3 + 1];
        boxData[base + 20] = scene.boxMaterials[i * 3 + 2];
      }
      device.queue.writeBuffer(boxBuffer, 0, boxData);

      lineLightData.fill(0);
      for (let i = 0; i < frame.lineLightCount; i++) {
        const base = i * lineLightStrideFloats;
        lineLightData[base + 0] = scene.lineLightP0[i * 3 + 0];
        lineLightData[base + 1] = scene.lineLightP0[i * 3 + 1];
        lineLightData[base + 2] = scene.lineLightP0[i * 3 + 2];
        lineLightData[base + 3] = scene.lineLightMeta[i * 2 + 0];
        lineLightData[base + 4] = scene.lineLightP1[i * 3 + 0];
        lineLightData[base + 5] = scene.lineLightP1[i * 3 + 1];
        lineLightData[base + 6] = scene.lineLightP1[i * 3 + 2];
        lineLightData[base + 7] = scene.lineLightMeta[i * 2 + 1];
        lineLightData[base + 8] = scene.lineLightColors[i * 3 + 0];
        lineLightData[base + 9] = scene.lineLightColors[i * 3 + 1];
        lineLightData[base + 10] = scene.lineLightColors[i * 3 + 2];
      }
      device.queue.writeBuffer(lineLightBuffer, 0, lineLightData);

      characterData.fill(0);
      if (scene.characterTris?.data && frame.characterTriCount > 0) {
        const floatCount = Math.min(
          scene.characterTris.data.length,
          frame.characterTriCount * rayLod.FLOATS_PER_TRI
        );
        characterData.set(scene.characterTris.data.subarray(0, floatCount), 0);
      }
      if (scene.characterShadowCapsules?.data && frame.characterCapsuleCount > 0) {
        const capsuleFloatCount = Math.min(
          scene.characterShadowCapsules.data.length,
          frame.characterCapsuleCount * FLOATS_PER_SHADOW_CAPSULE
        );
        characterData.set(
          scene.characterShadowCapsules.data.subarray(0, capsuleFloatCount),
          characterTriFloatCapacity
        );
      }
      device.queue.writeBuffer(characterBuffer, 0, characterData);
      if (shadowBvh) {
        device.queue.writeBuffer(characterBuffer,
          shadowBvhOffset * Float32Array.BYTES_PER_ELEMENT, shadowBvh.data);
      }

      // Explicit renderOrigin only — absence with an enabled patch throws inside pack().
      if (scene.terrainPatches != null) {
        if (!atlasUploads) throw new Error('terrain atlas producer unavailable');
        if (terrainUploadMode !== 'atlas') atlasUploads = terrainApi.createCollectionUploadState();
        atlasUploads.update(scene.terrainPatches, scene.renderOrigin, scene.terrainRevision ?? 0,
          (data, offset) => {device.queue.writeBuffer(terrainBuffer, offset, data);noteGeometry();});
        terrainUploadMode = 'atlas';
      } else {
        if (terrainUploadMode !== 'single') terrainUploads = terrainApi.createUploadState();
        terrainUploads.update(scene.terrainPatch ?? null, scene.renderOrigin,
          scene.terrainRevision ?? 0,
          (data) => {device.queue.writeBuffer(terrainBuffer, 0, data);noteGeometry();});
        terrainUploadMode = 'single';
      }
      const waterPacket = waterApi.pack(scene.waterBodies ?? [], scene.renderOrigin);
      device.queue.writeBuffer(waterBuffer, 0, waterPacket);
    }

    return {
      sphereBuffer,
      boxBuffer,
      lineLightBuffer,
      characterBuffer,
      getCharacterShadowRefitOutput() {
        return { outputBuffer: characterBuffer, outputBaseFloats: shadowBvhOffset,
          outputFloatCapacity: maxCharFloats };
      },
      get terrainBuffer() { return terrainBuffer; },
      getTerrainUploadStats: () => terrainUploadMode === 'atlas' ? atlasUploads.stats() : terrainUploads.stats(),
      getDiagnosticGeometryRevision: () => diagnosticGeometryRevision,
      get waterBuffer() { return waterBuffer; },
      get globalReliefBuffer() { return globalReliefBuffer; },
      getPointSeedSource() { return pointSeedSource && pointFrames.length === 1
        ? { source: pointSeedSource, frame: pointFrames[0].template } : null; },
      uploadGlobalRelief,
      validateGlobalReliefPacket,
      prepareGlobalRelief,
      preparePlanetMeshScene,
      writePlanetMeshView,
      getPlanetMeshSceneGeneration: () => !planetDisposed && activePlanetValid ? activePlanet.generation : null,
      invalidatePlanetMeshScene,
      updateGlobalReliefPointFrame,
      setScene,
      dispose() {
        planetDisposed = true;
        const reliefRetirement = reliefTransaction?.dispose();
        reliefDisposed = true;
        pointSeedSource?.close(); pointSeedSource = null;
        sphereBuffer.destroy();
        boxBuffer.destroy();
        lineLightBuffer.destroy();
        characterBuffer.destroy();
        const terrainRetirement=planetMeshAggregate
          ? Promise.all([...terrainOwners].map(retireTerrain).concat(reliefRetirement ?? [])) : null;
        if(!planetMeshAggregate)terrainBuffer.destroy();
        waterBuffer.destroy();
        globalReliefBuffer.destroy();
        return terrainRetirement;
      },
    };
  }

  window.EngineWebGPUSceneBuffers = { createWebGPUSceneBuffers };
})();
