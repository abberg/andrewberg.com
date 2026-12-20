// How one mech melts into the next. For every pair of matching parts there's a shape halfway between the two, and both
// parts know where each of their points lands on it. The old part flows into that shape, the new one takes its place
// there, where the two can't be told apart, and flows out of it into its own.
import * as THREE from 'three/webgpu';
import { poseOf, type Segment } from './body';
import type { Colour } from './limb';
import type { Sampled } from './sdf';
import { arrival } from './track';

/** One shell of a mech as it stands: which mesh its points are in and where, and the canvas its strokes are on. */
export type Piece = { segment: number; name: string; colour: Colour; field?: Sampled; mesh: number; start: number; count: number; canvas: number; /** It's cut down the middle, and the points of its cut faces start here. */ cut?: number };
/** What's kept of a mech to melt it into the next. `of` is the canvas each stroke is on. */
export type Cast = { seed: number; body: Segment[]; stood: THREE.Matrix4[]; pieces: Piece[]; positions: Float32Array[]; strokes?: Float32Array; of?: Int16Array };
/** How far each point goes to get to the halfway shape, with the way it faces there packed into the fourth number, or 0 if it keeps its own: four for each point of each shell mesh, and twelve for each stroke, for its tail, bow and head. */
export type Melt = { meshes: Float32Array[]; strokes?: Float32Array };

const HANDS = ['hand', 'fist', 'claw cuff', 'club cuff'], SHOULDERS = ['shoulder', 'stump', 'fin'];
/** Which parts of two mechs stand in for each other, whatever kind they are: one name for each segment. */
function groups(body: Segment[]) {
  let hand = '', skirts = 0;
  const at = new THREE.Vector3(), side = (s: Segment) => (at.setFromMatrixPosition(s.frame).x > 0 ? 'left' : 'right');
  return body.map((s) => {
    const name = s.name.replace(/^(left|right) /, '');
    if (HANDS.includes(name)) return (hand = `${side(s)} hand`);
    if (SHOULDERS.includes(name)) return `${side(s)} shoulder`;
    if (/finger|thumb|talon|club/.test(name)) return hand;
    if (name === 'ribs') return 'chest';
    // What's added on changes on its own: into the same thing on the next mech where it has one, and where it hasn't, away into the place it's fixed.
    if (name === 'antenna' || name === 'overlay') return `${side(s)} ${name}`;
    if (name === 'skirt') return `${skirts++} skirt`;
    if (name === 'tank' || name === 'shield') return s.name;
    if (name === 'toes') return s.name.replace('toes', 'foot');
    return s.name;
  });
}
/** When each group is taken over, as how far out from the hips it is. */
const MOMENT: Record<string, number> = { hand: 0.82, shoulder: 0.42, foot: 0.85, overlay: 0.42, antenna: 0.4, tank: 0.36, skirt: 0.1, shield: 0.64 };

/** A field standing in the world halfway through a change, and the box its shape is in. */
type Placed = { field: Sampled; into: THREE.Matrix4; scale: number; box: THREE.Box3 };
/** Distances on a block of points, `n` of them each way. */
type Block = { from: number[]; n: number[]; cell: number };

/** Fills in how far each point is from the ones that are known, as ever lower numbers. */
function measured(s: Float32Array, known: Uint8Array, [nx, ny, nz]: number[], cell: number) {
  const Y = nx, Z = nx * ny;
  for (let pass = 0; pass < 8; pass++) {
    const I = pass & 1, J = pass & 2, K = pass & 4;
    for (let c = 0; c < nz; c++) for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++) {
      const i = I ? nx - 1 - a : a, j = J ? ny - 1 - b : b, k = K ? nz - 1 - c : c, o = i + j * Y + k * Z;
      if (known[o]) continue;
      let x = -Math.max(i ? s[o - 1] : -1e6, i < nx - 1 ? s[o + 1] : -1e6), y = -Math.max(j ? s[o - Y] : -1e6, j < ny - 1 ? s[o + Y] : -1e6), z = -Math.max(k ? s[o - Z] : -1e6, k < nz - 1 ? s[o + Z] : -1e6), t;
      if (x > y) { t = x; x = y; y = t; } if (y > z) { t = y; y = z; z = t; } if (x > y) { t = x; x = y; y = t; }
      let v = x + cell;
      if (v > y) { v = (x + y + Math.sqrt(Math.max(0, 2 * cell * cell - (x - y) ** 2))) / 2; if (v > z) { const sum = x + y + z; v = (sum + Math.sqrt(Math.max(0, sum * sum - 3 * (x * x + y * y + z * z - cell * cell)))) / 3; } }
      if (-v > s[o]) s[o] = -v;
    }
  }
}

/** Keeps the biggest piece of a shape. Anything cut off from it would be left floating, so it's taken away, and what was headed there goes to the rest instead. */
function whole(m: Float32Array, n: number[], cell: number) {
  const steps = [1, n[0], n[0] * n[1]], piece = new Uint16Array(m.length), sizes = [0];
  for (let first = 0; first < m.length; first++) {
    if (m[first] >= 0 || piece[first]) continue;
    const id = sizes.length, todo = [first];
    piece[first] = id; sizes.push(0);
    while (todo.length) { const o = todo.pop()!; sizes[id]++; for (const step of steps) for (const p of [o - step, o + step]) if (p >= 0 && p < m.length && m[p] < 0 && !piece[p]) { piece[p] = id; todo.push(p); } }
  }
  if (sizes.length < 3) return;
  const main = sizes.indexOf(Math.max(...sizes)), known = new Uint8Array(m.length), s = new Float32Array(m.length).fill(-1e6);
  // Its own points and the ones just outside them stay as they are, and the rest is measured from those.
  for (let o = 0; o < m.length; o++) if (piece[o] === main || (!piece[o] && steps.some((step) => piece[o - step] === main || piece[o + step] === main))) { known[o] = 1; s[o] = -m[o]; }
  measured(s, known, n, cell);
  for (let o = 0; o < m.length; o++) if (!known[o]) m[o] = Math.min(-s[o], 1e5);
}

/** Some shells as one solid: closed over, so their seams and hollows are filled in and only their outside is left. */
function solid(parts: Placed[], { from, n, cell }: Block, close: number) {
  const [nx, ny, nz] = n, d = new Float32Array(nx * ny * nz).fill(1e6), up = [0, 0, 0], Y = nx, Z = nx * ny, count = d.length;
  for (const { field, into: { elements: e }, scale, box } of parts) {
    for (let k = 0, o = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) {
      const x = from[0] + i * cell, y = from[1] + j * cell, z = from[2] + k * cell;
      const off = Math.hypot(Math.max(box.min.x - x, 0, x - box.max.x), Math.max(box.min.y - y, 0, y - box.max.y), Math.max(box.min.z - z, 0, z - box.max.z));
      if (off >= d[o]) continue;
      // A good way off, the distance to its box will do.
      const v = off > close + cell * 3 ? off : field(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14], up) * scale;
      if (v < d[o]) d[o] = v;
    }
  }
  // Everywhere a ball this big can get to from outside is outside.
  const out = new Uint8Array(count), todo = [0];
  out[0] = 1;
  while (todo.length) {
    const o = todo.pop()!, i = o % nx, j = Math.floor(o / Y) % ny, k = Math.floor(o / Z);
    for (const [p, there] of [[o - 1, i > 0], [o + 1, i < nx - 1], [o - Y, j > 0], [o + Y, j < ny - 1], [o - Z, k > 0], [o + Z, k < nz - 1]] as [number, boolean][]) if (there && !out[p] && d[p] > close) { out[p] = 1; todo.push(p); }
  }
  // The rest is measured inwards from there.
  const s = new Float32Array(count);
  for (let o = 0; o < count; o++) s[o] = out[o] ? d[o] - close : -1e6;
  measured(s, out, [nx, ny, nz], cell);
  for (let o = 0; o < count; o++) s[o] = Math.max(s[o], -1e5) + close;
  return s;
}

/** The shape halfway between two solids, ready to land points on. */
function midway(a: Float32Array, b: Float32Array | undefined, { from, n, cell }: Block) {
  const [nx, ny, nz] = n, Y = nx, Z = nx * ny, m = new Float32Array(a.length);
  let least = Infinity;
  for (let o = 0; o < m.length; o++) { m[o] = b ? (a[o] + b[o]) / 2 : a[o]; least = Math.min(least, m[o]); }
  if (least > -12) for (let o = 0; o < m.length; o++) m[o] -= least + 24; // they hardly overlap, so it's fattened
  for (const step of [1, Y, Z, 1, Y, Z]) { const was = m.slice(); for (let o = step; o < m.length - step; o++) m[o] = (was[o - step] + 2 * was[o] + was[o + step]) / 4; }
  whole(m, n, cell);
  const slope = new Float32Array(m.length * 3);
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const o = i + j * Y + k * Z; [1, Y, Z].forEach((step, c) => { slope[o * 3 + c] = (m[o + step] - m[o - step]) / (2 * cell); }); }
  /** Takes a point to the surface, or `deep` inside it, and says which way is out there. */
  return (p: number[], deep: number, out: number[]) => {
    for (let turn = 0; ; turn++) {
      const f = p.map((v, c) => Math.min(n[c] - 2.001, Math.max(1, (v - from[c]) / cell))), i = f.map(Math.floor), [x, y, z] = f.map((v, c) => v - i[c]), o = i[0] + i[1] * Y + i[2] * Z;
      let d = deep; out[0] = out[1] = out[2] = 0;
      for (let k = 0; k < 8; k++) {
        const w = (k & 1 ? x : 1 - x) * (k & 2 ? y : 1 - y) * (k & 4 ? z : 1 - z), q = o + (k & 1) + (k & 2 ? Y : 0) + (k & 4 ? Z : 0);
        d += m[q] * w; for (let c = 0; c < 3; c++) out[c] += slope[q * 3 + c] * w;
      }
      const l = Math.hypot(out[0], out[1], out[2]) || 1;
      if (Math.abs(d) < 0.3 || turn > 24 || l < 0.02) { for (let c = 0; c < 3; c++) out[c] /= l; return; }
      const s = (Math.max(-80, Math.min(80, d / Math.max(l, 0.4))) / l) * (turn < 6 ? 1 : 0.55); // shorter steps once it's clear it's going back and forth
      for (let c = 0; c < 3; c++) p[c] -= out[c] * s;
    }
  };
}

/** A direction in one number: folded onto a square, 12 bits each way. meshes.ts unfolds it. */
export function packed(x: number, y: number, z: number) {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
  return Math.round((u * 0.5 + 0.5) * 4095) * 4096 + Math.round((v * 0.5 + 0.5) * 4095) + 1;
}

/** The shells that make the outside of a part, and how far under the halfway shape the rest end up. */
const main = (p: Piece) => p.colour !== 'dark' && p.colour !== 'hollow';
const deep = (p: Piece) => (main(p) ? 0 : /lining|skull/.test(p.name) ? 2 : 14);

/** Where a part that the other mech lacks draws in to, or grows out of: the place it's fixed to its mech. */
function rootOf(group: string, cast: Cast, named: string[], pose: THREE.Matrix4[], pieces: Piece[]) {
  const at = (name: string) => new THREE.Vector3().setFromMatrixPosition(pose[cast.body.findIndex((s) => s.name === name)]);
  // A shoulder goes into the top of its arm, and so does a plate hung on it, as the pad it hangs from may be drawing in too.
  if (/shoulder$|overlay$/.test(group)) return at(group.replace(/shoulder|overlay/, 'upper arm'));
  if (group === 'tank') return at('chest');
  const s = named.indexOf(group), back = cast.stood[s].clone().invert(), box = new THREE.Box3(), v = new THREE.Vector3();
  if (/antenna$|shield$/.test(group)) for (const p of pieces) if (p.segment === s) { const from = cast.positions[p.mesh]; for (let k = p.start; k < p.start + p.count; k += 3) box.expandByPoint(v.fromArray(from, k * 3).applyMatrix4(back)); }
  // A vane's foot is at its low end; a shield is carried on posts behind its middle; a hung plate is drawn from its hinge.
  const root = /antenna$/.test(group) ? new THREE.Vector3(0, box.min.y, 0) : /shield$/.test(group) ? new THREE.Vector3((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.min.z - 40) : new THREE.Vector3();
  root.applyMatrix4(pose[s]);
  // A shield goes into the forearm that carries it: the nearest place on the arm's own line, which is inside whatever shape the arm has by then.
  const arm = /shield$/.test(group) ? cast.body.findIndex((b) => b.name === group.replace('shield', 'forearm')) : -1;
  if (arm >= 0) { const o = new THREE.Vector3().setFromMatrixPosition(pose[arm]), y = new THREE.Vector3().setFromMatrixColumn(pose[arm], 1).normalize(); return o.addScaledVector(y, root.sub(o).dot(y)); }
  return root;
}

/** Where the points of two mechs meet. `poses(t)`: how the segments of each stand that far through the change. */
export function melted(a: Cast, b: Cast, poses: (t: number) => [THREE.Matrix4[], THREE.Matrix4[]]): [Melt, Melt] {
  const casts = [a, b], named = casts.map((c) => groups(c.body)), melts = casts.map((c): Melt => ({ meshes: c.positions.map((p) => new Float32Array((p.length / 3) * 4)), strokes: c.strokes && new Float32Array((c.strokes.length / 16) * 12) }));
  const stood = new Map<number, [THREE.Matrix4[], THREE.Matrix4[]]>(), on = casts.map((c) => { const l: number[][] = []; c.of?.forEach((k, i) => (l[k] ??= []).push(i)); return l; });
  for (const group of new Set([...named[0], ...named[1]])) {
    const t = arrival(MOMENT[group.replace(/^.* /, '')] ?? 0.4), pose = stood.get(t) ?? poses(t);
    stood.set(t, pose);
    // From where each segment stands to where it is at that moment.
    const moved = casts.map((c, i) => c.body.map((_, s) => (named[i][s] === group ? pose[i][s].clone().multiply(c.stood[s].clone().invert()) : undefined)));
    const here = casts.map((c, i) => c.pieces.filter((p) => p.field && named[i][p.segment] === group));
    if (!here[0].length && !here[1].length) continue;
    // The same part twice, at any size, has nothing to do.
    if (here[0].length === here[1].length && here[0].every((p, k) => p.name === here[1][k].name && p.count === here[1][k].count)) continue;
    // Two vanes are the same blade, and are kept as long as each other and standing the same way all through: one just takes the other's place.
    if (/antenna$/.test(group) && here[0].length && here[1].length) continue;
    const placed = (i: number): Placed[] => here[i].filter((p) => main(p) || p.name === 'skull').map((p) => {
      const go = moved[i][p.segment]!, m = go.clone().multiply(casts[i].body[p.segment].frame), box = new THREE.Box3(), at = new THREE.Vector3(), from = casts[i].positions[p.mesh];
      for (let v = p.start; v < p.start + p.count; v += 3) box.expandByPoint(at.fromArray(from, v * 3).applyMatrix4(go));
      return { field: p.field!, into: m.clone().invert(), scale: Math.cbrt(Math.abs(m.determinant())), box: box.expandByScalar(2) };
    });
    const parts = [placed(0), placed(1)], all = new THREE.Box3();
    for (const { box } of parts.flat()) all.union(box);
    // Big enough to close the part's openings, but a hand keeps the gaps between its fingers.
    const bulk = all.getSize(new THREE.Vector3()), close = /hand/.test(group) ? 26 : Math.max(40, Math.min(bulk.x, bulk.y, bulk.z) * (/foot/.test(group) ? 0.2 : 0.42)), size = all.expandByScalar(close * 2 + 30).getSize(new THREE.Vector3()), cell = Math.max(9, Math.cbrt((size.x * size.y * size.z) / (/chest/.test(group) ? 250000 : 120000))), block: Block = { from: all.min.toArray(), n: size.toArray().map((v) => Math.ceil(v / cell) + 1), cell };
    // Where one has no shells, the other's draw in to the joint. Thin plates and tanks do the same even when both have them: halfway between two plates that don't overlap is nothing at all, somewhere in the air, so each goes into its own fixing and the next comes out of its own.
    const bare = parts.findIndex((p) => !p.length), apart = /tank|skirt|shield|overlay/.test(group);
    const into = (i: number) => {
      const c = rootOf(group, casts[i], named[i], pose[i], here[i]).toArray(), ball = new Float32Array(block.n[0] * block.n[1] * block.n[2]);
      for (let z = 0, o = 0; z < block.n[2]; z++) for (let y = 0; y < block.n[1]; y++) for (let x = 0; x < block.n[0]; x++, o++) ball[o] = Math.hypot(block.from[0] + x * cell - c[0], block.from[1] + y * cell - c[1], block.from[2] + z * cell - c[2]) - 40;
      return midway(ball, undefined, block);
    };
    let lands: ReturnType<typeof midway>[];
    if (bare < 0 && !apart) { const land = midway(solid(parts[0], block, close), solid(parts[1], block, close), block); lands = [land, land]; }
    else lands = [0, 1].map((i) => (parts[i].length ? into(i) : undefined!));
    for (const i of [0, 1]) for (const p of here[i]) {
      const land = lands[i];
      const go = moved[i][p.segment]!, back = go.clone().invert().elements, e = go.elements, q = [0, 0, 0], n = [0, 0, 0], goal = [0, 0, 0];
      const send = (x: number, y: number, z: number) => {
        q[0] = e[0] * x + e[4] * y + e[8] * z + e[12]; q[1] = e[1] * x + e[5] * y + e[9] * z + e[13]; q[2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        land(q, deep(p), n);
        for (let k = 0; k < 3; k++) goal[k] = back[k] * q[0] + back[k + 4] * q[1] + back[k + 8] * q[2] + back[k + 12];
        return packed(e[0] * n[0] + e[1] * n[1] + e[2] * n[2], e[4] * n[0] + e[5] * n[1] + e[6] * n[2], e[8] * n[0] + e[9] * n[1] + e[10] * n[2]);
      };
      const across = new THREE.Vector3().setFromMatrixColumn(casts[i].body[p.segment].frame, 0).normalize().toArray(), middle = new THREE.Vector3().setFromMatrixPosition(casts[i].body[p.segment].frame).dot(new THREE.Vector3(...across));
      const from = casts[i].positions[p.mesh], to = melts[i].meshes[p.mesh];
      for (let v = p.start; v < p.start + p.count; v++) {
        const x = from[v * 3], y = from[v * 3 + 1], z = from[v * 3 + 2], faces = send(x, y, z);
        // Points on the cut stay on it, and the rest stay on their own side of it.
        if (p.cut !== undefined) {
          const off = x * across[0] + y * across[1] + z * across[2] - middle, gone = goal[0] * across[0] + goal[1] * across[1] + goal[2] * across[2] - middle, keep = Math.sign(off) * 0.05;
          if (Math.abs(off) < 0.3 || gone * off < 0) for (let c = 0; c < 3; c++) goal[c] -= across[c] * (gone - keep);
        }
        to[v * 4] = goal[0] - x; to[v * 4 + 1] = goal[1] - y; to[v * 4 + 2] = goal[2] - z; to[v * 4 + 3] = p.cut !== undefined && v >= p.cut ? 0 : faces;
      }
      const strokes = casts[i].strokes, out = melts[i].strokes;
      if (strokes && out && p.canvas >= 0) for (const k of on[i][p.canvas] ?? []) {
        const f = k * 16, h = k * 12, ends: number[][] = [];
        // The bow is off the surface, so the stroke's middle goes instead, and the bow is worked out from it.
        for (const [A, B, C] of [[1, 0, 0], [0.25, 0.5, 0.25], [0, 0, 1]]) {
          const at = [0, 1, 2].map((c) => strokes[f + c] * A + strokes[f + 4 + c] * B + strokes[f + 8 + c] * C), faces = send(at[0], at[1], at[2]);
          ends.push([goal[0] - at[0], goal[1] - at[1], goal[2] - at[2], faces]);
        }
        for (let c = 0; c < 3; c++) { out[h + c] = ends[0][c]; out[h + 8 + c] = ends[2][c]; out[h + 4 + c] = 2 * ends[1][c] - (ends[0][c] + ends[2][c]) / 2; }
        out[h + 3] = ends[1][3];
      }
    }
  }
  return [melts[0], melts[1]];
}
export const castOf = (seed: number, body: Segment[], rest: Pick<Cast, 'pieces' | 'positions' | 'strokes' | 'of'>): Cast => ({ seed, body, stood: body.map(poseOf), ...rest });
