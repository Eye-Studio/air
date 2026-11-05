# Recovery Across Generated Frames

## Corrected Diagnosis

The earlier GPU-pose history audit omitted an existing protection:
`preparePost` reads persistent `previousRejected` on GPU and forces post alpha
and reset before every view. Ordinary real-frame RGB recovery was already
protected from stale CPU pose/camera correspondence. Do not introduce per-frame
CPU acknowledgment waits or disable temporal effects to repair that non-bug.

Two actual generated-frame gaps remained: the post image shift ignored reset,
and a successful generated presentation cleared the recovery latch before any
new real frame repaired correspondence. Both old paths reproduce the defect in
the GPU controls described below. This is NOT a new object-aware frame generator.

## Implementation And Invariants

- `shaders/webgpu/post.js`: shift retained images only when reset is inactive.
  Real-frame shading, shutter integration and the post uniform/resource ABI stay
  unchanged. The native assembler consumes this same post factory.
- `engine/water/frame-admission.mjs`: rejection always sets the persistent cut;
  successful generated frames retain it; only an accepted real frame clears it.
- `rhi/water-frame-admission-pass.mjs`: the private flag grows8 ->16 bytes.
  `begin(encoder,{postUniformBuffer})` copies raw canonical post word5 to flag
  word2. Default/no-buffer calls are real frames. Preserve flag word1 across
  begin, validate the borrowed208-byte COPY_SRC buffer before encoding writes.
- `rhi/webgpu.js`: post UBOs add COPY_SRC and the first eye's UBO supplies the
  shared real/generated field. Host writes happen before submission; the
  encoded4-byte copy executes before preparePost can mutate alpha/reset.
  Every active view receives the same recovery cut. Stereo framegen remains off.

No new dispatch, pipeline, readback, wait, setting or gameplay approximation.
Additional work is one4-byte GPU copy for admission-enabled frames; its cost
was NOT benchmarked. CPU submission histories still advance; the GPU cut makes
their rejected predecessor unusable for temporal RGB. GPU pose stays opt-in;
all model/temporal/native/default acceptance gates are not implied by this fix.

## Actual GPU Evidence

The research fixture uses the production checked pose owner to generate a real
overflow rejection, production buffer reduction, post, compose and persistent
output/history copies. 64x4 RGBA16F, one/two post view rectangles. Full images
and post UBOs read after submission/fence; NaN output/readback poison, finite
checks, strict rejected status, validation scopes, owned-resource retirement.
The fixture lives in research, not the selective main release (main lacks the
unpromoted GPU pose owner). Main's post/compose/admission sources match exactly.
Reproducible research source and fixture: commit28f865bbf,
https://github.com/Eye-Studio/air/blob/28f865bbf/tests/admission-history-gpu.mjs .

Final v4, existing Chrome tab1570325110, trusted HTTPS, NVIDIA/Ampere:
11 series /50 frames PASS, all GPU/error arrays empty, resources retired.
Real mono/stereo accumulation and motion recover; normal accumulation resumes.
Resumed motion matches ALL1024 F16 words per view-layout against the exact
pre-fix complete post shader (2048 total words, both hashes equal).
A -> rejectedB -> generatedG1/G2 -> realC -> realD preserves A through G1/G2,
cuts realC, then clears the latch. Four negative series enforce the entire
contrast inventory: omitted preparation C (history/motion), old post G1/G2,
old compose G2/C. No relaxed quality thresholds or partially passing controls.

Raw downloaded report `docs/evidence/admission-history-gpu-20261105.json`,
14996bytes/SHA256 `0f521d72ddb2cd1d406c93dd44bf12e87add5e9ceb21d02eb1898980ee460ce7`.
Staging/input hashes: `docs/evidence/admission-history-staging-20261105.json`.
Old post control SHA653ca387... and compose11162a61... were pinned BEFORE edits;
tests reconstruct their complete bytes by reversing only this patch.
v3's42-frame result is retained separately. v1 failed on a fixture-only generated
frame calling pose.afterSubmit without a pose; corrected before v3. No game
error was hidden. v2 was staged but not run. Download event observation timed
out despite successful file delivery; final v4 used normal link click and the
actual file was independently verified. No GPU workload restarted on a timeout.

Mencius supplied disjoint staging/contract tests and independent review. Two
test gaps were strengthened before v4: full motion reference and exact control
inventory. Final review found no production blocker. Cursor breaker unchanged.

## Checks And Limits

Main full2994/2960PASS34skip; build165.8s, app5a381a111d/charactercff0dc78bd.
Main offline Cargo/Naga check19.25s PASS/52 warnings; research check17.93s PASS/
56 warnings. Assembly check passes, not additional GPU execution. The optional
Node Naga test skipped without its environment variable; Cargo is separate proof.
Final research3555/3500PASS55skip/0fail59.838s. Ordinary main Lab with explicit
GPU refit initialized the16B flag/copy/prepare/compose path and rendered>14000
frames without errors; experimental generated frames also submitted. This is
normal-host wiring acceptance, not live error injection or a performance A/B.
Final host counters:28403real/7973generated, console errors empty. Restored FG OFF
and Menu. Existing native window/HTTPS preserved; no extra tabs or game instances.
This is not Earth FPS/startup improvement, full optical/temporal quality, moving
character image equivalence, native runtime, headset or mobile acceptance.

## Delivery

Runtimeb9548fb2d5bf3b97bc12e369878d9d0771d47fa5 published; deployment41968452062
SUCCESS. Independent HTTPS revision/clean manifest/HTML/five bundles/four UI
asset hashes verified. Public appd2cfda8461/charactercff0dc78bd/CSSbe87a848e6.
Same browser tab public Menu loads, errors empty. Receipt:
`docs/evidence/admission-history-delivery-20261105.json`. No workflow retry or
extra Telegram cards. This delivery/menu check is not public scene FPS proof.
