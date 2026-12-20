// The hard mechanics under the shells. Same units and axes as shells.ts (y down), flipped here on the way out.
import * as THREE from 'three/webgpu';
import { detail, type P2 } from './sdf';
import type { P3 } from './limb';

/** `steel` is the pale one: it stays light in the shade, where `metal` and `bright` go dark. */
export type Finish = 'frame' | 'metal' | 'bright' | 'brass' | 'dark' | 'steel';
export type Piece = { finish: Finish; geometry: THREE.BufferGeometry };
const v = ([x, y, z]: P3) => new THREE.Vector3(x, -y, z);

/** Collects pieces, so each part below reads as a list of what it's made from. */
export class Kit {
  pieces: Piece[] = [];
  add(finish: Finish, geometry: THREE.BufferGeometry) { this.pieces.push({ finish, geometry }); return this; }

  /** A plate cut from an outline, with bevelled edges. Seen from the side [z, y] between two x, or from the front [x, y] between two z. */
  plate(finish: Finish, seen: 'side' | 'front', p: P2[], from: number, to: number, bevel = 2, slots: number[][] = []) {
    if (detail.hollow) return this;
    const shape = new THREE.Shape(p.map(([a, b]) => new THREE.Vector2(a, -b)));
    for (const [x, y, w, h] of slots) {
      const r = w / 2, hole = new THREE.Path();
      hole.absarc(x + r, -(y + r), r, 0, Math.PI, false);
      hole.absarc(x + r, -(y + h - r), r, Math.PI, Math.PI * 2, false);
      hole.closePath();
      shape.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth: to - from - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelOffset: -bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 10 });
    g.translate(0, 0, bevel);
    if (seen === 'side') g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0))).translate(to, 0, 0);
    else g.translate(0, 0, from);
    return this.add(finish, g);
  }

  /** A turned part: [distance along, radius] pairs spun round the line from a towards b. */
  turned(finish: Finish, a: P3, b: P3, steps: P2[], sides = 40) {
    if (detail.hollow) return this;
    sides = Math.max(10, Math.round(sides / detail.coarse));
    const from = v(a), axis = v(b).sub(from).normalize(), pts = steps.map(([at, r]) => new THREE.Vector2(r, at));
    const flatShaded: THREE.Vector2[] = [];
    pts.forEach((p, i) => { flatShaded.push(p); if (i && i < pts.length - 1) flatShaded.push(p.clone()); }); // keep the steps crisp
    const g = new THREE.LatheGeometry(flatShaded, sides);
    crispLathe(g, flatShaded.length, sides);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis)).translate(from.x, from.y, from.z);
    return this.add(finish, g);
  }
  /** A drum with chamfered rims, standing across the leg from x0 to x1. */
  drum(finish: Finish, [z, y]: P2, x0: number, x1: number, r: number, c = 2) {
    const l = x1 - x0;
    return this.turned(finish, [x0, y, z], [x1, y, z], [[0, 0], [0, r - c], [c, r], [l - c, r], [l, r - c], [l, 0]], 56);
  }
  bolts(finish: Finish, [z, y]: P2, ring: number, n: number, x0: number, x1: number, r: number) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.3;
      this.turned(finish, [x0, y + Math.sin(a) * ring, z + Math.cos(a) * ring], [x1, y + Math.sin(a) * ring, z + Math.cos(a) * ring], [[0, 0], [0, r], [Math.abs(x1 - x0) - 0.8, r], [Math.abs(x1 - x0), r - 0.8], [Math.abs(x1 - x0), 0]], 6);
    }
    return this;
  }
  /** A cylinder from a with a bright rod out to b, pinned at both ends. */
  piston(a: P3, b: P3, w: number, share = 0.5) {
    const l = v(a).distanceTo(v(b)), r = w / 2, m = l * share, c = Math.min(2, r * 0.25);
    this.turned('metal', a, b, [[w * 0.35, 0], [w * 0.35, r - c], [w * 0.35 + c, r], [m - 10, r], [m - 10, 0]]);
    this.turned('frame', a, b, [[m - 11, 0], [m - 11, r * 1.2 - c], [m - 11 + c, r * 1.2], [m - c, r * 1.2], [m, r * 1.2 - c], [m, 0]]);
    this.turned('frame', a, b, [[w * 0.4 + 6, 0], [w * 0.4 + 6, r * 1.17], [w * 0.4 + 14, r * 1.17], [w * 0.4 + 14, 0]]);
    this.turned('bright', a, b, [[m - 2, 0], [m - 2, r * 0.46], [l - w * 0.3, r * 0.46], [l - w * 0.3, 0]]);
    this.turned('frame', a, b, [[l - w * 0.75, 0], [l - w * 0.75, r * 0.68], [l - w * 0.3, r * 0.68], [l - w * 0.3, 0]]);
    for (const [p, k] of [[a, 0.52], [b, 0.46]] as [P3, number][]) {
      this.drum('frame', [p[2], p[1]], p[0] - w * 0.36, p[0] + w * 0.36, w * k, 1.5);
      this.drum('bright', [p[2], p[1]], p[0] - w * 0.46, p[0] + w * 0.46, w * 0.2, 1);
    }
    return this;
  }
  /** A ribbed hose through points. */
  hose(finish: Finish, points: P3[], r: number) {
    if (detail.hollow) return this;
    const curve = new THREE.CatmullRomCurve3(points.map(v)), n = Math.round(curve.getLength() / (1.1 * detail.coarse)), round = Math.round(12 / detail.coarse), g = new THREE.TubeGeometry(curve, n, r, round);
    const p = g.attributes.position as THREE.BufferAttribute, c = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      curve.getPointAt(i / n, c);
      const k = i % 5 === 0 ? 0.8 : i % 5 === 1 || i % 5 === 4 ? 0.96 : 1.03;
      for (let j = 0; j <= round; j++) { const o = i * (round + 1) + j; q.fromBufferAttribute(p, o).sub(c).multiplyScalar(k).add(c); p.setXYZ(o, q.x, q.y, q.z); }
    }
    g.computeVertexNormals();
    return this.add(finish, g);
  }
}
/** Normals for a lathe whose steps were doubled up: each band gets its own, so corners stay hard. */
function crispLathe(g: THREE.BufferGeometry, rows: number, sides: number) {
  const p = g.attributes.position as THREE.BufferAttribute, n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i <= sides; i++) for (let j = 0; j + 1 < rows; j += 2) {
    const a = i * rows + j, b = a + 1, phi = (i / sides) * Math.PI * 2;
    const ra = Math.hypot(p.getX(a), p.getZ(a)), rb = Math.hypot(p.getX(b), p.getZ(b)), dy = p.getY(b) - p.getY(a), dr = rb - ra, l = Math.hypot(dy, dr) || 1;
    for (const k of [a, b]) n.setXYZ(k, (Math.sin(phi) * dy) / l, -dr / l, (Math.cos(phi) * dy) / l);
  }
}

/** The knee: a bolted drum each side of a frame block. */
export function kneeJoint(k: Kit) {
  k.plate('frame', 'side', [[12, -66], [-22, -60], [-62, -38], [-94, 35], [-80, 70], [36, 70], [48, 20], [44, -50]], -38, 38, 4);
  for (const s of [1, -1]) {
    const x = (a: number, b: number): [number, number] => (s > 0 ? [a, b] : [-b, -a]);
    k.drum('metal', [0, 0], ...x(34, 49), 45, 3).drum('frame', [0, 0], ...x(45, 53), 27, 2).drum('metal', [0, 0], ...x(50, 57), 17, 2);
    k.bolts('dark', [0, 0], 36, 10, s * 47, s * 51, 3.4);
    k.plate('dark', 'side', [[-8, -2], [8, -2], [8, 2], [-8, 2]], ...x(55, 58), 0.5).plate('dark', 'side', [[-2, -8], [2, -8], [2, 8], [-2, 8]], ...x(55, 58), 0.5);
    k.drum('metal', [-66, 30], ...x(36, 43), 10, 1.5).drum('dark', [-66, 30], ...x(40, 44), 4, 0.5);
    for (let i = 0; i < 9; i++) { // cooling teeth round the top
      const a = -1.62 - i * 0.16, c = Math.cos(a), t = Math.sin(a), p = (r: number, o: number) => [c * r - t * o, t * r + c * o];
      k.plate('metal', 'side', [p(52, -2.4), p(62, -2.4), p(62, 2.4), p(52, 2.4)], ...x(36, 41), 0.6);
    }
  }
  k.plate('metal', 'front', [[-40, -14], [46, -14], [46, 26], [-40, 26]], -92, -60, 3);
  for (const x of [-27, -9, 9, 27]) k.plate('frame', 'front', [[x, -13], [x + 5, -13], [x + 5, 25], [x, 25]], -95, -86, 1);
  return k;
}

/** Everything that moves with the shin: the knee joint, the bone, the pistons and the ankle lever. */
export function legWorks() {
  const k = kneeJoint(new Kit());
  // The bone: slotted from the side and from behind, slim where the shin is.
  k.plate('frame', 'side', [[-34, 60], [24, 60], [22, 300], [1, 345], [-34, 345]], -13, 13, 2.5, [[-12, 210, 14, 56]]);
  k.plate('frame', 'side', [[-34, 280], [1, 280], [1, 560], [-26, 560], [-26, 420]], -7, 11, 2.5, [[-17, 290, 10, 56], [-17, 375, 10, 50], [-17, 450, 10, 56]]);
  k.plate('frame', 'front', [[-30, 60], [30, 60], [26, 290], [14, 360], [13, 480], [20, 566], [-20, 566], [-9, 480], [-10, 360], [-28, 290]], -38, -24, 2.5, [[-5, 290, 12, 60], [-4, 372, 12, 46], [-4, 462, 12, 70]]);
  k.plate('dark', 'front', [[-10, 280], [12, 280], [9, 545], [-6, 545]], -27, -20, 1);
  // The bracket the pistons hang from, and the clamp that steadies their rods.
  k.plate('metal', 'front', [[-46, 196], [56, 196], [56, 226], [44, 244], [-40, 244], [-46, 232]], -84, -26, 3);
  k.piston([34, 238, -66], [26, 566, -74], 27, 0.56).piston([-30, 238, -66], [-26, 566, -74], 25, 0.5);
  k.plate('metal', 'front', [[-42, 432], [44, 432], [36, 450], [-34, 450]], -78, -62, 2).plate('metal', 'side', [[-66, 434], [-20, 434], [-20, 448], [-66, 448]], -8, 8, 2);
  k.piston([2, 300, -42], [2, 432, -62], 14, 0.5);
  // The hose runs down the outer side, clear of the pistons.
  k.hose('brass', [[8, 56, -60], [12, 120, -58], [18, 200, -54], [15, 300, -46], [8, 380, -50], [10, 450, -50], [16, 520, -40], [22, 566, -22]], 4.2);
  // Ankle: the lever the pistons push on, and the joint.
  k.plate('metal', 'side', [[-92, 552], [-20, 552], [14, 574], [14, 602], [-30, 620], [-92, 588]], -38, -15, 3).plate('metal', 'side', [[-92, 552], [-20, 552], [14, 574], [14, 602], [-30, 620], [-92, 588]], 15, 38, 3);
  k.drum('metal', [-74, 568], -42, 42, 11, 1.5).drum('frame', [0, 590], -56, 56, 33, 3).drum('metal', [0, 590], -60, 60, 24, 2).drum('frame', [0, 590], -64, 64, 9, 1.5);
  for (const s of [1, -1]) k.bolts('dark', [0, 590], 17, 6, s * 58, s * 62, 2.6);
  return k.pieces;
}

/** Everything that stays with the foot. The ankle joint is at 0,0 and the ground at 166. */
export function footWorks() {
  const k = new Kit();
  k.plate('frame', 'side', [[-70, 40], [-34, 10], [14, 16], [50, 64], [70, 112], [112, 128], [126, 150], [60, 150], [34, 122], [-6, 104], [-34, 88], [-72, 96]], -14, 14, 3);
  k.plate('frame', 'side', [[-60, 48], [-30, 24], [10, 28], [40, 70], [56, 108], [30, 112], [-6, 96], [-34, 80], [-60, 84]], -26, 26, 3);
  for (const s of [1, -1]) k.bolts('dark', [-12, 62], 13, 4, s * 25, s * 28, 3);
  k.plate('metal', 'side', [[52, 134], [108, 134], [126, 150], [126, 165], [40, 165], [40, 144]], -44, 46, 3);
  for (const x of [34, -32]) k.piston([x, 52, -38], [x, 144, 54], 14, 0.5);
  k.hose('brass', [[20, 4, -10], [30, 24, 14], [34, 50, 32], [32, 84, 54]], 3.6);
  return k.pieces;
}
