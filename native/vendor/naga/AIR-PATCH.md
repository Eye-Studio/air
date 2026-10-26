# Air Local Patch

Source: crates.io naga 24.0.0, upstream revision retained in .cargo_vcs_info.json.
MIT/Apache licenses copied from the same wgpu project (see wgpu-hal licenses).

One implementation delta: src/back/hlsl/storage.rs, fixed-size storage array
store temporary declaration uses write_type(module, base), not write_value_type
on its inner type. write_type resolves named structs and delegates elementary
types to the unchanged writer. This permits arrays of structs such as
GlassStagePixel.legs without changing shader source, ABI or algorithms.

Observed failure before patch: ordinary DX12 glassPrepare pipeline rejects
GlassStageLeg with HLSL Unimplemented("write_value_type Struct ...").
Keep native GPU pipeline/runtime validation separate from WGSL parsing.
