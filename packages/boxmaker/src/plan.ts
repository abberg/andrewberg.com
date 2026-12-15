import * as THREE from 'three/webgpu';
import { JOINTS, solve6, type Arm } from './arm';

// Collision-free moves. A job (fetch a piece and place it; go and work at a slot) is planned whole
// before the arm starts, as one joint-space trajectory, against everything it could touch: the
// resting arms with room for their sway, the arms already working (wherever they will be at that
// moment), the pads, the thorax and the box. Everything it depends on is known ahead of time: the
// box turns as a function of the clock and a claimed piece drifts in a straight line.
//
// Long moves come from RRT-Connect in joint space, shortcut and smoothed; the short straight moves
// at a piece or a slot are solved by IK along the way and checked sample by sample. Planning is a
// generator counted in collision checks, so it spreads over frames instead of stalling one.

// axis: which way the hand's fingers close, for a goal that cares how the hand is turned about dir.
export type Goal = ((t: number, pos: THREE.Vector3, dir: THREE.Vector3) => void) & { axis?: (t: number, out: THREE.Vector3) => THREE.Vector3 };

// Obstacles are capsules, flat: ax ay az bx by bz r, then the bounding sphere cx cy cz cr.
export const OB = 11;
export class Obstacles {
  data = new Float64Array(OB * 512);
  n = 0;
  clear() { this.n = 0; return this; }
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number) {
    if ((this.n + 1) * OB > this.data.length) { const d = new Float64Array(this.data.length * 2); d.set(this.data); this.data = d; }
    const o = this.n++ * OB, d = this.data;
    d[o] = ax; d[o + 1] = ay; d[o + 2] = az; d[o + 3] = bx; d[o + 4] = by; d[o + 5] = bz; d[o + 6] = r;
    d[o + 7] = (ax + bx) / 2; d[o + 8] = (ay + by) / 2; d[o + 9] = (az + bz) / 2;
    d[o + 10] = Math.hypot(bx - ax, by - ay, bz - az) / 2 + r;
  }
}

// Squared distance between two segments (Ericson 5.1.9), on plain numbers.
export function segSeg2(ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number, dx: number, dy: number, dz: number) {
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - cx, vy = dy - cy, vz = dz - cz;
  const rx = ax - cx, ry = ay - cy, rz = az - cz;
  const a = ux * ux + uy * uy + uz * uz, e = vx * vx + vy * vy + vz * vz, f = vx * rx + vy * ry + vz * rz;
  let s = 0, t = 0;
  const cl = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  if (a <= 1e-12) t = e <= 1e-12 ? 0 : cl(f / e);
  else {
    const c = ux * rx + uy * ry + uz * rz;
    if (e <= 1e-12) s = cl(-c / a);
    else {
      const b = ux * vx + uy * vy + uz * vz, den = a * e - b * b;
      s = den > 1e-12 ? cl((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = cl(-c / a); } else if (t > 1) { t = 1; s = cl((b - c) / a); }
    }
  }
  const x = rx + ux * s - vx * t, y = ry + uy * s - vy * t, z = rz + uz * s - vz * t;
  return x * x + y * y + z * z;
}

// How far any point is from the thorax, on a grid (negative inside): its surface is sampled by
// casting in from a cylinder round it and up from beneath, and the samples splatted into the grid.
export class Field {
  readonly h = 0.06;
  readonly near = 0.36; // distances are only worked out this close; further reads as this
  private min = new THREE.Vector3();
  private n = [0, 0, 0];
  private d: Float32Array;
  constructor(body: THREE.Object3D, centre: THREE.Vector3, radius: number, down: number, up: number) {
    const { h, near } = this;
    this.min.set(centre.x - radius, centre.y - down, centre.z - radius);
    this.n = [Math.ceil((2 * radius) / h) + 1, Math.ceil((down + up) / h) + 1, Math.ceil((2 * radius) / h) + 1];
    this.d = new Float32Array(this.n[0] * this.n[1] * this.n[2]).fill(near);
    body.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(), o = new THREE.Vector3(), dir = new THREE.Vector3();
    const splat = (p: THREE.Vector3) => {
      const k = Math.ceil(near / h), c = [0, 1, 2].map((i) => Math.round((p.getComponent(i) - this.min.getComponent(i)) / h));
      for (let x = Math.max(0, c[0] - k); x <= Math.min(this.n[0] - 1, c[0] + k); x++)
        for (let y = Math.max(0, c[1] - k); y <= Math.min(this.n[1] - 1, c[1] + k); y++)
          for (let z = Math.max(0, c[2] - k); z <= Math.min(this.n[2] - 1, c[2] + k); z++) {
            const g = Math.hypot(this.min.x + x * h - p.x, this.min.y + y * h - p.y, this.min.z + z * h - p.z), i = this.at(x, y, z);
            if (g < this.d[i]) this.d[i] = g;
          }
    };
    const AZ = 64, inside: [number, number][] = [];
    for (let y = 0; y < this.n[1]; y++) for (let a = 0; a < AZ; a++) {
      const az = (a / AZ) * Math.PI * 2;
      dir.set(-Math.cos(az), 0, -Math.sin(az));
      o.set(centre.x, this.min.y + y * h, centre.z).addScaledVector(dir, -radius * 1.5);
      ray.set(o, dir); ray.far = radius * 1.5;
      const hit = ray.intersectObject(body, true)[0];
      inside[y * AZ + a] = [hit ? radius * 1.5 - hit.distance : 0, 0];
      if (hit) splat(hit.point);
    }
    dir.set(0, 1, 0);
    for (let x = -0.9; x <= 0.9; x += 0.08) for (let z = -0.9; z <= 0.9; z += 0.08) {
      ray.set(o.set(centre.x + x, centre.y - down - 1, centre.z + z), dir); ray.far = down + up + 1;
      const hit = ray.intersectObject(body, true)[0];
      if (hit) splat(hit.point);
    }
    for (let x = 0; x < this.n[0]; x++) for (let y = 0; y < this.n[1]; y++) for (let z = 0; z < this.n[2]; z++) {
      const px = this.min.x + x * h - centre.x, pz = this.min.z + z * h - centre.z;
      const a = ((Math.round((Math.atan2(pz, px) / (Math.PI * 2)) * AZ) % AZ) + AZ) % AZ;
      if (Math.hypot(px, pz) < inside[y * AZ + a][0]) this.d[this.at(x, y, z)] *= -1;
    }
  }
  private at(x: number, y: number, z: number) { return (x * this.n[1] + y) * this.n[2] + z; }
  dist(x: number, y: number, z: number) {
    const { h, n, min, d } = this;
    const fx = (x - min.x) / h, fy = (y - min.y) / h, fz = (z - min.z) / h;
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= n[0] - 1 || j >= n[1] - 1 || k >= n[2] - 1) return this.near;
    const u = fx - i, v = fy - j, w = fz - k;
    let s = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++)
      s += (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w) * d[this.at(i + a, j + b, k + c)];
    return s;
  }
}

// An arm's kinematics on flat arrays, many times faster than posing its meshes.
export class Kin {
  private fixed: Float64Array[] = []; // each link in the last one's frame, at joint angle zero
  M: Float64Array[] = []; // world: 3×4, row major
  caps: Float64Array; // world: ax ay az bx by bz per capsule
  nc: number;
  heldAt: THREE.Vector3; // the middle of the piece in the hand, in the flange's frame
  homeClear: number[] = []; // how close each capsule sits to the thorax at home
  constructor(public arm: Arm) {
    this.heldAt = arm.tcpOffset.clone();
    const zero = [0, 0, 0, 0, 0, 0, 0];
    arm.update(zero);
    const flat = (m: THREE.Matrix4) => { const e = m.elements; return Float64Array.of(e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]); };
    this.fixed.push(flat(arm.links[0].matrixWorld));
    for (let i = 1; i <= 8; i++) this.fixed.push(flat(arm.links[i - 1].matrixWorld.clone().invert().multiply(arm.links[i].matrixWorld)));
    for (let i = 0; i <= 8; i++) this.M.push(new Float64Array(12));
    this.M[0].set(this.fixed[0]);
    this.nc = arm.caps.length;
    this.caps = new Float64Array(this.nc * 6);
    this.links = arm.caps.map((c) => arm.links.indexOf(c.link));
    arm.update();
  }
  private links: number[];

  fk(q: ArrayLike<number>) {
    for (let i = 1; i <= 8; i++) {
      const A = this.M[i - 1], B = this.fixed[i], C = this.M[i];
      for (let r = 0; r < 12; r += 4) {
        const a = A[r], b = A[r + 1], c = A[r + 2];
        C[r] = a * B[0] + b * B[4] + c * B[8];
        C[r + 1] = a * B[1] + b * B[5] + c * B[9];
        C[r + 2] = a * B[2] + b * B[6] + c * B[10];
        C[r + 3] = a * B[3] + b * B[7] + c * B[11] + A[r + 3];
        if (i <= 7) {
          const cs = Math.cos(q[i - 1]), sn = Math.sin(q[i - 1]), x = C[r], y = C[r + 1];
          C[r] = x * cs + y * sn;
          C[r + 1] = y * cs - x * sn;
        }
      }
    }
  }
  private put(m: Float64Array, p: THREE.Vector3, o: number) {
    const c = this.caps;
    c[o] = m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3];
    c[o + 1] = m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7];
    c[o + 2] = m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11];
  }
  capsules(q: ArrayLike<number>) {
    this.fk(q);
    const list = this.arm.caps;
    for (let i = 0; i < this.nc; i++) {
      const m = this.M[this.links[i]];
      this.put(m, list[i].la, i * 6);
      this.put(m, list[i].lb, i * 6 + 3);
    }
    return this.caps;
  }
  tcp(out: THREE.Vector3) {
    const m = this.M[8], z = this.arm.tcpOffset.z;
    return out.set(m[2] * z + m[3], m[6] * z + m[7], m[10] * z + m[11]);
  }
  held(out: THREE.Vector3) {
    const m = this.M[8], p = this.heldAt;
    return out.set(m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3], m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7], m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11]);
  }
  // Which way the fingers close: the hand is mounted an eighth of a turn round on the flange.
  axis(out: THREE.Vector3) { const m = this.M[8]; return out.set(m[0] + m[1], m[4] + m[5], m[8] + m[9]).normalize(); }
  approach(out: THREE.Vector3) { const m = this.M[8]; return out.set(m[2], m[6], m[10]).normalize(); }

  // Damped least squares onto a point and facing (free to turn about its own axis), staying near
  // the given posture. Moves q in place; returns how far off it ends up.
  private J = Array.from({ length: 6 }, () => new Array(7).fill(0));
  private e = new Array(6).fill(0);
  ik(q: number[], pos: THREE.Vector3, dir: THREE.Vector3, iterations: number, stepMax = 0.2, posture?: number[], axis?: THREE.Vector3) {
    const { J, e } = this, p = new THREE.Vector3(), z = new THREE.Vector3(), y = new THREE.Vector3(), W = 1;
    for (let it = 0; ; it++) {
      this.fk(q);
      this.tcp(p); this.approach(z);
      // With an axis to meet as well, how far round the hand still has to turn about dir.
      let turn = 0;
      if (axis) { this.axis(y); const c = y.dot(axis); turn = Math.atan2(y.cross(axis).dot(z), c); }
      const off = p.distanceTo(pos) + (axis ? 0.15 * (z.angleTo(dir) + Math.abs(turn)) : 0.3 * Math.max(0, 1 - z.dot(dir)));
      stats.checks += 0.4; // an iteration costs rather less than a collision check
      if (it >= iterations || off < 5e-4 || (it === 25 && off > 0.5)) return off;
      e[0] = pos.x - p.x; e[1] = pos.y - p.y; e[2] = pos.z - p.z;
      e[3] = (z.y * dir.z - z.z * dir.y) * W; e[4] = (z.z * dir.x - z.x * dir.z) * W; e[5] = (z.x * dir.y - z.y * dir.x) * W;
      if (turn) { turn = Math.sin(turn / 2) * 2; e[3] += z.x * turn; e[4] += z.y * turn; e[5] += z.z * turn; }
      for (let i = 0; i < 7; i++) {
        const m = this.M[i + 1], s = 1 / Math.hypot(m[2], m[6], m[10]), ax = m[2] * s, ay = m[6] * s, az = m[10] * s;
        const rx = p.x - m[3], ry = p.y - m[7], rz = p.z - m[11];
        J[0][i] = ay * rz - az * ry; J[1][i] = az * rx - ax * rz; J[2][i] = ax * ry - ay * rx;
        J[3][i] = ax * W; J[4][i] = ay * W; J[5][i] = az * W;
      }
      const A: number[][] = [], damp = 0.0025 + Math.min(0.06, off * off * 0.1);
      for (let r = 0; r < 6; r++) { A.push([]); for (let c = 0; c < 6; c++) { let s = r === c ? damp : 0; for (let i = 0; i < 7; i++) s += J[r][i] * J[c][i]; A[r].push(s); } }
      const x = solve6(A, e.slice());
      let big = 0;
      const dq = new Array(7).fill(0);
      for (let i = 0; i < 7; i++) {
        for (let r = 0; r < 6; r++) dq[i] += J[r][i] * x[r];
        if (posture) dq[i] += (posture[i] - q[i]) * 0.01;
        big = Math.max(big, Math.abs(dq[i]));
      }
      const k = big > stepMax ? stepMax / big : 1;
      for (let i = 0; i < 7; i++) q[i] = THREE.MathUtils.clamp(q[i] + dq[i] * k, JOINTS[i].lo + 0.02, JOINTS[i].hi - 0.02);
    }
  }
}

export type World = {
  obstacles: Obstacles;
  field: Field;
  box: THREE.Matrix4 | null; // the box's pose, inverted (null: the box isn't in the way)
  boxHalf: THREE.Vector3;
  held: number; // radius of the piece in the hand (0: empty)
  links: number; // the box only stops links up to this one (the hand has to go in)
};

// ?debug: how planning went.
export const stats = { planned: 0, failed: 0, checks: 0, why: {} as Record<string, number> };

export const hits: Record<string, number> = {};
const because = (what: string) => { hits[what] = (hits[what] ?? 0) + 1; return true; };

export type Plan<T> = Generator<void, T, void>;
const HELD_GAP = 0.02, BODY_GAP = 0.03, BOX_GAP = 0.03;
const WEIGHT = [1, 1, 0.8, 0.8, 0.5, 0.5, 0.2]; // how far each joint swings the arm, roughly
const STEP = 0.35;

export class Planner {
  private s = 20261212;
  private rand = () => ((this.s = (this.s * 1664525 + 1013904223) >>> 0) / 4294967296);
  private v = new THREE.Vector3();
  constructor(public kin: Kin) {}

  // Does the arm touch anything here? (margins are already in the obstacles' radii)
  hit(q: ArrayLike<number>, w: World, self = true): boolean {
    stats.checks++;
    const { kin } = this, arm = kin.arm, caps = kin.capsules(q), O = w.obstacles.data, n = w.obstacles.n * OB;
    for (let i = 1; i <= kin.nc; i++) {
      let ax, ay, az, bx, by, bz, r, link;
      if (i === kin.nc) {
        if (!w.held) break;
        kin.held(this.v); ax = bx = this.v.x; ay = by = this.v.y; az = bz = this.v.z; r = w.held + HELD_GAP; link = 9;
      } else {
        const o = i * 6; ax = caps[o]; ay = caps[o + 1]; az = caps[o + 2]; bx = caps[o + 3]; by = caps[o + 4]; bz = caps[o + 5];
        r = arm.caps[i].r; link = Math.min(8, i);
      }
      const cx = (ax + bx) / 2, cy = (ay + by) / 2, cz = (az + bz) / 2, len = Math.hypot(bx - ax, by - ay, bz - az), cr = len / 2 + r;
      for (let o = 0; o < n; o += OB) {
        const dx = O[o + 7] - cx, dy = O[o + 8] - cy, dz = O[o + 9] - cz, R = O[o + 10] + cr;
        if (dx * dx + dy * dy + dz * dz > R * R) continue;
        const rr = r + O[o + 6];
        if (segSeg2(ax, ay, az, bx, by, bz, O[o], O[o + 1], O[o + 2], O[o + 3], O[o + 4], O[o + 5]) < rr * rr) return because(`arm ${link}:${Math.floor(o / OB)}`);
      }
      // The thorax and the box, at points along the capsule.
      if (link < 2) continue;
      const steps = Math.max(1, Math.ceil(len / 0.08)), body = Math.min(r + BODY_GAP, (kin.homeClear[i] ?? 9) - 0.005);
      const inBox = w.box && link <= w.links, e = inBox ? w.box!.elements : null, gap = r + (link >= 8 ? 0 : BOX_GAP);
      for (let k = 0; k <= steps; k++) {
        const u = k / steps, x = ax + (bx - ax) * u, y = ay + (by - ay) * u, z = az + (bz - az) * u;
        if (link > 2 && w.field.dist(x, y, z) < Math.min(body, w.field.near - 0.01)) return because(`body ${link}`);
        if (!e) continue;
        const X = Math.max(0, Math.abs(e[0] * x + e[4] * y + e[8] * z + e[12]) - w.boxHalf.x);
        const Y = Math.max(0, Math.abs(e[1] * x + e[5] * y + e[9] * z + e[13]) - w.boxHalf.y);
        const Z = Math.max(0, Math.abs(e[2] * x + e[6] * y + e[10] * z + e[14]) - w.boxHalf.z);
        if (X * X + Y * Y + Z * Z < gap * gap) return because(`box ${link}`);
      }
    }
    return self && this.folds(q);
  }

  // Does the arm run into itself? The same spheres and slack the solver uses.
  private sph: Float64Array[] = [];
  folds(_q: ArrayLike<number>) {
    const { kin } = this, arm = kin.arm, caps = kin.caps, done = new Array(8).fill(false);
    for (const { i, j, allow } of arm.selfPairs) {
      const a = i * 6, b = j * 6, rr = arm.caps[i].r + arm.caps[j].r;
      if (segSeg2(caps[a], caps[a + 1], caps[a + 2], caps[a + 3], caps[a + 4], caps[a + 5], caps[b], caps[b + 1], caps[b + 2], caps[b + 3], caps[b + 4], caps[b + 5]) > rr * rr) continue;
      for (const l of [i, j]) if (!done[l]) {
        done[l] = true;
        const m = kin.M[l], S = (this.sph[l] ??= new Float64Array(arm.spheres[l].length * 4));
        arm.spheres[l].forEach(({ local: p, r }, k) => {
          S[k * 4] = m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3];
          S[k * 4 + 1] = m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7];
          S[k * 4 + 2] = m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11];
          S[k * 4 + 3] = r;
        });
      }
      const A = this.sph[i], B = this.sph[j];
      for (let x = 0; x < A.length; x += 4) for (let y = 0; y < B.length; y += 4) {
        const R = A[x + 3] + B[y + 3] + allow - 0.01;
        if (R <= 0) continue;
        const dx = A[x] - B[y], dy = A[x + 1] - B[y + 1], dz = A[x + 2] - B[y + 2];
        if (dx * dx + dy * dy + dz * dz < R * R) return because(`self ${i}-${j}`);
      }
    }
    return false;
  }

  private dist(a: number[], b: number[]) { let s = 0; for (let i = 0; i < 7; i++) s += ((a[i] - b[i]) * WEIGHT[i]) ** 2; return Math.sqrt(s); }

  // Is the straight joint-space line clear? Halving order finds a hit soonest.
  private *clear(a: number[], b: number[], w: World): Plan<boolean> {
    const n = Math.max(1, Math.ceil(this.dist(a, b) / 0.045));
    const q = new Array(7);
    for (let stride = n; stride >= 1; stride = stride === 1 ? 0 : Math.ceil(stride / 2)) {
      for (let k = stride; k <= n; k += stride) {
        for (let i = 0; i < 7; i++) q[i] = a[i] + ((b[i] - a[i]) * k) / n;
        if (this.hit(q, w)) return false;
        yield;
      }
      if (stride === 1) break;
    }
    return true;
  }

  // A clear, smoothed path between two poses, evenly spaced (null: none found).
  *path(from: number[], to: number[], w: World, tries = 260): Plan<number[][] | null> {
    if (this.hit(to, w) || this.hit(from, w)) return null;
    let line: number[][] | null = null;
    if (yield* this.clear(from, to, w)) line = [from, to];
    else {
      type Node = { q: number[]; up: number };
      let A: Node[] = [{ q: from, up: -1 }], B: Node[] = [{ q: to, up: -1 }], flipped = false;
      const near = (T: Node[], q: number[]) => { let b = 0, d = Infinity; T.forEach((n, i) => { const e = this.dist(n.q, q); if (e < d) { d = e; b = i; } }); return b; };
      const toward = (a: number[], b: number[]) => { const d = this.dist(a, b); return d <= STEP ? b.slice() : a.map((x, i) => x + ((b[i] - x) * STEP) / d); };
      search: for (let n = 0; n < tries; n++) {
        // Mostly look around the line between the two poses, sometimes anywhere the joints go.
        const u = this.rand(), wide = this.rand() < 0.25;
        const aim = from.map((x, i) => {
          const c = x + (to[i] - x) * u;
          return wide ? THREE.MathUtils.lerp(JOINTS[i].lo + 0.05, JOINTS[i].hi - 0.05, this.rand())
            : THREE.MathUtils.clamp(c + (this.rand() - 0.5) * (i === 6 ? 0.5 : 2.6), JOINTS[i].lo + 0.05, JOINTS[i].hi - 0.05);
        });
        const ia = near(A, aim), qa = toward(A[ia].q, aim);
        if (yield* this.clear(A[ia].q, qa, w)) {
          A.push({ q: qa, up: ia });
          let ib = near(B, qa);
          for (;;) {
            const qb = toward(B[ib].q, qa);
            if (!(yield* this.clear(B[ib].q, qb, w))) break;
            B.push({ q: qb, up: ib }); ib = B.length - 1;
            if (this.dist(qb, qa) < 1e-6) {
              const walk = (T: Node[], i: number) => { const out: number[][] = []; for (; i >= 0; i = T[i].up) out.push(T[i].q); return out; };
              const a = walk(A, A.length - 1).reverse(), b = walk(B, ib).slice(1);
              line = [...a, ...b];
              if (flipped) line.reverse();
              break search;
            }
          }
        }
        [A, B] = [B, A]; flipped = !flipped;
      }
      if (!line) return null;
      // Cut corners: join random points along it wherever the straight line between them is clear.
      for (let n = 0; n < 40 && line.length > 2; n++) {
        const i = Math.floor(this.rand() * (line.length - 1)), j = Math.floor(this.rand() * (line.length - 1));
        if (i === j) continue;
        const [a, b] = i < j ? [i, j] : [j, i], ua = this.rand(), ub = this.rand();
        const pa: number[] = line[a].map((x, k) => x + (line![a + 1][k] - x) * ua), pb: number[] = line[b].map((x, k) => x + (line![b + 1][k] - x) * ub);
        if (yield* this.clear(pa, pb, w)) line = [...line.slice(0, a + 1), pa, pb, ...line.slice(b + 1)];
      }
    }
    // Resample evenly, then round the corners as much as stays clear.
    const len = [0];
    for (let i = 1; i < line.length; i++) len.push(len[i - 1] + Math.max(1e-9, this.dist(line[i - 1], line[i])));
    const total = len[len.length - 1], N = Math.max(24, Math.ceil(total / 0.035));
    const even: number[][] = [];
    for (let k = 0, i = 1; k <= N; k++) {
      const at = (total * k) / N;
      while (i < line.length - 1 && len[i] < at) i++;
      const u = (at - len[i - 1]) / (len[i] - len[i - 1]);
      even.push(line[i - 1].map((x, j) => x + (line![i][j] - x) * u));
    }
    if (line.length === 2) return even;
    for (let half = Math.floor(N / 5); half >= 1; half = Math.floor(half / 2)) {
      let soft = even;
      for (let pass = 0; pass < 3; pass++) soft = soft.map((_, k) => {
        const h = Math.min(half, k, N - k), sum = new Array(7).fill(0);
        for (let d = -h; d <= h; d++) for (let j = 0; j < 7; j++) sum[j] += soft[k + d][j];
        return sum.map((x) => x / (2 * h + 1));
      });
      let ok = true;
      for (const q of soft) { if (this.hit(q, w)) { ok = false; break; } yield; }
      if (ok) return soft;
    }
    return even;
  }
}

// A planned job: joint angles every DT, and what the arm is doing when.
export const DT = 1 / 30;
export class Track {
  q: number[][] = [];
  marks: { t: number; phase: string }[] = [];
  heldFrom = Infinity; heldTo = -Infinity; heldR = 0;
  begun = 0; // seconds of sway already faded out at the start (an arm turned back mid-job)
  shape: Float64Array[] = []; // capsules at each sample, for other arms to plan around
  constructor(public t0: number, start: number[]) { this.q.push(start); }
  get dur() { return (this.q.length - 1) * DT; }
  get last() { return this.q[this.q.length - 1]; }
  mark(phase: string) { this.marks.push({ t: this.dur, phase }); }
  pause(sec: number) { for (let n = Math.round(sec / DT); n > 0; n--) this.q.push(this.last); }
  // Play a path eased in and out over dur seconds.
  ease(path: number[][], dur: number, smoother: (u: number) => number) {
    const len = [0];
    for (let i = 1; i < path.length; i++) len.push(len[i - 1] + Math.hypot(...path[i].map((x, j) => (x - path[i - 1][j]) * WEIGHT[j])));
    const n = Math.ceil(dur / DT), total = len[len.length - 1] || 1;
    for (let k = 1, i = 1; k <= n; k++) {
      const at = total * smoother(k / n);
      while (i < path.length - 1 && len[i] < at) i++;
      const u = (at - len[i - 1]) / ((len[i] - len[i - 1]) || 1);
      this.q.push(path[i - 1].map((x, j) => x + (path[i][j] - x) * u));
    }
  }
  at(t: number) {
    const x = THREE.MathUtils.clamp(t / DT, 0, this.q.length - 1), i = Math.min(this.q.length - 2, Math.floor(x)), u = x - i;
    const p1 = this.q[i], p2 = this.q[i + 1], p0 = this.q[i - 1] ?? p1, p3 = this.q[i + 2] ?? p2;
    return p1.map((a, j) => { // Catmull-Rom
      const m1 = (p2[j] - p0[j]) / 2, m2 = (p3[j] - a) / 2, u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * m1 + (3 * u2 - 2 * u3) * p2[j] + (u3 - u2) * m2;
    });
  }
  phase(t: number) { let p = this.marks[0].phase; for (const m of this.marks) if (m.t <= t + 1e-6) p = m.phase; return p; }
  finish(kin: Kin) { this.shape = this.q.map((q) => { const c = kin.capsules(q), v = kin.held(new THREE.Vector3()); const out = new Float64Array(c.length + 3); out.set(c); out[c.length] = v.x; out[c.length + 1] = v.y; out[c.length + 2] = v.z; return out; }); }

  // Where this arm will be between two moments, as obstacles: one pose for every few centimetres
  // it moves, with that spacing added to the margin.
  sweep(kin: Kin, from: number, to: number, margin: number, out: Obstacles) {
    const a = Math.max(0, Math.floor((from - this.t0) / DT)), b = Math.min(this.q.length - 1, Math.ceil((to - this.t0) / DT));
    const nc = kin.nc, far = 0.05;
    let prev: Float64Array | null = null;
    for (let k = a; k <= b; k++) {
      const s = this.shape[k];
      if (prev && k < b) {
        let moved = 0;
        for (let i = 0; i < s.length; i += 3) moved = Math.max(moved, (s[i] - prev[i]) ** 2 + (s[i + 1] - prev[i + 1]) ** 2 + (s[i + 2] - prev[i + 2]) ** 2);
        if (moved < far * far) continue;
      }
      prev = s;
      for (let i = 0; i < nc; i++) out.add(s[i * 6], s[i * 6 + 1], s[i * 6 + 2], s[i * 6 + 3], s[i * 6 + 4], s[i * 6 + 5], kin.arm.caps[i].r + margin + far / 2);
      const t = k * DT, h = nc * 6;
      if (this.heldR && t >= this.heldFrom && t <= this.heldTo) out.add(s[h], s[h + 1], s[h + 2], s[h], s[h + 1], s[h + 2], this.heldR + margin);
    }
  }
}
