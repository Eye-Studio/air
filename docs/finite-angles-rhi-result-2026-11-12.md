# Finite Angles Full-RHI Result: Rejected

Candidate remains OFF. No deployment, threshold relaxation or unchanged retry.
Protocol: `finite-angles-rhi-protocol-2026-11-12.md`; selected c458166de source,
real near-ground Rocket v4 scene, one atmosphereMain candidate, full height mixing.

## Actual Execution And Evidence

Owned child29344 exited0 after418210.9397ms, no deadline. Exactly one affected
atmosphereMain pipeline executed1626canonical/1884candidate sets. Shared explicit
layouts/resources, no geometry, traversal-cap, resolution or other pipeline change.
Candidate pipeline creation API wall19451.0277ms, not a cold-start measurement.
All144phase-matched display and144rawHDR captures match exactly; first-frame
replays also match. The Sun0/horizon final image was visually inspected. These
are equal frozen images, not a claim of final game visual quality.

All12states are comparable. Five fail original cost gates:

| State | Median Ratio | P95 Ratio | Warm Maximum Ratio |
| --- | ---: | ---: | ---: |
| view-ground | 1.3125 | 1.3750 | 1.2430 |
| view-sky | 1.0045 | 1.0043 | 1.1814 |
| sun-10-ground | 1.0835 | 1.0894 | 1.1157 |
| sun-10-horizon | 1.0530 | 1.0318 | 1.1563 |
| sun-0-horizon | 1.0625 | 1.0673 | 1.0999 |

Ground view median6.291456->8.257536ms. Sun0/horizon89.063424->94.633984ms;
the required10%horizon gain is absent. Other seven states pass, but overall
acceptance is false. No hardware-level cause is established by this A/B result.

Archive `docs/evidence/finite-angles-full-rhi-20261112`:17814286bytes,
SHA256 `254f0f7baefdf63f12ac6929dab022f25a5fa6cc96f9796939e937c3cf0da882`,
523files/103unique blobs. Archive reader independently revalidates source
transform, execution metadata, layouts, input policies, raw HDR/display bytes,
all12cost gates and terminal owner. Both directory and archive ports agree.

## Startup And Limits

Progress records texture upload at9.44s, post preparation beginning151.57s,
blit beginning261.13s and rigid surface at299.08s, before candidate A/B setup.
These stage timestamps do not isolate compiler CPU cost. Startup remains poor;
the scalar probe's187.98ms API preparation did NOT predict full-consumer behavior.
This is a frozen512x320offscreen RHI experiment, not current user-browser FPS,
native/mobile parity or proof of the original reported3FPS cause.

Independent review confirms source isolation, exact images, comparable cohorts
and rejection. The run is terminal; no owned GPU job remains. Do not repeat it
unchanged or promote finite-angle helpers alone as an optimization. A future
candidate needs a materially different acceleration/consumer strategy and its
own image/cost acceptance, while preserving the original goal's broader gates.
