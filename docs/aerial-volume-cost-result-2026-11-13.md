# Camera-volume cost result: REJECTED

Protocol fcb9f6c08 fixed before execution. One owner7296 terminal0/478408.9211ms,
deadlineExpired=false/killError=null, no GPU errors/diagnostics. Six ABBAAB
cohorts512x320, all12states, fixed16/32/1000000m/1m configuration. All original
source/frame/assets/packet/ready-state gates pass. New12HDR pairs and12final
display pairs pass unchanged thresholds; all same-role states are comparable.
Independent verifier exits1: evidenceValid=true,accepted=false,costAccepted=false,
mixedBenefit=false. Independent Popper review confirms no numeric gate weakening.

Pooled whole-frame GPU medians, canonical ->volume, milliseconds:

| State | Canonical | Volume |
| --- | ---: | ---: |
| view-ground | 6.291456 | 3.604480 |
| view-horizon | 11.075584 | 17.170432 |
| sun10-ground | 25.755648 | 8.519680 |
| sun10-horizon | 20.905984 | 18.087936 |
| sun0-ground | 336.330752 | 41.549824 |
| sun0-horizon | 203.096064 | 154.337280 |
| sun-5-ground | 24.379392 | 8.126464 |
| sun-5-horizon | 25.100288 | 25.165824 |

View-horizon regresses55.03%median/54.75%P95; all three pairs fail. Sun-5horizon
lacks required5%gain. Seven states fail safety gates in total; six other than
view-horizon have per-pair fenced-P95 failures, including inactive sky views.
Do not attribute inactive-sky CPU tails to shader execution without evidence.
Strong pooled ground gains do not override the original all-state gates.

Separate pass medians (not additive whole-frame attribution):
- view-horizon canonical atmosphere1.638400ms; volume producer7.143424ms,
  resolve.524288ms. Producer is an actionable measured cost, not an inferred
  sky-only resolve problem.
- sun0-horizon canonical atmosphere167.116800ms; producer61.276160ms,
  resolve57.409536ms. Actual per-pixel reuse/fallback rates remain unknown.

All12candidate final display pairs preserve RGB<=1LSB/exactalpha; stored HDR
also passes independently. Coordinator inspected sunset horizon canonical and
candidate PNGs: matching dark Rocket and visible lens halo; this does not
certify the inherited artistic/optical appearance or fix old visual issues.
No browser RAF/native/Metal/cold-start or final gameplay performance acceptance.
No default activation, ordinary4173 change, deployment or unchanged retry.

Archive `docs/evidence/aerial-volume-cost-hdr-20261113/capture.zip`,18851574bytes,
SHA256058fbaf36ee296186a5adfbb64a467c9be7a9ddd6b00ab61f3e80c5840c11eb4.
Includes owner, raw buffers, final displays and full verifier JSON. Extract to
fresh directory; `node tools/verify-aerial-volume-cost.mjs
<extracted>/aerial-volume-cost-hdr-20261113` must exit1 with the rejection above.
All GPU/compiler owners terminal; no rerun unchanged.

Fresh archive extraction independently replays the same valid rejection/HDR/
display results. Cursor docs job aerial-volume-cost-manual-20261113-13a08efc
completed62.19s/exit0, one allowed manual paragraph/no violations,6manual tests
PASS. Coordinator reviewed and simplified wording while retaining rejection,
scope and canonical fallback. This update is tracked research documentation,
not a new production release or recovery claim for every Cursor role.

## Next distinct work boundary

The producer currently evaluates every depth node in its camera frustum, even
where no finite-primary endpoint can read it. Investigate exact current-frame
consumer demand, not another resolution/coverage/depth-threshold sweep. Any
culling must conservatively include the UNION of all eligible pixels' spatial
low/high corners AND their upper depth bracket. Shared nodes needed by neighboring
surfaces cannot disappear just because a leader pixel is sky. Clear unused
markers, preserve exact eye/frame/G-buffer provenance and canonical fallback.
Max-depth bounds require a proved full footprint, not center-only heuristics.
This is a new work-elimination hypothesis, NOT implemented or accepted yet.

Preparation only: `tools/helpers/aerial-volume-demand-reference.mjs` now models
the exact F64 host mapping and accumulates per-column maximum REQUIRED slice,
including all four spatial corners and the upper depth bracket. No-demand=-1;
positive finite endpoints within the admitted distance domain produce a prefix.
Caller owns scene/ring/medium eligibility; do not infer it from this depth array.
`tests/aerial-volume-demand-reference.test.mjs`:4PASS,1188small layout/input
combinations plus complete512x320/513x321/575x319 pixel grids and sky-leader
control. Independent corner enumeration checks coverage. This is NOT GPU/F32
equivalence, a shader implementation, a visibility proof or a speed result.
