import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const glass = await loadRayTransport('glass');
const specular = await loadRayTransport('specular');
const glassLight = glass.builder.functionRange(glass.result.files['glass-lighting.wgsl'], 'glassMain').text;
const specularLight = specular.builder.functionRange(
  specular.result.files['specular-lighting.wgsl'], 'specularMain').text;

function stageZ(stages, id) {
  const stage = stages.find(entry => entry.id === id);
  assert.ok(stage, id);
  return stage.workgroupsZ;
}

function leafCount(rayCount, waterMode) {
  return waterMode ? rayCount * 2 : 1;
}

/** Independent CPU ownership oracle for one-lane-per-gid.z lighting. */
function glassOwner(z, { active, legCount, rayCount, waterMode }) {
  if (!active || z >= 12) return null;
  const legIndex = (z / 4) | 0;
  const leafIndex = z % 4;
  if (legIndex >= legCount) return null;
  if (leafIndex >= leafCount(rayCount, waterMode)) return null;
  return { legIndex, leafIndex };
}

function specularOwner(z, { active, rayCount, waterMode }) {
  if (!active || z >= 4) return null;
  const leafIndex = z;
  if (leafIndex >= leafCount(rayCount, waterMode)) return null;
  return { leafIndex };
}

function assertOrder(body, earlier, later, label) {
  const a = body.search(earlier);
  const b = body.search(later);
  assert.ok(a >= 0, `${label}: missing ${earlier}`);
  assert.ok(b >= 0, `${label}: missing ${later}`);
  assert.ok(a < b, `${label}: ${earlier} must precede ${later}`);
}

test('manifest GLASS/SPECULAR stage constants dispatch one leaf lane per gid.z', () => {
  const { GLASS_TRANSPORT_STAGES, SPECULAR_TRANSPORT_STAGES } = glass.manifest;
  assert.equal(stageZ(GLASS_TRANSPORT_STAGES, 'glassLighting'), 12);
  assert.equal(stageZ(SPECULAR_TRANSPORT_STAGES, 'specularLighting'), 4);
  for (const id of ['glassPrepare', 'glassExpand', 'glassCompose']) {
    assert.equal(stageZ(GLASS_TRANSPORT_STAGES, id) ?? 1, 1);
  }
  for (const id of ['specularPrepare', 'specularExpand', 'specularCompose']) {
    assert.equal(stageZ(SPECULAR_TRANSPORT_STAGES, id) ?? 1, 1);
  }
});

test('dry compact Specular dispatches one live lane; water keeps all four leaves', () => {
  const {getSpecularTransportStages,SPECULAR_TRANSPORT_STAGES}=specular.manifest;
  for(const params of [undefined,{}, {primaryWater:undefined},{primaryWater:true}])
    assert.equal(getSpecularTransportStages(params),SPECULAR_TRANSPORT_STAGES);
  const dry=getSpecularTransportStages({primaryWater:false});
  assert.ok(Object.isFrozen(dry));assert.notEqual(dry,SPECULAR_TRANSPORT_STAGES);
  assert.deepEqual(Array.from(dry,s=>s.id),Array.from(SPECULAR_TRANSPORT_STAGES,s=>s.id));
  for(const stage of dry){assert.ok(Object.isFrozen(stage));assert.equal(stage.workgroupsZ??1,1);}
  for(const primaryWater of [null,0,1,'false',{},[]])assert.throws(()=>getSpecularTransportStages({primaryWater}),/boolean/);
  const graph=specular.manifest.buildSpecularTransportWGSL(specular.ray,{primaryWater:false});
  for(const name of ['specular-lighting.wgsl','specular-solar-lighting.wgsl'])
    assert.match(specular.builder.functionRange(graph.files[name],'specularMain').text,/if \(gid\.z >= 1u\) \{ return; \}/);
});

test('glass lighting owns one continuationLight store via gid.z without leaf loops', () => {
  assert.match(glassLight, /if \(gid\.z >= 12u\) \{ return; \}/);
  assert.match(glassLight, /let legIndex = gid\.z \/ 4u;/);
  assert.match(glassLight, /let leafIndex = gid\.z % 4u;/);
  assert.match(glassLight, /legIndex >= u32\(base\.legCount\)/);
  assert.match(glassLight,
    /leafIndex >= count/);
  assert.match(glassLight, /let count = select\(1u, u32\(glassStageRecords\[recordIndex\]\.parents\[legIndex\]\.rayCount\) \* 2u, waterMode\)/);
  assert.equal((glassLight.match(/\.color = continuationLight\(/g) || []).length, 1);
  assert.match(glassLight,
    /parents\[legIndex\]\.leaves\[leafIndex\]\.color = continuationLight\(leaf, waterMode\);/);
  assert.doesNotMatch(glassLight, /for\s*\(\s*var\s+legIndex/);
  assert.doesNotMatch(glassLight, /for\s*\(\s*var\s+leafIndex/);
  assertOrder(glassLight, /gid\.z >= 12u/, /parents\[/, 'gid.z before parent');
  assertOrder(glassLight, /legIndex >= u32\(base\.legCount\)/, /parents\[/, 'leg guard before parent');
  assertOrder(glassLight,
    /leafIndex >= count/,
    /leaves\[leafIndex\]/, 'leaf guard before leaf read');
  assert.match(glass.builder.functionRange(glass.result.helpersWGSL, 'continuationLight').text,
    /fn continuationLight\(/);
});

test('specular lighting owns one specularLightLeaf store via gid.z without leaf loops', () => {
  assert.match(specularLight, /if \(gid\.z >= 4u\) \{ return; \}/);
  assert.match(specularLight, /let leafIndex = gid\.z;/);
  assert.match(specularLight,
    /leafIndex >= leafCount/);
  assert.match(specularLight, /let leafCount = select\(1u, u32\(specularStageRecords\[recordIndex\]\.parent\.rayCount\) \* 2u, waterMode\)/);
  assert.equal((specularLight.match(/\.color = specularLightLeaf\(/g) || []).length, 1);
  assert.match(specularLight,
    /parent\.leaves\[leafIndex\]\.color = specularLightLeaf\(leaf, waterMode\);/);
  assert.doesNotMatch(specularLight, /for\s*\(\s*var\s+leafIndex/);
  assertOrder(specularLight, /gid\.z >= 4u/, /parent\.leaves\[/, 'gid.z before leaf');
  assertOrder(specularLight,
    /leafIndex >= leafCount/,
    /parent\.leaves\[leafIndex\]/, 'count guard before leaf read');
  assert.match(specular.builder.functionRange(specular.result.helpersWGSL, 'specularLightLeaf').text,
    /fn specularLightLeaf\(/);
});

test('CPU ownership oracle covers legs/rays/water and rejects inactive/poison lanes', () => {
  for (const legCount of [0, 1, 2, 3]) {
    for (const rayCount of [1, 2]) {
      for (const waterMode of [false, true]) {
        const count = leafCount(rayCount, waterMode);
        const activeOwned = new Map();
        for (let z = 0; z < 16; z++) {
          assert.equal(glassOwner(z, { active: false, legCount, rayCount, waterMode }), null);
          const owned = glassOwner(z, { active: true, legCount, rayCount, waterMode });
          if (z >= 12) assert.equal(owned, null, `poison z=${z}`);
          if (!owned) continue;
          const key = `${owned.legIndex}:${owned.leafIndex}`;
          assert.equal(activeOwned.has(key), false, `duplicate glass owner ${key}`);
          activeOwned.set(key, z);
        }
        const expected = new Set();
        for (let leg = 0; leg < legCount; leg++) {
          for (let leaf = 0; leaf < count; leaf++) expected.add(`${leg}:${leaf}`);
        }
        assert.deepEqual([...activeOwned.keys()].sort(), [...expected].sort());
      }
    }
  }

  for (const rayCount of [1, 2]) {
    for (const waterMode of [false, true]) {
      const count = leafCount(rayCount, waterMode);
      const activeOwned = new Map();
      for (let z = 0; z < 8; z++) {
        assert.equal(specularOwner(z, { active: false, rayCount, waterMode }), null);
        const owned = specularOwner(z, { active: true, rayCount, waterMode });
        if (z >= 4) assert.equal(owned, null, `poison z=${z}`);
        if (!owned) continue;
        assert.equal(activeOwned.has(owned.leafIndex), false);
        activeOwned.set(owned.leafIndex, z);
      }
      assert.deepEqual([...activeOwned.keys()].sort((a, b) => a - b),
        [...Array(count).keys()]);
    }
  }
});
