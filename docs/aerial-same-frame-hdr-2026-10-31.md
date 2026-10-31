# Same-Frame Aerial HDR Gate

This continues the OPEN moving/HDR quality gate of
`docs/aerial-field-cost-admission-2026-10-31.md`. Do not repeat its completed
ground cost OFF/ON/OFF trial or the rejected masked-quad optimization. The field
remains OFF by default. Public3745 startup release does not change this decision.

## Predeclared Provisional Error Budget

Compare stored rgba16float HDR before exposure/tonemapping, SAME real view/frame
and GBuffer/scene uniforms/terrain16/global relief18/input color. All RGBA values
must be finite. Per RGB component require
`abs(candidate-baseline) <= 1e-4 + 0.01 * max(abs(baseline), 0.01)`.
No component may exceed that budget. Report maximum/mean/tail errors and worst
pixel, not only averages. F16 storage quantization limits remain explicit.
This is a provisional numerical gate, not proof of artistic/temporal quality.
No threshold relaxation after seeing results; a failure keeps defaults OFF.

## Ownership And Layers

`engine/render/hdr-pair-error.mjs` owns portable CPU metrics; no DOM/GPU/game.
`rhi/webgpu-aerial-comparison.js` owns two private HDR outputs, a private field
owner and two padded readbacks. Bounded one pending request, same encoder/input
snapshot, mapping only after submission; close drains mappings before destroying
owned buffers. Borrowed scene/targets remain untouched. Metadata records frame
serial, target generation, view slot/rectangle, source and current-view parameters.
Frame-target hook runs before ordinary atmosphere but does NOT redirect its
presentation output, change canonical math, or enable the approximation.

Browser `aerialCompare=1&framePerf=1` on exact loopback exposes manual preparation
and one-next-real-view capture. No automatic capture/readback or public UI/GPU
allocation. Unsupported/failed captures remain visibly failed. Captured frames
do extra work and MUST NOT count as performance evidence. No new native runtime
feature is claimed; shared WGSL is unchanged.

## Required Evidence

Unit adversarial/padding/F16/finite controls; actual owner layout/ordering/close
tests; real runtime with authentic active relief and same-frame finite outputs.
Capture near/raised/moved views and low/bright Sun including boundaries. Preserve
source/view metadata, console, image and numeric report. Ground cost is already
positive; sky-heavy inside-shell cost, moving/stereo quality and public/native
acceptance remain separate gates before any default admission.

## Implementation Checks

Independent Codex worker implemented only the private owner, portable analyzer
and their tests; coordinator integrated RHI/frame ownership and browser QA.
Read-only integration review found no actionable bug. Focused35 tests pass,
including private-output bindings, F16/padding/poison, map failure/timeout, close
drain, actual frame ordering and unchanged presentation. Final full suite2775
tests/2750 pass/0 fail/25 optional-host or opt-in skips,56.244s. Initial full
suite exposed one stale isolated frame-encoder VM without aerialComparison;
fixture now explicitly models absence, retaining cooperative/stereo assertions.
Shader assembly passes; unchanged WGSL does not mean new GPU runtime acceptance.
Clean build and actual captures are still pending at this checkpoint.
