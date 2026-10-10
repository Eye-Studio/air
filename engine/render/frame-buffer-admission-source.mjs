// Renderer-wide admission of scalar compute status, independent of water optics.
export const FRAME_BUFFER_ADMISSION_WGSL = `
@group(0) @binding(0) var<storage,read> status: array<u32>;
@group(0) @binding(1) var<storage,read_write> rejected: atomic<u32>;
@compute @workgroup_size(1)
fn bufferReduceMain() {
  if (arrayLength(&status) < 1u || status[0] != 0u) {
    atomicOr(&rejected, 1u);
  }
}
`;
