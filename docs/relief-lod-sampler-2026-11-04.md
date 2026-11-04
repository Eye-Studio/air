# Source-Bound Relief Asset And Actual GPU Sampler

Candidate only, codex/relief-lod-pyramid-20261104. No game import/default,
whole-Earth performance, browser, Metal, phone, VR or native-game parity claim.
Original goal remains active. This extends the previous field/projection work
with actual serialization and hardware sampling, not another closed root trial.

## Asset And Trust Contract

engine/terrain/relief-lod-asset.mjs is shared IO-free JS using DataView and
WebCrypto. createReliefLodAsset snapshots actual Float32 source, builds its
original-relative pyramid and serializes ONE owned level. This is offline cook
work, never per-frame. Format ALOD/v1 uses explicit little-endian bytes:

- 256byte header: magic/version/model/source and level dimensions/index, exact
  counts/offsets/byte length, raw-original-height SHA-256 and F64 statistics.
- Float32 heights, zero alignment padding, Float64 per-cell errors and
  interleaved[min,max] original+coarse height envelopes; reserved bytes zero.
- Trusted expected whole-artifact SHA-256 AND original-height generation are
  required for decode. L0 also independently digests its actual original payload.
- Decoder bounds size32MiB, validates exact derived dimensions/offsets/length,
  finite lanes, statistics consistency, coarse roundoff floor and local stored
  corner containment. It snapshots BEFORE await; Uint8Array construction, not
  Buffer.slice(), avoids shared-memory/offset mistakes discovered in review.
- Frozen returned metadata/private owned arrays/defensive snapshots. Only an
  owned decoded asset emits a GPU packet; spread/Proxy clones cannot forge it.

Expected hashes MUST come from trusted source/catalog provenance, not from the
same untrusted file. Coarse source heights are not duplicated in each asset;
decoder verifies identity/structure, NOT mathematical fidelity of a dishonest
trusted producer. An independent test deliberately demonstrates that limit.
Raw-height generation is not a complete geographic/CRS/frame identity. The
whole artifact binds its source dimensions/model, but geography mapping still
belongs to the verified loader. This normalized ABI is not blended geography.
runtimeAdmitted remains false. The older v1 evidence format is not overwritten.

## GPU ABI And Shared WGSL

createReliefLodGpuPacket strips the CPU F64 certificates. 16u32 header words:
magic,version,width,height,offset16,count,levelIndex,model1,8generation words;
then raw Float32 heights as u32 bits. L0 actual602square packet1449680bytes;
L1/302square364880bytes;L5/20square1664bytes;L10/2square80bytes.

shaders/webgpu/relief-lod-sampler.mjs emits the SAME WGSL string usable by web
or native. reliefLodSample returns vec2(height,valid), inclusive normalized
endpoints and generic dimensions2..1025. Header/length/UV/nonfinite sample checks
fail closed. GPU cannot authenticate source SHA: the host must verify first.
The dedicated binding0 is NOT compatible with current globalRelief binding18,
its602/60/.5/10800 assumptions or actual parent/fine blend. No silent swap.

Actual NVIDIA validation found `x!=x`/floating guards did NOT reject a NaN UV:
all four levels initially returned NaN height with valid1 for query147. Recorded
failure retained. Bitwise IEEE754 exponent validation fixed that case and
NaN/Inf coordinates/heights. Do not infer a general driver/compiler defect;
the directly observed result is specific to this shader/backend build.

## Reproduction And Evidence

```text
node --test tests/relief-lod-asset.test.mjs tests/relief-lod-asset-edge.test.mjs tests/relief-lod-pyramid.test.mjs tests/relief-lod-projection.test.mjs tests/relief-lod-projection-edge.test.mjs tests/relief-lod-patch.test.mjs
cargo build --offline --locked --manifest-path native/Cargo.toml --bin relief-lod-sampler-probe
node tools/relief-lod-sampler-fixture.mjs --out=<new absolute directory>
<target>/debug/relief-lod-sampler-probe.exe <absolute fixture directory>/level-0.json
```

Coordinator85CPUtests PASS1068.3ms, no skip/TODO. Pascal independently wrote the
headless Rust probe and edge tests; discovered Buffer alias/offset bugs, both
fixed; independent asset tests50/50PASS. Source syntax/diff/rustfmt checks pass.
Selected native probe build completed29.37s, no dependency/Cargo edits. Existing
build.rs generated/Naga-validated its usual active WGSL; new sampler was THEN
parsed/validated by probe and actually dispatched, not inferred from assembly.

Actual RTX3060Ti/Vulkan/NVIDIA617.42, no fallback/software adapter/window:
four source-pinned levels602/302/20/2,150queries each including endpoints and
NaN/Inf/out-of-range; three malformed packet cases(version/truncation/NaN height),
150each. All seven cases PASS,0mismatches/0uncaptured errors. Maximum absolute
error0.00048828125m versus explicit-f32-operation CPU interpolation, within
declared local-scale tolerance. This is NOT a continuous f32 error certificate.
Omitted-store control correctly FAILS150/150 poisoned NaN outputs, proving an
unchanged zero/empty result cannot pass. Eight dispatch/readback cases total.
Host wall-clock adapter+device+pipeline ~191..229ms in two representative runs;
not isolated compilation time, cold-cache evidence, GPU timing or game FPS.

Retained docs/evidence/relief-lod-sampler-20261104/ contains inputs/source hashes,
exact final WGSL, seven successful results, negative control, initial NaN failure
and machine-readable acceptance report/executable hash. Raw artifacts remain
in local fixture directory and reproduce from pinned permanent source assets.
After host review fixes nine key generated inputs were bit-identical to accepted
GPU inputs; no unnecessary unchanged GPU rerun. Git no-text attributes preserve
evidence bytes. No browser/native game was launched or server restarted.

## Next Actual Integration Gates

Complete visible cover and per-region source/geometry admission, geographic
blend/seam/morph/normal filtering, conservative GPU-f32 and nearest-root/object
competition. Reflection/Solar require separate visibility/footprint handling;
actor/Jolt contacts remain canonical. Integrate behind an explicit switch with
owned resource lifecycle and fallback, then compare actual whole-Earth HDR,
motion/startup/native results and GPU frame cost. Smaller packets and accurate
isolated samples do NOT yet prove the requested FPS or shader-startup fix.
