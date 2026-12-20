// Lays out brushstrokes over a mech's surfaces, in its own drawing units. paint.ts draws them.
// No page or graphics here, so it can run in a worker.
import { jointed } from './track';
import * as THREE from 'three/webgpu';

/** A surface to paint: its broadest stroke and spacing follow its size. Layers are painted in order, lowest first. Strokes go from `brush` on the open swells down to `fine` at the tight bends. */
export type Canvas = { geometry: THREE.BufferGeometry; /** The joint it moves with. */ joint: number; /** How far out from the hips a point is, 0 to 1. */ reach: (x: number, y: number, z: number) => number; matrix: THREE.Matrix4; layer: number; brush: number; fine: number };
type Stroke = { layer: number; order: number; data: number[]; on?: number };

let state = 1;
const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
/** A chance of its own for the nth of something, which leaves the run of `random` as it was. */
const chance = (n: number, lot: number) => { let h = Math.imul(n + 1, 374761393) ^ Math.imul(lot, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Points spread evenly over a surface, with their normals: [x, y, z, nx, ny, nz] each. */
function scatter(g: THREE.BufferGeometry, m: THREE.Matrix4, per: number) {
  const pos = g.attributes.position, nor = g.attributes.normal, index = g.index, count = (index ?? pos).count, out: number[] = [];
  const p = [0, 1, 2].map(() => new THREE.Vector3()), n = [0, 1, 2].map(() => new THREE.Vector3()), turn = new THREE.Matrix3().getNormalMatrix(m);
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), q = new THREE.Vector3();
  let owed = random();
  for (let i = 0; i < count; i += 3) {
    for (let k = 0; k < 3; k++) p[k].fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(m);
    owed += ab.subVectors(p[1], p[0]).cross(ac.subVectors(p[2], p[0])).length() / 2 / per;
    if (owed < 1) continue;
    for (let k = 0; k < 3; k++) n[k].fromBufferAttribute(nor, index ? index.getX(i + k) : i + k).applyMatrix3(turn);
    for (; owed >= 1; owed--) {
      let u = random(), v = random();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      q.copy(p[0]).multiplyScalar(1 - u - v).addScaledVector(p[1], u).addScaledVector(p[2], v);
      out.push(q.x, q.y, q.z);
      q.copy(n[0]).multiplyScalar(1 - u - v).addScaledVector(n[1], u).addScaledVector(n[2], v).normalize();
      out.push(q.x, q.y, q.z);
    }
  }
  return out;
}

function strokesOn({ geometry, joint, reach: out01, matrix, layer, brush, fine }: Canvas, out: Stroke[], stray: number) {
  const size = new THREE.Box3().setFromBufferAttribute(geometry.attributes.position as THREE.BufferAttribute).getSize(new THREE.Vector3()).toArray().sort((a, b) => a - b);
  const scale = new THREE.Vector3().setFromMatrixScale(matrix).x;
  const broad = clamp((size[0] * 0.3 + size[1] * 0.06) * scale, 3.5, 30), reach = broad * 0.8, c = scatter(geometry, matrix, (broad * 0.3) ** 2), n = c.length / 6;
  // Small parts keep a fine brush, whatever the shells around them get.
  const roomy = clamp((broad - 9) / 14, 0, 1), most = broad * (brush > 1 ? 1 + (brush - 1) * roomy * roomy * (3 - 2 * roomy) : brush), least = Math.min(most, broad * 0.24 * Math.min(fine, brush)), fit = Math.min(1.05, 0.62 + 0.2 * Math.max(0, brush - 1));
  const cells = new Map<number, number[]>(), key = (x: number, y: number, z: number) => (Math.floor(x / reach) + 512) * 1048576 + (Math.floor(y / reach) + 512) * 1024 + Math.floor(z / reach) + 512;
  for (let i = 0; i < n; i++) { const k = key(c[i * 6], c[i * 6 + 1], c[i * 6 + 2]), l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]); }
  const near = (x: number, y: number, z: number, see: (j: number, d2: number) => void) => {
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++) for (const j of cells.get(key(x + a * reach, y + b * reach, z + d * reach)) ?? []) {
      const d2 = (c[j * 6] - x) ** 2 + (c[j * 6 + 1] - y) ** 2 + (c[j * 6 + 2] - z) ** 2;
      if (d2 < reach * reach) see(j, d2);
    }
  };
  /** The way the surface bends least here, and how tightly it bends the other way. */
  const flow = (i: number, N: THREE.Vector3) => {
    const t = new THREE.Vector3(0, -1, 0).addScaledVector(N, N.y);
    if (t.lengthSq() < 0.02) t.set(0, 0, 1).addScaledVector(N, -N.z);
    t.normalize();
    const s = new THREE.Vector3().crossVectors(N, t);
    let aa = 0, ab = 0, bb = 0, m = 0;
    near(c[i * 6], c[i * 6 + 1], c[i * 6 + 2], (j) => {
      const x = c[j * 6 + 3] - N.x, y = c[j * 6 + 4] - N.y, z = c[j * 6 + 5] - N.z;
      if (x * x + y * y + z * z > 1.7) return; // the other face of a thin shell
      const a = x * t.x + y * t.y + z * t.z, b = x * s.x + y * s.y + z * s.z;
      aa += a * a; ab += a * b; bb += b * b; m++;
    });
    m = m || 1; aa /= m; ab /= m; bb = bb / m + 0.01; // where it bends the same all round, along the limb
    const turn = 0.5 * Math.atan2(2 * ab, aa - bb) + Math.PI / 2, strong = (aa + bb) / 2 + Math.hypot((aa - bb) / 2, ab);
    const way = t.multiplyScalar(Math.cos(turn)).addScaledVector(s, Math.sin(turn));
    return { way: way.y > 0 ? way.negate() : way, bend: Math.sqrt(Math.max(0, strong - 0.01)) / (reach * 0.5) };
  };
  // How far each point is from a tight bend (an edge, a seam), so broad strokes can keep clear of them.
  const flows = Array.from({ length: n }, (_, i) => flow(i, new THREE.Vector3().fromArray(c, i * 6 + 3))), far = most * 0.75 + 1, tight = new Map<number, number[]>();
  const cell = (x: number, y: number, z: number, s: number) => (Math.floor(x / s) + 512) * 1048576 + (Math.floor(y / s) + 512) * 1024 + Math.floor(z / s) + 512;
  flows.forEach(({ bend }, i) => { if (fit / bend < broad * 0.62) { const k = cell(c[i * 6], c[i * 6 + 1], c[i * 6 + 2], far), l = tight.get(k); if (l) l.push(i); else tight.set(k, [i]); } });
  const rooms = new Float32Array(n).fill(-1);
  const room = (i: number) => {
    if (rooms[i] >= 0) return rooms[i];
    const x = c[i * 6], y = c[i * 6 + 1], z = c[i * 6 + 2];
    let best = far * far;
    if (most > broad) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++) for (const j of tight.get(cell(x + a * far, y + b * far, z + d * far, far)) ?? []) {
      if (c[j * 6 + 3] * c[i * 6 + 3] + c[j * 6 + 4] * c[i * 6 + 4] + c[j * 6 + 5] * c[i * 6 + 5] > -0.2) best = Math.min(best, (c[j * 6] - x) ** 2 + (c[j * 6 + 1] - y) ** 2 + (c[j * 6 + 2] - z) ** 2);
    }
    return (rooms[i] = Math.sqrt(best));
  };
  const apart = Math.max(reach, most * 0.85);
  const taken = new Map<number, number[]>(), N = new THREE.Vector3(), A = new THREE.Vector3(), P = new THREE.Vector3(), D = new THREE.Vector3(), M = new THREE.Vector3();
  // Scattered points come in mesh order, so they're visited in a shuffled one.
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
  for (const i of order) {
    A.fromArray(c, i * 6); N.fromArray(c, i * 6 + 3);
    const { way, bend } = flows[i], fitted = clamp(fit / (bend + 1e-4), least, most), w = Math.min(fitted, Math.max(Math.min(fitted, broad * 0.6 * Math.max(1, Math.sqrt(fine))), room(i) * 1.5)) * (0.85 + random() * 0.3), gap = w * 0.72;
    let crowded = false;
    for (let a = -1; a < 2 && !crowded; a++) for (let b = -1; b < 2 && !crowded; b++) for (let d = -1; d < 2 && !crowded; d++) {
      const l = taken.get(cell(A.x + a * apart, A.y + b * apart, A.z + d * apart, apart));
      if (l) for (let k = 0; k < l.length; k += 7) if ((l[k] - A.x) ** 2 + (l[k + 1] - A.y) ** 2 + (l[k + 2] - A.z) ** 2 < Math.min(gap, l[k + 6]) ** 2 && l[k + 3] * N.x + l[k + 4] * N.y + l[k + 5] * N.z > 0.4) { crowded = true; break; }
    }
    if (crowded) continue;
    const k = cell(A.x, A.y, A.z, apart), l = taken.get(k), mine = [A.x, A.y, A.z, N.x, N.y, N.z, gap];
    if (l) l.push(...mine); else taken.set(k, mine);
    // A hand isn't a ruler: each stroke is laid a little off the way the surface runs, more often slightly than far. Narrow ones keep to it, as they're what draws the edges and seams.
    if (stray) way.applyAxisAngle(N, (chance(i, 1) + chance(i, 2) - 1) * stray * clamp((w / broad - 0.5) / 0.7, 0, 1));
    // Follow the surface both ways, stopping where it runs out or turns away.
    const half = (w * 2.6 + broad * 1.3) * (0.75 + random() * 0.5) / 2, steps = Math.max(4, Math.ceil(half / (reach * 0.6))), ends: number[][] = [];
    for (const sign of [1, -1]) {
      P.copy(A); D.copy(way).multiplyScalar(sign); M.copy(N);
      for (let step = 0; step < steps; step++) {
        const x = P.x + D.x * half / steps, y = P.y + D.y * half / steps, z = P.z + D.z * half / steps;
        let best = reach * reach * 0.25, at = -1;
        near(x, y, z, (j, d2) => { if (d2 < best && c[j * 6 + 3] * M.x + c[j * 6 + 4] * M.y + c[j * 6 + 5] * M.z > 0.5) { best = d2; at = j; } });
        if (at < 0 || c[at * 6 + 3] * N.x + c[at * 6 + 4] * N.y + c[at * 6 + 5] * N.z < 0.55) break;
        if (w > broad && room(at) < w * 0.4) break;
        M.fromArray(c, at * 6 + 3);
        const off = (x - c[at * 6]) * M.x + (y - c[at * 6 + 1]) * M.y + (z - c[at * 6 + 2]) * M.z;
        P.set(x - M.x * off, y - M.y * off, z - M.z * off);
        D.addScaledVector(M, -D.dot(M)).normalize();
      }
      ends.push(P.distanceToSquared(A) > 1e-3 ? P.toArray() : A.clone().addScaledVector(way, sign * w * 0.6).toArray());
    }
    const mid = [A.x, A.y, A.z].map((v, a) => 2 * v - (ends[0][a] + ends[1][a]) / 2);
    out.push({ layer: layer + (w < broad * 0.5 ? 0.6 : w < broad * 1.2 ? 0.3 : 0), order: random(), data: [...ends[1], w / 2, ...mid, random(), ...ends[0], 0, N.x, N.y, N.z, jointed(joint, out01(A.x, A.y, A.z))] });
  }
}

/** Broad level strokes on the floor, for the shadow. */
function strokesOnFloor(radius: number, count: number, out: Stroke[]) {
  for (let i = 0; i < count; i++) {
    const a = random() * Math.PI * 2, r = Math.sqrt(random()) * radius, x = Math.cos(a) * r, z = Math.sin(a) * r, w = 22 + random() * 20, l = 90 + random() * 90, tip = (random() - 0.5) * 24;
    out.push({ layer: -1, order: random(), data: [x - l, 0, z - tip, w, x, 0, z, random(), x + l, 0, z + tip, 1, 0, 1, 0, 0] });
  }
}

/** Sixteen numbers a stroke: its tail and half its width, its bow and a seed, its head and whether it's on the floor, the way it faces and the joint it moves with, and after the point how far out from the hips it is. */
const packed = (strokes: Stroke[]) => {
  strokes.sort((a, b) => a.layer - b.layer || a.order - b.order);
  const out = new Float32Array(strokes.length * 16);
  strokes.forEach((s, i) => out.set(s.data, i * 16));
  return out;
};
/** The strokes of a mech, and which canvas each is on. `stray`: how many degrees either way a broad stroke can be off the way the surface runs. */
export function layStrokes(canvases: Canvas[], seed = 1, stray = 0) {
  state = seed;
  const strokes: Stroke[] = [];
  canvases.forEach((c, i) => { const from = strokes.length; strokesOn(c, strokes, (stray * Math.PI) / 180); for (let k = from; k < strokes.length; k++) strokes[k].on = i; });
  const out = packed(strokes);
  return { strokes: out, of: Int16Array.from(strokes, (s) => s.on!) };
}
export function layFloor(radius = 3300, count = 4900, seed = 1) {
  state = seed;
  const strokes: Stroke[] = [];
  strokesOnFloor(radius, count, strokes);
  return packed(strokes);
}
