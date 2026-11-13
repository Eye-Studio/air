# Retained-v4 grid numeric GPU follow-up

`tools/solar-upper-grid-query-gpu.mjs` now accepts an optional actual field path.
It authenticates SHA256 against the retained tightness fixture, builds the
adaptive4096leaf representation, packs its1024square8m grid and queries all150
prescribed geographic positions. Dispatch is ceil(count/64), not a single
64thread workgroup. This does not change any application renderer/default.

RTX3060Ti/D3D12 child24008 completed0 in1.303250s. All150valid GPU decisions
match the CPU supplied-box model:100clear (25each at400/450/600/1000m),50UNKNOWN
(350/375m). Four invalid scenarios (tag/width/cellstate/axis) give600UNKNOWN.
All5tail sentinels survive, no GPU errors, all5buffers destroyed.
This duration includes CPU preparation/packing and is NOT GPU query throughput.

Archive `evidence/solar-upper-real-query-20261113/gpu.zip` retains actual8MiB cell
packet,160Bframe,150case bytes, all750outputs, module, source and terminal owner.
Replay rebuilds from the SHA-pinned field and checks exact frame/cell/case bytes,
CPU oracle and every GPU record. The source field stays in the earlier
observed-view archive rather than being duplicated.

Limits: model-comparison only. Points are NOT actual GBuffer positions; CPU
geographic/trig reserves and rounded WGSL terrain height are still uncertified.
Neither complete caster domain nor actual canonical terrain-ray agreement is
proved. No source/generation owner, renderer transport wiring, frame-time
measurement, native or mobile acceptance. Certification flags remainfalse.
Next compare against canonical v4 gravity-body intersection using actual frame
uniforms/field, not another supplied-box oracle or an unchanged synthetic run.
