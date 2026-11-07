# Native Optical Auxiliary Passes And DX12 Query Fix

## Profile-Aware Bridge

`native/tools/assemble-shaders.mjs` now exports outputRadiance, outputResolved
and focusMetadata into each native scene profile and the Full atomic catalog.
The eight-pass catalog and every generated module are Naga-validated. The
universal standalone exports remain separate references, not a substitute for
profile-specific water/world/light capabilities.

`ProImagePass` adds SourceRadiance, ResolvedOutput and FocusMetadata kinds.
Their existing storage-only finish contract is bindings0,1,2,3,5,6,7. Source
correction binds raw HDR5 and a distinct corrected output6; resolved finish
expects blurred corrected HDR5 and existing scene/focus6/7. Metadata is a
separate explicit phase. The default graph and OptionalKind::Dof still request
their previous passes: exporting these does NOT compile them at normal startup.

Standalone sampled DOF kernels, mip/sampler resources, reactive output and
complete native owner/frame integration remain unimplemented. Do not claim a
native split chain exists because these constructors compile.

## Reproduced Compiler Defect

The actual one-entry Full/outputRadiance WGSL passed Vulkan but failed DX12/FXC
with redefinition of NagaRWDimensions2D. It queries dimensions of differently
formatted storage images. Naga24 caches wrappers using full WGSL image class,
including format/access, but omitted those fields from generated HLSL names.
Different WGSL classes can share the HLSL RWTexture2D<float4> parameter type,
creating duplicate definitions. The historical multi-entry diagnostic failure
was therefore not the only way to trigger this compiler bug.

The scoped patch in `native/vendor/naga/src/back/hlsl/help.rs` appends storage
format and access bits to helper names. Definitions and calls share the same
naming function. Wrapper bodies, types, WGSL/ABI, sampled/depth names, SPIR-V
and shading formulas are unchanged. `native/vendor/naga/AIR-PATCH.md` records
both local deltas; licenses/upstream provenance remain unchanged.

`storage_query_wrappers_distinguish_format_and_access` translates a minimal
four-storage-type fixture and checks one definition/call for each unique name.
The existing exported-profile HLSL translation test now includes auxiliaries.

## Native GPU Evidence

The exact failed Full WGSL is retained alongside the identical successful
source. After the patch, actual native validation created15 pipelines each on
Vulkan, explicit FXC and SDK DXC: five profiles times three auxiliary kinds.
All error scopes were clean; explicit DXC used its compiler/validator pair
without legacy fallback. These tests create pipelines/layouts only: no source
correction, resolved image or complete DOF dispatch is proven by them.

A separate actual DX12 post regression still changes931 components in its
Sharp control and preserves all2508 HDR halfwords for Defocused. Both raw
packets equal the pre-patch post receipt. This checks unaffected post math,
not whole-graph image or performance parity.

`docs/evidence/native-dof-auxiliary-20261107/` retains74 pinned files: failed
diagnostic,45 compiled WGSL inputs, compiler notes/reports/logs, post packets,
source snapshots and binary hash. Node receipt tests authenticate these and
compare each profile's source directly with the shared factory. No UI/window
or security setting was changed; GPU jobs used the existing bounded job guard.

## Checks And Limits

Native CPU182pass/30ignored/0fail; standard debug app build8.52s. Focused
Node18/18 pass; full Node4584pass/39skip/0fail. Full native split, actual auxiliary image dispatch (especially
underwater attenuation), optical history/reactive integration, game image/FPS,
mobile/XR and all original project acceptance gates remain open. Native's
ordinary compiler/cache/startup timing is not established by pipeline success.

An initial catalog isolation test ran concurrently with Cargo regenerating
native/shaders/generated and correctly detected mutation. Serial rerun passed;
the assertion was not weakened. Never run these mutation-snapshot tests beside
a Cargo/build command that writes the same generated directory. Parallelize
only isolated output directories or genuine read-only checks.
