import * as THREE from 'three/webgpu';

// How a piece is held and where it goes, worked out from its own shape rather than its middle.
//
// A piece goes in the box upright and facing out, so its own axes line up with the box's. The hand
// comes straight in from the front (along the piece's -Z) and takes it by its front with the
// fingertips. That way only the fingers ever go into the box: the palm, which is wider than some of the
// compartments, stays outside. Let go, the piece floats on back until it rests against the backdrop.

// The Franka hand at the arms' scale, in metres (measured from hand.glb).
const HAND = 1.8;
const TIP = 0.0089 * HAND; // the fingertips reach this far past the tool point
const PALM = 0.0374 * HAND; // and the palm starts this far behind it
const FINGER_X = 0.0105 * HAND; // half a finger's width
const FINGER_Y = 0.0264 * HAND; // how far a finger reaches out from its inner face
export const OPEN = 0.04 * HAND; // each finger's inner face from the middle, wide open
const WIDEST = 2 * OPEN - 0.012; // room to spare either side on the way in
export const SLACK = 0.012; // how far each finger opens to let go

// The box's insides, in its own frame: the two compartments between the boards, and the depth.
export type Inside = { x0: number; x1: number; y0: number; y1: number };
export type Room = { compartments: Inside[]; back: number; front: number };

export type Grasp = {
  at: THREE.Vector3; // the tool point, in the piece's frame (metres)
  angle: number; // which way the fingers close, about the piece's Z
  width: number; // between the fingers, closed on it
};
export type Shape = {
  p: Float32Array; // points all over the surface, in the piece's frame (metres)
  min: THREE.Vector3; max: THREE.Vector3;
  grasps: Grasp[];
};

// Points spread evenly over a model's surface, at the size it's shown, and its corners, which stick out furthest.
export function surface(root: THREE.Object3D, count = 3000): { p: Float32Array; tris: number[] } {
  const inv = new THREE.Matrix4().compose(root.position, root.quaternion, new THREE.Vector3(1, 1, 1)).invert();
  root.updateMatrixWorld(true);
  // (A piece's parent, if it has one, only moves and turns it.)
  if (root.parent) inv.multiply(root.parent.matrixWorld.clone().invert());
  const tris: number[] = [], area: number[] = [], m = new THREE.Matrix4(), v = [0, 1, 2].map(() => new THREE.Vector3()), e = new THREE.Vector3(), f = new THREE.Vector3();
  let sum = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.index, n = index ? index.count : pos.count;
    for (let i = 0; i + 2 < n; i += 3) {
      v.forEach((p, k) => { p.fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(m); tris.push(p.x, p.y, p.z); });
      sum += e.subVectors(v[1], v[0]).cross(f.subVectors(v[2], v[0])).length();
      area.push(sum);
    }
  });
  const corners = Math.min(5000, tris.length / 3), skip = tris.length / 3 / corners;
  const out = new Float32Array((count + corners) * 3);
  for (let i = 0; i < corners; i++) { const o = Math.floor(i * skip) * 3; for (let k = 0; k < 3; k++) out[(count + i) * 3 + k] = tris[o + k]; }
  let s = 1;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0, j = 0; i < count; i++) {
    const at = ((i + rand()) / count) * sum;
    while (j < area.length - 1 && area[j] < at) j++;
    let a = rand(), b = rand();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    for (let k = 0; k < 3; k++) { const o = j * 9 + k, p = tris[o]; out[i * 3 + k] = p + a * (tris[o + 3] - p) + b * (tris[o + 6] - p); }
  }
  return { p: out, tris };
}

// Exactly how far a surface reaches either way between the fingers: every triangle, cut to the strip
// they pass over and to what's above the fingertips. (The points alone can miss a thin edge.)
function between(tris: number[], mid: number, c: number, s: number, tip: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const half = FINGER_X + 0.001;
  for (let o = 0; o < tris.length; o += 9) {
    if (tris[o + 2] < tip && tris[o + 5] < tip && tris[o + 8] < tip) continue;
    let poly: number[][] = [0, 3, 6].map((k) => { const x = tris[o + k], y = tris[o + k + 1]; return [-x * s + y * c - mid, x * c + y * s, tris[o + k + 2] - tip]; });
    if (poly.every((q) => q[0] > half) || poly.every((q) => q[0] < -half)) continue;
    for (const inside of [(q: number[]) => half - q[0], (q: number[]) => half + q[0], (q: number[]) => q[2]]) {
      const cut: number[][] = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], da = inside(a), db = inside(b);
        if (da >= 0) cut.push(a);
        if (da >= 0 !== db >= 0) { const t = da / (da - db); cut.push(a.map((v, k) => v + (b[k] - v) * t)); }
      });
      poly = cut;
    }
    for (const q of poly) { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); }
  }
  return [lo, hi];
}

// Every good way to take a piece by its front, best first. It can take a good few milliseconds, so it
// stops for breath as it goes (see learnShapes).
export function* shapeOfPiece(root: THREE.Object3D): Generator<void, Shape> {
  const { p, tris } = surface(root), min = new THREE.Vector3(Infinity, Infinity, Infinity), max = min.clone().negate(), q = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 3) { q.fromArray(p, i); min.min(q); max.max(q); }
  yield;
  const found: { g: Grasp; score: number }[] = [], n = p.length / 3, u = new Float32Array(n), w = new Float32Array(n);
  const size = Math.hypot(max.x - min.x, max.y - min.y), cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2;
  // Only what comes this far forward could ever reach the palm.
  const forward: number[] = [];
  for (let i = 0; i < n; i++) if (p[i * 3 + 2] > max.z - 0.06) forward.push(i);
  for (let k = 0; k < 8; k++) {
    const angle = (k / 8) * Math.PI, c = Math.cos(angle), s = Math.sin(angle); // the fingers close along (c, s)
    let u0 = Infinity, u1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1];
      w[i] = x * c + y * s; u[i] = -x * s + y * c;
      u0 = Math.min(u0, u[i]); u1 = Math.max(u1, u[i]);
    }
    const steps = Math.max(1, Math.min(9, Math.round((u1 - u0) / 0.02)));
    let best: { g: Grasp; score: number } | null = null;
    for (let a = 0; a < steps; a++) {
      const mid = u0 + ((a + 0.5) / steps) * (u1 - u0);
      // What's between the fingers, and how far forward it comes.
      const strip: number[] = [];
      let front = -Infinity;
      for (let i = 0; i < n; i++) if (Math.abs(u[i] - mid) < FINGER_X + 0.004) { strip.push(i); front = Math.max(front, p[i * 3 + 2]); }
      if (strip.length < 8) continue;
      for (const deep of [0.05, 0.04, 0.03, 0.02]) {
        const tip = front - deep;
        let lo = Infinity, hi = -Infinity;
        for (const i of strip) if (p[i * 3 + 2] > tip - 0.004) { lo = Math.min(lo, w[i]); hi = Math.max(hi, w[i]); }
        const width = hi - lo, centre = (lo + hi) / 2;
        if (width > WIDEST || width < 0.004) continue;
        // Nothing else may stand up into the palm.
        let palm = false, touch = 0;
        const high = tip + TIP + PALM - 0.008;
        if (max.z > high) for (const i of high > max.z - 0.06 ? forward : p.keys()) {
          if (i >= n) break;
          if ((palm = p[i * 3 + 2] > high && Math.abs(u[i] - mid) < 0.07 && Math.abs(w[i] - centre) < 0.2)) break;
        }
        if (palm) continue;
        for (const i of strip) if (p[i * 3 + 2] > tip && Math.min(w[i] - lo, hi - w[i]) < 0.005) touch++;
        const x = centre * c - mid * s, y = centre * s + mid * c;
        // A good deep hold, plenty in contact, near the middle.
        const score = deep * 8 + Math.min(0.4, touch / 60) - Math.hypot(x - cx, y - cy) / Math.max(0.05, size);
        if (!best || score > best.score) best = { score, g: { at: new THREE.Vector3(x, y, tip + TIP), angle, width } };
      }
    }
    if (best) found.push(best);
    yield;
  }
  const grasps: Grasp[] = [];
  for (const { g } of found.sort((a, b) => b.score - a.score).slice(0, 6)) {
    const c = Math.cos(g.angle), s = Math.sin(g.angle), mid = -g.at.x * s + g.at.y * c, [lo, hi] = between(tris, mid, c, s, g.at.z - TIP);
    if (hi - lo > WIDEST || hi <= lo) continue;
    const w = (lo + hi) / 2;
    g.at.x = w * c - mid * s; g.at.y = w * s + mid * c; g.width = hi - lo;
    grasps.push(g);
    yield;
  }
  return { p, min, max, grasps };
}

// The hand's turn in the piece's frame: it faces along -Z and its fingers close along the angle.
export function handTurn(angle: number, out = new THREE.Quaternion()) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(-s, c, 0), new THREE.Vector3(c, s, 0), new THREE.Vector3(0, 0, -1)));
}

// Where the tool point is, out from the box's middle, when a piece is let go: the palm stays this side of the glass.
export const releaseAt = (room: Room) => room.front + 0.025 - PALM;
// Where a piece ends up: its back against the backdrop.
export const restsAt = (shape: Shape, room: Room) => room.back + 0.002 - shape.min.z;

// Does the piece fit in front of the backdrop and behind the glass?
export const shallow = (shape: Shape, room: Room) => shape.max.z - shape.min.z < room.front - room.back - 0.012;

// What's taken in the box, seen from the front: one cell a centimetre.
const CELL = 0.01, NX = 110, NY = 90, cell = (x: number, y: number) => Math.round(x / CELL + NX / 2) * NY + Math.round(y / CELL + NY / 2);
export type Taken = { all: Uint8Array; tall: Uint8Array }; // tall: standing as far forward as the fingers reach
export function taken(room: Room, pieces: { shape: Shape; x: number; y: number }[]): Taken {
  const all = new Uint8Array(NX * NY), tall = new Uint8Array(NX * NY), reach = releaseAt(room) - TIP - 0.01;
  for (const { shape, x, y } of pieces) {
    const z = restsAt(shape, room);
    for (let i = 0; i < shape.p.length; i += 3) {
      const at = cell(shape.p[i] + x, shape.p[i + 1] + y);
      for (const a of [-NY, 0, NY]) for (const b of [-1, 0, 1]) {
        all[at + a + b] = 1;
        if (shape.p[i + 2] + z > reach) tall[at + a + b] = 1;
      }
    }
  }
  return { all, tall };
}

// The place nearest (x, y) in a compartment where the piece goes in without touching anything, and so
// do the fingers holding it. Seen from the front nothing overlaps, so straight in is clear too.
export function spot(shape: Shape, grasp: Grasp, room: Room, inside: Inside, full: Taken, x: number, y: number): THREE.Vector3 | null {
  const { min, max, p } = shape, M = 0.008;
  const x0 = inside.x0 + M - min.x, x1 = inside.x1 - M - max.x, y0 = inside.y0 + M - min.y, y1 = inside.y1 - M - max.y;
  if (x0 > x1 || y0 > y1 || !shallow(shape, room)) return null;
  // The footprint of the piece, and of the fingers as they open to let go.
  const cells = new Set<number>(), o = cell(0, 0);
  for (let i = 0; i < p.length; i += 3) cells.add(cell(p[i], p[i + 1]) - o);
  const c = Math.cos(grasp.angle), s = Math.sin(grasp.angle), fingers: [number, number][] = [];
  for (const side of [-1, 1]) for (let a = 0; a <= 1; a += 0.2) for (const b of [-1, 0, 1]) {
    const w = side * (grasp.width / 2 + SLACK + a * FINGER_Y), u = b * (FINGER_X + 0.004);
    fingers.push([grasp.at.x + w * c - u * s, grasp.at.y + w * s + u * c]);
  }
  const around: [number, number, number][] = [];
  const nx = Math.max(1, Math.ceil((x1 - x0) / 0.02)), ny = Math.max(1, Math.ceil((y1 - y0) / 0.02));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const X = x0 + ((x1 - x0) * i) / nx, Y = y0 + ((y1 - y0) * j) / ny;
    around.push([X, Y, Math.hypot(X - x, Y - y)]);
  }
  around.sort((a, b) => a[2] - b[2]);
  next: for (const [X, Y] of around) {
    for (const [fx, fy] of fingers) {
      const a = fx + X, b = fy + Y;
      if (a < inside.x0 + 0.005 || a > inside.x1 - 0.005 || b < inside.y0 + 0.005 || b > inside.y1 - 0.005 || full.tall[cell(a, b)]) continue next;
    }
    const at = cell(X, Y);
    for (const k of cells) if (full.all[at + k]) continue next;
    return new THREE.Vector3(X, Y, 0);
  }
  return null;
}

// How thick each tool is a given height above its working end (metres), and how far that end is
// past its tool point. Measured from tools.ts.
const girth: Record<string, { past: number; r: (h: number) => number }> = {
  saw: { past: 0.005 * HAND, r: (h) => { const R = 0.045 * HAND; return h < 2 * R - 0.045 * HAND ? Math.sqrt(Math.max(0, R * R - (R - h) ** 2)) : R; } },
  drill: { past: 0.001 * HAND, r: (h) => (h < 0.03 * HAND ? 0.0025 * HAND : h < 0.115 * HAND ? 0.012 * HAND : 0.04 * HAND) },
};
export const toolPast = (kind: string) => girth[kind]?.past ?? 0;
// Can a tool touch this point in the box, held along dir, without anything else in there or the box itself in its way?
export function reaches(kind: string, at: THREE.Vector3, dir: THREE.Vector3, room: Room, inside: Inside, pieces: { shape: Shape; at: THREE.Vector3 }[]) {
  const r = girth[kind]?.r;
  if (!r) return false;
  for (let h = 0; h < 0.45; h += 0.01) {
    const z = at.z - dir.z * h;
    if (z > room.front + 0.03) break;
    const x = at.x - dir.x * h, y = at.y - dir.y * h, g = r(h + 0.01) + 0.008;
    if (z - g < room.back && h > 0.05) return false;
    if (x - g < inside.x0 || x + g > inside.x1 || y - g < inside.y0 || y + g > inside.y1) return false;
  }
  for (const { shape: { p }, at: o } of pieces) for (let i = 0; i < p.length; i += 3) {
    const x = p[i] + o.x - at.x, y = p[i + 1] + o.y - at.y, z = p[i + 2] + o.z - at.z, h = -(x * dir.x + y * dir.y + z * dir.z);
    if (h < 0.002) continue;
    const g = r(h) + 0.003;
    if (x * x + y * y + z * z - h * h < g * g) return false;
  }
  return true;
}
