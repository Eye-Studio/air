# Captured Solar March Exhaustion

## Confirmed Mechanism

Uses the retained serial232 packet from `solar-pixel-witness-2026-11-01.md`.
No new browser capture, shader warmup, scene or source data was required.
`tools/solar-witness-march-trace.mjs` instruments only the exact captured root
function; removing tagged additions recovers its pinned original text. It
does not change helpers, math, retry ordering, tolerances or iteration limits.
One root call is followed by original masking/explicit terrain selection.

Actual RTX3060Ti/Vulkan617.42 trace outputs match the retained UNINSTRUMENTED
body-distance words exactly before mechanism assignment. Both marker/error
gates pass. This controls the risk that instrumentation changes compilation.

| Field | Canonical | Earlier Scoped Candidate |
| --- | --- | --- |
| Terminal reason | 1024-step cap | endpoint tolerance |
| Attempts / retries / stagnations | 1024 / 0 / 0 | 170 / 5 / 0 |
| Last committed t | 4718.028809m | 5206.426270m |
| Last committed field | .724700928m | .070007324m |
| Last rate / reach / directional flag | 1.39902663 / 311.24194m / 0 | .00334710 / 799.56586m / 1 |
| Returned relief/body | MISS | 5227.342285m |
| Mask / explicit terrain | false / MISS | false / MISS |

The canonical march exhausts its budget before approaching the demonstrated
field crossing, not because of mask rejection, floating-point non-advancement
or overrelaxation retries in this ray. It uses a much looser spatial rate here.
This explains the captured replay hit/MISS disagreement; these instrumented
dispatches are NOT timings or proof of whole-scene/browser intermediate behavior.

Reports and exact fixture/source/input hashes are retained beside the packet:
`docs/evidence/solar-pixel-witness-2026-11-01/march-*-{report,receipt}.json`.

## Narrow Shared Reuse

`shaders/webgpu/ray-relief-directional.js::applySolarParentERPDirectionalGraph`
exposes the original parent-only `positive-grazing-v3` transform for dry compact
Solar graphs. It reuses the SAME helper as the existing directional builder;
helper pin20b975e0 stays exact. Only the parent TraceSample branch plus that
helper change. Manifest and non-Solar files retain identity.

No six clones, blend rewrite, context flag, expanded all-direction envelope,
changed field/root/body/mask, larger cap or tolerance change. Original positive,
grazing, pole/core guards and .9999/1.0001 envelopes remain. ALL Solar callers
would encounter this guarded chain; Sun/optical-depth coverage therefore needs
separate acceptance. This API is NOT selected by ordinary browser/native hosts.

`tools/solar-witness-parent-replay.mjs` derives the narrow source from the exact
recorded canonical Solar and reuses the exact body/integral entry and inputs.
Shared staging owns bytes/metadata before asynchronous I/O. First adapter run
failed GPU validation because functionRange excludes the compute decorator.
That failed report is retained. The repaired adapter explicitly restores the
entry annotation; its own actual Naga regression now covers this seam.

Actual repaired uninstrumented Vulkan replay passes marker/errors and returns
body5228.134766m, atmosphere RGBA .01894834/.03307457/.05872384/.08786750.
Thus the narrow original helper also reaches a hit on this failed ray, without
the expanded Solar padding or solver changes. It remains a tolerance-band
distance, NOT the5260.230469m refined field zero or a nearest-root certificate.
No cost/FPS inference follows from this numeric observation.

## Checks And Remaining Gates

Full Node suite2934: 2908 pass, 26 skip, zero fail, 58.10s. Focused tests include
both actual retained traces, unchanged root text after stripping instrumentation,
dependency pins, strict diagnostics, narrow source invariants, real captured
resources and Naga for lineLighting OFF/ON and the derived witness entry.
Assembly passes; offline native check passes8.79s with52 existing warnings.
After that full run, independent review found that the shared stager trusted a
replay/capture pairing. It now decodes the owned packet and checks header,
source, resource, record and direction identity before creating output files.
Twelve focused body/parent tests pass after this hardening, including mismatched
provenance rejection. Shader math and executed fixture bytes did not change.

`npm run build` passes116.5s: app377b5fe958 / charactercc4e5f08b1 / stylesbe87.
Build metadata correctly records source8356286c with local changes: the new
provenance test was not yet committed when the build started. It is committed
separately as0574ebd5. This distribution was NOT staged as clean runtime QA or
published. Existing private browser QA remains the previously tested599 source.

The old scoped HDR candidate remains rejected for default/public use. Do not
waive the HDR threshold or call the narrow replay a whole-frame performance fix.
Next: adjudicate the intentional correction of the canonical false MISS against
independent geometry, cover other Solar callers and moving views, then integrate
an explicit private renderer comparison of the narrow shared path and measure
whole-frame cost. Preserve the original goal's native/public/scene gates.
