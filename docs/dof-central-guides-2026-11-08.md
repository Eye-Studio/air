# Actual Central Guides For Optical Accumulation

## Implementation And Invariants

`shaders/webgpu/optical-central-guide.mjs` builds on the full-BVH optical motion
primary, replacing the pre-trace lens quantizer with zero and adding RGBA32F
group1/b5: `[forwardDepth, expectedPreviousForwardDepth, signedCoC, surfaceKey]`.
Original full-mesh nearest triangle/barycentrics interpolate the previous posed
vertices. Sphere slots use explicit previous centers; static geometry requires
explicit policy. Invalid correspondence retains current geometry but publishes
previous depth zero; the independent motion plane rejects its history.

Thin-lens radius uses the canonical shared helper, ray-distance focus convention
and actual forward cosine. CoC is negative before focus, positive after; sky
has depth/key zero. Keys are CHARACTER1, STATIC_OTHER2, SPHERE3+authoritative slot.
These are surface CLASSES, not unique rigid instance IDs. Depth/normal and
transport-change gates remain mandatory; no animated arbitrary-rigid policy
is established. Both poses and both cameras use the CURRENT render origin.

The four geometry targets, F16 motion and F32 guide need six storage outputs.
Group3/b2 previous geometry preserves group0/b18 relief. Central geometry must
NEVER shade the stochastic physical sample: it is for history guidance only.
Sampled visibility and all physical transport continue using the stored lens.

`shaders/webgpu/optical-guide-normal.mjs` is a tiny shared packing pass. Hit0.w
is a full-range ray distance; passing the whole vector to F16 normal history
overflows above65504 and poisons next-frame finite checks. Pack only xyz and
literal zero alpha. This keeps the existing temporal kernel unchanged.

## Actual Evidence

`docs/evidence/optical-central-guide-normal-20261108/index.json` retains85 GPU
artifacts, five native receipts and34 source snapshots. Eleven focused tests:

```text
node --test tests/optical-central-guide.test.mjs tests/optical-central-guide-evidence.test.mjs
```

Actual hidden D3D12 uses the full94,800-triangle astronaut and real material
textures at96x64. Seven cases: static, changed aperture seed/index, animation,
previous-camera translation including Z, roll, invalid topology and disabled.
All six outputs are byte-identical under seed/index changes. Central depth
differs from retained genuinely sampled geometry in4,645 pixels: storing zero
lens labels after a sampled trace would NOT pass. All surface class/slot keys
are checked against actual hit provenance. There are386 central actor pixels.

320 independent CPU rows include160 full-indexed brute character rays; tests
recompute previous posed positions from original topology. Maximum forward/
prior-depth error4.009e-7; CoC3.153e-6; motion within one F16step+.002px. The CPU
fixture uses F64 camera literals whereas submitted camera packets are F32;
recomputed CPU-row prior depths therefore allow1e-7 (not bit-exact equality).
Invalid topology rejects only386 actor correspondences; disabled rejects all.

Actual central GPU guide/normal/motion targets feed the shared temporal kernel
with64 retained frozen full-HDR physical samples. Against independent F64 mean,
maximum error4.036e-5. Effective count minimum63.999996185302734, one F32 step
below ideal64 due to tiny nonzero projection velocities and bilinear arithmetic;
count tolerance is2^-17. This is not the exact64 integer expectation of the
earlier zero-motion synthetic-guide fixture. First strict assertion correctly
failed and was replaced with this explicit format bound; no geometry or CoC
tolerance was relaxed. This does NOT prove moving-image transport coupling.

The normal pack is executed with real normal.xyz and synthetic distance1e8;
all F16 normals stay finite and every alpha word is zero. Review discovered
this integration hazard; the old direct-Hit0 binding was rejected before this
final archive. Four Naga modules (three central profiles plus normal pack)
validate, not native GPU execution. Independent review limitations are retained.
Full Node suite:4,802 pass,38 skip,zero failures,terminal exit0 (97.9s).
Final independent review confirms the normal-history hazard is resolved and
finds no remaining blocker within the declared scope. Owned handles terminal.

## Open Gates And Next Step

No ordinary activation or deployment; published runtime remains89c527150.
No timestamp/FPS/whole-frame quality claim, including planetary precision: the
large-distance test isolates normal packing, not a planet GPU scene. Earlier
untracked `optical-central-guide-20261108` archive is pre-normal-pack and NOT
accepted/staged. Final archive is the `-normal-` successor above.

Next implement the budgeted submitted-history owner and whole optical support
reactivity for moving geometry/shadows/reflections, then actual moving rendered
images with quality/cost checks. Retained HDR sample provenance and same extent
alone are not proof of camera/geometry/lighting equivalence or live ownership.
Glass/water/cloud transport, native/XR parity and the user's duplicate-contour
screenshot remain open. Preserve the full goal, not only these optical subtasks.
