# DOF Radius Release

Base: main908d502ca. Only two runtime shader factories are selected:
`shaders/webgpu/ray-finish-entry.js` and `ray-finish-fast-entry.js`.
The isolated release does not include experimental indirect-light changes.

Shared DOF gathering and focus metadata now use the same inverse-depth lens
radius with actual projection scale and radial-ray off-axis correction. Sky
neighbor depths normalize misses to the same1e6m distance as center pixels.
The prior3200 heuristic saturated at32px even1m from a6m focus plane with
aperture0.06m; the new radius there is0.164957px at render height400/FOV120.

Five independent unit/projected-lens tests are in `tests/dof-coc.test.mjs`.
The working branch also passed full Node tests, Naga/Cargo check, production
bundling and a nine-case actual D3D12 scalar shader test. Its numeric source,
controls and readbacks remain on the research branch, not dependencies of this
minimal runtime release. None of these proves the all-mode final scene image,
strong-blur/foreground edge quality or FPS. Those visual gates remain open.

DOF remains optional, with existing modes/defaults. No new binding/ABI/resource,
sample-count, optics-order, projection or native platform branch was added.
Legacy monolithic and legacy character-fsMain CoC still need separate review;
ordinary Pro character composition uses the shared output DOF pass.

## Executed Release

Selected-base full Node suite (concurrency2) and five focused lens tests passed.
Selected outputDof/focusMetadata source exactly matches the Naga-checked research
source (SHA b99fa5a7... /5ee40a21...). An initial packaging attempt rejected an
undeclared WASM directory link; no guard was weakened. A fresh clean checkout
with ordinary identical generated WASM files bundled successfully in155.9s.

Runtime89c5271502924b25458dc5402f2aa1ba905ddd2a is published. Deploy42366917675
completed SUCCESS; independent trusted HTTPS revision/HTML/bundle/UI verification
passed on airengine.tech. Public app is app.beba336335.js (1821334bytes).
This confirms delivery, not live browser GPU execution, final bokeh image or FPS.
Indirect-light changes from the research branch were deliberately NOT selected.
