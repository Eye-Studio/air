
struct PostUniforms {
  size: vec2f,
  mode: f32,
  sharpness: f32,
  fgMode: f32,
  skipScene: f32,
  motion: vec2f,
  frameAlpha: f32,
  resetAccum: f32,
  dofMode: f32,
  radialMotion: f32,
  motionBlurStrength: f32,
  pathDenoise: f32,
  fov: f32,
  rayYSign: f32,
  camPos: vec3f,
  previousFov: f32,
  camForward: vec3f,
  coveragePhase: f32, // 0 ordinary; 1 sample optics; 2 resolved presentation
  camRight: vec3f,
  _pad3: f32,
  camUp: vec3f,
  _pad4: f32,
  prevCamPos: vec3f,
  _pad5: f32,
  prevForward: vec3f,
  _pad6: f32,
  prevRight: vec3f,
  _pad7: f32,
  prevUp: vec3f,
  _pad8: f32,
  viewRect: vec4f,
};

const TILE_SIZE: i32 = 16;
const TILE_NEIGHBOR: i32 = 4;
const AXIS_ALIGN_MAX: f32 = 0.55;

@group(0) @binding(0) var tileInPrimary: texture_2d<f32>;
@group(0) @binding(1) var tileOutPrimary: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> post: PostUniforms;
@group(0) @binding(3) var tileInSecondary: texture_2d<f32>;
@group(0) @binding(4) var tileOutSecondary: texture_storage_2d<rgba16float, write>;

fn decodeDepth(logDepth: f32) -> f32 {
  return max(exp2(logDepth) - 1.0, 0.0);
}

fn tileDims(size: vec2f) -> vec2i {
  return vec2i(
    max((i32(size.x) + TILE_SIZE - 1) / TILE_SIZE, 1),
    max((i32(size.y) + TILE_SIZE - 1) / TILE_SIZE, 1),
  );
}

fn viewMinI() -> vec2i {
  return vec2i(i32(post.viewRect.x), i32(post.viewRect.y));
}

fn viewMaxExI() -> vec2i {
  return vec2i(i32(post.viewRect.z), i32(post.viewRect.w));
}

fn inView(p: vec2i) -> bool {
  let mn = viewMinI();
  let mx = viewMaxExI();
  return p.x >= mn.x && p.y >= mn.y && p.x < mx.x && p.y < mx.y;
}

fn viewTileBounds() -> vec4i {
  let mn = viewMinI();
  let mx = viewMaxExI();
  let tMin = mn / TILE_SIZE;
  let tMax = (mx - vec2i(1)) / TILE_SIZE;
  return vec4i(tMin.x, tMin.y, tMax.x, tMax.y);
}

fn tileIntersectsView(t: vec2i) -> bool {
  let mn = viewMinI();
  let mx = viewMaxExI();
  let origin = t * TILE_SIZE;
  return origin.x < mx.x && origin.y < mx.y
    && (origin.x + TILE_SIZE) > mn.x && (origin.y + TILE_SIZE) > mn.y;
}

fn preferVelocity(bestVel: vec2f, bestLen: f32, bestDepth: f32, candVel: vec2f, candDepth: f32) -> vec3f {
  let candLen = length(candVel);
  let closer = candDepth > 0.0 && (bestDepth <= 0.0 || candDepth < bestDepth * 0.98);
  if (candLen > bestLen || (closer && candLen > bestLen * 0.55)) {
    return vec3f(candVel, candDepth);
  }
  return vec3f(bestVel, bestDepth);
}

fn isNonCollinear(a: vec2f, b: vec2f) -> f32 {
  let la = length(a);
  let lb = length(b);
  if (la < 0.35 || lb < 0.35) {
    return 0.0;
  }
  return select(0.0, 1.0, abs(dot(a, b)) / (la * lb) < AXIS_ALIGN_MAX);
}

// Dominant max-|vel| + best non-collinear second velocity inside one TILE_SIZE block.
// Straddling tiles only pool pixels inside viewRect — never sibling eyes.
@compute @workgroup_size(8, 8)
fn tileMaxMain(@builtin(global_invocation_id) id: vec3u) {
  let tiles = tileDims(post.size);
  let t = vec2i(id.xy);
  if (t.x >= tiles.x || t.y >= tiles.y) {
    return;
  }
  if (!tileIntersectsView(t)) {
    textureStore(tileOutPrimary, t, vec4f(0.0));
    textureStore(tileOutSecondary, t, vec4f(0.0));
    return;
  }
  let origin = t * TILE_SIZE;
  var bestVel = vec2f(0.0);
  var bestLen = 0.0;
  var bestDepth = 0.0;
  for (var oy = 0; oy < TILE_SIZE; oy = oy + 1) {
    for (var ox = 0; ox < TILE_SIZE; ox = ox + 1) {
      let p = origin + vec2i(ox, oy);
      if (!inView(p)) {
        continue;
      }
      let focusSample = textureLoad(tileInPrimary, p, 0);
      let cand = preferVelocity(bestVel, bestLen, bestDepth, focusSample.ba, decodeDepth(focusSample.g));
      bestVel = cand.xy;
      bestLen = length(bestVel);
      bestDepth = cand.z;
    }
  }
  var secondVel = vec2f(0.0);
  var secondLen = 0.0;
  var secondDepth = 0.0;
  if (bestLen >= 0.35) {
    for (var oy2 = 0; oy2 < TILE_SIZE; oy2 = oy2 + 1) {
      for (var ox2 = 0; ox2 < TILE_SIZE; ox2 = ox2 + 1) {
        let p2 = origin + vec2i(ox2, oy2);
        if (!inView(p2)) {
          continue;
        }
        let focus2 = textureLoad(tileInPrimary, p2, 0);
        let candVel = focus2.ba;
        if (isNonCollinear(bestVel, candVel) < 0.5) {
          continue;
        }
        let cand = preferVelocity(secondVel, secondLen, secondDepth, candVel, decodeDepth(focus2.g));
        secondVel = cand.xy;
        secondLen = length(secondVel);
        secondDepth = cand.z;
      }
    }
  }
  // Tile storage is half-float: metric orbital depths exceed its finite range.
  textureStore(tileOutPrimary, t, vec4f(bestVel, log2(bestDepth + 1.0), bestLen));
  textureStore(tileOutSecondary, t, vec4f(secondVel, log2(secondDepth + 1.0), secondLen));
}

// Neighbor-max dilates both dominant and non-collinear second (~64px coverage).
// Neighbor tiles outside this view's tile bounds are skipped (no sibling pool).
@compute @workgroup_size(8, 8)
fn tileNeighborMaxMain(@builtin(global_invocation_id) id: vec3u) {
  let tiles = tileDims(post.size);
  let t = vec2i(id.xy);
  if (t.x >= tiles.x || t.y >= tiles.y) {
    return;
  }
  let tb = viewTileBounds();
  let tMin = vec2i(tb.x, tb.y);
  let tMax = vec2i(tb.z, tb.w);
  if (t.x < tMin.x || t.y < tMin.y || t.x > tMax.x || t.y > tMax.y) {
    textureStore(tileOutPrimary, t, vec4f(0.0));
    textureStore(tileOutSecondary, t, vec4f(0.0));
    return;
  }
  var bestVel = vec2f(0.0);
  var bestLen = 0.0;
  var bestDepth = 0.0;
  for (var oy = -TILE_NEIGHBOR; oy <= TILE_NEIGHBOR; oy = oy + 1) {
    for (var ox = -TILE_NEIGHBOR; ox <= TILE_NEIGHBOR; ox = ox + 1) {
      let n = t + vec2i(ox, oy);
      if (n.x < tMin.x || n.y < tMin.y || n.x > tMax.x || n.y > tMax.y) {
        continue;
      }
      let primary = textureLoad(tileInPrimary, n, 0);
      let secondary = textureLoad(tileInSecondary, n, 0);
      let cand0 = preferVelocity(bestVel, bestLen, bestDepth, primary.xy, decodeDepth(primary.z));
      bestVel = cand0.xy;
      bestLen = length(bestVel);
      bestDepth = cand0.z;
      let cand1 = preferVelocity(bestVel, bestLen, bestDepth, secondary.xy, decodeDepth(secondary.z));
      bestVel = cand1.xy;
      bestLen = length(bestVel);
      bestDepth = cand1.z;
    }
  }
  var secondVel = vec2f(0.0);
  var secondLen = 0.0;
  var secondDepth = 0.0;
  if (bestLen >= 0.35) {
    for (var oy2 = -TILE_NEIGHBOR; oy2 <= TILE_NEIGHBOR; oy2 = oy2 + 1) {
      for (var ox2 = -TILE_NEIGHBOR; ox2 <= TILE_NEIGHBOR; ox2 = ox2 + 1) {
        let n2 = t + vec2i(ox2, oy2);
        if (n2.x < tMin.x || n2.y < tMin.y || n2.x > tMax.x || n2.y > tMax.y) {
          continue;
        }
        let primary2 = textureLoad(tileInPrimary, n2, 0);
        let secondary2 = textureLoad(tileInSecondary, n2, 0);
        if (isNonCollinear(bestVel, primary2.xy) > 0.5) {
          let cand = preferVelocity(secondVel, secondLen, secondDepth, primary2.xy, decodeDepth(primary2.z));
          secondVel = cand.xy;
          secondLen = length(secondVel);
          secondDepth = cand.z;
        }
        if (isNonCollinear(bestVel, secondary2.xy) > 0.5) {
          let candS = preferVelocity(secondVel, secondLen, secondDepth, secondary2.xy, decodeDepth(secondary2.z));
          secondVel = candS.xy;
          secondLen = length(secondVel);
          secondDepth = candS.z;
        }
      }
    }
  }
  textureStore(tileOutPrimary, t, vec4f(bestVel, log2(bestDepth + 1.0), bestLen));
  textureStore(tileOutSecondary, t, vec4f(secondVel, log2(secondDepth + 1.0), secondLen));
}
