# Local Emitter Demand Boundary

Selectedb2c starts with playerLightEnabled=false but still compiles the reachable
headlamp shadow closure. Rocket also retains line capability for engine light.
A zero uniform is a runtime branch, not a guarantee of cheap driver compilation.
The prior headlamp-query loop did not improve compile time; do not repeat it.

## Shared Source Contract

`shaders/webgpu/local-emitter-absence-source.mjs` removes only pinned guarded
emitter contributions from actual shadeLocalInternal/shadeInternal functions,
then prunes dependencies. It does NOT replace shadows with1 or approximate an
enabled source. Both emitters retained returns canonical bytes unchanged.
Partial policies retain the requested emitter. Ambient/solar/sky/Beer math,
continuation storage, resources and stage counts are unchanged.

The exported validator uses the exact uploaded F32 intensity predicate at.001
and uint32 line count. An absent source with live uniforms rejects. No source
registration or RHI default changes: all variants remain OFF/unintegrated.

## Actual Checks

`tools/local-emitter-absence-audit.mjs` generated all8Direct/Specular/Glass/Glossy
dry/wet lighting leaves from selectedb2c. All8passed Naga. Direct/Specular/Glass
shrink from~82..85KB to~17..19KB. Glossy remains~87..90KB because it still has
other transport work. Source length alone is not compiler IR or a speed result.

`tools/local-emitter-absence-compile-gpu.mjs` completed child27216 code0 in
890.2709ms, RTX3060Ti/D3D12, standard8storageBuffers and requested8textures.
Actual production layout descriptors were used. Pipeline API wall observations:

| Dry Leaf | Module ms | Pipeline ms |
| --- | ---: | ---: |
| Direct | 3.7703 | 78.5887 |
| Specular | 2.5411 | 15.7759 |
| Glass | 2.4103 | 23.8968 |

Zero GPU validation errors. No canonical matched baseline was compiled in this
process; do NOT derive a cold-cache speedup ratio against earlier100s captures.
No output kernel was executed here. Successful compilation is not image, FPS,
native/mobile or enabled-light restoration acceptance. No GPU job remains live.

Archive406639B SHA256
`236958846d39a113073348518944245ca50c8b4b58355ae20020ba192f185361`:
`docs/evidence/local-emitter-absence-20261112`. It retains original/transformed
WGSL, parameters, Naga logs, actual layout contracts and pipeline observations.
Source/guard tests cover all8families/partial policies and exactF32 boundaries.
Archive test independently reconstructs every transformed module.

## Integration Gate

Implement per-bank affected-leaf variants, sharing all unchanged graph/pipelines.
At a REAL frame boundary prepare/publish the complete required set atomically;
never switch between eyes or generated frames. While ON is pending, use an
immutable effective frame with emitter/lens intensity zero and explicit pending
status, not live uniforms with absent source. New reflection/transmission demand
and relief/cloud publication must recheck the same policy generation. Failures
need explicit status/no retry; disposal drains started compiles.

Before activation execute exact full continuation outputs at absent-source
thresholds, canonical restoration when on, rapid toggles, stale banks, stereo,
and full-RHI image/cost/startup checks. The original goal remains ACTIVE.

## Direct Kernel Execution And Owner

Actual paired dryDirect execution completed child25748/session25277 code0 in
106548.1587ms, noGPU errors/deadline. Canonical pipeline API105612.4654ms versus
absence22.963ms in this sequential observation. No cold-cache or full-game ratio
is asserted. All27complete1024B outputs match, including zero, exactF32.001 and
negative intensity across9methods, with zero line count. Full uniforms, original
G-buffer seeds, noncolor words and inactive records are independently checked.
Canonical-only positive/blocked lamps remain actual light witnesses.
This is dryDirect only, NOT Specular/Glass/Glossy/wet output qualification.

Archive79196B SHA256
`5779c25dc943012ebf32b7b1d7de7b309392afc7440fdb27216c6e2a89651c62`:
`docs/evidence/local-emitter-absence-direct-execution-20261112`.
`tools/local-emitter-absence-execution-evidence.mjs` authenticates raw contracts;
`tools/archive-local-emitter-kernel.mjs absence <capture> <new-output>` verifies
before CAS packing. Mutations of uniform/geometry/output/source/owner reject.

At the kernel-checkpoint `rhi/local-emitter-variant-owner.mjs` was a pure
unintegrated lifecycle owner:
sparse bank/pass/policy cache, complete-set real-frame publication, immediate
OFF withholding, generation protection, explicit failure/no retry and disposal
draining borrowed jobs. Generated frames reuse the identical snapshot. Caller
must respect usable=false and use snapshot bank/pipeline/effective policy for
all eyes and lens terms. Six unit tests pass. No renderer registration changed.

Subsequent QA-only wiring is documented in
`local-emitter-rhi-integration-2026-11-12.md`; ordinary activation and actual
full-RHI switches/images/cost remain unqualified. Initial absent source is
compiled directly, not after the full canonical family.
