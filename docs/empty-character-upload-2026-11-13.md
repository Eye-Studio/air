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

Runtime release36d3e0dac69af0c694a05e048f9d5e828eb01257: Deploy43465686454
completedSUCCESS. Independent tools/verify-web-release.mjs on trusted public
HTTPS verified that exact revision, HTML/bundles/UI assets; app.cd5543795d.js
1889485bytes. This proves delivery only, not browser gameplay or FPS. Local4173
was untouched. Do not repeat successful deploy/Telegram/network checks.
Cursor air_docs batch empty-character-manual-20261113-3c8b9394 completed67.622s,
one allowed file/0violations; coordinator simplified/reviewed its paragraph and
validated public manual source links. Manual publication is a separate follow-up.

Manual follow-up82f9d7d6c84fc7396c9565b5fb6ac81e40110770 is now delivered:
Deploy43466867010SUCCESS. Independent selected verify-public-docs confirms exact
HTML/CSS/manifest/content hash,12sections/22sources. Independent HTTPS release
verification confirms that revision and app.5332b6ef8d.js1889415bytes. Delivery
closed; no repeat deployment/Telegram/network test. Broad performance goal open.
