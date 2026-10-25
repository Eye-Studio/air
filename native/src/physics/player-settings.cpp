// Same pinned Jolt 5.0.0 headers/Release defines as joltc-sys; no guessed offsets.
#include <Jolt/Jolt.h>
#include <Jolt/Physics/PhysicsSettings.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/Physics/Body/Body.h>
#include <Jolt/Physics/Collision/ContactListener.h>
#include <cmath>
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
