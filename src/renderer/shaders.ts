// ---------------------------------------------------------------------------
// WGSL shaders. Two programs:
//   1. SCENE — tiled SDF evaluation: each fragment looks up its 16×16 tile's
//              prim list and composites only those (tasks 3.2/3.3). Glyphs are
//              kind-4 prims IN this loop — text is not a separate pass, so
//              z-order, clipping, and blending compose with everything else.
//   2. BLIT  — nearest-sampled upscale for the raster-sim comparison demo.
// ---------------------------------------------------------------------------
//
// Two structural ideas worth internalizing:
//
//   * ANALYTIC AA WITHOUT DERIVATIVES. The old shader used fwidth(d), which
//     requires uniform control flow — impossible once the loop bounds differ
//     per tile. But the camera here is translate + uniform scale only, and a
//     true SDF has |∇d| = 1, so the screen-space rate of change of d is EXACTLY
//     viewWorldSize.x / resolution.x for every pixel. One uniform value, no
//     derivatives, and bonus: bit-for-bit deterministic across GPUs that
//     disagree on quad-derivative behavior.
//
//   * TILES, NOT SCENE LOOPS. tileHeads[tileIndex] = (offset, count) into
//     tileList, whose entries index the prim array in painter order. A pixel
//     over a quiet part of the canvas does almost no work no matter how big
//     the document is — that's the whole O(pixels × nodes) fix.

export const SCENE_WGSL = /* wgsl */ `
struct U {
  resolution    : vec2f,   // render-target size in physical pixels
  viewWorldSize : vec2f,   // world units visible across the canvas
  camCenter     : vec2f,   // world point under the screen center
  tilesX        : u32,
  tilesY        : u32,
  bg            : vec4f,
};
@group(0) @binding(0) var<uniform> u : U;

// MUST stay in lockstep with FLOATS_PER_PRIM / field order in pack.ts.
struct Prim {
  fill        : vec4f,
  stroke      : vec4f,
  center      : vec2f,
  half        : vec2f,
  clipCenter  : vec2f,
  clipHalf    : vec2f,
  uv0         : vec2f,
  uv1         : vec2f,
  radius      : f32,
  strokeWidth : f32,
  kind        : u32,     // 0 rect, 1 circle, 2 path, 3 image, 4 glyph
  flags       : u32,     // 1 evenodd, 2 multiply, 4 clip, 8 mask-tint
  segOffset   : u32,     // into segs, in vec2 units
  segCount    : u32,
  clipRadius  : f32,
  glyphSpr    : f32,     // kind 4: fontSize · distanceRange / atlasFontPx (world)
};
@group(0) @binding(1) var<storage, read> prims : array<Prim>;
@group(0) @binding(2) var<storage, read> tileHeads : array<vec2u>;
@group(0) @binding(3) var<storage, read> tileList : array<u32>;
@group(0) @binding(4) var<storage, read> segs : array<vec2f>;
@group(0) @binding(5) var atlasSampler : sampler;
@group(0) @binding(6) var imageAtlas : texture_2d<f32>;
@group(0) @binding(7) var fontAtlas : texture_2d<f32>;

// Median-of-3 reconstructs the true field from MSDF channels — each channel
// carries distance to a different edge subset, and the median keeps CORNERS
// sharp where a single channel would round them off. The runtime fallback
// atlas replicates one channel into RGB, so the same median degrades to it.
fn median3(v: vec3f) -> f32 {
  return max(min(v.r, v.g), min(max(v.r, v.g), v.b));
}

const TILE_PX : u32 = 16u;

fn sdRoundRect(p: vec2f, b: vec2f, r0: f32) -> f32 {
  let r = min(r0, min(b.x, b.y));
  let q = abs(p) - b + vec2f(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}

fn sdCircle(p: vec2f, r: f32) -> f32 { return length(p) - r; }

// Unsigned distance to one quadratic bézier (iq's closed-form cubic solve),
// with a segment fallback for the degenerate (collinear) case.
fn sdBezier(pos: vec2f, A: vec2f, B: vec2f, C: vec2f) -> f32 {
  let a = B - A;
  let b = A - 2.0 * B + C;
  let c = a * 2.0;
  let d = A - pos;
  let bb = dot(b, b);
  let chord = C - A;
  // Straightness is RELATIVE to the segment scale: float cancellation leaves
  // |b| ~ ulp(coords) on exactly-straight segments, far above any absolute eps.
  if (bb < 1e-7 * max(dot(chord, chord), 1e-12)) {
    let t = clamp(dot(pos - A, chord) / max(1e-9, dot(chord, chord)), 0.0, 1.0);
    return length(A + chord * t - pos);
  }
  let kk = 1.0 / bb;
  let kx = kk * dot(a, b);
  let ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
  let kz = kk * dot(d, a);
  var res = 1e20;
  let p = ky - kx * kx;
  let p3 = p * p * p;
  let q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  var h = q * q + 4.0 * p3;
  if (h >= 0.0) {
    h = sqrt(h);
    let x = (vec2f(h, -h) - vec2f(q)) / 2.0;
    let uv = sign(x) * pow(abs(x), vec2f(1.0 / 3.0));
    let t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    let qv = d + (c + b * t) * t;
    res = dot(qv, qv);
  } else {
    let z = sqrt(-p);
    let v = acos(q / (p * z * 2.0)) / 3.0;
    let m = cos(v);
    let n = sin(v) * 1.732050808;
    let t1 = clamp(2.0 * m * z - kx, 0.0, 1.0);
    let t2 = clamp(-(n + m) * z - kx, 0.0, 1.0);
    let q1 = d + (c + b * t1) * t1;
    let q2 = d + (c + b * t2) * t2;
    res = min(dot(q1, q1), dot(q2, q2));
  }
  return sqrt(res);
}

// Signed crossings of a +x ray with one quadratic: solve y(t) = py on [0,1).
// Numerics matter here: straight segments are detected RELATIVELY (see
// sdBezier) and curved roots use the cancellation-free Citardauq pairing —
// naive (-b ± √disc)/2a flickers pixels near edges and tips.
fn quadWinding(pos: vec2f, A: vec2f, B: vec2f, C: vec2f) -> i32 {
  let ay = A.y - 2.0 * B.y + C.y;
  let by = 2.0 * (B.y - A.y);
  let cy = A.y - pos.y;
  let ax = A.x - 2.0 * B.x + C.x;
  let bx = 2.0 * (B.x - A.x);
  var w = 0;
  let yScale = abs(A.y - pos.y) + abs(B.y - pos.y) + abs(C.y - pos.y);
  if (abs(ay) < 1e-6 * max(yScale, 1e-12)) {
    if (abs(by) > 1e-12) {
      let t = -cy / by;
      if (t >= 0.0 && t < 1.0) {
        let x = (ax * t + bx) * t + A.x;
        if (x > pos.x) { w += select(-1, 1, by > 0.0); }
      }
    }
  } else {
    let disc = by * by - 4.0 * ay * cy;
    if (disc >= 0.0) {
      let s = sqrt(disc);
      let q = -0.5 * (by + select(-s, s, by >= 0.0));
      let t1 = q / ay;
      let t2 = select(cy / q, t1, abs(q) < 1e-12);
      for (var k = 0; k < 2; k++) {
        let t = select(t2, t1, k == 0);
        if (t >= 0.0 && t < 1.0 && (k == 0 || abs(t2 - t1) > 1e-12)) {
          let x = (ax * t + bx) * t + A.x;
          if (x > pos.x) {
            let dydt = 2.0 * ay * t + by;
            w += select(-1, 1, dydt > 0.0);
          }
        }
      }
    }
  }
  return w;
}

@vertex
fn vsMain(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[vi], 0.0, 1.0);
}

@fragment
fn fsMain(@builtin(position) fragCoord: vec4f) -> @location(0) vec4f {
  let ndc = fragCoord.xy / u.resolution;
  var world: vec2f;
  world.x = u.camCenter.x + (ndc.x - 0.5) * u.viewWorldSize.x;
  world.y = u.camCenter.y + (ndc.y - 0.5) * u.viewWorldSize.y;

  // World units spanned by one pixel — the uniform AA width (see header note).
  let aa = max(u.viewWorldSize.x / u.resolution.x, 1e-9);

  let tile = vec2u(fragCoord.xy) / TILE_PX;
  let tileIdx = min(tile.y, u.tilesY - 1u) * u.tilesX + min(tile.x, u.tilesX - 1u);
  let head = tileHeads[tileIdx];

  var col = u.bg.rgb;

  // Painter's algorithm over this tile's prims only.
  for (var k: u32 = 0u; k < head.y; k = k + 1u) {
    let pr = prims[tileList[head.x + k]];
    let p = world - pr.center;

    var d: f32;
    var texRGBA = vec4f(1.0);
    var glyphCov = 1.0;
    if (pr.kind == 0u) {
      d = sdRoundRect(p, pr.half, pr.radius);
    } else if (pr.kind == 1u) {
      d = sdCircle(p, pr.half.x);
    } else if (pr.kind == 2u) {
      // Path: min unsigned distance over segments, signed by winding.
      var ud = 1e20;
      var w = 0;
      for (var s: u32 = 0u; s < pr.segCount; s = s + 1u) {
        let o = pr.segOffset + s * 3u;
        let A = segs[o];
        let B = segs[o + 1u];
        let C = segs[o + 2u];
        ud = min(ud, sdBezier(world, A, B, C));
        w += quadWinding(world, A, B, C);
      }
      var inside: bool;
      if ((pr.flags & 1u) != 0u) { inside = (w & 1) != 0; }
      else                       { inside = w != 0; }
      d = select(ud, -ud, inside);
    } else if (pr.kind == 3u) {
      // Image / raster-mask: a (rounded) rect that samples the atlas.
      d = sdRoundRect(p, pr.half, pr.radius);
      let local = clamp((p + pr.half) / (2.0 * pr.half), vec2f(0.0), vec2f(1.0));
      let uvc = mix(pr.uv0, pr.uv1, local);
      texRGBA = textureSampleLevel(imageAtlas, atlasSampler, uvc, 0.0);
    } else {
      // Glyph: the quad is a plain box; ink shape comes from the MSDF field.
      // textureSampleLevel (explicit LOD) is legal in this non-uniform loop
      // where textureSample (implicit derivatives) would not be.
      d = sdRoundRect(p, pr.half, 0.0);
      let local = clamp((p + pr.half) / (2.0 * pr.half), vec2f(0.0), vec2f(1.0));
      let uvc = mix(pr.uv0, pr.uv1, local);
      let s = textureSampleLevel(fontAtlas, atlasSampler, uvc, 0.0).rgb;
      // Distance range in SCREEN pixels at this zoom; floor keeps tiny text
      // from dissolving into 0-coverage fuzz.
      let spr = max(pr.glyphSpr * (u.resolution.x / u.viewWorldSize.x), 0.85);
      glyphCov = clamp((median3(s) - 0.5) * spr + 0.5, 0.0, 1.0);
    }

    // Optional clip from ancestor frames: shrink coverage by the clip rect.
    var clipCov = 1.0;
    if ((pr.flags & 4u) != 0u) {
      let dc = sdRoundRect(world - pr.clipCenter, pr.clipHalf, pr.clipRadius);
      clipCov = clamp(0.5 - dc / aa, 0.0, 1.0);
    }

    var fillRGB = pr.fill.rgb;
    var fillA = pr.fill.a;
    if (pr.kind == 3u) {
      if ((pr.flags & 8u) != 0u) {
        // Raster-fallback mask: atlas alpha shaped, tinted by fill.
        fillA = fillA * texRGBA.a;
      } else {
        fillRGB = texRGBA.rgb * pr.fill.rgb;
        fillA = fillA * texRGBA.a;
      }
    }

    let covFill = clamp(0.5 - d / aa, 0.0, 1.0) * glyphCov * fillA * clipCov;
    let ds = abs(d) - pr.strokeWidth * 0.5;
    let hasStroke = select(0.0, 1.0, pr.strokeWidth > 0.0);
    let covStroke = clamp(0.5 - ds / aa, 0.0, 1.0) * pr.stroke.a * hasStroke * clipCov;

    if ((pr.flags & 2u) != 0u) {
      // Multiply blend — highlighter ink darkens what's beneath.
      col = col * mix(vec3f(1.0), fillRGB, covFill);
      col = col * mix(vec3f(1.0), pr.stroke.rgb, covStroke);
    } else {
      col = mix(col, fillRGB, covFill);
      col = mix(col, pr.stroke.rgb, covStroke);
    }
  }

  return vec4f(col, 1.0);
}
`;

export const BLIT_WGSL = /* wgsl */ `
struct VSOut {
  @builtin(position) pos : vec4f,
  @location(0)       uv  : vec2f,
};

@vertex
fn vsBlit(@builtin(vertex_index) vi: u32) -> VSOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VSOut;
  let xy = p[vi];
  o.pos = vec4f(xy, 0.0, 1.0);
  o.uv = xy * 0.5 + 0.5;
  o.uv.y = 1.0 - o.uv.y;   // flip to match top-left origin
  return o;
}

@group(0) @binding(0) var samp : sampler;       // NEAREST -> visible blocks
@group(0) @binding(1) var tex  : texture_2d<f32>;

@fragment
fn fsBlit(in: VSOut) -> @location(0) vec4f {
  return textureSample(tex, samp, in.uv);
}
`;
