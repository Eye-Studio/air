# Parallel GPU Queue Controller

OFF three-pass Init/Process64/Finalize controller, shared WGSL for potential
browser/native consumers but only D3D12/Dawn hardware-qualified here. No runtime
registration, native/Metal acceptance or full game/image/FPS claim.

Each process invocation consumes one interval. Per-ray query reservation uses
bounded512 weak-CAS attempts; failure remains conservative UNKNOWN. Global output
positions use atomicAdd, with overflow rolling back exactly the ray reservation
and setting sticky UNKNOWN. Finalize publishes min(rawCount,capacity). At most
two allocations per admitted input, input/output cap2^20 and1D indirect tuple
validation bound the counter below2^21 (no u32 overflow). Separate passes order
all writes; single-invocation Init/Finalize, distinct queues/control and matching
work views remain required. Whole-generation faults/pending remain fail-closed.

First global-CAS512 experiment FAILED104UNKNOWN, not an accepted result. Raw
failed report/readback/source and terminal owner retained in
evidence/relief-parallel-cas-failed-20261112.json.gz. Contention is plausible,
not proven from failure counts alone. Do not relabel that capture.

## Typed Metadata

Parallel cases use ro:vec3f/ray:u32 atbyte12; time:vec2f/depth:u32/epoch:u32 at
bytes40/44. Stride96B, rd/bases/samples offsets unchanged. No identity relies on
small integer bit patterns transported as subnormal f32. Typed stage mode is
coupled to active-count guard and parallel controller. Host root depth is zero;
future non-root seeding MUST write depth explicitly atbyte40.

## Actual Evidence

Typed positive PID1312 terminal0/13.751s, RTX3060Ti, five epochs:273clear/
12077queries each, every ray's query/leaf counts equal retained reference.
GPU100.532,97.452,11.796,11.731,11.403ms. Same32forced waves and logging; three
later samples are not robustP95/warmclock-controlled A/B. Serial prior samples
~25ms are different runs. Preparation, image and full-frame costs remain open.

Typed negative PID23804 terminal0/18.709s: capacity512->273UNKNOWN;
staleepoch->273UNKNOWN/fault;onewave->546pending/273UNKNOWN;changedroot->273clear/
12069queries. Atomic allocation order changes surviving subtrees under capacity;
no fixed per-ray survival expectation. All runs errors0/17owned resources freed.

Archives evidence/relief-parallel-typed-normal-20261112.json.gz85594B/
SHA256f9613e73d538bea94b69d84ff5c6e798b16c615f9d1eaf3def9f7fe1eabafb77;
evidence/relief-parallel-typed-20261112.json.gz/
SHA256148eb6ad06082262a7f94ffbb4a084ff9600ad7feabe752f69124a1e10f02490.
Four artifact/source tests validate normal per-ray counts, negative accounting,
typed compiled source equality and retention of failed experiment. Nine focused
tests including prior serial baselines PASS.

Popper independently reviewed atomic slot/reservation/rollback races and typed
metadata paths. No evident race or missed typed reader found under stated host
invariants. Weak CAS may conservatively fail; no universal completion guarantee.
Next known-intersection and stale-work/fresh-metadata controls, fine/polar/image
consumers and actual full-RHI cost before activation. Original goal ACTIVE.
