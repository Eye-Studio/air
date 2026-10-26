// Typed against the same pinned Jolt headers and Release defines as JoltC.
#include <Jolt/Jolt.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/Physics/Body/BodyCreationSettings.h>
#include <Jolt/Physics/Body/Body.h>
#include <Jolt/Physics/Body/MotionProperties.h>
#include <Jolt/Physics/Collision/ContactListener.h>
#include <Jolt/Physics/Collision/Shape/BoxShape.h>
#include <Jolt/Physics/Collision/Shape/ConvexHullShape.h>
#include <Jolt/Physics/Collision/Shape/StaticCompoundShape.h>
#include <atomic>
#include <memory>

class AirRocketContacts final : public JPH::ContactListener {
public:
  JPH::PhysicsSystem *system;
  JPH::Body *vehicle = nullptr;
  JPH::Body *floor = nullptr;
  bool vehicle_added = false, floor_added = false;
  std::atomic<bool> touching{false};
  explicit AirRocketContacts(JPH::PhysicsSystem *value) : system(value) {}
  ~AirRocketContacts() {
    system->SetContactListener(nullptr);
    auto &bi = system->GetBodyInterface();
    for (auto entry : {std::make_pair(vehicle, vehicle_added), std::make_pair(floor, floor_added)}) {
      if (!entry.first) continue;
      const auto id = entry.first->GetID();
      if (entry.second) bi.RemoveBody(id);
      bi.DestroyBody(id);
    }
  }
  void OnContactAdded(const JPH::Body &, const JPH::Body &, const JPH::ContactManifold &, JPH::ContactSettings &) override { touching.store(true); }
  void OnContactPersisted(const JPH::Body &, const JPH::Body &, const JPH::ContactManifold &, JPH::ContactSettings &) override { touching.store(true); }
};

extern "C" void *air_rocket_contacts_create(void *physics, const float *points,
    const uint32_t *counts, uint32_t part_count, float mass, float half_extent) {
  if (!physics || !points || !counts || part_count == 0) return nullptr;
  try {
    auto owner = std::make_unique<AirRocketContacts>(static_cast<JPH::PhysicsSystem *>(physics));
    JPH::StaticCompoundShapeSettings compound;
    uint32_t offset = 0;
    for (uint32_t part = 0; part < part_count; ++part) {
      JPH::Array<JPH::Vec3> cloud;
      for (uint32_t i = 0; i < counts[part]; ++i, ++offset)
        cloud.push_back(JPH::Vec3(points[3 * offset], points[3 * offset + 1], points[3 * offset + 2]));
      JPH::ConvexHullShapeSettings hull(cloud);
      hull.mMaxConvexRadius = 0.002f;
      auto result = hull.Create();
      if (result.HasError()) return nullptr;
      compound.AddShape(JPH::Vec3::sZero(), JPH::Quat::sIdentity(), result.Get());
    }
    auto shape = compound.Create();
    if (shape.HasError()) return nullptr;
    JPH::BodyCreationSettings settings(shape.Get(), JPH::RVec3(0, 100, 0),
        JPH::Quat::sIdentity(), JPH::EMotionType::Dynamic, 1);
    settings.mOverrideMassProperties = JPH::EOverrideMassProperties::CalculateInertia;
    settings.mMassPropertiesOverride.mMass = mass;
    settings.mMotionQuality = JPH::EMotionQuality::LinearCast;
    settings.mAllowedDOFs = JPH::EAllowedDOFs::TranslationX | JPH::EAllowedDOFs::TranslationY | JPH::EAllowedDOFs::TranslationZ;
    settings.mLinearDamping = settings.mAngularDamping = settings.mRestitution = settings.mGravityFactor = 0;
    settings.mFriction = 0.8f;
    settings.mMaxLinearVelocity = 100000;
    settings.mMaxAngularVelocity = 100;
    auto &bi = owner->system->GetBodyInterface();
    owner->vehicle = bi.CreateBody(settings);
    if (!owner->vehicle) return nullptr;
    bi.AddBody(owner->vehicle->GetID(), JPH::EActivation::Activate);
    owner->vehicle_added = true;
    JPH::RefConst<JPH::Shape> floor_shape = new JPH::BoxShape(JPH::Vec3(half_extent, 0.05f, half_extent), 0.001f);
    JPH::BodyCreationSettings pad(floor_shape, JPH::RVec3(0, -0.05f, 0), JPH::Quat::sIdentity(), JPH::EMotionType::Static, 0);
    pad.mFriction = 0.9f;
    pad.mRestitution = 0;
    owner->floor = bi.CreateBody(pad);
    if (!owner->floor) return nullptr;
    bi.AddBody(owner->floor->GetID(), JPH::EActivation::DontActivate);
    owner->floor_added = true;
    auto config = owner->system->GetPhysicsSettings();
    config.mPenetrationSlop = 0.001f;
    config.mSpeculativeContactDistance = 0.02f;
    config.mManifoldToleranceSq = 0.001f * 0.001f;
    config.mNumPositionSteps = 8;
    config.mLinearCastThreshold = 0.05f;
    config.mLinearCastMaxPenetration = 0.001f;
    owner->system->SetPhysicsSettings(config);
    owner->system->SetContactListener(owner.get());
    owner->system->OptimizeBroadPhase();
    return owner.release();
  } catch (...) { return nullptr; }
}

// Single-threaded owner: calls occur only outside PhysicsSystem::Update.
extern "C" void air_rocket_contacts_prepare(void *opaque, const float *p, const float *q, const float *v, float mass) {
  auto &owner = *static_cast<AirRocketContacts *>(opaque);
  auto properties = owner.vehicle->GetShape()->GetMassProperties();
  properties.ScaleToMass(mass);
  auto *motion = owner.vehicle->GetMotionProperties();
  motion->SetMassProperties(motion->GetAllowedDOFs(), properties);
  auto &bi = owner.system->GetBodyInterface();
  bi.SetPositionRotationAndVelocity(owner.vehicle->GetID(), JPH::RVec3(p[0], p[1], p[2]),
      JPH::Quat(q[0], q[1], q[2], q[3]), JPH::Vec3(v[0], v[1], v[2]), JPH::Vec3::sZero());
  bi.ActivateBody(owner.vehicle->GetID());
  owner.touching.store(false);
}

extern "C" int air_rocket_contacts_read(void *opaque, float *p, float *v) {
  auto &owner = *static_cast<AirRocketContacts *>(opaque);
  auto &bi = owner.system->GetBodyInterface();
  const auto position = bi.GetPosition(owner.vehicle->GetID());
  const auto velocity = bi.GetLinearVelocity(owner.vehicle->GetID());
  for (uint32_t i = 0; i < 3; ++i) { p[i] = float(position[i]); v[i] = velocity[i]; }
  return owner.touching.load() ? 1 : 0;
}
extern "C" void air_rocket_contacts_destroy(void *opaque) { delete static_cast<AirRocketContacts *>(opaque); }
