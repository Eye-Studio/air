# Air Local Patch

Source: crates.io naga 24.0.0, upstream revision retained in .cargo_vcs_info.json.
MIT/Apache licenses copied from the same wgpu project (see wgpu-hal licenses).

Implementation deltas:

1. src/back/hlsl/storage.rs, fixed-size storage array
store temporary declaration uses write_type(module, base), not write_value_type
on its inner type. write_type resolves named structs and delegates elementary
types to the unchanged writer. This permits arrays of structs such as
GlassStagePixel.legs without changing shader source, ABI or algorithms.

Observed failure before patch: ordinary DX12 glassPrepare pipeline rejects
GlassStageLeg with HLSL Unimplemented("write_value_type Struct ...").
Keep native GPU pipeline/runtime validation separate from WGSL parsing.

2. src/back/hlsl/help.rs, storage image-query wrapper names include the WGSL
storage format and access bits, matching the existing WrappedImageQuery cache
key. Distinct rgba16/rgba32 or read/write types may all lower to the same HLSL
RWTexture2D<float4>; the old names emitted duplicate function definitions.
Definitions and call sites use the same naming function. Query bodies, texture
types, bindings, WGSL, SPIR-V and sampled/depth query names remain unchanged.
Reproduced by the one-entry Full/outputRadiance module on DX12/FXC, not only
the historical multi-entry diagnostic case. See native hlsl_profile_tests.rs
and native DOF auxiliary GPU acceptance for actual compiler validation.
