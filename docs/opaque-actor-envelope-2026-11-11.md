# Opaque Actor Envelope Policy

## Implementation

`engine/world/composed-relief-envelope.mjs` accepts the explicit boolean option
`opaqueActorElision`, defaultfalse. It models ONLY the optional shader early
return in `shaders/webgpu/point-pair-parent-elision.mjs`, not a tighter bound
asserted for the historical canonical mix polynomial.

Both policies use the same immutable height pyramids and frame snapshots.
The returned model exposes fieldPolicy (`point-pair-exact-one-elision` or
`canonical-height-polynomial`) so callers can retain the graph provenance.
Before parent geography, the candidate computes actor coordinate/value bounds.
It bypasses parent/camera ONLY when the complete segment's actor weight is
exactly[1,1] and the actor mask is exactly[0,0]. The returned field is the existing
F32-model subtraction of radial altitude and actor height. Unsupported values,
partial/support-boundary weights and nonzero masks fall back to the unchanged
complete parent/actor/camera composition. No runtime registration, shader edit,
step-cap increase, data omission, extra pyramid or visibility miss is introduced.

## Evidence

`node --test tests/opaque-actor-envelope.test.mjs tests/composed-relief-envelope.test.mjs tests/composed-relief-evidence.test.mjs tests/relief-classifier-evidence.test.mjs`

12tests PASS. All2461default context results and all276historical CPU traversal
outcomes remain exact. The new policy admits821opaque contexts, of which304
were previouslyunknown due to unused parent/camera dependencies. The existing
phase samples (five/context) from the actual elided RTX scalar run remain within
the new field intervals. This is reuse of retained GPU values, NOT a new GPU
run or universal compiler proof. Active actor blend and camera correction
controls retain the complete fallback.
Cross-archive context bytes and exact output length are checked before positional
GPU-value comparison. Mutation tests cover the admitted opaque shortcut, and a
v3 packet without camera correction produces the same opaque interval. Popper
reviewed the operation graph/snapshots; its identified provenance/test gaps were
closed before commit. No additional GPU job was started.

Historical captures retain their original source identity
`7dada059d85e093aa2cfb674f317162da689f2bcfa2e960fa6a77d7f4bbbf253`;
they are not repinned as captures of this new optional model. Current default
outcomes are independently replayed against every retained result.

With the unchanged128query policy, ALL273captured clipped Sun intervals remain
UNKNOWN (34944queries); no ray becomes clear/blocked. Removing this dependency
alone is insufficient for completed traversal. Radial/coordinate interval
dependency and unsupported domains still need work. No GPU/FPS/default/deploy
claim follows, and the full-RHI elision candidate remains OFF after its separate
strict stability-gate failure. See `point-pair-full-rhi-2026-11-11.md`.
