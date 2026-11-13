# Parent-local full-RHI result: cost rejected

QA integration in tools/rocket-rhi-frame-gpu.mjs uses the existing explicit-layout
point-pair observer. AIR_ROCKET_PARENT_LOCAL_TRACE=1 requires the isolated
atmosphere pair and rejects finite-angle/terrain-first combinations. It changes
only atmosphereMain to actor-plateau plus parent-local bounds, not field/caps,
scene data or resource layouts. Metadata explicitly says parentLocalTrace=true,
pointPairParentElision=false. Candidate source files are retained in provenance.

Selected sourceRoot is startup-priority-20261112/main65ef23297. Authored Rocket
pad, UI lighting, camera residency, near-ground camera, render512x320/display
1024x640; not the user's ordinary browser configuration. Pair order ABBAAB,
8warm+32measured frames per cohort,3cohorts per role, one device/RHI. No counters
instrument the compared production shaders. First-frame quality replay is
separate from measured cohorts. Unchanged exact RGBA and HDR gates remain.

## Eight completed states

Independent CPU replay confirms96RGBA and96HDR files, ordinary and first-frame
captures; hashes valid, bytes identical within each state, errors/diagnostics
empty. Coordinator independently replays all96HDR/RGBA comparisons too.

Steady medians exclude8warm frames/cohort (96samples/role/state), in milliseconds:

| State | Whole canonical | Whole candidate | Atmos canonical | Atmos candidate |
| --- | ---: | ---: | ---: | ---: |
| view-ground | 6.291 | 13.566 | 3.080 | 10.420 |
| view-horizon | 11.076 | 12.845 | 1.638 | 3.342 |
| sun10-ground | 25.756 | 36.340 | 20.251 | 30.867 |
| sun10-horizon | 20.906 | 27.984 | 10.617 | 17.629 |
| sun0-horizon | 89.489 | 91.423 | 52.167 | 54.985 |
| sun0-ground | 2.818 | 2.884 | .197 | .197 |
| sun10-sky | 5.308 | 5.308 | .066 | .066 |
| view-sky | 14.680 | 14.615 | .066 | .066 |

This decisively REJECTS cost despite sampled root/image success. Fewer field
calls do not establish lower GPU cost; per-query domain/gradient work and shader
execution costs need separate attribution before another architecture is tried.
Do not repeat the same trial, sweep margins/thresholds, or promote this candidate.

## Owned termination and retained evidence

After stable negative cost evidence, coordinator verified child2172 belongs to
parent27152 and this exact output path, then stopped ONLY that owned child.
Owner records exit4294967295, deadlineExpired=false, elapsed407418.125ms and
passed=false. This is an intentional early cost rejection, not a shader crash,
successful full12state run, or permission to treat partial states as complete.
Four remaining states are unqualified. No other tabs/processes were touched.
The browser remains at menu; root dist/server and production are unchanged.

Archive docs/evidence/parent-local-full-rhi-20261113/capture.zip,41031374bytes,
SHA256dee1eed5d6dcf15746501d9ad6b78400d97b7b2e312da8be0e7cdbc5d62cc36b.
Includes exact sources/layouts, selected source provenance, settings, actual
images/HDR/timestamps, eight terminal cohort reports and unsuccessful owner.
No default registration, release, native parity or ordinary FPS acceptance.
