// Opt-in QA: accepted deposit staging → floor-film thickness packet (ray ABI).
// Bounded sparse grid + conservative volume accounting. Fail closed: never mark
// partial/stale/invalid packets current. Does not embed ray math (reader owns that).
// Host encodes on the owner-private step+deposit batch after deposit; no readback.
//
// Idle / dry resting frames: GPU dirty gate skips the fresh rebuild when accepted
// count, upload-epoch revision, and grid/pose identity are unchanged versus the
// live CURRENT packet. Pose/scene metadata may update alone when cells remain
// valid. Never reuses a stale optical packet, never CPU readback, never hides
// cell-capacity overflow.
//
// Fresh spill rebuild (single invocation): stage accepted sample keys into
// working[0..accepted), deterministic in-place heapsort by lexicographic (iz,ix),
// then reduce consecutive equals. Work is O(samples*log(samples)) compare/sift
// steps with samples≤maxDeposits≤8192 (replaces linear find+insert).
// Overflow still fail-closes; prior live packet untouched until publish.

const FF_DF_F32_MAX: f32 = 3.4028234663852886e38;
const FF_DF_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const FF_DF_LOCAL: f32 = 4096.0;
const FF_DF_MAX_SAMPLES: u32 = 8192u;
const FF_DF_MAX_CELLS: u32 = 8192u;
const FF_DF_MIN_VOLUME: f32 = 1.0e-18;
const FF_DF_MAX_VOLUME: f32 = 0.5;
const FF_DF_HDR_WORDS: u32 = 16u;
const FF_DF_CELL_WORDS: u32 = 8u;
const FF_DF_VERSION: u32 = 1u;

const FF_DF_STATUS_FAIL: u32 = 0u;
const FF_DF_STATUS_CELL_COUNT: u32 = 1u;
const FF_DF_STATUS_REVISION: u32 = 2u;
const FF_DF_STATUS_SAMPLE_COUNT: u32 = 3u;
const FF_DF_STATUS_BUILD: u32 = 4u;
const FF_DF_STATUS_ADMITTED_BITS: u32 = 5u;
// 1 = idle skip / metadata-only: publish must not clobber live with cleared candidate.
const FF_DF_STATUS_IDLE_SKIP: u32 = 6u;
const FF_DF_STATUS_CURRENT: u32 = 7u;

struct FloorFilmDepositFieldParams {
  // maxDeposits, maxCells, revision, sceneToken
  control: vec4u,
  // flags (bit0=enable), reserved
  flags: vec4u,
  // cellSizeM, floorY, particleVolumeM3, unused
  grid: vec4f,
  // pose xyz + qx
  poseA: vec4f,
  // pose qy qz qw + pad
  poseB: vec4f,
}

@group(0) @binding(0) var<uniform> ffDf: FloorFilmDepositFieldParams;
@group(0) @binding(1) var<storage, read> ffDfStaging: array<vec4f>;
@group(0) @binding(2) var<storage, read> ffDfDepositStatus: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> ffDfStatus: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> ffDfCandidate: array<u32>;
@group(0) @binding(5) var<storage, read_write> ffDfLive: array<u32>;
@group(0) @binding(6) var<storage, read_write> ffDfWorking: array<vec4f>;

fn ffDfFinite(x: f32) -> bool { return abs(x) <= FF_DF_F32_MAX; }
fn ffDfOrdinary(x: f32) -> bool {
  return ffDfFinite(x) && (x == 0.0 || abs(x) >= FF_DF_MIN_NORMAL);
}
fn ffDfVolumeOk(v: f32) -> bool {
  return ffDfFinite(v) && v >= FF_DF_MIN_VOLUME && v <= FF_DF_MAX_VOLUME;
}

fn ffDfFail() {
  if (arrayLength(&ffDfStatus) > 0u) {
    atomicOr(&ffDfStatus[FF_DF_STATUS_FAIL], 1u);
  }
}

fn ffDfEnabled() -> bool {
  return (ffDf.flags.x & 1u) != 0u;
}

fn ffDfPoseOk() -> bool {
  let p = ffDf.poseA;
  let q = ffDf.poseB;
  if (!ffDfFinite(p.x) || !ffDfFinite(p.y) || !ffDfFinite(p.z) || !ffDfFinite(p.w)) {
    return false;
  }
  if (!ffDfFinite(q.x) || !ffDfFinite(q.y) || !ffDfFinite(q.z) || !ffDfFinite(q.w)) {
    return false;
  }
  if (abs(p.x) > FF_DF_LOCAL || abs(p.y) > FF_DF_LOCAL || abs(p.z) > FF_DF_LOCAL) {
    return false;
  }
  // poseB.w pad must be 0; quaternion is (qx,qy,qz,qw)=(poseA.w, poseB.xyz).
  if (q.w != 0.0) { return false; }
  let quatN2 = p.w * p.w + q.x * q.x + q.y * q.y + q.z * q.z;
  if (!ffDfFinite(quatN2) || abs(quatN2 - 1.0) > 2.0e-5) { return false; }
  return true;
}

fn ffDfBuffersOk() -> bool {
  let maxDeposits = ffDf.control.x;
  let maxCells = ffDf.control.y;
  let revision = ffDf.control.z;
  if (!ffDfEnabled()) { return false; }
  if (maxDeposits == 0u || maxDeposits > FF_DF_MAX_SAMPLES) { return false; }
  if (maxCells > FF_DF_MAX_CELLS) { return false; }
  if (revision < 1u) { return false; }
  let cellSize = ffDf.grid.x;
  let floorY = ffDf.grid.y;
  let particleVolume = ffDf.grid.z;
  if (!ffDfOrdinary(cellSize) || !(cellSize >= FF_DF_MIN_NORMAL) || !(cellSize <= FF_DF_LOCAL)) {
    return false;
  }
  if (!ffDfOrdinary(floorY) || abs(floorY) > FF_DF_LOCAL) { return false; }
  if (!ffDfVolumeOk(particleVolume)) { return false; }
  if (!ffDfPoseOk()) { return false; }
  if (arrayLength(&ffDfStatus) < 8u) { return false; }
  if (arrayLength(&ffDfDepositStatus) < 4u) { return false; }
  if (arrayLength(&ffDfStaging) < maxDeposits) { return false; }
  let packetWords = FF_DF_HDR_WORDS + FF_DF_MAX_CELLS * FF_DF_CELL_WORDS;
  if (arrayLength(&ffDfCandidate) < packetWords) { return false; }
  if (arrayLength(&ffDfLive) < packetWords) { return false; }
  // Fresh rebuild stages every accepted sample before sort/reduce.
  if (arrayLength(&ffDfWorking) < max(maxDeposits, 1u)) { return false; }
  return true;
}

fn ffDfFloorDiv(coordinate: f32, cellSize: f32) -> i32 {
  return i32(floor(coordinate / cellSize));
}

fn ffDfCellLess(aIx: i32, aIz: i32, bIx: i32, bIz: i32) -> bool {
  return (aIz < bIz) || (aIz == bIz && aIx < bIx);
}

fn ffDfWorkingKeyLess(a: vec4f, b: vec4f) -> bool {
  return ffDfCellLess(bitcast<i32>(a.x), bitcast<i32>(a.y), bitcast<i32>(b.x), bitcast<i32>(b.y));
}

fn ffDfWorkingKeyGreater(a: vec4f, b: vec4f) -> bool {
  return ffDfCellLess(bitcast<i32>(b.x), bitcast<i32>(b.y), bitcast<i32>(a.x), bitcast<i32>(a.y));
}

// In-place max-heap siftdown over working[0..heapLen). Ascending heapsort uses
// lexicographic (iz,ix) ordering identical to the prior insertion ABI.
fn ffDfSiftDown(start: u32, heapLen: u32) {
  var root = start;
  loop {
    let left = root * 2u + 1u;
    if (left >= heapLen) { break; }
    var swap = root;
    if (ffDfWorkingKeyGreater(ffDfWorking[left], ffDfWorking[swap])) {
      swap = left;
    }
    let right = left + 1u;
    if (right < heapLen && ffDfWorkingKeyGreater(ffDfWorking[right], ffDfWorking[swap])) {
      swap = right;
    }
    if (swap == root) { break; }
    let tmp = ffDfWorking[root];
    ffDfWorking[root] = ffDfWorking[swap];
    ffDfWorking[swap] = tmp;
    root = swap;
  }
}

fn ffDfHeapSortKeys(count: u32) {
  if (count < 2u) { return; }
  var start = count / 2u;
  loop {
    if (start == 0u) { break; }
    start = start - 1u;
    ffDfSiftDown(start, count);
    if (start == 0u) { break; }
  }
  var end = count;
  loop {
    if (end <= 1u) { break; }
    end = end - 1u;
    let tmp = ffDfWorking[0];
    ffDfWorking[0] = ffDfWorking[end];
    ffDfWorking[end] = tmp;
    ffDfSiftDown(0u, end);
  }
}

// Live packet revision contract: version + upload-epoch revision + grid identity.
// Pose/scene are checked separately for full-skip vs metadata-only.
fn ffDfLiveGridIdentityOk() -> bool {
  if (arrayLength(&ffDfLive) < FF_DF_HDR_WORDS) { return false; }
  if (ffDfLive[0] != FF_DF_VERSION) { return false; }
  if (ffDfLive[1] != ffDf.control.z) { return false; }
  let cellCount = ffDfLive[3];
  let maxCells = ffDf.control.y;
  if (cellCount > FF_DF_MAX_CELLS) { return false; }
  if (maxCells != 0u && cellCount > maxCells) { return false; }
  if (ffDfLive[11] != bitcast<u32>(ffDf.grid.x)) { return false; }
  if (ffDfLive[12] != bitcast<u32>(ffDf.grid.y)) { return false; }
  if (ffDfLive[13] != maxCells) { return false; }
  return true;
}

fn ffDfLivePoseMatches() -> bool {
  return ffDfLive[4] == bitcast<u32>(ffDf.poseA.x)
    && ffDfLive[5] == bitcast<u32>(ffDf.poseA.y)
    && ffDfLive[6] == bitcast<u32>(ffDf.poseA.z)
    && ffDfLive[7] == bitcast<u32>(ffDf.poseA.w)
    && ffDfLive[8] == bitcast<u32>(ffDf.poseB.x)
    && ffDfLive[9] == bitcast<u32>(ffDf.poseB.y)
    && ffDfLive[10] == bitcast<u32>(ffDf.poseB.z);
}

fn ffDfLiveSceneMatches() -> bool {
  return ffDfLive[2] == ffDf.control.w;
}

fn ffDfWriteLivePoseAndScene() {
  ffDfLive[2] = ffDf.control.w;
  ffDfLive[4] = bitcast<u32>(ffDf.poseA.x);
  ffDfLive[5] = bitcast<u32>(ffDf.poseA.y);
  ffDfLive[6] = bitcast<u32>(ffDf.poseA.z);
  ffDfLive[7] = bitcast<u32>(ffDf.poseA.w);
  ffDfLive[8] = bitcast<u32>(ffDf.poseB.x);
  ffDfLive[9] = bitcast<u32>(ffDf.poseB.y);
  ffDfLive[10] = bitcast<u32>(ffDf.poseB.z);
}

// Dirty gate: skip fresh rebuild only when CURRENT live packet matches accepted
// count, upload-epoch revision, and grid identity. Metadata-only when pose/scene
// differ but cells remain valid. Otherwise rebuild (fail closed on overflow).
fn ffDfTryIdleSkip(accepted: u32) -> bool {
  if (atomicLoad(&ffDfStatus[FF_DF_STATUS_CURRENT]) != 1u) { return false; }
  if (atomicLoad(&ffDfStatus[FF_DF_STATUS_REVISION]) != ffDf.control.z) { return false; }
  if (atomicLoad(&ffDfStatus[FF_DF_STATUS_SAMPLE_COUNT]) != accepted) { return false; }
  if (!ffDfLiveGridIdentityOk()) { return false; }
  // Status admitted bits must match the live packet header (last successful build).
  let admittedBits = atomicLoad(&ffDfStatus[FF_DF_STATUS_ADMITTED_BITS]);
  if (admittedBits != ffDfLive[14]) { return false; }
  if (accepted == 0u) {
    if (admittedBits != 0u || ffDfLive[3] != 0u) { return false; }
  } else if (ffDfLive[3] == 0u) {
    return false;
  }

  let poseOk = ffDfLivePoseMatches();
  let sceneOk = ffDfLiveSceneMatches();
  if (poseOk && sceneOk) {
    // Dry / resting: full skip — leave live optical packet untouched.
    atomicStore(&ffDfStatus[FF_DF_STATUS_IDLE_SKIP], 1u);
    atomicStore(&ffDfStatus[FF_DF_STATUS_BUILD], 1u);
    atomicStore(&ffDfStatus[FF_DF_STATUS_CURRENT], 0u);
    return true;
  }
  // Safe metadata-only: same cells/grid/epoch/count; refresh pose/scene header.
  ffDfWriteLivePoseAndScene();
  atomicStore(&ffDfStatus[FF_DF_STATUS_IDLE_SKIP], 1u);
  atomicStore(&ffDfStatus[FF_DF_STATUS_BUILD], 1u);
  atomicStore(&ffDfStatus[FF_DF_STATUS_CURRENT], 0u);
  return true;
}

@compute @workgroup_size(64)
fn clearFloorFilmDepositField(@builtin(global_invocation_id) id: vec3u) {
  // Wipe only provisional lanes. Preserve CURRENT/revision/sample/grid identity
  // so build's dirty gate can skip dry/resting rebuilds. Never mark current here.
  if (id.x == FF_DF_STATUS_FAIL || id.x == FF_DF_STATUS_BUILD || id.x == FF_DF_STATUS_IDLE_SKIP) {
    if (id.x < arrayLength(&ffDfStatus)) {
      atomicStore(&ffDfStatus[id.x], 0u);
    }
  }
  if (!ffDfBuffersOk()) {
    if (id.x == 0u) { ffDfFail(); }
    return;
  }
  // Clear full sample staging span (sort/reduce needs accepted≤maxDeposits lanes).
  let maxDeposits = max(ffDf.control.x, 1u);
  if (id.x < maxDeposits && id.x < arrayLength(&ffDfWorking)) {
    ffDfWorking[id.x] = vec4f(0.0);
  }
  let packetWords = FF_DF_HDR_WORDS + FF_DF_MAX_CELLS * FF_DF_CELL_WORDS;
  var i = id.x;
  loop {
    if (i >= packetWords || i >= arrayLength(&ffDfCandidate)) { break; }
    ffDfCandidate[i] = 0u;
    i = i + 64u;
  }
}

@compute @workgroup_size(1)
fn buildFloorFilmDepositField(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u) { return; }
  if (!ffDfBuffersOk()) { ffDfFail(); return; }
  if (atomicLoad(&ffDfStatus[FF_DF_STATUS_FAIL]) != 0u) { return; }

  // Reject when deposit producer already failed; never publish from a bad epoch.
  if (atomicLoad(&ffDfDepositStatus[0]) != 0u) { ffDfFail(); return; }

  let accepted = atomicLoad(&ffDfDepositStatus[1]);
  let maxDeposits = ffDf.control.x;
  let maxCells = ffDf.control.y;
  if (accepted > maxDeposits) { ffDfFail(); return; }

  // GPU dirty gate: dry/resting frames with unchanged accepted/epoch/grid(/pose).
  if (ffDfTryIdleSkip(accepted)) { return; }

  let cellSize = ffDf.grid.x;
  let floorY = ffDf.grid.y;
  let particleVolume = ffDf.grid.z;
  let area = cellSize * cellSize;
  if (!(area > 0.0) || !ffDfFinite(area)) { ffDfFail(); return; }

  // 1) Stage per-sample keys (ix,iz,volume). Working must cover maxDeposits.
  var admitted = 0.0;
  for (var s = 0u; s < accepted; s++) {
    let sample = ffDfStaging[s];
    let x = sample.x;
    let z = sample.y;
    let volume = sample.z;
    if (!ffDfFinite(x) || !ffDfFinite(z) || abs(x) > FF_DF_LOCAL || abs(z) > FF_DF_LOCAL) {
      ffDfFail(); return;
    }
    // Staging volume must match immutable authored particle volume (conservative).
    if (!ffDfVolumeOk(volume) || bitcast<u32>(volume) != bitcast<u32>(particleVolume)) {
      ffDfFail(); return;
    }
    let ix = ffDfFloorDiv(x, cellSize);
    let iz = ffDfFloorDiv(z, cellSize);
    if (abs(ix) > 0x7fffff || abs(iz) > 0x7fffff) { ffDfFail(); return; }
    ffDfWorking[s] = vec4f(bitcast<f32>(ix), bitcast<f32>(iz), volume, 0.0);
    admitted = admitted + volume;
    if (!ffDfFinite(admitted) || admitted > FF_DF_MAX_VOLUME * f32(FF_DF_MAX_SAMPLES)) {
      ffDfFail(); return;
    }
  }

  // 2) Bounded deterministic heapsort → lexicographic (iz,ix) order.
  ffDfHeapSortKeys(accepted);

  // 3) Reduce consecutive equal keys; overflow still fail-closes.
  var cellCount = 0u;
  for (var s = 0u; s < accepted; s++) {
    let keyed = ffDfWorking[s];
    let ix = bitcast<i32>(keyed.x);
    let iz = bitcast<i32>(keyed.y);
    let volume = keyed.z;
    if (cellCount == 0u) {
      if (maxCells == 0u) { ffDfFail(); return; }
      ffDfWorking[0] = keyed;
      cellCount = 1u;
      continue;
    }
    let prev = ffDfWorking[cellCount - 1u];
    let pIx = bitcast<i32>(prev.x);
    let pIz = bitcast<i32>(prev.y);
    if (pIx == ix && pIz == iz) {
      let nextVol = prev.z + volume;
      if (!ffDfFinite(nextVol) || nextVol > FF_DF_MAX_VOLUME * f32(FF_DF_MAX_SAMPLES)) {
        ffDfFail(); return;
      }
      ffDfWorking[cellCount - 1u] = vec4f(prev.xy, nextVol, 0.0);
    } else {
      if (cellCount >= maxCells) { ffDfFail(); return; }
      // Sorted input ⇒ append preserves lexicographic order.
      if (!ffDfCellLess(pIx, pIz, ix, iz)) { ffDfFail(); return; }
      ffDfWorking[cellCount] = keyed;
      cellCount = cellCount + 1u;
    }
  }

  // Write candidate packet only after full accumulate (still not current).
  ffDfCandidate[0] = FF_DF_VERSION;
  ffDfCandidate[1] = ffDf.control.z;
  ffDfCandidate[2] = ffDf.control.w;
  ffDfCandidate[3] = cellCount;
  ffDfCandidate[4] = bitcast<u32>(ffDf.poseA.x);
  ffDfCandidate[5] = bitcast<u32>(ffDf.poseA.y);
  ffDfCandidate[6] = bitcast<u32>(ffDf.poseA.z);
  ffDfCandidate[7] = bitcast<u32>(ffDf.poseA.w);
  ffDfCandidate[8] = bitcast<u32>(ffDf.poseB.x);
  ffDfCandidate[9] = bitcast<u32>(ffDf.poseB.y);
  ffDfCandidate[10] = bitcast<u32>(ffDf.poseB.z);
  ffDfCandidate[11] = bitcast<u32>(cellSize);
  ffDfCandidate[12] = bitcast<u32>(floorY);
  ffDfCandidate[13] = maxCells;
  ffDfCandidate[14] = bitcast<u32>(admitted);
  ffDfCandidate[15] = bitcast<u32>(area);

  var checkSum = 0.0;
  for (var c = 0u; c < cellCount; c++) {
    let cell = ffDfWorking[c];
    let volume = cell.z;
    let thickness = volume / area;
    if (!ffDfOrdinary(thickness) || !(thickness > 0.0) || !(thickness <= FF_DF_LOCAL)) {
      ffDfFail(); return;
    }
    let conserved = area * thickness;
    if (!ffDfFinite(conserved) || abs(conserved - volume) > max(1.0e-18, 8.0 * 1.1920928955078125e-7 * abs(volume))) {
      ffDfFail(); return;
    }
    let base = FF_DF_HDR_WORDS + c * FF_DF_CELL_WORDS;
    ffDfCandidate[base] = bitcast<u32>(bitcast<i32>(cell.x));
    ffDfCandidate[base + 1u] = bitcast<u32>(bitcast<i32>(cell.y));
    ffDfCandidate[base + 2u] = bitcast<u32>(volume);
    ffDfCandidate[base + 3u] = bitcast<u32>(thickness);
    ffDfCandidate[base + 4u] = bitcast<u32>(area);
    ffDfCandidate[base + 5u] = 0u;
    ffDfCandidate[base + 6u] = 0u;
    ffDfCandidate[base + 7u] = 0u;
    checkSum = checkSum + volume;
  }
  if (!ffDfFinite(checkSum) || abs(checkSum - admitted) > max(1.0e-18, 8.0 * 1.1920928955078125e-7 * abs(admitted))) {
    ffDfFail(); return;
  }

  atomicStore(&ffDfStatus[FF_DF_STATUS_CELL_COUNT], cellCount);
  atomicStore(&ffDfStatus[FF_DF_STATUS_REVISION], ffDf.control.z);
  atomicStore(&ffDfStatus[FF_DF_STATUS_SAMPLE_COUNT], accepted);
  atomicStore(&ffDfStatus[FF_DF_STATUS_ADMITTED_BITS], bitcast<u32>(admitted));
  atomicStore(&ffDfStatus[FF_DF_STATUS_IDLE_SKIP], 0u);
  atomicStore(&ffDfStatus[FF_DF_STATUS_BUILD], 1u);
  // Explicitly keep CURRENT cleared until publish promotes the candidate.
  atomicStore(&ffDfStatus[FF_DF_STATUS_CURRENT], 0u);
}

@compute @workgroup_size(64)
fn publishFloorFilmDepositField(@builtin(global_invocation_id) id: vec3u) {
  // Promote candidate → live only after a complete successful build.
  // Idle skip / metadata-only leaves the prior live packet untouched (candidate
  // was cleared). Failure / incomplete build leaves live untouched and CURRENT=0.
  if (arrayLength(&ffDfStatus) < 8u) { return; }
  let failed = atomicLoad(&ffDfStatus[FF_DF_STATUS_FAIL]) != 0u;
  let built = atomicLoad(&ffDfStatus[FF_DF_STATUS_BUILD]) == 1u;
  if (failed || !built) {
    if (id.x == 0u) {
      atomicStore(&ffDfStatus[FF_DF_STATUS_CURRENT], 0u);
    }
    return;
  }
  let idleSkip = atomicLoad(&ffDfStatus[FF_DF_STATUS_IDLE_SKIP]) == 1u;
  if (idleSkip) {
    if (id.x == 0u) {
      atomicStore(&ffDfStatus[FF_DF_STATUS_CURRENT], 1u);
    }
    return;
  }
  let packetWords = FF_DF_HDR_WORDS + FF_DF_MAX_CELLS * FF_DF_CELL_WORDS;
  var i = id.x;
  loop {
    if (i >= packetWords) { break; }
    if (i < arrayLength(&ffDfCandidate) && i < arrayLength(&ffDfLive)) {
      ffDfLive[i] = ffDfCandidate[i];
    }
    i = i + 64u;
  }
  if (id.x == 0u) {
    atomicStore(&ffDfStatus[FF_DF_STATUS_CURRENT], 1u);
  }
}
