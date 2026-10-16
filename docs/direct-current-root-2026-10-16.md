# Direct host alignment and current-root validation

## Production Changes

Primary native's shared direct builder now uses the already existing selected
prepare/compose fast paths: write complete base, water parent, or ordinary
rayCount/leaf0 only; compose nonwater without loading an entire parent array.
Water-first precedence and primary attenuation remain. All three production
entry bodies now match selected byte-for-byte; hashes:
- prepare a11fd7c17ebdac2668f8ae75c186f3c154181df1a77d9f75df3d8991a214e409
- lighting85b5d2383bb159826eaf1eae021ff006b7da40539b452e16708b6987ed30043e
- compose b7a63134a15e3be2d83226b10106208e7682cdaebfadfb2cb3d9209fe9fd1f9c

Current-root tests found a REAL bug in the prior indexed helper candidate:
selected's water diagnostic branch called `directWaterDiagnostics(pixel)`
after the parameter was removed. Primary lacks this branch, so its previous
GPU proof missed it. Replace every bare parameter token, not only `pixel.`
field prefixes. Both builders fixed; actual diagnostic call now passes the
indexed record. Reverse-equivalence tests and no-bare-pixel assertion retained.
No public deployment contained this candidate from this work.

## Actual Evidence

Native Vulkan RTX3060Ti Orbit640x360,120warmup/120measured: whole GPU
34.435072->32.337920ms, Direct5.644288->2.206720ms; smoke gates pass. Still not
the10ms goal or normal gameplay FPS. PNG differs in one channel/pixel by1/255;
95scene/119post half words differ,maxrawdistance2/6. Raw Direct records differ
in unused parent bytes by design. All35712 owned base words across1152captured
prepared-mode records match exactly; no ordinary/water capture claim here.
Actual216tile/216case prepare-store GPU PASS; omitted ordinary rayCount fails
numerically0vs0.31002. Source/binding/physics/settings unchanged outside port.

New root-aware `tools/direct-indexed-compose-fixture.mjs` extracts ACTUAL root
structs/value/indexed helpers, independently recomputes352/816 ABI, and uses
nontrivial controlled attenuation ports. Primary324 and selected328 actual
Vulkan cases PASS. Selected includes strict diagnostic threshold and three
distinct nonzero record-argument witnesses through an explicitly controlled
diagnostic port. No legacy Hit fields or geometry are synthesized. Omitted
exit attenuation genuinely fails case231 at0.08370822vs0.05704137, not parsing.
This proves COMPOSITION only, not geometry, preparation, lighting or real water.

The first diagnostic fixture had two test defects: a line-comment mutation
swallowed an inline closing brace (now block comment), and the CPU diagnostic
branch missed its surrounding water guard (now enforced). Seed's352B aggregate
slot snapshot also triggered process exit C0000005 during Vulkan seed pipeline
creation. Replacing that snapshot with direct read-only field loads yielded
GPU PASS with unchanged helpers/expectations. Preserve the failing artifact;
do not rerun a driver-crash control routinely or claim the driver's cause fixed.

`tools/wgsl-check` is a standalone pinned Naga24 parser/validator, not a GPU
pipeline substitute. All THREE full selected Direct modules PASS. Restoring
the bare-pixel bug in an exported compose module fails with unknown identifier
`pixel`. Reproduce with `cargo run --offline --manifest-path tools/wgsl-check/Cargo.toml -- <WGSL paths>`;
keep CARGO_TARGET_DIR under ignored `.air-agents/`. Cargo.lock is committed.
Correction: the selected root's old native assembler does NOT export these
staged modules. Do not use it as evidence of active browser module coverage.
Use `node tools/export-pro-shaders.mjs <source-root> <fresh-directory>` to
capture actual Pro factory inputs, then pass its WGSL files to the Naga tool.
See `docs/pro-factory-validation-2026-10-16.md` for scope and reproduction.

Codex Bohr implemented the fixture/tests; coordinator reviewed and ran GPU/Naga.
Follow-up source review found no remaining concrete substitution/fixture bug;
8fixture tests pass on primary and selected loaders without skipping either.
Primary native182PASS5ignored, zero fail/filtered23.71s; selected1125PASS1skip
(1126total), webbuildPASS. This is not the missing full web scene review.
Latest native EXE B44580D1BC993351B20756DAE270D342AA56AB00C47BB4B17E642097BD639D0A.

Local evidence: `.air-agents/direct-fastpath-*20261016*`,
`orbit-direct-fastpath-20261016/report.json`, `direct-indexed-selected-scalar-seed-gpu-20261016.log`,
`direct-indexed-selected-final-negative-gpu-20261016.log`, `direct-selected-naga-20261016.log`
and `direct-selected-naga-negative-20261016.log`.
Native frontend WIP remains primary-only; selected full scene pipelines/image,
real water/diagnostic geometry, normal FPS, M4/DX12 and original goal gates stay
open. Publish scoped shared fix/tests only; not a website deployment.

Scoped fix1cf54ecf clean export (without primary native/water WIP) passed
1114tests/1skip/zero failures (1115total), webbuild, and actual328case Vulkan
fixture from that CLEAN root. The committed standalone Naga tool rebuilt with
`--locked --offline` and validated the three modules. Existing optimized WASM
pkg was supplied; no fresh WASM compilation is claimed. Later evidence-only
commit does not change renderer/test sources.
