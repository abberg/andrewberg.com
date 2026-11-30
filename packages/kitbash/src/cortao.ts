import * as THREE from 'three/webgpu';
import { float, passTexture, pow, texture, texture3D, screenCoordinate, uniform, wgslFn } from 'three/tsl';

// wgslFn's typings don't take other wgslFn functions as includes, though it does.
type Include = Parameters<typeof wgslFn>[1];

// Ported from the CORTAO reference implementation, whose licence follows; the
// occluder table in public/cortao-occluders.bin is from the same repository.
//
// MIT License
//
// Copyright (c) 2026 Daniel Isheden
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

// Circular Occluder Ray-Traced Ambient Occlusion, after the reference
// implementation by Daniel Isheden (github.com/theagentd/CORTAO, MIT). The
// depth buffer is sampled around each pixel, and each sample stands in for a
// little disc of surface; 16 rays out of the pixel's hemisphere are traced
// against those discs, and the share that get out is how much sky it sees.
//
// Ported to two fragment passes rather than compute:
// - a pyramid of linear depth and view normal, in one atlas texture (full
//   size on the left, each halving stacked down a column on the right); each
//   coarser texel is a randomly picked one of the four below it, as in the
//   original, rather than an average, so it's always a real surface;
// - the main pass, which looks up which rays each disc blocks in the
//   original's precomputed occluder table (or, for comparison, tests them
//   one by one);
// - a small filter over the result, blending each pixel with others nearby
//   on the same surface (by depth and normal), like the original's filter
//   pass, which takes the edge off the noise for the temporal anti-aliasing
//   after it to finish averaging out.

const levels = /* wgsl */ `
fn cortaoLevelSize(size: vec2<f32>, level: i32) -> vec2<f32> {
  return max(floor(size / exp2(f32(level))), vec2<f32>(1.0));
}
fn cortaoLevelOffset(size: vec2<f32>, level: i32) -> vec2<f32> {
  if (level == 0) { return vec2<f32>(0.0); }
  var y = 0.0;
  for (var k = 1; k < level; k++) { y += cortaoLevelSize(size, k).y; }
  return vec2<f32>(size.x, y);
}`;
const levelSize = wgslFn(levels.split('fn cortaoLevelOffset')[0]);
const levelOffset = wgslFn('fn cortaoLevelOffset' + levels.split('fn cortaoLevelOffset')[1], [levelSize] as unknown as Include);

const pyramid = wgslFn(/* wgsl */ `
fn cortaoPyramid(pixel: vec2<f32>, depthTex: texture_depth_2d, normalTex: texture_2d<f32>, size: vec2<f32>, nearFar: vec2<f32>, seed: f32) -> vec4<f32> {
  let p = floor(pixel);
  var level = 0;
  var c = p;
  if (p.x >= size.x) {
    var y = 0.0;
    level = -1;
    for (var k = 1; k < 8; k++) {
      let s = cortaoLevelSize(size, k);
      if (p.y < y + s.y) {
        level = k;
        c = vec2<f32>(p.x - size.x, p.y - y);
        break;
      }
      y += s.y;
    }
    if (level < 0) { return vec4<f32>(0.0); }
    if (c.x >= cortaoLevelSize(size, level).x) { return vec4<f32>(0.0); }
  }
  // Down to the full-size texel this one stands for, picking one of four at
  // each step by a dither that changes from frame to frame.
  for (var k = level; k >= 1; k--) {
    let d = floor(fract(sin(vec2<f32>(f32(k) * 12.9898 + seed, f32(k) * 78.233 + seed * 1.7)) * 43758.5453) * 2.0);
    c = c * 2.0 + vec2<f32>(f32((u32(c.y) + u32(d.x)) & 1u), f32((u32(c.x) + u32(d.y)) & 1u));
  }
  c = min(c, size - 1.0);
  let depth = textureLoad(depthTex, vec2<i32>(c), 0);
  if (depth >= 1.0) { return vec4<f32>(0.0); }
  let viewZ = (nearFar.x * nearFar.y) / ((nearFar.y - nearFar.x) * depth - nearFar.y);
  let n = normalize(textureLoad(normalTex, vec2<i32>(c), 0).xyz * 2.0 - 1.0);
  return vec4<f32>(-viewZ, n);
}`, [levelSize] as unknown as Include);

const load = wgslFn(/* wgsl */ `
fn cortaoLoad(atlas: texture_2d<f32>, size: vec2<f32>, uv: vec2<f32>, mip: f32) -> vec4<f32> {
  if (any(uv < vec2<f32>(0.0)) || any(uv >= vec2<f32>(1.0))) { return vec4<f32>(0.0); }
  let level = i32(clamp(floor(mip + 0.5), 0.0, 7.0));
  let s = cortaoLevelSize(size, level);
  let c = min(floor(uv * s), s - 1.0) + cortaoLevelOffset(size, level);
  return textureLoad(atlas, vec2<i32>(c), 0);
}`, [levelSize, levelOffset] as unknown as Include);

const hash = wgslFn(/* wgsl */ `
fn cortaoHash(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}`);

const main = wgslFn(/* wgsl */ `
fn cortaoMain(pixel: vec2<f32>, atlas: texture_2d<f32>, size: vec2<f32>, unproject: vec4<f32>, projection: vec4<f32>, shape: vec4<f32>, response: vec4<f32>, occluders: texture_3d<u32>, options: vec2<f32>) -> f32 {
  let radius = shape.x;
  let apparentCoefficient = shape.y;
  let mipBias = shape.z;
  let normalBias = shape.w;
  let inverseMaxSlope = response.x;
  let backfaceThreshold = response.y;
  let backfaceBoost = response.z;
  let seed = u32(response.w);

  let texCoords = (floor(pixel) + 0.5) / size;
  let center = cortaoLoad(atlas, size, texCoords, 0.0);
  let linearDepth = center.x;
  if (linearDepth == 0.0) { return 1.0; }
  let normal = normalize(center.yzw);
  var viewPosition = vec3<f32>(texCoords * unproject.xy + unproject.zw, -1.0) * linearDepth;

  let p = vec2<u32>(floor(pixel));
  let r0 = cortaoHash(p.x + cortaoHash(p.y + cortaoHash(seed)));
  let r1 = cortaoHash(r0);
  let r2 = cortaoHash(r1);
  let toUnit = 1.0 / 4294967296.0;
  let sampleAngle = f32(r0) * toUnit * 6.283185307;
  let offsetDither = f32(r1) * toUnit;
  let tangentAngle = f32(r2) * toUnit * 6.283185307;

  // The sampling disc: the sphere of the radius round the pixel, as it looks
  // from the camera, held to a share of the screen.
  let clampedRadius = min(radius, linearDepth * apparentCoefficient);
  let apparentRadius = clampedRadius * inverseSqrt(linearDepth * linearDepth - clampedRadius * clampedRadius);
  let circleRadius = apparentRadius * linearDepth;
  let viewDirection = -normalize(viewPosition);
  let baseMipBias = log2(apparentRadius * inverseSqrt(viewDirection.z)) + mipBias;
  viewPosition += normal * (normalBias * linearDepth);
  let scaledRotation = vec2<f32>(sin(sampleAngle), cos(sampleAngle)) * circleRadius;

  // The disc's own axes, the spiral sometimes running the other way round.
  let va = 1.0 / (1.0 + viewDirection.z);
  let vb = viewDirection.x * viewDirection.y * va;
  var right = vec3<f32>(viewDirection.x * viewDirection.x * va - 1.0, vb, viewDirection.x);
  let up = vec3<f32>(vb, viewDirection.y * viewDirection.y * va - 1.0, viewDirection.y);
  if ((r0 & 1u) == 0u) { right = -right; }

  // The rays' frame round the normal, turned at random.
  let na = 1.0 / max(1.0 + normal.z, 1e-4);
  let nb = normal.x * normal.y * na;
  let t0 = vec3<f32>(normal.x * normal.x * na - 1.0, nb, normal.x);
  let b0 = vec3<f32>(nb, normal.y * normal.y * na - 1.0, normal.y);
  let ts = sin(tangentAngle);
  let tc = cos(tangentAngle);
  let tangent = tc * t0 + ts * b0;
  let bitangent = tc * b0 - ts * t0;

  var rayBits = 0u;
  let sampleCount = u32(options.y);
  let useTable = options.x > 0.5;
  // The ray directions, for tracing without the table.
  var rays: array<vec3<f32>, 16>;
  if (!useTable) {
    for (var j = 0u; j < 16u; j++) {
      let ra = f32(j) * 2.39996323;
      let rr = sqrt((f32(j) + 0.5) / 16.0);
      rays[j] = vec3<f32>(cos(ra) * rr, sin(ra) * rr, sqrt(1.0 - rr * rr));
    }
  }
  for (var i = 0u; i < sampleCount; i++) {
    let a = f32(i) * 2.39996323;
    let spiral = vec2<f32>(cos(a), sin(a));
    let innerRadius = pow(f32(i) / f32(sampleCount), 1.75);
    let outerRadius = pow(f32(i + 1u) / f32(sampleCount), 1.75);
    let sampleWeight = sqrt(outerRadius * outerRadius - innerRadius * innerRadius);
    let o = mix(spiral * innerRadius, spiral * outerRadius, offsetDither);
    let disc = vec2<f32>(scaledRotation.x * o.x + scaledRotation.y * o.y, -scaledRotation.y * o.x + scaledRotation.x * o.y);
    let at = right * disc.x + up * disc.y + viewPosition;
    let sampleCoords = vec2<f32>(projection.x * at.x + projection.z * at.z, projection.y * at.y + projection.w * at.z) / -at.z;
    let data = cortaoLoad(atlas, size, sampleCoords, baseMipBias + log2(outerRadius));
    let dPos = vec3<f32>(sampleCoords * unproject.xy + unproject.zw, -1.0) * data.x - viewPosition;
    let lengthSquared = dot(dPos, dPos);
    if (lengthSquared < clampedRadius * clampedRadius && dot(dPos, normal) > 0.0) {
      let inverseLength = inverseSqrt(lengthSquared);
      var direction = dPos * inverseLength;
      let sampleNormal = normalize(data.yzw);
      let slope = inverseSqrt(max(dot(sampleNormal, viewDirection), inverseMaxSlope));
      var occluderRadius = (clampedRadius * sampleWeight) * (slope * inverseLength);
      if (dot(sampleNormal, direction) < backfaceThreshold) {
        // Set the disc back into the surface it stands for, so a flat
        // surface doesn't shade itself.
        let offset = -occluderRadius / max(1.0 - occluderRadius * occluderRadius * 0.5, 1e-6);
        direction = normalize(sampleNormal * offset + direction);
      } else {
        occluderRadius *= mix(1.0, slope, backfaceBoost);
      }
      let hemisphere = vec3<f32>(dot(direction, tangent), dot(direction, bitangent), dot(direction, normal));
      if (useTable) {
        // The original's table: which rays a disc in this direction, this
        // big, blocks, looked up by the direction as a sphere map and the size.
        let m = inverseSqrt(hemisphere.z * 8.0 + 8.0);
        let coords = vec3<f32>(hemisphere.xy * m + 0.5, occluderRadius * 0.70710678);
        let dims = vec3<f32>(textureDimensions(occluders));
        let texel = vec3<i32>(clamp(floor(coords * dims), vec3<f32>(0.0), dims - 1.0));
        rayBits |= select(0u, textureLoad(occluders, texel, 0).x, hemisphere.z > -0.99);
      } else {
        let cosAngle = max(0.0, 1.0 - occluderRadius * occluderRadius * 0.5);
        for (var j = 0u; j < 16u; j++) {
          if (dot(rays[j], hemisphere) > cosAngle) { rayBits |= 1u << j; }
        }
      }
    }
  }
  return 1.0 - f32(countOneBits(rayBits)) / 16.0;
}`, [load, hash] as unknown as Include);

const filter = wgslFn(/* wgsl */ `
fn cortaoFilter(pixel: vec2<f32>, raw: texture_2d<f32>, atlas: texture_2d<f32>, size: vec2<f32>, sensitivity: vec2<f32>) -> f32 {
  let p = vec2<i32>(floor(pixel));
  let top = vec2<i32>(size) - 1;
  let center = textureLoad(atlas, p, 0);
  if (center.x == 0.0) { return 1.0; }
  // The surface's slope in depth, from whichever neighbour each way is
  // nearer, so an edge beside the pixel doesn't count.
  let left = textureLoad(atlas, clamp(p - vec2<i32>(1, 0), vec2<i32>(0), top), 0).x - center.x;
  let right = textureLoad(atlas, clamp(p + vec2<i32>(1, 0), vec2<i32>(0), top), 0).x - center.x;
  let above = textureLoad(atlas, clamp(p - vec2<i32>(0, 1), vec2<i32>(0), top), 0).x - center.x;
  let below = textureLoad(atlas, clamp(p + vec2<i32>(0, 1), vec2<i32>(0), top), 0).x - center.x;
  let slope = vec2<f32>(select(-left, right, abs(right) < abs(left)), select(-above, below, abs(below) < abs(above))) / center.x;
  var sum = 0.0;
  var weights = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let offset = vec2<i32>(x, y) * 2;
      let q = clamp(p + offset, vec2<i32>(0), top);
      let data = textureLoad(atlas, q, 0);
      let depthError = abs(data.x / center.x - 1.0 - dot(vec2<f32>(offset), slope)) * sensitivity.x;
      let normalError = (1.0 - dot(data.yzw, center.yzw)) * sensitivity.y;
      let weight = select(exp2(-(depthError + normalError)), 0.0, data.x == 0.0);
      sum += textureLoad(raw, q, 0).x * weight;
      weights += weight;
    }
  }
  return sum / max(weights, 1e-4);
}`);

// Blends the filtered result into what it was the frames before, at the
// same point on the surface: each pixel's position is carried back to where
// it was on screen the frame before by the camera's movement since, and
// what was there is kept if it was the same surface (near the same depth).
// The temporal anti-aliasing averages the noise too, but only so much while
// the camera keeps moving; this goes on averaging it however it moves.
// Out comes the occlusion, and the depth it was at, for next time.
const accumulate = wgslFn(/* wgsl */ `
fn cortaoAccumulate(pixel: vec2<f32>, current: texture_2d<f32>, atlas: texture_2d<f32>, history: texture_2d<f32>, size: vec2<f32>, unproject: vec4<f32>, reproject: mat4x4<f32>, blend: f32) -> vec4<f32> {
  let p = vec2<i32>(floor(pixel));
  let now = textureLoad(current, p, 0).x;
  let depth = textureLoad(atlas, p, 0).x;
  if (depth == 0.0) { return vec4<f32>(1.0, 0.0, 0.0, 1.0); }
  let uv = (floor(pixel) + 0.5) / size;
  let view = vec3<f32>(uv * unproject.xy + unproject.zw, -1.0) * depth;
  let clip = reproject * vec4<f32>(view, 1.0);
  if (clip.w <= 0.0) { return vec4<f32>(now, depth, 0.0, 1.0); }
  let ndc = clip.xy / clip.w;
  let before = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(before < vec2<f32>(0.0)) || any(before >= vec2<f32>(1.0))) { return vec4<f32>(now, depth, 0.0, 1.0); }
  let old = textureLoad(history, vec2<i32>(before * size), 0);
  // The depth it should have been at then is how far in front of the
  // camera it was then: clip.w.
  let same = old.y > 0.0 && abs(old.y - clip.w) < 0.03 * clip.w;
  return vec4<f32>(select(now, mix(old.x, now, blend), same), depth, 0.0, 1.0);
}`);

// Loads the original's occluder table, a raw dump of a 24x24x16 texture of
// 16-bit masks, one bit for each of the 16 rays.
export async function loadOccluders(url: string) {
  // three only takes 32-bit integer textures, so the masks are widened.
  const data = Uint32Array.from(new Uint16Array(await (await fetch(url)).arrayBuffer()));
  const occluders = new THREE.Data3DTexture(data, 24, 24, 16);
  occluders.format = THREE.RedIntegerFormat;
  occluders.type = THREE.UnsignedIntType;
  occluders.needsUpdate = true;
  return occluders;
}

const quad = new THREE.QuadMesh(undefined as never);
const drawing = new THREE.Vector2();
let state: ReturnType<typeof THREE.RendererUtils.resetRendererState>;

export class CORTAONode extends THREE.Node {
  // How far the occlusion reaches, in world units, the most of the screen
  // height it may sample across, and how hard it shades: the result is
  // raised to this power.
  radius = uniform(0.5);
  screenShare = 0.2;
  strength = uniform(1);
  // Whether to use the original's lookup table for which rays each disc
  // blocks, or work it out ray by ray, and how many samples to take.
  table = true;
  samples = 12;
  // For timing: how many times over to run the main pass each frame.
  repeat = 1;
  private options = uniform(new THREE.Vector2(1, 12));
  private camera: THREE.PerspectiveCamera;
  private atlas = new THREE.RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private raw = new THREE.RenderTarget(1, 1, { depthBuffer: false, format: THREE.RedFormat, type: THREE.HalfFloatType });
  private filtered = new THREE.RenderTarget(1, 1, { depthBuffer: false, format: THREE.RedFormat, type: THREE.HalfFloatType });
  // The result, and the last one, as occlusion and depth.
  private target = new THREE.RenderTarget(1, 1, { depthBuffer: false, format: THREE.RGFormat, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private history = new THREE.RenderTarget(1, 1, { depthBuffer: false, format: THREE.RGFormat, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private accumulateMaterial = new THREE.NodeMaterial();
  // From this frame's view to the last frame's clip space, and how much of
  // each new frame goes in: the less, the smoother, but the slower to
  // catch up as things move.
  private reproject = uniform(new THREE.Matrix4());
  private lastViewProjection = new THREE.Matrix4();
  blend = uniform(0.12);
  private filterMaterial = new THREE.NodeMaterial();
  private pyramidMaterial = new THREE.NodeMaterial();
  private mainMaterial = new THREE.NodeMaterial();
  private size = uniform(new THREE.Vector2());
  private nearFar = uniform(new THREE.Vector2());
  private seed = uniform(0);
  private unproject = uniform(new THREE.Vector4());
  private projection = uniform(new THREE.Vector4());
  private shape = uniform(new THREE.Vector4());
  private response = uniform(new THREE.Vector4());
  private textureNode: ReturnType<typeof passTexture>;

  // occluders is the original's 24x24x16 table for 16 rays (R16_UINT).
  constructor(private depthNode: THREE.Node, private normalNode: THREE.Node, camera: THREE.PerspectiveCamera, private occluders: THREE.Data3DTexture) {
    super('float');
    this.camera = camera;
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this.textureNode = passTexture(this as never, this.target.texture);
  }

  getTextureNode() { return this.textureNode; }

  updateBefore(frame: THREE.NodeFrame) {
    const renderer = frame.renderer as THREE.WebGPURenderer;
    state = THREE.RendererUtils.resetRendererState(renderer, state);
    const { width, height } = renderer.getDrawingBufferSize(drawing);
    this.atlas.setSize(width + Math.ceil(width / 2), height);
    this.raw.setSize(width, height);
    this.filtered.setSize(width, height);
    this.target.setSize(width, height);
    this.history.setSize(width, height);
    this.size.value.set(width, height);
    this.options.value.set(this.table ? 1 : 0, this.samples);

    // The camera's projection, as the original's parameters, flipped for
    // textures that run top to bottom.
    const camera = this.camera, p = camera.projectionMatrix.elements, inv = camera.projectionMatrixInverse.elements;
    this.nearFar.value.set(camera.near, camera.far);
    this.unproject.value.set(2 * inv[0], -2 * inv[5], -inv[0] + inv[12], inv[5] + inv[13]);
    this.projection.value.set(0.5 * p[0], -0.5 * p[5], -0.5 + 0.5 * p[8], -0.5 - 0.5 * p[9]);
    const apparent = inv[5] * this.screenShare * 2;
    this.shape.value.set(this.radius.value, apparent / Math.sqrt(apparent * apparent + 1), Math.log2(p[5] * height * 0.5) - 4, inv[0] / width * Math.SQRT2);
    this.response.value.set(1 / 4, 0.5, 0, frame.frameId % 65536);
    this.seed.value = (frame.frameId * 7.31) % 97;

    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.atlas);
    quad.material = this.pyramidMaterial;
    quad.render(renderer);
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(this.raw);
    quad.material = this.mainMaterial;
    for (let i = 0; i < this.repeat; i++) quad.render(renderer);
    renderer.setRenderTarget(this.filtered);
    quad.material = this.filterMaterial;
    quad.render(renderer);
    camera.updateMatrixWorld();
    this.reproject.value.multiplyMatrices(this.lastViewProjection, camera.matrixWorld);
    renderer.setRenderTarget(this.target);
    quad.material = this.accumulateMaterial;
    quad.render(renderer);
    renderer.copyTextureToTexture(this.target.texture, this.history.texture);
    this.lastViewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorld.clone().invert());
    THREE.RendererUtils.restoreRendererState(renderer, state);
    return undefined;
  }

  // The passes' own materials are built once. They read their inputs as plain
  // textures: a pass texture of this node would set it up again each time one
  // is built, which rebuilt every pass every frame.
  private built = false;

  setup() {
    if (this.built) return this.textureNode;
    this.built = true;
    this.pyramidMaterial.fragmentNode = pyramid({
      pixel: screenCoordinate.xy, depthTex: this.depthNode, normalTex: this.normalNode,
      size: this.size, nearFar: this.nearFar, seed: this.seed,
    });
    this.pyramidMaterial.needsUpdate = true;
    const traced = main({
      pixel: screenCoordinate.xy, atlas: texture(this.atlas.texture), size: this.size,
      unproject: this.unproject, projection: this.projection, shape: this.shape, response: this.response,
      occluders: texture3D(this.occluders), options: this.options,
    });
    this.mainMaterial.fragmentNode = pow(traced as ReturnType<typeof float>, this.strength);
    this.mainMaterial.needsUpdate = true;
    this.filterMaterial.fragmentNode = filter({
      pixel: screenCoordinate.xy, raw: texture(this.raw.texture), atlas: texture(this.atlas.texture),
      size: this.size, sensitivity: uniform(new THREE.Vector2(64, 16)),
    });
    this.filterMaterial.needsUpdate = true;
    this.accumulateMaterial.fragmentNode = accumulate({
      pixel: screenCoordinate.xy, current: texture(this.filtered.texture), atlas: texture(this.atlas.texture),
      history: texture(this.history.texture), size: this.size, unproject: this.unproject, reproject: this.reproject, blend: this.blend,
    });
    this.accumulateMaterial.needsUpdate = true;
    return this.textureNode;
  }

  dispose() {
    super.dispose();
    this.atlas.dispose();
    this.raw.dispose();
    this.target.dispose();
    this.filtered.dispose();
    this.history.dispose();
    this.accumulateMaterial.dispose();
    this.filterMaterial.dispose();
    this.pyramidMaterial.dispose();
    this.mainMaterial.dispose();
  }
}
