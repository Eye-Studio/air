# Local Emitter Batch Candidate

Status: OFF, no runtime registration or deployment.

`shaders/webgpu/direct-local-emitter-batch.mjs` interchanges the legacy
240-byte Direct shadow graph's emitter and stage loops. Nine emitters use
nine independent records per logical pixel. Producer, body, character, body
and reducer execute once each with emitter selection in dispatch Z.
Lighting validates every record and gathers visibility in original summation
order. Solar/compose read the base record. Single-emitter output is unchanged.
Incompatible layouts, schedules and known record-consuming source drift reject.
Intersection, sampling and energy formulas are unchanged.

## Evidence And Limits

Seven tests passed: `node --test tests/direct-local-emitter-batch.test.mjs`.
`tools/export-direct-emitter-batch.mjs` validated all 27 full WGSL modules with
the existing native Naga validator for lab, world-lines and world-single.
It takes absolute NEW output directory and validator executable paths.
This is not GPU execution or performance acceptance.

Storage is 2,160 bytes per logical pixel. Existing tile policy gives 128-square
33.75 MiB scratch versus old 256-square 15 MiB. Smaller tiles increase tile
count; fewer repeated stages do not imply proportional frame speedup.
Next: actual GPU pipeline/image parity with positive light/shadow witnesses,
then cost against original Direct, not just the slower query graph.
No host integration, FPS improvement or compiler-speed improvement is claimed.

## Bounded GPU Attempt

The eight-emitter Earth fixture now supplies actual line buffers, seven shadow
settings/headlamp controls plus a line-off control. It compares against the
original five-stage Direct, not a historical output. This test did NOT finish.
Child14344 hit the unchanged 300-second deadline during baseline-directLighting;
primary-trace completed in11.000s and baseline-directPrepare in41.029s.
These are API wall waits, not isolated compiler CPU. Candidate pipelines and
frame equivalence/cost were not reached. Do not rerun unchanged or raise the
deadline; investigate the original local-light compilation boundary next.

Two earlier setup failures are retained: strict admission initially lacked the
ordinary Pro sky-miss helper variant (now narrowly supported and CPU-tested),
then the runner was given a native addon instead of its JS entrypoint.
Neither was a GPU parity failure.

Evidence: `docs/evidence/direct-emitter-batch-startup-20261116.zip`, SHA256
`b4884c13ff723c156f2f0fa8b7dcb82f219f8bcddaf3592d78455a82058f281d`.
The owner is terminal, no GPU job remains pending. Runtime stays OFF.
