# Empty Character Upload Suppression

`rhi/webgpu-scene-buffers.js` no longer clears/uploads the legacy character
triangle/capsule prefix when it is already empty. WebGPU zero initialization
provides the initial empty state. Active payloads still pack/upload every call,
including same-object mutation. Removal clears the entire prefix once. Dirty
state is set BEFORE packing/upload so a throwing write cannot skip a required
empty retry. CPU BVH data and GPU-refit output remain separate ranges/owners.

Default8192triangle capacity plus24capsules occupies525056bytes. A scene without
a character saves this one upload and CPU fill per setScene call. This is proven
upload reduction, NOT an FPS gain or explanation of previous host queue tails.

Five focused CPU transition/failure/BVH tests pass on the exact release candidate
based on65ef23297, plus22related root tests. Actual RTX readbacks verify all
525056bytes in five states: initial-empty, active, same-object-mutated, removed,
repeated-empty. Upload counts0/1/1/1/0; all expected values/zero tails agree and
no GPU errors. QA adds COPY_SRC for observation only, not production usage.
Archive `docs/evidence/empty-character-upload-20261113/gpu.zip` retains raw
buffers and exact executed module/tool; replay authenticates the critical
upload block. No shader, terrain epoch, atmosphere policy or native change.

Selected main promotion contains only this buffer change, focused tests and
knowledge/evidence. Broad rendering/FPS/parity goal remains open. Deployment
and public served-byte verification must be recorded separately after CI.


