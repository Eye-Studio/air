# Whole-Field GPU Enclosures And Compile Gate

## Shared Arithmetic

OFF `shaders/webgpu/relief-field-bounds.mjs` joins radial altitude, parent ERP/
single-fine height, actor/camera point sampling and actor-moat mask. It targets
ONLY the explicitly transformed finite-angle plus exact-one opaque parent-elision
field graph. It does not certify unchanged canonical mix at unsupported angles.
Host admission must keep canonical finite v4/parent1 data, frame dimensions,
sidecar descriptors/offsets and lifetime in agreement. GPU robust OOB behavior
does not establish that relationship; fixture builds sidecars from the validated
immutable packet. Fine-absent assembly is untested (fixture requires one fine).

Three policies are explicit:
- 0 UNKNOWN: all eight intervals invalid, never accepted as a miss.
- 1 opaque: exact actor weight[1,1] AND mask[0,0]; bound field=altitude-actor.
  Parent/camera intervals deliberately invalid because the TARGET source skips
  their evaluation. Do not relabel those channels as bounded/executed.
- 2 polynomial: every component validates before signed-weight height composition
  and final subtraction. Domain/physical/coordinate failures propagate UNKNOWN.

`height-polynomial-bounds.mjs` admits physical height inputs[-12000,12000] and
weight/mask intervals[-.25,1.25], never clamps output. It evaluates distinct real
multiaffine corners of P-Pa+Aa+Cwm-Pwm using interval operations. Equal endpoints
alone collapse enumeration (1..64corners). A separate UNIFORM reserve uses
128u*S plus128minNormal*B*K, exceeding gamma64/error and FTZ contracts. B is
UNWEIGHTED(max(1,2|P|+|A|+|C|)); flushing w*m before multiplying C is covered.
Corner enumeration is not an assumption that rounded extrema occur at corners.
Independent bounded worker implemented/reviewed the polynomial; coordinator
assembled field and runtime probe. Review found no improper UNKNOWN bypass
under host admission, but identified useful final-field control strengthening.

## Actual Numerical Evidence

Dawn D3D12 / RTX3060Ti owner26672 terminal0/64.817s.6owned buffers released,
no shader/validation/device errors.2461original segments/control contexts:
- 821opaque,1094polynomial,546UNKNOWN.
- 9575sampled fields and64285available component values enclosed.
- All12305ordinary eight-component scalar records byte-exact to independent
  earlier canonical RTX recording.9560bounded positive and15negative fields.
- Active actor-blend and camera-correction controls both use policy2. Offline
  witness additionally mutes each active term: exact-zero mask or actor-weight
  identity leaves altitude-parent, whose rounded subtraction interval excludes
  the actual final field in all5samples/control. Negative tests replace field
  values by the muted result and reject. This is an OFFLINE counterfactual of
  captured component values, not a separately executed muted GPU shader/image.
- Previously CPU-only actor-mask module is now exercised by these actual GPU
  component checks, including active camera moat. No standalone exhaustive
  edge/corner/all-moat/invalid-mask GPU cohort is claimed.

Main archive `docs/evidence/relief-field-gpu-20261112`,580944B,
SHA25646b87268a9051763849a673dd09b4d52bfcd753d23ceaf5589d0618b33d3e53b.
Rebuilder authenticates actual field/UBO/sidecar/input/source and scalar identity.
Negative tests reject narrowed bounds, fabricated opaque policy, muted active
terms, altered inputs/source/resources.18focusedtestsPASS including mask/core
reasoning and bounds-only evidence; no old source pins/defaults changed.

First16620 terminated1 BEFORE GPU: pinned scalar source pruned the
globalReliefParentVersion helper. Replaced the guard by the equivalent v4 parent
descriptor check. Failed owner/stdout/stderr retained; no original assembled
shader/source snapshot exists for that pre-GPU failure. Do not call it a GPUhang.

## Compile Gate: FAIL

Main module/pipeline preparation50063.913ms is unacceptable for the intended
quick-start path. It is an API wall, NOT shader instruction time, frame cost,
cold startup or a measured compiler-phase attribution. Do not activate/deploy.

A CHANGED bounds-only QA variant removes all five scalar reference evaluations,
their output channels and their unused call graph. Owner6796terminal0/61.231s;
all2461bound/policy records remain byte-exact;6buffers released/noerrors.
Preparation remains48332.697ms. Removing scalar references does NOT resolve the
long preparation. Difference between the two API walls is not a claimed speedup:
serial/order/cache/device-state and host scheduling confound timing. Bounds-only
variant did not capture adapter identity (configured D3D12 high-performance,
nonfallback); future driver now records it without relabeling this old run.
No UBO/field GPU readback or physical-resource identity A/B was performed.

Bounds-only archive `docs/evidence/relief-bounds-only-20261112`,70013B,
SHA25634d6c9307b1cd7e8f35fb0250ba1ee531aeff207ecbd8d5b3c024f0d5e1dc746.
Independent checker reconstructs changed shader and compares every bound byte
against the authenticated main recording; corrupt bound/source/reference/cleanup
controls reject. No unchanged retries or gate relaxation.

## Next Action

Do NOT simply wrap this monolith in a ray loop or promote it because numeric
samples pass. Split GPU query phases (coordinates/sampling/radial/composition),
consider once-per-frame preparation of shared bounds, retain one shared WGSL
source/contract per phase, and qualify exact field/policy agreement on this cohort.
Measure pipeline preparation AND actual GPU execution (timestamps where supported)
before positive-cover wavefront traversal on original273clipped rays. Preserve
unsupported/budget/contact UNKNOWN fallback and completed-query negative controls.
Then full-RHI image/cost and ordinary Rocket FPS. Continuous interior/compiler/
cross-backend proof, runtime bindings/generation/fence integration, mobile/native
parity and original broad goal remain OPEN. Mobile355e83811 preserved; production
and user browser tabs unchanged.

```text
node --test tests/height-polynomial-bounds-source.test.mjs tests/relief-field-gpu-source.test.mjs tests/relief-field-gpu-evidence.test.mjs tests/relief-bounds-only-evidence.test.mjs
node tools/relief-field-gpu.mjs <dawn-index.js> <new-output-directory>
```
