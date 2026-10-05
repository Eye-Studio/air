// Compact GPU materialization of an already-published film routing buffer.
// Host MUST barrier between clear, validate, materialize, and publish.
// Does not mutate publication or routingStatus. Not solver transfer or a puddle.
// Uniform 32B: capacity,words,bulkIds,filmIds,bulkPositions,filmDeposits,0,0.
// Publication words=4+10*capacity via filmRoutingLayout: header[1,total,bulk,film].
// routingStatus acceptance [0,total,film,bulk]. Output counts [bulk,film,total,flag].
// counts[3] is 0 on success, 2 on rejection (invalid sparse field budget.w).
// On any invalid, counts 0/1/2 stay 0 and arrays stay 0.
// Dispatch: clear/materialize ceil(capacity/64); validate/publish 1 serial.
struct Params {
  capacity: u32,
  words: u32,
  bulkIds: u32,
  filmIds: u32,
  bulkPositions: u32,
  filmDeposits: u32,
  reserved0: u32,
  reserved1: u32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> publication: array<u32>;
@group(0) @binding(2) var<storage, read> routingStatus: array<u32>;
@group(0) @binding(3) var<storage, read_write> bulkPositions: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> filmDeposits: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> counts: array<atomic<u32>, 4>;

const F32_MAX: f32 = 3.4028234663852886e38;
const F32_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const LOCAL: f32 = 4096.0;
const MAX_COUNT: u32 = 8192u;

fn finite(v: f32) -> bool { return abs(v) <= F32_MAX; }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(F32_MAX)); }
fn fail() { atomicOr(&counts[3], 2u); }

fn loadVec4(base: u32) -> vec4f {
  return vec4f(
    bitcast<f32>(publication[base]),
    bitcast<f32>(publication[base + 1u]),
    bitcast<f32>(publication[base + 2u]),
    bitcast<f32>(publication[base + 3u]));
}

fn paramsOk() -> bool {
  let cap = params.capacity;
  if (params.reserved0 != 0u || params.reserved1 != 0u || cap < 1u || cap > MAX_COUNT) {
    return false;
  }
  if (params.words != 4u + 10u * cap || params.bulkIds != 4u
      || params.filmIds != 4u + cap || params.bulkPositions != 4u + 2u * cap
      || params.filmDeposits != 4u + 6u * cap) {
    return false;
  }
  if (arrayLength(&publication) != params.words || arrayLength(&routingStatus) < 4u) {
    return false;
  }
  if (arrayLength(&bulkPositions) != cap || arrayLength(&filmDeposits) != cap) {
    return false;
  }
  return true;
}

fn bulkRecordOk(p: vec4f) -> bool {
  return finite4(p) && p.w == 1.0 && all(abs(p.xyz) <= vec3f(LOCAL));
}

fn filmRecordOk(d: vec4f) -> bool {
  return finite4(d) && d.w == 0.0 && d.z >= F32_MIN_NORMAL && abs(d.x) <= LOCAL && abs(d.y) <= LOCAL;
}

@compute @workgroup_size(64)
fn clearFilmMaterialize(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i == 0u) {
    atomicStore(&counts[0], 0u);
    atomicStore(&counts[1], 0u);
    atomicStore(&counts[2], 0u);
    atomicStore(&counts[3], 0u);
    if (!paramsOk()) { fail(); }
  }
  if (i < arrayLength(&bulkPositions)) { bulkPositions[i] = vec4f(0.0); }
  if (i < arrayLength(&filmDeposits)) { filmDeposits[i] = vec4f(0.0); }
}

@compute @workgroup_size(64)
fn validateFilmMaterialize(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u) { return; }
  if (atomicLoad(&counts[3]) != 0u) { return; }
  if (!paramsOk()) { fail(); return; }
  let cap = params.capacity;
  let version = publication[0];
  let total = publication[1];
  let bulk = publication[2];
  let film = publication[3];
  if (version != 1u || total > cap || bulk > cap || film > cap || bulk + film != total) {
    fail(); return;
  }
  if (routingStatus[0] != 0u || routingStatus[1] != total
      || routingStatus[2] != film || routingStatus[3] != bulk) {
    fail(); return;
  }
  var prevBulk = 0u;
  for (var i = 0u; i < bulk; i++) {
    let particle = publication[params.bulkIds + i];
    if (particle >= total || (i > 0u && !(particle > prevBulk))) { fail(); return; }
    prevBulk = particle;
    if (!bulkRecordOk(loadVec4(params.bulkPositions + 4u * i))) { fail(); return; }
  }
  var prevFilm = 0u;
  for (var i = 0u; i < film; i++) {
    let particle = publication[params.filmIds + i];
    if (particle >= total || (i > 0u && !(particle > prevFilm))) { fail(); return; }
    prevFilm = particle;
    if (!filmRecordOk(loadVec4(params.filmDeposits + 4u * i))) { fail(); return; }
  }
  var b = 0u;
  var f = 0u;
  for (var expected = 0u; expected < total; expected++) {
    let takeBulk = b < bulk && publication[params.bulkIds + b] == expected;
    let takeFilm = f < film && publication[params.filmIds + f] == expected;
    if (takeBulk == takeFilm) { fail(); return; }
    if (takeBulk) { b += 1u; } else { f += 1u; }
  }
  if (b != bulk || f != film) { fail(); }
}

@compute @workgroup_size(64)
fn materializeFilmRecords(@builtin(global_invocation_id) id: vec3u) {
  if (atomicLoad(&counts[3]) != 0u) { return; }
  if (!paramsOk()) { fail(); return; }
  let i = id.x;
  let bulk = publication[2];
  let film = publication[3];
  if (i < bulk) { bulkPositions[i] = loadVec4(params.bulkPositions + 4u * i); }
  if (i < film) { filmDeposits[i] = loadVec4(params.filmDeposits + 4u * i); }
}

@compute @workgroup_size(64)
fn publishFilmMaterializeCounts(@builtin(global_invocation_id) id: vec3u) {
  if (id.x != 0u) { return; }
  if (atomicLoad(&counts[3]) != 0u || !paramsOk()) {
    atomicStore(&counts[0], 0u);
    atomicStore(&counts[1], 0u);
    atomicStore(&counts[2], 0u);
    atomicStore(&counts[3], 2u);
    return;
  }
  let total = publication[1];
  let bulk = publication[2];
  let film = publication[3];
  atomicStore(&counts[0], bulk);
  atomicStore(&counts[1], film);
  atomicStore(&counts[2], total);
  atomicStore(&counts[3], 0u);
}
