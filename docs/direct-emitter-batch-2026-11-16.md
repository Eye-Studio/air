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
