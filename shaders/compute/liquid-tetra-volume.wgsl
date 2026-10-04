// Positive affine volume fraction of a tetrahedron, independent of its shape.
// Assembled with the directed lvbAdd/lvbMul/nextfloat helpers. No iso publication.
// Repeated positive values use a nonnegative polynomial, not divided differences.
fn ltvQuotient(num: f32, den: f32, up: bool) -> f32 {
  if (num == 0.0) { return 0.0; }
  if (!(den >= LVB_MIN_NORMAL) || den > 8.507059173023462e37) {
    lvbMarkBad(); return 0.0;
  }
  var q = num / den;
  if (!lvbFinite(q) || !lvbIsNormalOrZero(q) || q == 0.0) {
    lvbMarkBad(); return 0.0;
  }
  // WGSL division permits 2.5 ULP error at the exact quotient. Crossing a
  // binade can halve step spacing: five steps may be necessary; use six.
  for (var step = 0u; step < 6u; step++) { q = lvbOutward(q, up); }
  return q;
}

fn ltvSingle(p: f32, a: f32, b: f32, c: f32, up: bool) -> f32 {
  let numerator = lvbMul(lvbMul(p, p, up), p, up);
  let denominator = lvbMul(lvbMul(lvbAdd(p, a, !up), lvbAdd(p, b, !up), !up),
    lvbAdd(p, c, !up), !up);
  return ltvQuotient(numerator, denominator, up);
}

fn ltvDouble(p: f32, q: f32, a: f32, b: f32, up: bool) -> f32 {
  let pq = lvbMul(p, q, up);
  let ab = lvbMul(a, b, up);
  let squares = lvbAdd(lvbAdd(lvbMul(p, p, up), pq, up), lvbMul(q, q, up), up);
  let middle = lvbMul(lvbMul(lvbAdd(a, b, up), pq, up), lvbAdd(p, q, up), up);
  let numerator = lvbAdd(lvbAdd(lvbMul(pq, pq, up), middle, up), lvbMul(ab, squares, up), up);
  let denominator = lvbMul(
    lvbMul(lvbAdd(p, a, !up), lvbAdd(p, b, !up), !up),
    lvbMul(lvbAdd(q, a, !up), lvbAdd(q, b, !up), !up), !up);
  return ltvQuotient(numerator, denominator, up);
}

fn ltvPositiveFraction(raw: vec4f, up: bool) -> f32 {
  var maximum = 0.0;
  for (var i = 0u; i < 4u; i++) {
    if (!lvbIsNormalOrZero(raw[i]) || abs(raw[i]) > 4096.0) { lvbMarkBad(); return 0.0; }
    maximum = max(maximum, abs(raw[i]));
  }
  if (maximum == 0.0) { return 0.0; }
  let exponent = frexp(maximum).exp;
  var positive: array<f32, 4>;
  var negative: array<f32, 4>;
  var count = 0u;
  var other = 0u;
  for (var i = 0u; i < 4u; i++) {
    let value = ldexp(raw[i], -exponent);
    // Bounded ratio keeps all polynomial intermediates normal. More extreme
    // inputs require a different representation; never publish an invented 0.
    if (!lvbIsNormalOrZero(value) || (raw[i] != 0.0 &&
        (value == 0.0 || abs(value) < 0.00000095367431640625))) {
      lvbMarkBad(); return 0.0;
    }
    if (value > 0.0) { positive[count] = value; count++; }
    else { negative[other] = -value; other++; }
  }
  if (count == 0u) { return 0.0; }
  if (count == 4u) { return 1.0; }
  var fraction = 0.0;
  if (count == 1u) {
    fraction = ltvSingle(positive[0], negative[0], negative[1], negative[2], up);
  } else if (count == 2u) {
    fraction = ltvDouble(positive[0], positive[1], negative[0], negative[1], up);
  } else {
    let excluded = ltvSingle(negative[0], positive[0], positive[1], positive[2], !up);
    fraction = lvbAdd(1.0, -excluded, up);
  }
  return clamp(fraction, 0.0, 1.0);
}
