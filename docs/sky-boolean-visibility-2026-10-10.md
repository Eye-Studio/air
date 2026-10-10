# Exact Sky Visibility And Live Atmosphere Profiles

## Method

`shaders/webgpu/ray-sky.js:getSkyColorInternal` consumes only the sign of the
gravity-body intersection. It now uses existing `gravityBodyOccludes` at the
EXACT original biased camera origin and direction. Original near/far root
thresholds, terrain ownership masks and strict terrain floor remain unchanged.
Nearest-hit distance callers, atmosphere quadrature and optical math unchanged.
An uncovered positive sphere root can finish before the full terrain search.

This is NOT the rejected primary hit.t shortcut: it does not reuse a different
DOF/biased ray. Existing full-geometry boolean GPU fixture is rerun for v2;
32 records passed against independent analytic flat terrain/sphere reference.
Arbitrary DEM and full frame equivalence are separate gates.

`env/browser/app.js` now has local-only surface atmosphere QA buttons. They
apply the same authored profile/camera without navigation or recreating GPU
pipelines, expose aria-pressed, update the label and restart CPU interval
samples. GPU rolling histories are NOT reset; the panel explicitly says to
warm them up. Invalid/default/public routes do not mount the controls.

## Checks And Limits

- Full973 tests pass. New executable jsdom/VM test runs actual app switcher
  functions, all buttons, pressed states, sample/camera reset, local gating and
  angle roundtrip with non-world-Y planet up and sky rotation.
- Original reflection emitter goldens remain unchanged: exact inverse
  projection checks both intended visibility substitutions, not new hashes.
- Eleven passes assembled; generated native atmosphere module/inferred Vulkan
  pipeline passed via existing primary probe. Not native gameplay/parity.
- Codex Boyle completed readonly shader review: no findings, finite valid-ray
  equivalence. Cursor58a9e8c8 timed out after180.873s, only app.js changed.
  Partial patch was manually reviewed/imported; coordinator fixed camera reset,
  added tests and warning. No worker success/retry claimed.
- Browser baseline fixed night newQA oldshader app7845f04dca:
  GPU8.65/p958.91ms,n120/direct3.67/atmosphere0.26ms/errors empty.
- Candidate built app11e4c78b6c/character76544c8341 from dirty92e73a5a,
  SAME IAB2/tab19 at4188, all groups ready17:13:58.858Z/errors empty.
  Same fixed night GPU8.65/p958.85-8.98ms,n120: NO measured improvement.
  Screenshot sampled regionx470..1268/y180..628/step2:270000 RGB channels,
  zero differences/max byte error0. Not full HDR or arbitrary terrain proof.
  Output1280x720, adapter/internal resolution not re-established.
- Actual same-device Night->Sunset->Day controls update pressed state/label
  and CPU sample text, same URL/scripts, no new ready logs/compilation.
  Sunset GPU9.44/p959.83ms/direct4.33/atmosphere0.26ms,n120/errors empty.
  Different solar lighting is NOT A/B speedup. Evidence primary ignored
  `.air-agents/evidence/sky-boolean-20261010` before/after/sunset PNG/JSON.
  Day GPU10.16/p9510.49ms; returned night8.65/p958.98ms,n120/errors empty.
  These demonstrate repeatable switching, not causally faster rendering.
  No M4/native gameplay/public acceptance or real-world optical accuracy claim.
- Next performance target: glass prepare still writes its complete528-byte
  base even for opaque pixels. Marker-only writes are NOT implemented/accepted;
  require producer/consumer poison/reused-tile GPU controls and active glass
  image gates. Avoid more unmeasured visibility micro-optimizations.
