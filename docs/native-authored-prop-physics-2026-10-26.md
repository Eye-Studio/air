# Native Authored Prop Physics

## Shared Data Path

`native/tools/export-planet-scene.mjs` schema2 exports parallel `sphere_physics`
and `box_physics` arrays alongside unchanged render geometry. Each sphere's
mass/friction/restitution and each box's friction/restitution come from the
actual `EngineScene` factory. Player exclusion and ordering are identical in
both arrays. Lake's outer schema1 contains this same nested geometry schema2.
Cargo regenerates both snapshots; there are no external saved-v1 assets to
migrate. Render/WGSL primitive layout and geometry calculations are unchanged.

Fallbacks only when a factory field is undefined follow existing browser Jolt
defaults: sphere1kg/0.4friction/0.2restitution, box0.4/0.25. These are not copies
of the sphere mass formula or a second scene layout. Current Planet/Lake props
have explicit authored values, so the fallback branch is not their data source.

Native typed admission in `scene/authoring.rs` validates schema, exact matching
array lengths and finite representable data. Mass remains positive after f32
conversion, friction is nonnegative finite (not incorrectly clamped to1), and
restitution is within0..1. Unknown/missing/malformed metadata fails closed.
`SphereInstance`/`BoxInstance` remain pure rendering structs; PlanetScene owns
the parallel game metadata. Orbit has empty arrays. No Jolt handles enter gfx.

`player/gameplay.rs` maps metadata into actual Jolt SceneDesc instead of the
old prop1kg/0.5friction/0.05restitution and wall0.8/0 constants. A runtime
geometry/metadata count mismatch is rejected before zipping or creating a world.
Player80kg/no-bounce policy is unchanged; Lab's explicit old defaults remain
until its separate shared-authoring milestone.

## Verification

Focused Node factory/schema tests16PASS; full npm1483total/1468PASS/15skip/0fail
(16.61s). Tests compare independent actual factory mass/friction/restitution,
both metadata lengths and malformed values; friction1.5 remains valid.

Native91PASS19ignored (15.09s): typed admission/malformed metadata, actual
Planet/Lake GamePlayer SceneDesc equality, runtime count mismatch, and actual
Jolt bounce with authored restitution>0.7 versus zero-rest control. The prop
really falls first; upward rebound must exceed2m/s while zero control remains
below0.2m/s. Existing player rest/walk/jump, terrain, rebasing and Orbit tests pass.

Coordinator caught an incorrect worker assumption that ground restitution0
prevents prop bounce. Jolt5's default combined restitution is max(bodyA,bodyB),
not their product; the actual solver test verifies the intended effect. Existing
typed player contact listener still forces player-contact restitution to0.

All-target CheckOnly PASS10.41s; BuildOnly PASS8.31s. Logs:
`.air-agents/native-prop-physics-{final-tests,node-suite,check,build}.log`.
This is shared authored-value/solver integration, not complete browser/native
contact-policy or cross-platform performance parity. Browser restitution
multipliers/very-small-mass floor and authored Lab still require separate review.

## Delegation And Integration

Cursor00e5abd4 completed284.406s, exit0, nine allowed files/no violations/no retry.
It ran16Node checks, not Cargo. Coordinator reviewed/integrated, fixed arbitrary
friction<=1 restriction, added runtime count rejection and real Jolt bounce
control, then executed full checks. No worker runtime claim was accepted as GPU
or solver evidence. No shader change or public-web runtime/deployment implied.

Final ordinary window check: rebuilt DX12 native process12916,1280x800,
Planet with real house/props/actor and all Reflections stages ready. Image
inspected; no ERROR/Validation/panic in the window log. Returned to MENU to
avoid idle scene GPU work. This verifies ordinary startup, not isolated FPS or
all-scene visual parity. Old26568 closed from its observed MENU before relink.
