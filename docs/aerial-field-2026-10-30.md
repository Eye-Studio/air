# Dense Aerial Field Candidate

## Status

Default OFF, loopback precision QA only. Not deployed. A full-relief ground
performance gain is now measured below; space has NO gain and fails universal
admission, while ordinary/native gates remain open. This is not general
acceptance. This is a dense quarter-resolution producer followed
by a full-resolution resolve, not the rejected masked-lane aerial quad.

## Implementation And Invariants

- `shaders/webgpu/ray-aerial-field.js` transforms canonical unpruned atmosphere
  source before stage selection. The producer uses metric depth/normal and ring
  flags only; all four pixels must satisfy the eligibility gate. Invalid and
  partial quads write an invalid sentinel and resolve with the exact integrator.
- `rhi/webgpu-aerial-field.js` owns one local-view rgba32float texture. Producer
  and resolve are separate passes; each eye completes both before reuse. Storage
  texture counts are three and seven, with no FrameUniform ABI change.
- Depth agreement is NOT a visibility/radiance error bound. Homogeneous length
  rescaling is approximate. Direct sky and secondary transport are unchanged.
- `rhi/webgpu-pro-pipelines.js` prepares both pipelines in the pinned clear bank.
  Cloud catch-up excludes them. Actual atmosphere/cloud frame demand selects the
  path, not scene capability. Disabled/default graphs allocate no field texture
  or field pipeline layouts. Existing device-session compilation cache is reused.
- `env/browser/render-variant-qa.js` exposes explicit prepare and enable controls
  only for loopback precision QA with framePerf and aerialField=1. Preparation
  leaves the baseline active. Scene abort retires controls and late callbacks.

## Reproducible Evidence

Run `node --test tests/aerial-field-{builder,host,owner}.test.mjs` by spelling
the three paths explicitly on PowerShell, plus `tests/render-variant-qa.test.mjs`.
Set AIR_WGSL_VALIDATOR to `native/target/debug/wgsl-validate.exe` for actual Naga.
The builder suite passed nine tests including 72 module validations. Host suite
passed six tests, including cloud publication during preparation. Full suite
before the final additional host test: 2564 pass, one skip, zero failures,
59.187 seconds; final host suite was rerun successfully.

Generate a fresh fixture with `node tools/aerial-field-fixture.mjs <fresh.json>`.
Serve it beside `tests/aerial-field-gpu.html` as aerial-field-fixture.json and
copy the production owner as aerial-field-owner.js. No substitute atmosphere
math is used. The actual Chrome run is recorded under
`docs/evidence/aerial-field-2026-10-30/`.

Actual GPU: 992020 F16 output components across day, sunset, night, depth edges
and atmosphere OFF, max difference zero for these synthetic inputs. Poison and
omitted-producer controls each changed 22716 pixels; complete next-frame
production repaired max error to zero. Device errors were empty. Unfiltered
console retains earlier FBX warnings, not current-run GPU failures.

Alternating AB/BA, 16 warm and 24 measured samples per case, timestamp-query:
checker fallback baseline 0.262144 ms vs field total 0.294912 ms; smooth plane
0.196608 vs 0.262144 ms. Total includes BOTH field passes and their gap. These
cheap synthetic cases are slower and are not a full-scene FPS result. Earlier
run timings differed; no controlled clock/adapter qualification is claimed.

## Open Gates

Universal space admission is rejected by the measured gate below. Ordinary
moving-Sun regression, cost-aware admission and native GPU acceptance remain
open. The clean same-scene candidate below replaces the earlier fixture-only
checkpoint locally, not publicly. Do not enable by default based only on ground
or numeric equality; cold compilation is separately unresolved.

Codex specialist Ramanujan implemented the builder and reviewed host ownership.
Two review findings (cloud catch-up inclusion and unpinned preparation) were
corrected and tested. Worker closed. Cursor breaker remains in effect; no paid
Cursor dispatch occurred.

## Clean Same-scene Candidate

Candidate d2145d7c456a9547e4102e07a2bdfc03e76dea86 is a selective child of
main95f75e3c, not the full development tree. Its 2121 non-asset source blobs were
checked against the separate Git tree; normal index/HEAD preserved. Earlier
8e37463c artifact is superseded and was never installed. V2 app.d2912424d5,
dirty=false, build135.8s. Baseline clean full suite2420PASS/1skip/59.249s;
V2 focused10PASS after diagnostic fixes. Sole existing HTTPS4173 now serves V2
for LOCAL testing only; accepted02 rollback retained. No main push/deployment.

Independent Codex reviewer Mill found two pre-existing bounded-burst QA defects:
callbacks could count throttled/non-submitted frames, and diagnostic DOM
survived scene abort. Development1cc8dde6 and the cleanV2 count only successful
non-framegen scene submissions and remove all three diagnostic elements on
abort. Four focused QA tests include skipped-frame and abort controls. No
additional dense-host defect was found in that source-only review. Worker
closed; this is not a runtime/performance acceptance statement.

## Full-relief Ground OFF/ON/OFF

Actual cleanV2, same existing Chrome tab, same planet-shadows scene, fixed
camera/date/seed/settings, 4 prepared photo layers and
relief35/12|terrain/16/2880/1072. All required pipelines ready. Manual bursts each
submitted240 scene frames and retained120 GPU samples; no framegen, throttled,
background or upload skips, no query truncation.

| Mode | Full GPU Median | Atmosphere | Trace | Direct | Glass |
| --- | ---: | ---: | ---: | ---: | ---: |
| OFF | 45.285376ms | 12.517376ms | 7.700480ms | 19.169280ms | 3.637248ms |
| ON | 39.878656ms | produce2.293760 + resolve3.735552ms | 7.798784ms | 19.464192ms | 3.866624ms |
| OFF reverse | 45.744128ms | 12.517376ms | 7.864320ms | 19.464192ms | 3.866624ms |

This is approximately12-13% less whole-encoder GPU time in this fixed case.
The two stage medians are not a paired sum statistic; whole-encoder timestamps
include both, pass transitions and other frame work. Finite clockCSVs show
mostly P0 graphics1890..1920MHz/memory7001. Raw OFF also includes one P5
1005/810 sample, ON includes one P3 1185/5001 and a P0 1635MHz sample around
admission; no locked-clock or perfectly synchronized sampling claim. Reverse
OFF is all P0,1905..1920/7001 and reproduces the atmosphere median.
Browser scheduling is roughly1Hz outside burst; do NOT report HUD/RAF as gameFPS.

ON/OFF screenshot ROI x0..847,y256..1087 (2116608 RGB components, excludes
diagnostics) max difference2/255, mean0.0001214/255; reverseOFF difference0.
This is a JPEG display comparison, NOT an HDR/volume-shadow error bound. The
inherited coarse-floor/fixture-sphere composition is not ordinary Earth artistic
acceptance. Unfiltered current artifact console has no errors. Evidence includes
reports, AX, images, clockCSVs and compile events in the linked folder.

Actual observed pipeline readiness: canonical atmosphere17.592s,
fieldProduce15.837s/fieldResolve15.944s; glassSolarLighting114.119s. These are
uncontrolled warm/cold observations, NOT a cold-start improvement. The existing
menu return removed variant panel and all burst elements (counts0/0). Space
regression is the next gate, not another rerun of this completed ground trial.

## Space Gate: No Universal Admission

Same cleanV2 artifact and existing tab, planet-space fixed camera at5998km,
same Sun/date/seed and full ready pipelines, NASA window4/4. Each mode submitted
240 scene frames, retained120 GPU timestamps, no skips/truncation. No errors
in this artifact's console; preserve unfiltered log including preceding ground.

| Mode | Full GPU Median | Atmosphere | Trace | Direct | Glass |
| --- | ---: | ---: | ---: | ---: | ---: |
| OFF | 10.682368ms | .786432ms | 1.900544ms | 2.031616ms | 5.111808ms |
| ON | 11.010048ms | produce.065536 + resolve.786432ms | 1.966080ms | 2.031616ms | 5.177344ms |
| OFF reverse | 10.551296ms | .786432ms | 1.933312ms | 2.031616ms | 4.915200ms |

No atmosphere saving; producer adds cost. Whole-frame difference is~3-4%, but
not all of it is attributable to the candidate: Trace/Glass also vary. The
stage evidence is sufficient to reject enabling it universally, not to infer
an exact .33ms candidate cost. Clocks are sampled/unlocked; raw OFF/ON CSVs
include idle/admission and active portions, not a per-frame locked-clock trace.

Both ON and reverseOFF screenshot ROI comparisons are exactly equal in the
same2116608 display RGB components. This is NOT a global HDR/error bound.
The inherited image still has conspicuous bright/star-like artifacts over the
planet in BOTH modes; equality does not establish final planetary image quality.
Evidence: space-{off,on,off-reverse}-{report.json,ax.txt,jpg}, compile/console
logs, clocks and space-image-comparison.json. Menu return removed variant/burst
controls; scene stopped, no GPU/compiler left running. Browser tab retained.

Decision: retain defaultOFF QA prototype and the demonstrated ground result;
DO NOT publish a global performance mode or repeat this completed A/B. Future
promotion requires a measured cost-aware view/data demand policy (not scene-name
switching), ordinary moving camera/Sun quality and native resource integration.
Next independent priority is the exact Glass solar compilation split audited
in docs/glass-solar-split-audit-2026-10-30.md. No cold-compile fix implemented.
