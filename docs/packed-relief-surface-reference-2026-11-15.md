# Composed Packed Relief Surface Reference

## Purpose And Scope

`engine/world/packed-relief-surface.mjs` owns a snapshot of one admitted
parent-v1 packet, including v3 actor and v4 camera windows. It provides a world
data reference for preparing geometry from the same composed surface, rather
than the earlier base-only geographic mesh. No renderer, ray-query or physics
consumer is switched. It is NOT an acceleration or a triangle error bound.

`createPackedReliefSurface(packet).samplePosition(position, frame)` follows
the canonical virtual direction, stable radial altitude, bilinear coarse/polar
sampling, single-fine smooth blend, actor blend and additive masked camera
correction. `frame` carries cameraPosition, bodyCenter, bodyRadius, cameraHeight.
The frame is part of the field definition: do not substitute an absolute-ECEF
sphere or a different camera altitude. Dual-fine v2 parents are rejected.
Input packets are unshared, finite, bounded to64MiB and copied before validation.
Shared `assertRegionalReliefPacket` / `assertPointPairReliefPacket` admission
checks header bounds, logical payload, links and envelopes before sampling.
The envelope hierarchy validator alone is NOT sufficient header admission.
Point projection reuses `pointFieldFrameCoordinate`, not a new angular formula.
All results are F64 reference values; GPU arithmetic may differ. Public flags
remain referenceOnly=true, gpuCertified=false, runtimeAdmitted=false.

## Executed Evidence

Five focused tests cover v1/v3/v4, fine and polar values, masked camera correction,
opposite hemisphere, caller mutation, malformed data and query rejection.
The actual12305-row composed-field GPU archive is replayed on CPU. Eleven
current selected source functions must equal the executed archived functions;
this prevents silently comparing different field graphs.

Observed maxima versus retained GPU values, in metres unless noted:
field .0087673469101901; parent height .0061971750577640705;
altitude .007055472619867942; actor height .0000450648715855;
camera height .0000334123143944. Mask/weight maxima are2.82e-6/3.60e-6/2.96e-6.
The test retains a nonzero residual witness; it must never be called byte-exact.
These finite observations do NOT certify unsampled positions, continuous
triangle approximation, first roots, shadows, full frames, physics or FPS.

Reproduce: `node --test tests/packed-relief-surface.test.mjs`.
Input bytes are the existing independently hashed archives under
`evidence/composed-relief-controls-20261111/` and
`evidence/atmosphere-query-samples-complete-20261111/`; no duplicate assets.
Next: prepare bounded composed tiles, measure geometric residual/coverage and
qualify shared raster/query/physics ownership before any ordinary replacement.

Cursor job packed-relief-surface-20261115-3f70f431 reached executor but failed
after17.546s with weekly usage limit, zero changes/violations. No paid retry.
Coordinator implemented locally; independent Codex review is separate.
Initial review found missing header Lipschitz admission (L=0 was accepted by
the envelope helper). The shared packet validators now reject this for all
three versions, with a regression control. Seventeen focused/envelope/public
manual tests pass. No fresh GPU dispatch, frame-time or physics test was run.
