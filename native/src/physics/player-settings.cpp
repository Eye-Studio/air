// Same pinned Jolt 5.0.0 headers/Release defines as joltc-sys; no guessed offsets.
#include <Jolt/Jolt.h>
#include <Jolt/Physics/PhysicsSettings.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/Physics/Body/Body.h>
#include <Jolt/Physics/Collision/ContactListener.h>
#include <Jolt/Physics/Collision/Shape/MeshShape.h>
#include <cmath>
#include <cstdint>
#include <new>

class AirPlayerContacts final : public JPH::ContactListener {
  static void apply(const JPH::Body &a, const JPH::Body &b, JPH::ContactSettings &settings) {
    if (a.GetUserData() == 1 || b.GetUserData() == 1) settings.mCombinedRestitution = 0.0f;
  }
  void OnContactAdded(const JPH::Body &a,const JPH::Body &b,const JPH::ContactManifold &,JPH::ContactSettings &settings) override { apply(a,b,settings); }
  void OnContactPersisted(const JPH::Body &a,const JPH::Body &b,const JPH::ContactManifold &,JPH::ContactSettings &settings) override { apply(a,b,settings); }
};

extern "C" void *air_jolt_player_contacts_create(void *opaque) {
  if (!opaque) return nullptr;
  auto *listener = new (std::nothrow) AirPlayerContacts;
  if (listener) reinterpret_cast<JPH::PhysicsSystem *>(opaque)->SetContactListener(listener);
  return listener;
}
extern "C" void air_jolt_player_contacts_destroy(void *opaque,void *listener) {
  if (opaque) reinterpret_cast<JPH::PhysicsSystem *>(opaque)->SetContactListener(nullptr);
  delete reinterpret_cast<AirPlayerContacts *>(listener);
}

extern "C" int air_jolt_player_penetration_slop(void *opaque, float value, float *readback) {
  if (!opaque || !readback || !std::isfinite(value) || value < 0 || value > 0.02f) return 1;
  auto *physics = reinterpret_cast<JPH::PhysicsSystem *>(opaque);
  auto settings = physics->GetPhysicsSettings();
  settings.mPenetrationSlop = value;
  physics->SetPhysicsSettings(settings);
  *readback = physics->GetPhysicsSettings().mPenetrationSlop;
  return std::fabs(*readback - value) <= 1e-7f ? 0 : 2;
}

extern "C" int air_jolt_player_set_ccd(void *opaque, float threshold, float max_penetration) {
  if (!opaque || !std::isfinite(threshold) || !std::isfinite(max_penetration)
      || threshold <= 0.0f || threshold > 1.0f
      || max_penetration < 0.0f || max_penetration > 1.0f) {
    return 1;
  }
  auto *physics = reinterpret_cast<JPH::PhysicsSystem *>(opaque);
  auto settings = physics->GetPhysicsSettings();
  settings.mLinearCastThreshold = threshold;
  settings.mLinearCastMaxPenetration = max_penetration;
  physics->SetPhysicsSettings(settings);
  const auto &readback = physics->GetPhysicsSettings();
  return std::fabs(readback.mLinearCastThreshold - threshold) <= 1.0e-6f
      && std::fabs(readback.mLinearCastMaxPenetration - max_penetration) <= 1.0e-6f ? 0 : 2;
}

// Opaque JPC_Shape matches joltc-sys; MeshShape is not exported by 0.3.1.
typedef struct JPC_Shape JPC_Shape;

static constexpr float kMeshMaxLocalMeters = 4096.0f;
static constexpr float kDegenerateArea2 = 1.0e-12f;

extern "C" int air_jolt_mesh_shape_create(
    const float *positions_xyz,
    uint32_t vertex_count,
    const uint32_t *indices,
    uint32_t index_count,
    JPC_Shape **out_shape) {
  if (out_shape == nullptr) {
    return 1;
  }
  *out_shape = nullptr;
  if (positions_xyz == nullptr || indices == nullptr) {
    return 2;
  }
  if (vertex_count < 3 || vertex_count > 263169u || index_count < 3
      || index_count > 1572864u || (index_count % 3u) != 0u) {
    return 3;
  }

  for (uint32_t i = 0; i < vertex_count; ++i) {
    const float x = positions_xyz[i * 3u + 0u];
    const float y = positions_xyz[i * 3u + 1u];
    const float z = positions_xyz[i * 3u + 2u];
    if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) {
      return 4;
    }
    if (std::fabs(x) > kMeshMaxLocalMeters || std::fabs(y) > kMeshMaxLocalMeters
        || std::fabs(z) > kMeshMaxLocalMeters) {
      return 5;
    }
  }

  const uint32_t tri_count = index_count / 3u;
  for (uint32_t t = 0; t < tri_count; ++t) {
    const uint32_t i0 = indices[t * 3u + 0u];
    const uint32_t i1 = indices[t * 3u + 1u];
    const uint32_t i2 = indices[t * 3u + 2u];
    if (i0 >= vertex_count || i1 >= vertex_count || i2 >= vertex_count) {
      return 6;
    }
    const float ax = positions_xyz[i0 * 3u + 0u];
    const float ay = positions_xyz[i0 * 3u + 1u];
    const float az = positions_xyz[i0 * 3u + 2u];
    const float bx = positions_xyz[i1 * 3u + 0u] - ax;
    const float by = positions_xyz[i1 * 3u + 1u] - ay;
    const float bz = positions_xyz[i1 * 3u + 2u] - az;
    const float cx = positions_xyz[i2 * 3u + 0u] - ax;
    const float cy = positions_xyz[i2 * 3u + 1u] - ay;
    const float cz = positions_xyz[i2 * 3u + 2u] - az;
    const float nx = by * cz - bz * cy;
    const float ny = bz * cx - bx * cz;
    const float nz = bx * cy - by * cx;
    if ((nx * nx + ny * ny + nz * nz) < kDegenerateArea2) {
      return 7;
    }
  }

  try {
    JPH::MeshShapeSettings settings;
    settings.mTriangleVertices.resize(vertex_count);
    for (uint32_t i = 0; i < vertex_count; ++i) {
      settings.mTriangleVertices[i] = JPH::Float3(
          positions_xyz[i * 3u + 0u],
          positions_xyz[i * 3u + 1u],
          positions_xyz[i * 3u + 2u]);
    }
    settings.mIndexedTriangles.resize(tri_count);
    for (uint32_t t = 0; t < tri_count; ++t) {
      settings.mIndexedTriangles[t] = JPH::IndexedTriangle(
          indices[t * 3u + 0u],
          indices[t * 3u + 1u],
          indices[t * 3u + 2u],
          0);
    }

    JPH::ShapeSettings::ShapeResult result = settings.Create();
    if (result.HasError()) {
      return 8;
    }
    JPH::Shape *shape = result.Get().GetPtr();
    if (shape == nullptr) {
      return 8;
    }
    // BodyCreationSettings / caller own one Ref; settings Result drops on exit.
    shape->AddRef();
    *out_shape = reinterpret_cast<JPC_Shape *>(shape);
    return 0;
  } catch (...) {
    return 99;
  }
}

extern "C" void air_jolt_shape_release(JPC_Shape *shape) {
  if (shape == nullptr) {
    return;
  }
  reinterpret_cast<JPH::Shape *>(shape)->Release();
}
