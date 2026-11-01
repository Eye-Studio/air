# Narrow Solar Renderer Comparison

Successor to `solar-march-exhaustion-2026-11-01.md`. The next useful gate is the
whole Specular transport in a real scene, not another unchanged one-ray query.

`prepareSolarSkyComparison` now accepts explicit `scoped-sky` (old default) or
`parent-grazing`. The latter calls the shared narrow parent-only builder. Each
source bank locks its variant once preparation starts; mismatched requests
reject before compilation or mutation. Failed same-variant preparation remains
explicitly retryable. Canonical presentation/pipeline maps never select either.

Private loopback UI query `solarSkyVariant=parent-grazing` explicitly requests and
labels the narrow variant. Runtime/status expose the actual variant; frame
targets stamp it into capture metadata. Invalid queries/variants reject.

Witness replay resolves the correct body function from this metadata rather
than assuming every candidate has six namespaced clones. Narrow candidates pin
the original helper20b975e0, parent TraceSample bf21c50d, unchanged point-local
helper4a256062; baseline pins ca82fedf/4a256062. Explicit null/unknown variants
and mislabeled blend composition reject. Old captures without a variant retain
their historical scoped-sky interpretation. Bracket/march adapters consume the
resolved function. Synthetic variant packets test this contract, not GPU output.

Use the existing staged private route with
`?qa=planet-shadows&framePerf=1&gpuPassPerf=1&solarSkyCompare=1&solarSkyVariant=parent-grazing&solarSkyWitness=346,202`.
Keep the existing tab. Prepare once, compare actual views, retain raw findings.
The demonstrated canonical false MISS requires geometry-based adjudication;
do not relax the HDR threshold or call an unexplained difference acceptable.
Other Solar callers, moving views and whole-frame cost remain separate gates.

Host/source tests exercise both actual shared transforms, bank locking, falsey
errors/retries, retirement, UI variant forwarding, actual metadata stamping and
Naga of the three replay closures. No default/native/public runtime activation.

## Actual Renderer Observation

Clean sourceba0926396cd67c091a129538848f6c5944658d59: full2941 tests /2915 pass /
26 skip /zero fail57.82s, then39 focused tests after stricter source-pin review.
Assembly/native offline9.68s52 existing warnings pass. Clean build115.1s emits
app86230e6fdb / character3a092c9e0b / stylesbe87. Private staging HTML SHA-256
`b7430696c94ff20a8cead611fe0911f31009f70f3f85739b3b3a9aab5f6045a3`.
Ordinary root/ground documents, build-info and publicf5c14 were not replaced.

Existing Chrome3/tab1570325110 completed the full scene and explicitly prepared
`parent-grazing`. Actual canonical Solar still took95.794s; the extra candidate
preparation wall time was not separately retained. No quick-start claim.
All captures used the same live actor35/12 source, ready atmosphere/Specular,
788x559 HDR view, 1,321,476 RGB components and unchanged error policy.

| Observed Camera FOV | Serial | Raw HDR Gate | Maximum Absolute Error |
| --- | --- | --- | --- |
| 70 | 319 | PASS, every RGB exact | 0 |
| 25 | 383 | FAIL, 3 components, worst346,202 | .1295166015625 |
| 100 | 682 | PASS, every RGB exact | 0 |

FOV labels for the passing captures are UI/action observations and screenshots;
their complete GPU uniform buffers were not retained. FOV25 is additionally
verified from the retained496B GPU uniform snapshot. These are changed-FOV
static views, NOT continuous moving-camera or temporal-history acceptance.

The FOV25 extrema/distribution match the old scoped-candidate failure, including
green .31591796875 versus .1864013671875 and relative .4099690880989181. The
raw gate remains FAIL. Its summary does NOT enumerate every failed coordinate;
therefore do not certify that all three failed components are at one pixel or
automatically waive the whole-image failure. Earlier shorthand "one pixel"
refers to the identified worst-ray witness, not a retained full failure map.

## Worst-Ray Identity

New actual packet SHA-256
`1f66064d9eb7e37909f32a372e129632e7ef18af20bc547300d28c33bd25cf62`, retained
as `docs/evidence/solar-parent-runtime-2026-11-01/capture-fov25.airsolar.gz`.
Both384B pre-Solar records, full terrain/relief and baseline WGSL are identical
to the prior serial232 packet. Candidate WGSL SHA51cf5cc9... is exactly the
narrow source previously dispatched by the Vulkan witness. Only uniform word115
differs: prevCamForward.w (correspondence-valid) changes1 to0 after the FOV edit.
An initial unmasked comment-based layout inspection misidentified the field;
the actual masked31-vec4 declaration and regression test establish its identity.

Neither selected body/integral closure references prevCamForward beyond its
struct declaration. This permits reuse of the same geometry reference/trace
for this worst ray rather than another unchanged GPU probe. It is NOT a direct
browser intermediate capture or complete sky-radiance replay. Two retained-
artifact tests verify hashes, unchanged data, the unused field and raw FAIL.

All result summaries/screenshots and exact staging hashes are retained. FOV
restored70; scene retired to menu; Solar panel0, console errors0, no extra tabs,
servers or native game windows. Observed RAF around1Hz remains unsuitable for
claiming actual game FPS. Whole-frame comparative cost/default/public/native
admission remain open.

Next useful implementation should bundle the remaining private QA needs rather
than repeatedly reloading this scene: bounded failing-coordinate samples in the
HDR analyzer, explicit candidate/canonical selection with actual bank reporting
for whole-frame timing, and controllable QA camera movement (precision mode
currently freezes dt). Do not repeat these same three captures unchanged or
rerun closed naive Solar splitting/projection/context trials.
