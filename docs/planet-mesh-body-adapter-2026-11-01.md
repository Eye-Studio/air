# Shared Planet Mesh Body Adapter

## Source And Ownership

Successor to `planet-mesh-aggregate-2026-11-01.md`. Explicit research opt-in
`planetMeshAggregate`; default remains false. This is now a real shared
intersection-source capability, not just a standalone query kernel.

`shaders/webgpu/planet-mesh-body-adapter.mjs` keeps the original body hit and
distance functions under canonical names, adds aggregate-header admission and
packed-triangle normal reconstruction, then projects the original local-terrain
tail into the new body wrappers. The shared manifest selects it before pruning
and continuation generation. Browser and native shader loaders register the
same module. Native runtime still has no aggregate owner and does not enable it.

The RHI propagates the explicit option to normal and continuation shader
builders. It requires full/legacy source policy, world geometry and no adaptive
aerial field. Directional/parent specializations are disabled; explicit
incompatible requests fail. Solar comparison and aerial-cache eligibility reject
aggregate banks, including runtime toggles, rather than mix two geometries.

## Invariants

- Unavailable/invalid header falls back to original canonical search. Admission
  is derived from the exact aggregate query guards, not a second header schema.
- Descriptors are camera-relative: query `ro-uCamPos()` and unchanged direction.
- Retain the body's 10 mm gate. A nearer leaf hit below that gate uses canonical
  fallback, not a false miss and not the leaf's weaker 1 mm self-hit policy.
- A nearest hit under an active terrain footprint uses canonical fallback;
  masking it does not certify the absence of another uncovered crossing.
- Local patch minimum, nearest/tie comparison and normal ownership remain the
  original tail. Planetary material/imagery selection is unchanged.
- Hit path reconstructs the winning packed triangle's authored face normal.
  Distance-only path does not reconstruct that normal.
- Successful global-relief upload/publication invalidates active aggregate
  headers. A relief rollback restores prior validity; preparation alone does
  not invalidate. Camera-relative point-frame updates are not source changes.

## Verification Scope

Independent tests exercise actual wrapper control flow with stubbed geometric
queries, unchanged default bytes/canonical fallback/local tails, normals and
capability rejection. Actual shared production trace source passes Naga.
These are not GPU execution, field-error, HDR or whole-frame performance tests.

Prior real aggregate GPU report belongs to commit c9ca7d4b and its preserved
served source; it is not evidence that this new body adapter has rendered a game
frame. Do not rerun that unchanged 102-ray query gate as an integration result.

Check logs live in `docs/evidence/planet-mesh-body-adapter-2026-11-01/`.
Focused 55 tests: 53 pass, two skips. Build 142.3 s; assembly and native offline
check pass. Initial broad run retained seven stale source-regex/extracted-scope
test failures. Tests now pin the new forwarded flag and defaults explicitly;
the menu-admission harness supplies the real false default, retaining its
stop-after-validation behavior. The next run's only failure was a generated-file
snapshot colliding with this coordinator's concurrent Cargo build; retained in
`tests-concurrent-native.log`. Do not run Cargo generation concurrently with the
full Node suite's generated-output immutability tests.

Final non-overlapping full suite: 3227 tests, 3195 pass, 32 skip, zero failures,
88.589 s. Final code changes after the build were test-harness corrections only.

## Remaining Acceptance

No ordinary scene enables this option or prepares a complete mesh from its live
accepted source. Initial source/radius/LOD agreement and approximation quality
remain caller responsibilities, not a certificate supplied by this API. New
source invalidation prevents continued stale use but is not initial admission.
The complete cover has topology and packed-query proofs, not a bound against the
canonical composed field. Flat triangle normals also need moving image review.

Next: live accepted-source mesh ownership, bounded async cover/BLAS preparation,
source/radius admission and safe atomic frame publication; then ordinary primary
and secondary output, moving HDR and whole-frame GPU A/B. Only a useful measured
game improvement without quality regression can be promoted to production.
