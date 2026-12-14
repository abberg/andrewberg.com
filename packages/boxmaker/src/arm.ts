import * as THREE from 'three/webgpu';
import SPHERES from './fr3-spheres.json';

// A Franka FR3 (seven revolute joints, each turning about its link's local Z) with a hand or tool
// on its flange. Damped least squares IK finds where the joints should be; the joints then get
// there the way the real arm's do, using the constraints that ship with the SimReady FR3 package
// (fr3v2_1/simready_usd/payloads/Physics): each joint is a position drive (a damped spring) with
// its own stiffness, damping and torque limit, turning the links' masses and inertias, held to the
// joint's velocity limit and its position-based velocity limit near the end stops.

const READY = [0, -0.785, 0, -2.356, 0, 1.571, 0.785];
const deg = THREE.MathUtils.degToRad;

type Joint = {
  lo: number; hi: number; // rad
  kp: number; kd: number; // N·m/rad, N·m·s/rad (the FR3 v2 position gains)
  effort: number; // N·m
  vmax: number; // rad/s
  decel: number; voff: number; // position-based velocity limit near the end stops
};
const J = (lo: number, hi: number, kp: number, kd: number, effort: number, vmax: number, decel: number, voff: number): Joint =>
  ({ lo: deg(lo), hi: deg(hi), kp, kd, effort, vmax, decel, voff });
export const JOINTS: Joint[] = [
  J(-166.2, 166.2, 4500, 450, 87, 2.62, 6.0, 0.652),
  J(-105.2, 105.2, 4500, 450, 87, 2.62, 2.585, 0.25),
  J(-166.2, 166.2, 3500, 350, 87, 2.62, 3.5, 0.2005),
  J(-176.3, -6.7, 3500, 350, 87, 2.62, 4.0, 0.3542),
  J(-164.8, 164.8, 2000, 200, 12, 5.26, 17.0, 0.5738),
  J(25.2, 264.8, 2000, 200, 12, 4.18, 5.5, 0.4885),
  J(-174.8, 174.8, 2000, 200, 12, 5.26, 17.0, 0.4592),
];
// Links 1–7: mass (kg), centre of mass in the link's frame (m), mean principal inertia (kg·m²).
const LINKS = [
  { m: 2.4377, c: [-0.00458, 0.027016, -0.0618], i: 0.0167 },
  { m: 2.2375, c: [-0.01063, -0.184739, -0.010479], i: 0.0139 },
  { m: 2.196382, c: [0.091995, 0.023003, 0.047348], i: 0.0098 },
  { m: 2.186422, c: [-0.084334, 0.096836, 0.006248], i: 0.0089 },
  { m: 2.190783, c: [0.000039, 0.011821, -0.054936], i: 0.0221 },
  { m: 1.583583, c: [0.069627, -0.016716, -0.037235], i: 0.0038 },
  { m: 0.698686, c: [-0.014555, 0.00923, 0.065858], i: 0.0009 },
].map((l) => ({ ...l, c: new THREE.Vector3(...l.c) }));
// Reflected motor and gearbox inertia at each joint: not in the package, but every geared joint
// has some, and it keeps the stiff drives stable.
const ARMATURE = [0.1, 0.1, 0.1, 0.1, 0.05, 0.05, 0.05];
const SUBSTEPS = 10;

// Collision shapes: one capsule per link, fitted (scripts/fit_capsules.py) to the convex
// collision hulls in the package (fr3v2_1_linkN_collision), in the link's frame, metres.
const CAPSULES: [number, number[], number[], number][] = [
  [0, [0.0138, 0.0037, 0.0814], [-0.0965, -0.0346, 0.0363], 0.1029],
  [1, [0.0007, -0.079, 0.0078], [0.0013, 0.0183, -0.1545], 0.0839],
  [2, [-0.0032, -0.1581, -0.0173], [-0.0013, 0.0083, 0.0811], 0.0813],
  [3, [0.0845, 0.0672, 0.0003], [-0.0121, -0.0199, -0.0796], 0.0839],
  [4, [0.001, 0.0015, 0.0703], [-0.0938, 0.0793, -0.0203], 0.0839],
  [5, [-0.0001, 0.0065, -0.2312], [0.0007, 0.0869, -0.0002], 0.0784],
  [6, [-0.0015, -0.0046, 0.0163], [0.0888, 0.0275, -0.0003], 0.0764],
  [7, [-0.0154, -0.0209, 0.0847], [0.0418, 0.0427, 0.0813], 0.047],
];
export type Capsule = {
  link: THREE.Object3D; la: THREE.Vector3; lb: THREE.Vector3; // ends in the link's frame
  a: THREE.Vector3; b: THREE.Vector3; r: number; // in the world
  joints: number; // how many joints move it
};

const LAMBDA = 0.25;
const ORI_WEIGHT = 1.2;
const AVOID_GAIN = 4;
const SELF_GAIN = 20;

const _z = new THREE.Vector3(), _p = new THREE.Vector3(), _o = new THREE.Vector3(), _a = new THREE.Vector3();
const _c = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const ZAXIS = new THREE.Vector3(0, 0, 1);

export class Arm {
  root = new THREE.Group();
  links: THREE.Object3D[] = [];
  rest: THREE.Quaternion[] = [];
  theta = READY.slice(); // where the joints are
  omega = new Array(7).fill(0); // how fast they're turning
  ik = READY.slice(); // where the solver wants them
  // What the drives aim for: the solver's answer, low-passed over smooth seconds, so the solver
  // dithering between frames (it does, near other arms) never reaches the joints. 0: off.
  ikf = READY.slice();
  smooth = 0;
  // How far each solver iteration goes: a share of its step (gain), held to a most per joint
  // (stepMax, rad). Lower settles calmly instead of overshooting into a two-frame dither.
  gain = 1;
  stepMax = 0.15;
  flange: THREE.Object3D;
  left?: THREE.Object3D;
  right?: THREE.Object3D;
  reach: number;
  tcpOffset: THREE.Vector3;
  scale: number;
  payload: number; // kg at the tool point: hand or tool, plus anything held
  vscale = 1; // scales every joint's velocity limit (the panel's Speed slows them down)
  // The arm's collision capsules, kept in the world, so arms can keep clear of each other.
  // obstacles: the other arms' capsules. clearance: the gap between surfaces they keep.
  caps: Capsule[] = [];
  obstacles: Capsule[] = [];
  wide: Capsule[] = []; // the hand's full width, for knocking the debris aside only
  clearance: number;
  selfPairs: { i: number; j: number; allow: number }[] = [];
  spheres: { local: THREE.Vector3; r: number; w: THREE.Vector3 }[][] = [];
  // For ?debug: the summed size of joint accelerations (second differences), per frame.
  jerk = 0;
  frames = 0;
  private prev1 = READY.slice();
  private prev2 = READY.slice();

  // tip: what is fixed to the flange (the Franka hand, or a tool); tcp: the working point along
  // the flange's Z, in the arm's own (unscaled) units; payload: the tip's mass in kg.
  constructor(armModel: THREE.Object3D, tip: THREE.Object3D, tcp: number, scale: number, payload = 0.5) {
    const model = armModel.clone();
    model.scale.setScalar(scale);
    this.root.add(model);
    this.scale = scale;
    this.payload = payload;
    for (let i = 0; i <= 7; i++) this.links.push(model.getObjectByName(`fr3v2_1_link${i}`)!);
    // The flange (link8) is an empty node 107 mm along link 7's Z. Mesh optimizers tend to prune
    // empty leaves, so rebuild it here if it's gone.
    let flange = model.getObjectByName('fr3v2_1_link8');
    if (!flange) {
      flange = new THREE.Object3D();
      flange.position.set(0, 0, 0.107);
      this.links[7].add(flange);
    }
    this.links.push(flange);
    // The package authors the links in its ready pose (each joint's state:angular:physics:position
    // in Physics/physics.usda, the same angles as READY), not at zero. Take that out, so a joint
    // angle of zero is the joint's real zero and its limits mean what they say.
    for (let i = 1; i <= 7; i++)
      this.rest.push(this.links[i].quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(ZAXIS, -READY[i - 1])));
    this.flange = this.links[8];
    tip.rotation.z = -Math.PI / 4;
    this.flange.add(tip);
    this.left = tip.getObjectByName('fr3_leftfinger') ?? undefined;
    this.right = tip.getObjectByName('fr3_rightfinger') ?? undefined;
    this.tcpOffset = new THREE.Vector3(0, 0, tcp);
    this.reach = (1.05 + tcp) * scale;
    this.clearance = 0.08 * scale;
    const cap = (link: THREE.Object3D, la: THREE.Vector3, lb: THREE.Vector3, r: number, joints: number) =>
      this.caps.push({ link, la, lb, a: new THREE.Vector3(), b: new THREE.Vector3(), r: r * scale, joints });
    // The link meshes sit under each link node in its own frame, so the capsules do too.
    for (const [i, a, b, r] of CAPSULES) cap(this.links[i], new THREE.Vector3(...a), new THREE.Vector3(...b), r, i);
    // The hand or tool, from the flange to the working point.
    const hand = payload > 0.6;
    cap(this.flange, new THREE.Vector3(0, 0, hand ? 0.03 : 0.005), this.tcpOffset.clone().multiplyScalar(0.85), hand ? 0.05 : 0.04, 7);
    // The hand is much wider than it is deep: a bar across it, turned with it on the flange.
    if (hand) cap(this.flange, new THREE.Vector3(-0.055, -0.055, 0.02), new THREE.Vector3(0.055, 0.055, 0.02), 0.045, 7);
    if (hand) this.wide.push({ link: this.flange, la: new THREE.Vector3(-0.07, -0.07, 0.03), lb: new THREE.Vector3(0.07, 0.07, 0.03), a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.04 * scale, joints: 7 },
      { link: this.flange, la: new THREE.Vector3(-0.04, -0.04, 0.09), lb: new THREE.Vector3(0.04, 0.04, 0.09), a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.022 * scale, joints: 7 });
    // Self-collision uses spheres packed inside each link's collision hull (scripts/fit_spheres.py),
    // which follow the real shapes far more closely than one capsule per link. Links two or more
    // joints apart are checked.
    for (let l = 0; l <= 7; l++)
      this.spheres.push((SPHERES as Record<string, number[][]>)[l].map(([x, y, z, r]) =>
        ({ local: new THREE.Vector3(x, y, z), r: r * scale, w: new THREE.Vector3() })));
    // The joint limits keep any one joint from folding the arm into itself, so whatever overlap
    // one joint makes on its own, swept through its range from the ready pose, is the fit's slack
    // too. Only folding that takes several joints at once is pushed back.
    for (let i = 0; i <= 7; i++) for (let j = i + 2; j <= 7; j++) this.selfPairs.push({ i, j, allow: 0 });
    const pose = READY.slice();
    for (let k = -1; k < 7; k++) for (let n = 0; n <= (k < 0 ? 0 : 32); n++) {
      if (k >= 0) pose[k] = THREE.MathUtils.lerp(JOINTS[k].lo, JOINTS[k].hi, n / 32);
      this.update(pose);
      for (const pr of this.selfPairs) {
        if (k >= 0 && (k < pr.i || k >= pr.j)) continue; // this joint doesn't move one against the other
        pr.allow = Math.min(pr.allow, this.selfGap(pr.i, pr.j));
      }
      if (k >= 0) pose[k] = READY[k];
    }
    this.update(READY);
  }

  // The smallest gap between the spheres of links i and j (negative: overlapping), and in pa/pb
  // the centres of the closest two, scaled out along their line to the spheres' surfaces.
  selfGap(i: number, j: number, pa?: THREE.Vector3, pb?: THREE.Vector3) {
    let best = Infinity, sa = null as null | { w: THREE.Vector3; r: number }, sb = sa;
    for (const a of this.spheres[i]) for (const b of this.spheres[j]) {
      const g = a.w.distanceTo(b.w) - a.r - b.r;
      if (g < best) { best = g; sa = a; sb = b; }
    }
    if (pa && sa) pa.copy(sa.w);
    if (pb && sb) pb.copy(sb.w);
    return best;
  }

  // Pose the links at the given joint angles (the arm's own by default).
  update(angles = this.theta) {
    for (let i = 0; i < 7; i++) this.links[i + 1].quaternion.copy(this.rest[i]).multiply(_q.setFromAxisAngle(ZAXIS, angles[i]));
    this.root.updateMatrixWorld(true);
    for (const c of [...this.caps, ...this.wide]) {
      c.link.localToWorld(c.a.copy(c.la));
      c.link.localToWorld(c.b.copy(c.lb));
    }
    for (let l = 0; l < this.spheres.length; l++)
      for (const sp of this.spheres[l]) this.links[l].localToWorld(sp.w.copy(sp.local));
  }

  tcp(out = new THREE.Vector3()) { return this.flange.localToWorld(out.copy(this.tcpOffset)); }
  approach(out = new THREE.Vector3()) { return out.setFromMatrixColumn(this.flange.matrixWorld, 2).normalize(); }

  // 0 closed, 1 open.
  grip(open: number) {
    if (!this.left || !this.right) return;
    const w = 0.04 * THREE.MathUtils.clamp(open, 0, 1);
    this.left.position.y = w;
    this.right.position.y = -w;
  }

  // Snap straight to a solution, for setting up.
  settle(target: THREE.Vector3, dir: THREE.Vector3) {
    for (let i = 0; i < 20; i++) this.solveIK(target, dir);
    this.theta = this.ik.slice();
    this.ikf = this.ik.slice();
    this.omega.fill(0);
    this.update();
  }

  // Plan ahead: joint angles that put the tool point at target facing dir, without moving the
  // arm. Tries from where it is and from a few nudged starts, keeping the best.
  solveFor(target: THREE.Vector3, dir: THREE.Vector3, random = Math.random, tries = 6, iterations = 25) {
    const keep = { ik: this.ik, gain: this.gain, stepMax: this.stepMax };
    this.gain = 1; this.stepMax = 0.15;
    let best = this.theta.slice(), score = Infinity;
    for (let t = 0; t < tries; t++) {
      this.ik = t === 0 ? this.theta.slice() : this.theta.map((q) => q + (random() - 0.5) * 1.6);
      for (let k = 0; k < iterations; k++) this.solveIK(target, dir, 1);
      this.update(this.ik);
      const sc = this.tcp(_c).distanceTo(target) + 0.1 * (1 - this.approach(_c).dot(dir));
      if (sc < score) { score = sc; best = this.ik.slice(); }
      if (score < 0.01) break;
    }
    this.ik = keep.ik; this.gain = keep.gain; this.stepMax = keep.stepMax;
    this.update();
    return best;
  }

  // Hold the joints where they are: solver, filter and drives all start from here.
  hold() {
    this.prev1 = this.theta.slice();
    this.prev2 = this.theta.slice();
    this.ik = this.theta.slice();
    this.ikf = this.theta.slice();
    this.omega.fill(0);
  }

  // Once a frame: solve for where the joints should be, then drive them there.
  solve(target: THREE.Vector3, dir: THREE.Vector3, dt: number) {
    this.solveIK(target, dir);
    this.drive(dt);
    let j = 0;
    for (let i = 0; i < 7; i++) j += Math.abs(this.theta[i] - 2 * this.prev1[i] + this.prev2[i]);
    this.jerk += j;
    this.frames++;
    this.prev2 = this.prev1;
    this.prev1 = this.theta.slice();
  }

  private solveIK(target: THREE.Vector3, dir: THREE.Vector3, iterations = 3) {
    const Jm: number[][] = Array.from({ length: 6 }, () => new Array(7).fill(0));
    const e = new Array(6).fill(0);
    const origins = Array.from({ length: 7 }, () => new THREE.Vector3());
    const axes = Array.from({ length: 7 }, () => new THREE.Vector3());
    const col = new THREE.Vector3(), d = new THREE.Vector3(), cp = new THREE.Vector3(), cq = new THREE.Vector3();
    const D = this.clearance;
    for (let k = 0; k < iterations; k++) {
      this.update(this.ik);
      this.tcp(_p);
      this.approach(_z);
      e[0] = target.x - _p.x; e[1] = target.y - _p.y; e[2] = target.z - _p.z;
      _a.crossVectors(_z, dir).multiplyScalar(ORI_WEIGHT);
      e[3] = _a.x; e[4] = _a.y; e[5] = _a.z;
      for (let i = 0; i < 7; i++) {
        const L = this.links[i + 1];
        _o.setFromMatrixPosition(L.matrixWorld);
        _m.extractRotation(L.matrixWorld);
        _a.set(0, 0, 1).applyMatrix4(_m);
        origins[i].copy(_o);
        axes[i].copy(_a);
        const c = _o.subVectors(_p, _o).cross(_a).negate(); // a × (p − o)
        Jm[0][i] = c.x; Jm[1][i] = c.y; Jm[2][i] = c.z;
        Jm[3][i] = _a.x * ORI_WEIGHT; Jm[4][i] = _a.y * ORI_WEIGHT; Jm[5][i] = _a.z * ORI_WEIGHT;
      }
      // Δθ = Jᵀ (J Jᵀ + λ² I)⁻¹ e
      const A: number[][] = [];
      for (let r = 0; r < 6; r++) {
        A.push([]);
        for (let c = 0; c < 6; c++) {
          let sum = r === c ? LAMBDA * LAMBDA : 0;
          for (let i = 0; i < 7; i++) sum += Jm[r][i] * Jm[c][i];
          A[r].push(sum);
        }
      }
      const x = solve6(A, e.slice());
      const dq = new Array(7).fill(0);
      for (let i = 0; i < 7; i++) {
        for (let r = 0; r < 6; r++) dq[i] += Jm[r][i] * x[r];
        dq[i] += (READY[i] - this.ik[i]) * 0.01; // a gentle pull toward a natural pose
      }
      // Keep clear of the other arms: wherever one of this arm's capsules comes within the
      // clearance of another arm's, push it away at the closest point, through the joints that
      // move it (Jacobian transpose).
      for (const c of this.caps) {
        if (c.joints === 0) continue;
        for (const o of this.obstacles) {
          const reach = c.r + o.r + D;
          // Quick reject on the segments' bounding spheres.
          if (_m0(c, o) > reach) continue;
          closestOnSegments(c.a, c.b, o.a, o.b, cp, cq);
          d.subVectors(cp, cq);
          const l = d.length(), gap = l - c.r - o.r;
          if (gap >= D || l < 1e-8) continue;
          // Eases in from nothing at the clearance, so the push never switches on abruptly.
          const f = (D - gap) / D; // and keeps growing past contact
          d.multiplyScalar((f * f * D) / l);
          for (let j = 0; j < c.joints; j++) {
            col.subVectors(cp, origins[j]);
            col.crossVectors(axes[j], col);
            dq[j] += AVOID_GAIN * col.dot(d);
          }
        }
      }
      // And clear of itself: where two of its own links come closer than they sit in the ready
      // pose, push the outer one away from the inner through the joints between them.
      for (const { i, j, allow } of this.selfPairs) {
        const ci = this.caps[i], cj = this.caps[j];
        // The capsules hold the spheres, so skip pairs whose capsules are well apart.
        if (closestOnSegments(ci.a, ci.b, cj.a, cj.b, cp, cq) - ci.r - cj.r > D) continue;
        const gap = this.selfGap(i, j, cp, cq) - allow;
        d.subVectors(cq, cp);
        const l = d.length();
        if (gap >= D || l < 1e-8) continue;
        const f = (D - gap) / D;
        d.multiplyScalar((f * f * D) / l);
        for (let k = ci.joints; k < cj.joints; k++) {
          col.subVectors(cq, origins[k]);
          col.crossVectors(axes[k], col);
          dq[k] += SELF_GAIN * col.dot(d);
        }
      }
      for (let i = 0; i < 7; i++) {
        const step = THREE.MathUtils.clamp(dq[i] * this.gain, -this.stepMax, this.stepMax);
        this.ik[i] = THREE.MathUtils.clamp(this.ik[i] + step, JOINTS[i].lo, JOINTS[i].hi);
      }
    }
  }

  // Each joint's inertia as the drive sees it, at the current pose: every link (and the payload)
  // it carries, by mass and distance from its axis, plus the link's own inertia and the armature.
  private inertias() {
    this.update();
    const s = this.scale, I: number[] = [];
    const tip = this.tcp(new THREE.Vector3());
    for (let j = 0; j < 7; j++) {
      const L = this.links[j + 1];
      _o.setFromMatrixPosition(L.matrixWorld);
      _a.setFromMatrixColumn(L.matrixWorld, 2).normalize();
      let sum = ARMATURE[j];
      for (let k = j; k < 7; k++) {
        const link = LINKS[k];
        this.links[k + 1].localToWorld(_c.copy(link.c)).sub(_o).divideScalar(s);
        sum += link.m * _c.cross(_a).lengthSq() + link.i;
      }
      _c.copy(tip).sub(_o).divideScalar(s);
      sum += this.payload * _c.cross(_a).lengthSq();
      I.push(sum);
    }
    return I;
  }

  private drive(dt: number) {
    const I = this.inertias();
    const h = dt / SUBSTEPS;
    const k = this.smooth > 0 ? 1 - Math.exp(-dt / this.smooth) : 1;
    for (let i = 0; i < 7; i++) this.ikf[i] += (this.ik[i] - this.ikf[i]) * k;
    for (let n = 0; n < SUBSTEPS; n++) {
      for (let i = 0; i < 7; i++) {
        const jt = JOINTS[i], q = this.theta[i];
        // The spring, with its damping taken implicitly (the drives are far too stiff for an
        // explicit step), then held to the joint's torque limit.
        const spring = jt.kp * (this.ikf[i] - q);
        const w = (this.omega[i] + (h * spring) / I[i]) / (1 + (h * jt.kd) / I[i]);
        const torque = THREE.MathUtils.clamp((I[i] * (w - this.omega[i])) / h, -jt.effort, jt.effort);
        let omega = this.omega[i] + (h * torque) / I[i];
        // Velocity limit, tightened near each end stop so the joint can always brake in time.
        const vmax = jt.vmax * this.vscale;
        const up = Math.min(vmax, Math.max(0, Math.sqrt(Math.max(0, 2 * jt.decel * (jt.hi - q))) - jt.voff));
        const down = Math.min(vmax, Math.max(0, Math.sqrt(Math.max(0, 2 * jt.decel * (q - jt.lo))) - jt.voff));
        omega = THREE.MathUtils.clamp(omega, -down, up);
        this.omega[i] = omega;
        this.theta[i] = THREE.MathUtils.clamp(q + h * omega, jt.lo, jt.hi);
      }
    }
    this.update();
  }
}

const _ca = new THREE.Vector3(), _cb = new THREE.Vector3();
// Lower bound on the distance between two capsules' segments, from their bounding spheres.
function _m0(c: Capsule, o: Capsule) {
  _ca.addVectors(c.a, c.b).multiplyScalar(0.5);
  _cb.addVectors(o.a, o.b).multiplyScalar(0.5);
  return _ca.distanceTo(_cb) - 0.5 * (c.a.distanceTo(c.b) + o.a.distanceTo(o.b));
}

// Closest points between segments p1–q1 and p2–q2 (Ericson, Real-Time Collision Detection 5.1.9).
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _r = new THREE.Vector3();
export function closestOnSegments(p1: THREE.Vector3, q1: THREE.Vector3, p2: THREE.Vector3, q2: THREE.Vector3, c1: THREE.Vector3, c2: THREE.Vector3) {
  _d1.subVectors(q1, p1); _d2.subVectors(q2, p2); _r.subVectors(p1, p2);
  const a = _d1.dot(_d1), e = _d2.dot(_d2), f = _d2.dot(_r);
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) { s = t = 0; }
  else if (a <= 1e-12) { s = 0; t = THREE.MathUtils.clamp(f / e, 0, 1); }
  else {
    const c = _d1.dot(_r);
    if (e <= 1e-12) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); }
    else {
      const b = _d1.dot(_d2), den = a * e - b * b;
      s = den !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((b - c) / a, 0, 1); }
    }
  }
  c1.copy(p1).addScaledVector(_d1, s);
  c2.copy(p2).addScaledVector(_d2, t);
  return c1.distanceTo(c2);
}

// Gaussian elimination with partial pivoting.
export function solve6(A: number[][], b: number[]) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r];
    for (let k = r + 1; k < n; k++) sum -= A[r][k] * x[k];
    x[r] = sum / A[r][r];
  }
  return x;
}
