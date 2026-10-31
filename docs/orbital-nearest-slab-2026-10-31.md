# Orbital Nearest-Slab Cost Gate

## Decision
Tools-only candidate REJECTED for integration: no useful measured saving in
the controlled gate and mixed-boundary cost increased. No default, native,
game source or production change. Do not rerun unchanged as an Earth FPS fix.
This is distinct from the already closed nearest-body solver cap.

## Actual Earth Diagnosis
Clean c2ce candidate, existing Chrome tab, ordinary Earth, new query flags
primaryHitProbe=1 and gpuPassPerf=1. Started01:39:14.216UTC; shader source
unchanged. Actual submitted mono readback440492pixels:439224valid,1268miss,
unknown0, primary Ring0/Water0/Glass0;59618character,49363body,330243ordinary.
Distance range.815..1349.333m. CPU request context is NOT the exact submitted
uniform snapshot: camera terrain clearance1.497m, lat23/lon0.
Raw `earth-primary-diagnosis-before.json` records scope and provenance.

Source Sun elevation28/azimuth135 gives a direction below the local body's
horizon (approximately dot=-.39). Changing ONLY the existing azimuth control
to0 produced a normally visible house/balls/astronaut in the same document;
requested reflections and atmosphere were ready. This supports nighttime
lighting as the darkness mechanism, not disappearing primary geometry or
missing Glass. It does NOT identify the bright-arc pixels' source conclusively.
Sun azimuth restored to135 through the same control before menu exit.

Ordinary timestamp panel shows secondary Specular transport as the larger
group (roughly53ms while Direct about19ms in one rolling, mixed lighting/
clock window). RAF remains about1Hz outside focused UI actions. These medians
are NOT a controlled comparison or foreground FPS. Do not sum rolling stage
medians from different sample windows. Captures `earth-primary-day.*`,
`earth-primary-day-ax.txt`; menu errors=[]. No game/compiler left running.

Opaque hoops have emission.035 and Ring0; secondary Glass has filtered rib
marking. Legacy curved-hoop impostor helpers have no live root caller and
orbitalRingSkyGlow returns zero. The primary readback alone does not distinguish
ordinary hoops, reflections and output optics. No speculative lighting fix made.

## Candidate And Invariants
`tools/candidates/orbital-nearest-slab.mjs` changes ONLY SpecularExpand's
outer orbital-query guard. A finite nearer opaque hit can exclude the common
orbital-local Y slab. Uses original local frame helpers, tube radius, strict
comparison and padded reach; uncertain/invalid/nonunit out-of-domain inputs
retain original calls. All original root brackets, iterations, body query and
returned bodyDistance remain byte-identical. No removal of world/secondary rings.
Margin1m+16f32epsilon is a candidate allowance, not portable arithmetic proof.
Source pins prevent accidental reuse across changed geometry/frame contracts.

Five focused tests pass: source projection/strict drift, fallback edges,
30000seeded f32/double witnesses, four actual Naga profile validations.
No full suite or native GPU claim for this tools-only experiment.

## Controlled GPU Gate
`node tools/orbital-nearest-slab-fixture.mjs <served-dist/tests>` stages
`tests/orbital-nearest-slab-gpu.html`. Original selected orbital solvers,
controlled31vec4 FrameUniforms and synthetic nearest hits; NOT captured actual
secondary nearest-hit state or full scene execution.

Four cases4096queries each, actual GPU16384/16384 selected-distance words
bit-identical. Candidate exclusions4096/0/318/3877. Omitted-query control
changes3952inside-tube and1835mixed-boundary results; errors=[].
One-dispatch timestamps quantize in.065536ms increments; reported0 is NOT
zero cost. One bounded refinement batches64dispatches per timed pass to exceed
that resolution. Alternating AB/BA,16warm pairs then24measured pairs:

| Controlled Case | Reference Batch ms | Candidate Batch ms |
| --- | ---: | ---: |
| Surface close | 1.114112 | 1.114112 |
| Inside tube | 2.359296 | 2.293760 |
| Mixed boundaries | 1.703936 | 2.031616 |
| Space/nonunit | .327680 | .327680 |

Unlocked clocks; these are64-dispatch microkernel batches, not single scene
pass or game FPS. The absence of useful gain and mixed regression closes this
candidate before expensive full-scene pipeline work.

Raw reports/screenshot: `orbital-nearest-slab-batched-gpu.*` and
`orbital-nearest-slab-valid-single-dispatch-gpu.json` under
`docs/evidence/planet-regression-isolation-2026-10-30/`.

## Rejected Harness Runs
Earlier reports are retained as INVALID, not numeric acceptance. The omitted
constant-true branch still statically accesses uniform0 through its lexical
calls. Supplying an empty bind group invalidated the command buffer; mapping
then returned the preceding candidate's readback. The error scope was only
popped on success, hiding the validation error in these failing reports.

The repaired harness always binds the required uniform, independently poisons
readback and result before each numeric run, checks output footers, and pops
the error scope on failure too. Explicit raw root diagnostics confirmed the
inside-tube witness. Failed reports have first/debug/invalid-layout prefixes.
They must not be counted as clean GPU checks or a driver-miscompilation claim.

## Next Material Work
Independent source audit found four repeated globalReliefField evaluations
in globalReliefNormal. An analytic interpolant gradient is not equivalent to
the existing cell-scale finite differences and would require a shading-model
quality gate. Do not silently substitute that change as an exact optimization.

More narrowly, intersectGravityBodyHit currently computes the global normal
before explicit terrain can replace that winning surface. The next bounded
tools-only candidate will defer the SAME normal reconstruction until ownership
is known, preserving distance/masking/tie rules and the normal formula. This
is an assignment, not an implemented or accepted speedup at this checkpoint.
