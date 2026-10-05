# Liquid Contact Impulse Reduction

Checkpoint 2026-10-05. Shared WGSL reduces per-particle physical contact `J`/`K`
records (from the opt-in export in `docs/liquid-contact-reaction-export.md`) to
a **48B** feedback triple. RHI now reduces inside the physical root transaction
and captures immutable same-submission snapshots. Actual WebGPU-to-hollow-Jolt
application is verified in isolation; ordinary two-way scene coupling is open.

## Units

Records are already physical and fixed-origin:

| Slot | Contents | Units |
| --- | --- | --- |
| `J` | linear impulse | kg·m/s |
| `K` | angular impulse about solver origin | kg·m²/s |

No mass scale, no `dt`, and no `cross(origin, totalJ)` in this pass. Padding
`.w` must be exact `0`. Capacity `1..8192`. Count `0` yields accepted zero
totals when control/root are clean.

## Bindings

| Binding | Resource |
| --- | --- |
| `0` | uniform `vec4u` control `(count, capacity, frameId, reserved0)` |
| `1` | RO `contactRecords` — two `vec4f` per particle, interleaved `J` then `K` |
| `2` | RW partials — two `vec4f` per workgroup |
| `3` | RW working — two `vec4f` |
| `4` | RW `atomic<u32>` root — at least 4 words; sticky bit0; never cleared here |
| `5` | RW feedback — at least three `vec4f` |

`frameId` must be positive nonzero; `reserved0` must be `0`; `count <= capacity`.

## Entries

| Entry | Dispatch | Role |
| --- | --- | --- |
| `reduceContactPartials` | `max(1, ceil(count/64))` groups, 64 lanes | Finite padded tree reduce; reject → sticky root + zero partials |
| `sumContactImpulse` | 1 group, local0 only | Sum partial groups into working; invalid/overflow sticky-fail and zero working |
| `publishContactImpulse` | 1 group, local0 only | After host root validation/publication; **no root writes** |

Feedback on publish: `[0]=J` (`w=0`), `[1]=K` (`w=0`),
`[2]=bitcast<vec4u>(frameId, accepted, 1, 0)`. Root failure or malformed
working emits zero payload with `accepted=0` without introducing a new root fail.

## Open Gates

Pressure/density contact reaction, Jolt substep interleaving, ordinary
pour/puddle/volume/native/FPS remain open. This is contact J/K, not pressure
or whole-game delivery.

## Production Ownership And Capture

`rhi/liquid-fluid-gpu.mjs`: opt-in `contactReaction:true, contactImpulse:true`
requires `sources.contactImpulse` and root source. Default scene remains
uninstrumented. Capacity-sized partials/working/feedback use existing fenced
ownership. Sum and overflow rejection run BEFORE root validation and physical
publication. Feedback runs AFTER root publication, introduces no new failure,
and rejected roots publish exact zero J/K.

`stepFrame(substeps,density,{captureContactReaction:{queue,ownerGeneration,
bodyGeneration,solverFrameGeneration}})` copies48B on the SAME encoder after
publication. Submission marks the ticket; encode/submit/fence failures cancel it.
`contactReaction.impulse.buffer` is latest-only; `.snapshot` is the optional
immutable ticket. `rhi/liquid-rigid-feedback-queue.mjs` bounds outstanding copies.
Contact/capillary captures require separate queues: identical body/frame
identities collide in one queue. Rejection precedes allocation/commands;
host regression also verifies simultaneous capture in two queues.

## Verified Evidence

`/tests/liquid-contact-reaction-gpu.html?jolt=1` passes20 actual WebGPU cases:
12 physical contact/root cases applied to a real hollow compound Jolt body,
one reversed-read immutable snapshot witness, seven explicitly numerical
reduction fixtures (65 records/two groups, count0 with poisoned inactive
storage, cross-group overflow, padding, NaN, sticky root, undersized feedback).
Jolt COM correction/inverse mass/inertia and duplicate consumption are checked;
actual Jolt steps remain finite. f32/SIMD comparison uses absolute floors plus
eight f32 relative epsilon units; both errors and budgets are recorded.
Evidence `.air-agents/contact-impulse-gpu-jolt-20261005.json`, errors[].
Legacy44production transaction GPU cases also pass, errors[]:
`.air-agents/contact-impulse-legacy-gpu-20261005.json`.
Shared reduction SHA256
`2dfe11620e4c8d98551c6a202d08dfdc73e2629e0f1eb7afdb03f6648f6692db`.
Full1592JS tests/40.068s, web build and Pro assembly pass. Assembly is not
compilation; the browser test creates and runs real GPU compute pipelines.

Cursor554118a7 implemented three scoped kernel/test/reference files in100.408s;
coordinator integrated RHI, capacity guards, actual GPU/Jolt witnesses. Codex
Pauli reviewed ordering/rollback/ownership and found the shared capture queue
defect; fixed with regression coverage, reviewer closed. No native GPU or
ordinary scene/performance acceptance is claimed.
