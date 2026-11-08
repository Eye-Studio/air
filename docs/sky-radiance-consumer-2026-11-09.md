# Guarded Sky Radiance Consumer

## Shader And Input Contract

`createDiffuseSkyFieldConsumerWGSL` in the shared sky-field module explicitly
opts a selected canonical entry into the radiance field. Existing default
generators/helper/bake bytes remain unchanged. The canonical point-sky function
is preserved with only its definition renamed to `getDiffuseSkyColorAtExact`.
The wrapper calls it when atmosphere is OFF, field readiness is false, domain
radius is invalid, direction lies below the represented hemisphere, or origin
lies outside the caller-admitted local domain. No fallback returns a fabricated
black sky. Signature drift, occupied group2 and reserved-name collisions reject.

Group2 binding0 is an unfilterable float texture and binding1 is an immutable
80B packet: anchor/east/up/north plus readiness and radius. The exact integrator
remains in the consumer shader for fallback; this is NOT a claim of reduced
consumer shader compilation time. Local geometry visibility is unchanged.

`rhi/webgpu-sky-radiance-input.mjs` acquires an exact-key field lease, subtracts
the current render origin from the F64 world anchor before F32 upload, and
stages a bind group plus private80B uniform. Unready input uses an explicit
zero-readiness packet and a lazy placeholder texture; that texture's black
contents never substitute for physical sky. Domain radius is admission policy,
not an implicit error certificate.

Tickets must be submitted only after the caller queues their actual commands,
or aborted before submission and command-buffer discard. Buffers and field
leases survive real queue completion. A rejected completion quarantines them
until `device.lost` resolves, then cleanup reports the error. The default cap3
limits live tickets; capacity or quarantine returns null, requiring a canonical
pass instead. Disposal waits for outstanding tickets rather than invalidating
encoded commands. No ticket/feature is scheduled by the game graph yet.

## Actual GPU Controls

Owned D3D12 child6608 exited0 in4.35s under6GiB/120s/4GiB-free/256MiB-output
guards, with no compilation/validation/uncaptured errors. This is component wall
time, not scene frame time. The real field owner and input bridge fed actual
production atmosphere and authored house box/sphere visibility.

The fixture contains3072 original receiver queries plus16 explicit lower-
hemisphere controls. Only the near-doorway anchor uses the approximation in a
tiny.001m admission radius. Deeper/outside receivers use canonical evaluation.
This deliberately does NOT claim room-sized spatial reuse from three points.

- Original dense3072-ray reference remains byte-identical to the earlier receipt.
- All2048 deep/outside receiver results exactly match canonical fallback.
- All16 lower-hemisphere results exactly match canonical evaluation and all16
  have nonzero sky RGB: a black sentinel would fail the control.
- Unready-input and outside-domain full3088-ray outputs match dense reference
  byte-for-byte, not merely a brightness tolerance.
- Atmosphere OFF yields zero sky RGB even when a ready old table is still bound.
- More than100 admitted components differ from exact integration, proving the
  cache branch actually executes; near-doorway mean error remains below.66%.
- Consumer tickets drain to zero, and the field sequence retains four allocated/
  four retired textures with no cleanup errors.

Exact sources/packets/readbacks:
`docs/evidence/sky-radiance-consumer-20261109/`. Report SHA256:
8bf5b72ed8528ffa20018b5d18c9511e060c29895009f691aa66b99acc42992c.
Six mock input tests cover immutable framing/fence pinning, unready placeholder,
cap backpressure, abort/disposal, loss quarantine and staging cleanup. Four GPU
receipt tests independently authenticate source, fallback bytes, packets and
the nonvacuous admitted approximation. Three shared-source tests additionally
cover the actual indirect entry and fail-closed signature/resource changes.
Independent input-lifecycle review found no concrete issue under the stated
submission contract and independently passed all6 mock tests. Final full Node
suite:5430 passed/38 skipped/0 failed in118.10s. No ordinary browser/Cargo/native
run is implied by these component and source checks.

## Remaining Acceptance

This is a compiled/executed generic consumer bridge, NOT game-render-graph or
native frontend activation. Actual full indirect scene composition, its image,
frame cost and dynamic camera/scene lifecycle still need integration acceptance.
The tiny tested admission radius does not provide a useful room-sized runtime
reuse policy, night/terminator qualification, wider directional accuracy or a
proof of global spatial error bounds. Do not infer the earlier all-cache1.72x
component timing applies to this guarded mixed workload or to game FPS.

Next: qualify practical scene-local reuse with the real full indirect pass,
connect the graph and canonical fallback, and validate the authored Earth image
and total cost before default activation/publication. Aperture sampling variance,
physical energy policy, actor/terrain visibility and other full-goal gates remain
open. No new production deployment is claimed.
