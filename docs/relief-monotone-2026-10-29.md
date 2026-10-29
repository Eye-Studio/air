# Monotone Relief Interval Trial: Closed

## Decision

No demo admission. Do not rerun this trial or integrate its extra math/branches
into ordinary browser/native shaders. It does not address enough observed work:
15 fewer trace samples out of 30483 across 672 rays (about0.049%). No total-frame
performance win was measured. Public/local runtime stays9c746472, unchanged.

## Candidate And Review

`tools/candidates/relief-one-sided-step.mjs` is an isolated source transform.
The initial general one-sided derivative proposal was rejected by independent
source reviewer Dalton: radial-domain, tolerance-band and endpoint-exclusion
proofs were incomplete. The tested version is narrower: positive signed field,
origin above encoded minimum radial height, derivative lower bound above the
existing rounding margin plus tolerance growth1e-6. It gives this strictly
increasing empty interval tag2, disables overrelax for it, and retains old
symmetric/spatial behavior everywhere else. No field, normal, iteration budget,
storage ABI or default source discovery changes.

Reviewer still requires explicit inner-shell clipping or a complete composed
v4-height/bootstrap proof, adversarial threshold/domain/factor controls and
v4 overlapping/separate-window tests before shipping. Those gates were NOT
completed. Do not confuse passing v3 fixtures with proof of all terrain cases.
The candidate remains tools-only to preserve the recorded experiment.

## Executed Evidence

- Five focused Node tests PASS with an explicit actual Naga executable, including six dry/wet production Direct/Glass/Specular modules. Assembly validation is not GPU pipeline execution; the executed GPU gate below is separate.
- `tools/relief-one-sided-fixture.mjs` builds actual global/fine relief functions, synthetic v3 flat/ramp/ridge packets, inside/outside/belt and upward/downward/grazing rays. Baseline is not transformed. Per-invocation counters measure actual field samples/certificate branches; output canaries catch omitted dispatches.
- Existing Chrome3/tab1570324372, trusted HTTPS4173: all672 GPU roots matched bit-for-bit in the observed run (maxError0, hit/MISS agree), scoped GPU/console errors[]. Flat4614->4614queries/certificates7; ramp13322->13307/certificates548; ridge12547->12547/certificates268. This demonstrates negligible query saving, not whole-scene performance.
- Separate pipeline creation5279.5/5157.6ms is cache-uncontrolled and NOT a cold-start improvement benchmark. No new game build, ordinary scene/FPS/native GPU or deployment was attempted for this unused candidate.

Raw receipts: `evidence/relief-monotone-2026-10-29/gpu-result.json` and
`gpu-errors.json`. GPU fixture destroys all owned buffers/device in finally.
Full worktree Node suite:2403 PASS /34 skipped /2437 total /zero failures,
52.098s; node-tests.txt. This includes unrelated preserved worktree code and
is not a clean new release or native GPU result. No production source changed.
Same tab returned to public menu. No extra server/native app/terminal window,
paid Cursor retry or Telegram test. Full original goal remains active.

Reproduce source checks only (the GPU trial is closed, not a request to rerun):
`AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe node --test tests/relief-one-sided-step.test.mjs`.
