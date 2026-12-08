import * as THREE from 'three';
import { box, prim, fill, divide, face, shape, mulberry32, type Rule, type Shape, type Ctx, type Out, type Mat, type Side, type Geom } from './grammar';
import { tree } from './lsystem';
import { makeTerrain, layerGeometries, type Terrain } from './terrain';

// The house grammar. Every rule is one of Alexander's patterns (or a solar addition),
// written in the frame of the shape it rewrites. The lot frame has x east, z south.

const H = 3.2; // storey height
const T = 0.2; // wall thickness
export const LOT = { w: 32, d: 30 };
// Where the entrance meets the lot edge; the ground runs right to the edge.
const STREET = 0.4;

type V3 = [number, number, number];
interface Rect { x0: number; z0: number; x1: number; z1: number }
interface Keep { x: number; z: number; r: number }

const v = new THREE.Vector3();
const q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);

// ── Faceted card: frames and pods lofted between rectangles in a facade's frame ──
// (x along the wall, y up, z out of it). Each quad is turned to face along a hint.

interface Box2 { x0: number; y0: number; x1: number; y1: number }
const SIDE_OUT: V3[] = [[0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]];
const corners2 = (r: Box2): [number, number][] => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
const lerp2 = (a: Box2, b: Box2, t: number): Box2 => ({
  x0: a.x0 + (b.x0 - a.x0) * t,
  y0: a.y0 + (b.y0 - a.y0) * t,
  x1: a.x1 + (b.x1 - a.x1) * t,
  y1: a.y1 + (b.y1 - a.y1) * t,
});
const grow2 = (r: Box2, l: number, b: number, rt: number, t: number): Box2 => ({ x0: r.x0 - l, y0: r.y0 - b, x1: r.x1 + rt, y1: r.y1 + t });

class Facets {
  pos: number[] = [];
  quad(p: V3[], hint: V3) {
    const [a, b, c] = p;
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
    if (n.lengthSq() < 1e-10) {
      // A degenerate first triangle: try the other diagonal.
      n.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]).cross(new THREE.Vector3(p[3][0] - a[0], p[3][1] - a[1], p[3][2] - a[2]));
    }
    const pts = n.dot(new THREE.Vector3(...hint)) < 0 ? [p[0], p[3], p[2], p[1]] : p;
    for (const i of [0, 1, 2, 0, 2, 3]) this.pos.push(...pts[i]);
  }
  /** The four faces between a rectangle at za and one at zb; out = away from the axis. */
  loft(a: Box2, za: number, b: Box2, zb: number, out: boolean) {
    const A = corners2(a);
    const B = corners2(b);
    for (let k = 0; k < 4; k++) {
      const k1 = (k + 1) % 4;
      const h = SIDE_OUT[k].map((v) => (out ? v : -v)) as V3;
      this.quad([[...A[k], za], [...A[k1], za], [...B[k1], zb], [...B[k], zb]], h);
    }
  }
  /** The flat ring between an outer and an inner rectangle at z, facing dz. */
  ring(o: Box2, i: Box2, z: number, dz: number) {
    const O = corners2(o);
    const I = corners2(i);
    for (let k = 0; k < 4; k++) {
      const k1 = (k + 1) % 4;
      this.quad([[...O[k], z], [...O[k1], z], [...I[k1], z], [...I[k], z]], [0, 0, dz]);
    }
  }
  terminal(s: Shape, ctx: Ctx, mat: Mat): Out {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals();
    return { kind: 'terminal', geom: 'mesh', geometry: g, mat, matrix: s.m.clone(), pattern: ctx.pattern, level: 0 };
  }
}

function cyl(s: Shape, ctx: Ctx, mat: Mat, a: V3, b: V3, r: number, pattern?: string) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const d = v.subVectors(B, A);
  const len = d.length();
  q.setFromUnitVectors(Y, d.normalize());
  const m = new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(2 * r, len, 2 * r));
  return prim(s, ctx, 'cyl', mat, m, pattern);
}

/** A leaf billboard of a given diameter; the model turns it to face the camera. */
function leaf(s: Shape, ctx: Ctx, p: V3, size: number, pattern?: string) {
  return prim(s, ctx, 'leaf', 'green', new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(), new THREE.Vector3(size, size, size)), pattern);
}

/** A round plant of radius r: one leaf cluster when small, a clump of them when larger. */
function ball(s: Shape, ctx: Ctx, mat: Mat, p: V3, r: number, pattern?: string): Out[] {
  if (mat !== 'green') {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(), new THREE.Vector3(2 * r, 2 * r * 0.85, 2 * r));
    return [prim(s, ctx, 'ball', mat, m, pattern)];
  }
  if (r < 0.32) return [leaf(s, ctx, p, r * 2.8, pattern)];
  const n = Math.round(3 + r * 4);
  const out: Out[] = [];
  for (let i = 0; i < n; i++) {
    const a = ctx.rng() * Math.PI * 2;
    const d = Math.sqrt(ctx.rng()) * r * 0.55;
    const y = (ctx.rng() - 0.35) * r * 0.7;
    out.push(leaf(s, ctx, [p[0] + Math.cos(a) * d, p[1] + y, p[2] + Math.sin(a) * d], r * (1.3 + ctx.rng() * 0.5), pattern));
  }
  return out;
}

const pick = <T,>(rng: () => number, a: T[]) => a[Math.floor(rng() * a.length)];
// Window types for the ground floor and for the floors above.
const FAMILIES = [['pairs', 'wide', 'reveal', 'full'], ['ribbon', 'tall', 'reveal', 'bay', 'full', 'high']];
const inflate = (r: Rect, m: number): Rect => ({ x0: r.x0 - m, z0: r.z0 - m, x1: r.x1 + m, z1: r.z1 + m });
const inRect = (x: number, z: number, r: Rect) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
const rectNearCircle = (r: Rect, c: Keep, m: number) => {
  const dx = Math.max(r.x0 - c.x, 0, c.x - r.x1);
  const dz = Math.max(r.z0 - c.z, 0, c.z - r.z1);
  return Math.hypot(dx, dz) < c.r + m;
};

/** Light wells under this shape, in its own frame (x, z), clipped to it. */
function wells(s: Shape): Rect[] {
  const voids: Rect[] = s.data.voids ?? [];
  const inv = s.m.clone().invert();
  const out: Rect[] = [];
  for (const r of voids) {
    const a = new THREE.Vector3(r.x0, 0, r.z0).applyMatrix4(inv);
    const b = new THREE.Vector3(r.x1, 0, r.z1).applyMatrix4(inv);
    const l = { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z) };
    if (l.x1 > 0 && l.x0 < s.size.x && l.z1 > 0 && l.z0 < s.size.z) out.push(l);
  }
  return out;
}

/** A horizontal box with the light wells cut out of it. */
function slab(s: Shape, ctx: Ctx, mat: Mat, pos: V3, size: V3, holes: Rect[], pattern?: string): Out[] {
  let pieces: Rect[] = [{ x0: pos[0], z0: pos[2], x1: pos[0] + size[0], z1: pos[2] + size[2] }];
  for (const h of holes) {
    const next: Rect[] = [];
    for (const p of pieces) {
      if (!overlaps(p, h)) {
        next.push(p);
        continue;
      }
      if (h.x0 > p.x0) next.push({ ...p, x1: h.x0 });
      if (h.x1 < p.x1) next.push({ ...p, x0: h.x1 });
      const cx0 = Math.max(p.x0, h.x0);
      const cx1 = Math.min(p.x1, h.x1);
      if (h.z0 > p.z0) next.push({ x0: cx0, x1: cx1, z0: p.z0, z1: h.z0 });
      if (h.z1 < p.z1) next.push({ x0: cx0, x1: cx1, z0: h.z1, z1: p.z1 });
    }
    pieces = next;
  }
  return pieces.map((p) => box(s, ctx, mat, [p.x0, pos[1], p.z0], [p.x1 - p.x0, size[1], p.z1 - p.z0], pattern));
}

/** Four thin walls around a well, from y0 up by h. */
function ring(s: Shape, ctx: Ctx, mat: Mat, w: Rect, y0: number, h: number, t: number, pattern?: string): Out[] {
  return [
    box(s, ctx, mat, [w.x0 - t, y0, w.z0 - t], [w.x1 - w.x0 + 2 * t, h, t], pattern),
    box(s, ctx, mat, [w.x0 - t, y0, w.z1], [w.x1 - w.x0 + 2 * t, h, t], pattern),
    box(s, ctx, mat, [w.x0 - t, y0, w.z0], [t, h, w.z1 - w.z0], pattern),
    box(s, ctx, mat, [w.x1, y0, w.z0], [t, h, w.z1 - w.z0], pattern),
  ];
}

// ── Site ───────────────────────────────────────────────────────────────────

interface Plan {
  type: string;
  main: Rect;
  sides: (Rect & { at: number; storeys: number[]; split: number[]; group?: string })[];
  /** Planted edges holding open sides of the court where no wing or tree does. */
  hedges?: Rect[];
  household?: string;
  court: Rect;
  entrance: Rect;
  arcade: Rect | null;
  mainStoreys: number[];
  /** Which segment of the main wing is the tall heart, and how the wing divides. */
  heart: number;
  split: number[];
  top: number;
  ex: number;
  /**
   * A split bar: the main wing broken in two by a covered passage from the street to the
   * court, which the entrance runs through. Its segment in mainStoreys has no storeys.
   */
  gap?: Rect;
  /**
   * A Z: the main wing in two bars, the one at the end set back from the street by part
   * of its depth, so the house holds an entry court in front and the garden court behind.
   * zoff is each segment's set-back; back is the set-back bar; door is where the front
   * door opens, in the heart's end wall onto the entry court.
   */
  zoff?: number[];
  back?: Rect;
  door?: { side: 'E' | 'W'; z: number };
  /** Light wells cut through the house around kept trees, in lot coordinates. */
  voids: Rect[];
  trees: { x: number; z: number; clear: number; ok: boolean }[];
}

const WELL = 1.6; // half the side of a light well

type Seg = { r: Rect; h: number; heart: boolean };

/** Where each wing segment is, and how tall, to test the trees against. */
function segmentsOf(x: number, z: number, len: number, d: number, storeys: number[], split: number[], heart: number, sides: Plan['sides'], zoff?: number[]): Seg[] {
  const segs: Seg[] = [];
  let at = x;
  storeys.forEach((n, i) => {
    const l = len * split[i];
    const zo = zoff?.[i] ?? 0;
    segs.push({ r: { x0: at, z0: z + zo, x1: at + l, z1: z + zo + d }, h: n * H, heart: i === heart });
    at += l;
  });
  for (const sd of sides) {
    let az = sd.z0;
    sd.storeys.forEach((n, i) => {
      const l = (sd.z1 - sd.z0) * sd.split[i];
      segs.push({ r: { x0: sd.x0, z0: az, x1: sd.x1, z1: az + l }, h: n * H, heart: false });
      az += l;
    });
  }
  return segs;
}

/**
 * Site Repair's test of a layout: each kept tree must stand clear of the walls, or in a
 * light well inside a wing (never under the heart's solar roof).
 */
function assess(keep: Keep[], all: Seg[], paths: (Rect | undefined | null)[]) {
  const segs = all.filter((sg) => sg.h > 0);
  let bad = 0;
  const voids: Rect[] = [];
  const trees: Plan['trees'] = [];
  for (const k of keep) {
    const inside = segs.find((sg) => inRect(k.x, k.z, sg.r));
    if (inside) {
      const r = inside.r;
      const fits = k.x - r.x0 > WELL + 0.8 && r.x1 - k.x > WELL + 0.8 && k.z - r.z0 > WELL + 0.8 && r.z1 - k.z > WELL + 0.8;
      const ok = fits && !inside.heart;
      if (ok) voids.push({ x0: k.x - WELL, z0: k.z - WELL, x1: k.x + WELL, z1: k.z + WELL });
      else bad++;
      trees.push({ x: k.x, z: k.z, clear: inside.h + 0.5, ok });
    } else {
      // Clear of the walls, balconies and window seats, the arcade and the path.
      const ok = !segs.some((sg) => rectNearCircle(sg.r, { ...k, r: 0 }, 2.6)) && !paths.some((r) => r && rectNearCircle(r, { ...k, r: 0 }, 0.8));
      if (!ok) bad++;
      trees.push({ x: k.x, z: k.z, clear: 0, ok });
    }
  }
  return { bad, voids, trees };
}

/** Storeys along the main bar: the heart tallest, the rest cascading down from it. */
function storeysFor(rng: () => number, on: (p: string) => boolean, heart: number) {
  const top = !on('96') ? 1 : on('116') ? (rng() < 0.65 ? 3 : 2) : 2;
  const ends = on('116') ? [top - 1, rng() < 0.5 ? top - 1 : Math.max(1, top - 2)] : [top, top];
  if (rng() < 0.5) ends.reverse();
  const fall = [...ends].sort((a, b) => b - a);
  const mainStoreys = heart === 1 ? [ends[0], top, ends[1]] : heart === 0 ? [top, ...fall] : [fall[1], fall[0], top];
  return { top, mainStoreys };
}

/**
 * Lays out the house around the trees that Site Repair keeps. A tree either stands
 * clear of the house or, if a wing has to go over it, stands in a light well cut
 * through every floor; it never ends up half inside a wall.
 */
function planHouse(rng: () => number, on: (p: string) => boolean, zone: Rect, keep: Keep[]): Plan {
  // Wings of Light: no wing deeper than about 7 m, so every room is near a window.
  const narrow = on('107');
  const d = narrow ? 6 + rng() * 1.2 : 11.5;
  // Positive Outdoor Space: wings wrap the open space so it is held, not left over.
  const types = on('106') ? ['L', 'U', 'U', 'L', 'T'] : ['I'];
  // Number of Stories and Cascade of Roofs: the heart is tallest, the ends step down.
  const stories = on('96');
  const cascade = on('116');

  // Some houses are built around a tree in a light well; most keep their trees outside.
  const wellHouse = rng() < 0.4;
  let best: Plan | null = null;
  let bestBad = Infinity;
  for (let tries = 0; tries < 200 && bestBad > 0; tries++) {
    const type = pick(rng, types);
    const len = narrow ? 15 + rng() * 7 : 14 + rng() * 3;
    const x = zone.x0 + rng() * (zone.x1 - zone.x0 - len);
    const z = zone.z0 + rng() * 1.2;
    const sw = 5.2 + rng() * 1.2;
    const sl = Math.min(5.5 + rng() * 3.5, zone.z1 - z - d);
    const main = { x0: x, z0: z, x1: x + len, z1: z + d };
    const top = !stories ? 1 : cascade ? (rng() < 0.65 ? 3 : 2) : 2;
    const ends = cascade ? [top - 1, rng() < 0.5 ? top - 1 : Math.max(1, top - 2)] : [top, top];
    if (rng() < 0.5) ends.reverse();
    // The heart may stand in the middle of the bar, or at one end as a tower the rest
    // steps down from.
    const heart = rng() < 0.45 ? 1 : rng() < 0.5 ? 0 : 2;
    const fall = [...ends].sort((a, b) => b - a);
    const mainStoreys = heart === 1 ? [ends[0], top, ends[1]] : heart === 0 ? [top, ...fall] : [fall[1], fall[0], top];
    const split = heart === 1 ? (rng() < 0.5 ? [0.3, 0.4, 0.3] : [0.25, 0.5, 0.25]) : heart === 0 ? [0.36, 0.34, 0.3] : [0.3, 0.34, 0.36];
    const side = (x0: number, at: number) => {
      const adj = mainStoreys[at];
      const storeys = cascade && sl > 7 && adj > 1 ? [adj, adj - 1] : [adj];
      return { x0, z0: z + d, x1: x0 + sw, z1: z + d + sl, at, storeys, split: storeys.length > 1 ? [0.55, 0.45] : [1] };
    };
    let sides: Plan['sides'] = [];
    let court: Rect;
    if (type === 'U') {
      if (len < 2 * sw + 4) continue;
      sides = [side(x, 0), side(x + len - sw, 2)];
      court = { x0: x + sw, z0: z + d, x1: x + len - sw, z1: z + d + sl };
    } else if (type === 'L') {
      const west = rng() < 0.5;
      sides = [west ? side(x, 0) : side(x + len - sw, 2)];
      court = west ? { x0: x + sw, z0: z + d, x1: x + len, z1: z + d + sl } : { x0: x, z0: z + d, x1: x + len - sw, z1: z + d + sl };
    } else if (type === 'T') {
      const mx = x + len / 2 - sw / 2;
      sides = [side(mx, 1)];
      court = rng() < 0.5 ? { x0: x, z0: z + d, x1: mx, z1: z + d + sl } : { x0: mx + sw, z0: z + d, x1: x + len, z1: z + d + sl };
    } else {
      court = { x0: x + 1, z0: z + d, x1: x + len - 1, z1: Math.min(z + d + 5, LOT.d - 1) };
    }
    // The entrance sits in the street face of the heart of the house.
    const hx0 = x + len * split.slice(0, heart).reduce((a, b) => a + b, 0);
    const ex = hx0 + len * split[heart] * (0.35 + rng() * 0.3);
    const entrance = { x0: ex - 2.5, z0: STREET, x1: ex + 2.5, z1: z };
    const arcade = type === 'I' ? null : { x0: court.x0 + 0.2, z0: z + d, x1: court.x1 - 0.2, z1: z + d + 2.4 };

    const { bad, voids, trees } = assess(keep, segmentsOf(x, z, len, d, mainStoreys, split, heart, sides), [entrance, arcade]);
    const score = bad * 10 + (wellHouse ? (voids.length ? 0 : 1) : voids.length);
    if (score < bestBad) {
      bestBad = score;
      best = { type, main, sides, court, entrance, arcade, mainStoreys, heart, split, top, ex, voids, trees };
    }
  }
  return best!;
}

/** Which way the plan is made: picked from types, or grown from the site. */
export const options = { plan: 'grown' as 'types' | 'grown' };
/** What the last derivation decided, for the page to show. */
export const info = { household: '' };

// Wings of Light: each wing is one of the household's natural groups. The common rooms
// and the couple's realm are the main wing; each other group gets a wing of its own.
const HOUSEHOLDS: { name: string; groups: string[] }[] = [
  { name: 'a couple', groups: [] },
  { name: 'a couple who work at home', groups: ['studio'] },
  { name: 'a family', groups: ['children'] },
  { name: 'a family with a grandparent', groups: ['children', 'elder'] },
  { name: 'friends sharing a house', groups: ['rooms', 'rooms'] },
  { name: 'a family with a lodger', groups: ['children', 'lodger'] },
];

/**
 * The plan grown from the site in the book's order, rather than picked from types.
 * Site Repair (104) and Tree Places (171) find the place worth keeping and make it the
 * outdoor room; South Facing Outdoors (105) sets the main wing along its north side;
 * Positive Outdoor Space (106) adds a wing on each side of it that nothing holds yet (a
 * kept tree holds a side as well as a wing does); and Common Areas at the Heart (129)
 * puts the heart where it faces the court, or at the corner where the wings meet.
 */
function planGrown(rng: () => number, on: (p: string) => boolean, zone: Rect, keep: Keep[], splitHouse = false, zHouse = false): (Plan & { score: number }) | null {
  const d = on('107') ? 6 + rng() * 1.2 : 11.5;
  const household = on('107') ? pick(rng, HOUSEHOLDS) : { name: '', groups: ['rooms', 'rooms'] };
  const enclose = on('106');
  const cascade = on('116');
  let best: (Plan & { score: number }) | null = null;
  let bestScore = Infinity;
  for (let tries = 0; tries < 300 && bestScore > 0; tries++) {
    const z = zone.z0 + rng() * 1.2;
    const sw = 5.2 + rng() * 1.2;
    const room = zone.z1 - z - d;
    if (room < 5) break;
    // The outdoor room first: most tries start from a kept tree, which either stands in
    // the court or beside it, holding one of its sides.
    const cd = Math.min(room, 5.5 + rng() * 3.5);
    const cw = 7 + rng() * 5;
    const anchor = keep.length && rng() < 0.75 ? pick(rng, keep) : null;
    const cx = anchor
      ? anchor.x + (rng() < 0.5 ? (rng() - 0.5) * cw * 0.4 : (rng() < 0.5 ? -1 : 1) * (cw / 2 + 1.5 + rng() * 2))
      : zone.x0 + cw / 2 + rng() * (zone.x1 - zone.x0 - cw);
    const court: Rect = { x0: cx - cw / 2, z0: z + d, x1: cx + cw / 2, z1: z + d + cd };
    if (court.x0 < zone.x0 || court.x1 > zone.x1) continue;
    const holds = (x0: number, x1: number) => keep.some((k) => k.x > x0 && k.x < x1 && k.z > court.z0 + 1 && k.z < court.z1 + 2.5);
    const westTree = holds(court.x0 - 4.5, court.x0 + 1.5);
    const eastTree = holds(court.x1 - 1.5, court.x1 + 4.5);
    // Then a wing for each of the household's groups, on the sides still open, where it
    // fits. A group with no side left lives in the main wing, which grows for it; a side
    // with no group left is held by a planted edge instead.
    const groups = [...household.groups];
    // A Z: the bar set back at one end holds that side of the court with its end wall.
    const zs: 'w' | 'e' | null = zHouse ? (rng() < 0.5 ? 'w' : 'e') : null;
    if ((zs === 'w' && westTree) || (zs === 'e' && eastTree)) continue;
    const canW = enclose && !westTree && court.x0 - sw >= zone.x0 && zs !== 'w';
    const canE = enclose && !eastTree && court.x1 + sw <= zone.x1 && zs !== 'e';
    const first = rng() < 0.5 ? 'w' : 'e';
    let westGroup: string | undefined;
    let eastGroup: string | undefined;
    for (const o of first === 'w' ? ['w', 'e'] : ['e', 'w']) {
      if (o === 'w' && canW && groups.length) westGroup = groups.shift();
      if (o === 'e' && canE && groups.length) eastGroup = groups.shift();
    }
    const west = !!westGroup;
    const east = !!eastGroup;
    const hedgeW = enclose && !west && !westTree && zs !== 'w';
    const hedgeE = enclose && !east && !eastTree && zs !== 'e';
    const backLen = 4.5 + rng() * 1.5;
    let X0 = zs === 'w' ? court.x0 - backLen : west ? court.x0 - sw : court.x0 - 0.5;
    let X1 = zs === 'e' ? court.x1 + backLen : east ? court.x1 + sw : court.x1 + 0.5;
    if (X0 < zone.x0 || X1 > zone.x1) continue;
    // The main wing runs on past the court where it must, to hold the house's rooms,
    // on the side away from the trees.
    const want = 14 + groups.length * 4;
    const need = want - (X1 - X0);
    if (need > 0) {
      const treeW = keep.some((k) => k.x < cx);
      let left = need;
      for (const o of treeW ? ['e', 'w'] : ['w', 'e']) {
        const take = Math.min(left, o === 'w' ? X0 - zone.x0 : zone.x1 - X1);
        if (o === 'w') X0 -= take;
        else X1 += take;
        left -= take;
      }
      // Short of the full length it is cramped, but it can do; short of 14 m it can't.
      if (X1 - X0 < 14 - 0.01) continue;
    }
    const cramped = X1 - X0 < want - 0.01;
    const len = X1 - X0;
    if (len > 24) continue;

    // The heart: facing the middle of the court, or at the corner of an L.
    const hw = Math.min(7.5, Math.max(4.5, cw * 0.55));
    let heart = 1;
    let cuts: number[];
    const corner = !zs && (west !== east) && rng() < 0.35;
    if (zs) {
      // The heart stands at the court's end, against the set-back bar: the link of the Z.
      cuts = zs === 'e' ? [court.x1 - hw, court.x1] : [court.x0, court.x0 + hw];
    } else if (corner) {
      heart = west ? 0 : 2;
      const w = Math.max(sw + 0.3, 5);
      cuts = west ? [X0 + w, X0 + w + (len - w) / 2] : [X1 - w - (len - w) / 2, X1 - w];
    } else {
      const a = cx - hw / 2;
      const b = cx + hw / 2;
      if (a - X0 < 3.5) {
        heart = 0;
        const e = Math.max(b, X0 + hw);
        cuts = [e, e + (X1 - e) / 2];
      } else if (X1 - b < 3.5) {
        heart = 2;
        const s0 = Math.min(a, X1 - hw);
        cuts = [X0 + (s0 - X0) / 2, s0];
      } else cuts = [a, b];
    }
    let edges = [X0, ...cuts, X1];
    if ([0, 1, 2].some((i) => edges[i + 1] - edges[i] < 3)) continue;
    const { top, mainStoreys } = storeysFor(rng, on, heart);
    // A split bar: beside the heart, the wing breaks for a covered passage through to the
    // court, carved out of the end segment it borders, which must still hold a room.
    let gap: Rect | undefined;
    if (splitHouse) {
      const G = 2.6 + rng() * 0.6;
      const at = heart === 0 ? 1 : heart === 2 ? 2 : rng() < 0.5 ? 1 : 2;
      // The passage opens onto the court or the garden, never into a side wing's wall, so
      // it may take a slice of the heart to get clear of one.
      const lo = (west ? court.x0 : X0) + 0.4;
      const hi = (east ? court.x1 : X1) - 0.4;
      const g0 = at === heart ? Math.max(edges[at] - G, lo) : Math.min(edges[at] + G, hi) - G;
      const g1 = g0 + G;
      const before = g0 - edges[at - 1];
      const after = edges[at + 1] - g1;
      if (g1 <= hi && g0 >= lo && before >= (at === heart ? 4 : 4.5) && after >= (at === heart ? 4.5 : 4)) {
        gap = { x0: g0, z0: z, x1: g1, z1: z + d };
        edges = [...edges.slice(0, at), g0, g1, ...edges.slice(at + 1)];
        // The segment boundary moves to the gap's far edge; the gap is a segment of no storeys.
        mainStoreys.splice(at, 0, 0);
        if (heart >= at) heart++;
      }
    }
    if (splitHouse && !gap) continue;
    // The set-back keeps a link of at least 2.4 m between the bars, and clears the first bay
    // of the heart's end wall, which takes the front door.
    let zoff: number[] | undefined;
    let back: Rect | undefined;
    let door: Plan['door'];
    if (zs) {
      const J = d / 2 + 0.2 + rng() * Math.max(0, d / 2 - 2.6);
      if (z + J + d > zone.z1) continue;
      zoff = zs === 'e' ? [0, 0, J] : [J, 0, 0];
      back = zs === 'e' ? { x0: edges[2], z0: z + J, x1: X1, z1: z + J + d } : { x0: X0, z0: z + J, x1: edges[1], z1: z + J + d };
      const bw = d / Math.max(1, Math.round(d / 3.3));
      door = { side: zs === 'e' ? 'E' : 'W', z: z + bw / 2 };
    }
    const split = edges.slice(1).map((e, i) => (e - edges[i]) / len);
    const last = mainStoreys.length - 1;
    // A grandparent's or a lodger's wing, or a studio, is one storey on the ground.
    const side = (x0: number, at: number, group: string) => {
      const adj = mainStoreys[at];
      const own = group === 'elder' || group === 'studio' || group === 'lodger';
      // Cascade of Roofs: the heart highest, then the family's wings, then the wings of
      // its own on the ground.
      const n = cascade ? Math.max(1, Math.min(adj, top - 1)) : adj;
      const storeys = own ? [1] : cascade && cd > 7 && n > 1 ? [n, n - 1] : [n];
      return { x0, z0: z + d, x1: x0 + sw, z1: z + d + cd, at, storeys, split: storeys.length > 1 ? [0.55, 0.45] : [1], group };
    };
    const sides: Plan['sides'] = [];
    if (westGroup) sides.push(side(X0, 0, westGroup));
    if (eastGroup) sides.push(side(X1 - sw, last, eastGroup));
    const hedges: Rect[] = [];
    if (hedgeW) hedges.push({ x0: court.x0 - 0.5, z0: court.z0 + 2.6, x1: court.x0 + 0.2, z1: court.z1 });
    if (hedgeE) hedges.push({ x0: court.x1 - 0.2, z0: court.z0 + 2.6, x1: court.x1 + 0.5, z1: court.z1 });
    const type = west && east ? 'U' : west || east ? 'L' : 'I';
    const main = { x0: X0, z0: z, x1: X1, z1: z + d };
    // The entrance sits in the street face of the heart, or runs through the split.
    // In a Z it runs into the entry court, beside the heart's end wall.
    const ex = gap ? (gap.x0 + gap.x1) / 2 : zs ? (zs === 'e' ? edges[2] + 1.4 : edges[1] - 1.4) : edges[heart] + (edges[heart + 1] - edges[heart]) * (0.35 + rng() * 0.3);
    const entrance = { x0: ex - 2.5, z0: STREET, x1: ex + 2.5, z1: door ? door.z + 1.0 : z };
    const arcade = enclose ? { x0: court.x0 + 0.2, z0: z + d, x1: court.x1 - 0.2, z1: z + d + 2.4 } : null;

    const { bad, voids, trees } = assess(keep, segmentsOf(X0, z, len, d, mainStoreys, split, heart, sides, zoff), [entrance, arcade, gap, ...hedges]);
    // Best is a court held by wings and trees, with a kept tree in it or beside it, and
    // every group of the household in a wing of its own.
    const treeCourt = keep.some((k) => inRect(k.x, k.z, court)) || westTree || eastTree;
    const score = bad * 10 + hedges.length + groups.length * 2 + (cramped ? 2 : 0) + (keep.length && !treeCourt ? 1 : 0) + voids.length;
    if (score < bestScore) {
      bestScore = score;
      best = { type: gap ? `${type}-split` : zs ? `${type}-Z` : type, main, sides, court, entrance, arcade, mainStoreys, heart, split, top, ex, voids, trees, hedges, household: household.name, gap, zoff, back, door, score };
    }
  }
  return best;
}

const lot: Rule = {
  label: 'Lot',
  pattern: '105',
  level: 1,
  pending: (s, ctx) => [box(s, ctx, 'board', [0, -0.5, 0], [LOT.w, 0.5, LOT.d], '104')],
  apply(s, ctx) {
    const { rng } = ctx;
    const out: Out[] = [
      box(s, ctx, 'board', [0, -0.5, 0], [LOT.w, 0.5, LOT.d], '104'),
    ];
    // Site Repair: the best part of the site, its old trees, is kept and built around.
    const keep: Keep[] = [];
    if (ctx.on('104')) {
      const n = 2 + Math.floor(rng() * 2);
      for (let tries = 0; keep.length < n && tries < 50; tries++) {
        const t = { x: 3 + rng() * (LOT.w - 6), z: STREET + 8 + rng() * (LOT.d - STREET - 10), r: 2.4 };
        if (keep.every((k) => Math.hypot(k.x - t.x, k.z - t.z) > 6)) keep.push(t);
      }
    }
    // South Facing Outdoors: the house takes the north of the lot, the garden the south.
    const zone: Rect = ctx.on('105')
      ? { x0: 1.5, z0: STREET + 6, x1: LOT.w - 1.5, z1: STREET + 21 }
      : { x0: 1.5, z0: STREET + 10.5, x1: LOT.w - 1.5, z1: LOT.d - 1 };
    let plan: Plan = (options.plan === 'grown' && planGrown(rng, ctx.on, zone, keep)) || planHouse(rng, ctx.on, zone, keep);
    // About a third of houses are split bars, if one fits the site about as well. The
    // split is planned on a stream of its own, so the seed's other choices stay as they were.
    if (options.plan === 'grown' && ctx.on('106') && 'score' in plan) {
      const key = keep.reduce((t, k) => t + k.x * 1.37 + k.z * 0.71, 0) * 1000 + keep.length * 7919 + Math.round(zone.x0 * 100);
      const srng = mulberry32(Math.abs(Math.round(key)) ^ 0x5bd1e995);
      if (srng() < 0.45) {
        const alt = planGrown(srng, ctx.on, zone, keep, true);
        if (alt && alt.score <= (plan as Plan & { score: number }).score + 1) plan = alt;
      }
      // Of the rest, some are Zs, again on a stream of their own.
      const zrng = mulberry32(Math.abs(Math.round(key)) ^ 0x2c1b3c6d);
      if (!plan.gap && ctx.on('107') && zrng() < 0.35) {
        const alt = planGrown(zrng, ctx.on, zone, keep, false, true);
        if (alt && alt.score <= (plan as Plan & { score: number }).score + 1) plan = alt;
      }
    }
    info.household = plan.household ?? '';
    // A tree that no plan could build around is lost, as on a real site.
    const kept = keep.filter((_, i) => plan.trees[i].ok);
    // The ground, as stacked card layers, graded to a level pad under the house.
    const terrain = makeTerrain(rng, { street: STREET, pads: [plan.main, ...(plan.back ? [plan.back] : []), ...plan.sides, plan.court, ...(plan.arcade ? [plan.arcade] : [])], graded: true });
    for (const layer of layerGeometries(terrain, LOT.w, LOT.d)) {
      const matrix = s.m.clone().multiply(new THREE.Matrix4().makeTranslation(0, layer.base, 0));
      out.push({ kind: 'terminal', geom: 'mesh', geometry: layer.geometry, mat: 'board', matrix, pattern: '104', level: 0 });
    }
    for (const t of plan.trees.filter((t) => t.ok)) {
      // A tree in a light well keeps a clear trunk until it is above the roof.
      const height = t.clear ? 4.2 + rng() * 1.2 : 5 + rng() * 1.5;
      const y = t.clear ? terrain.pad : terrain.top(t.x, t.z);
      out.push(shape(s, 'Tree', [t.x, y, t.z], [0, 0, 0], { height, clear: t.clear, credit: '104' }));
    }
    const ox = s.m.elements[12];
    const oz = s.m.elements[14];
    const voids = plan.voids.map((r) => ({ x0: r.x0 + ox, z0: r.z0 + oz, x1: r.x1 + ox, z1: r.z1 + oz }));
    // One house, one vocabulary: its window types, its kind of deep reveal (223) and its
    // kind of window place (180) are chosen once and used wherever they belong.
    const a = pick(rng, FAMILIES[1]);
    const style = {
      base: pick(rng, FAMILIES[0]),
      a,
      b: pick(rng, FAMILIES[1].filter((f) => f !== a)),
      reveal: rng() < 0.5 ? 'square' : 'offset',
      pod: rng() < 0.5 ? 'hex' : 'hood',
      lowGlass: rng() < 0.5,
      inward: rng() < 0.5,
      roof: pick(rng, ['mono', 'saw', 'butterfly', 'canopy']),
      minor: pick(rng, ['flat', 'mono', 'saw', 'butterfly', 'canopy']),
    };
    out.push(shape(s, 'HouseZone', [0, 0, 0], [LOT.w, 0, LOT.d], { zone, keep: kept, plan, voids, terrain, style }));
    return out;
  },
};

// ── Wings ──────────────────────────────────────────────────────────────────

type Block = { x0: number; z0: number; x1: number; z1: number; y1: number; soft?: boolean };
function toWorld(s: Shape, r: Rect, y1: number): Block {
  const a = new THREE.Vector3(r.x0, y1, r.z0).applyMatrix4(s.m);
  const b = new THREE.Vector3(r.x1, y1, r.z1).applyMatrix4(s.m);
  return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), y1: a.y };
}

const houseZone: Rule = {
  label: 'HouseZone',
  pattern: '107',
  level: 2,
  pending: (s, ctx) => {
    const z: Rect = s.data.zone;
    return [box(s, ctx, 'ghost', [z.x0, (s.data.terrain as Terrain).pad, z.z0], [z.x1 - z.x0, 0.04, z.z1 - z.z0], '105')];
  },
  apply(s, ctx) {
    const plan: Plan = s.data.plan;
    const { main, sides, court, entrance, arcade, mainStoreys, heart, split, top, ex } = plan;
    const len = main.x1 - main.x0;
    const origin = s.m.elements[12];
    const P = (s.data.terrain as Terrain).pad;

    // Every volume of the house, and the arcade, in world coordinates: a window or a pod
    // that would open into one of them, or crash into it, is left out of the facade.
    const segs = segmentsOf(main.x0, main.z0, len, main.z1 - main.z0, mainStoreys, split, heart, sides, plan.zoff);
    // A lower volume against a taller one carries a lean-to, which rises up its wall.
    const side = new Set(segs.slice(mainStoreys.length));
    const leans = (sg: Seg) => ctx.on('116') && (sg.h <= H + 0.01 || side.has(sg)) && segs.some((o) => o.h > sg.h + 0.01 && overlaps(inflate(o.r, 0.05), sg.r));
    const blocks: Block[] = segs.filter((sg) => sg.h > 0).map((sg) => toWorld(s, sg.r, P + sg.h + (leans(sg) ? LEAN : 0)));
    // The arcade stops pods and balconies, though not the plain windows behind it.
    if (arcade) blocks.push({ ...toWorld(s, arcade, P + H), soft: true });
    // So does the passage of a split bar, and the ground just outside its two mouths.
    // Nothing juts into the line of the path through it, across the court and the garden.
    for (const sg of segs.filter((sg) => sg.h === 0)) {
      blocks.push({ ...toWorld(s, { x0: sg.r.x0 - 1, x1: sg.r.x1 + 1, z0: sg.r.z0 - 3, z1: sg.r.z1 + 3 }, P + H), soft: true });
      blocks.push({ ...toWorld(s, { x0: sg.r.x0, x1: sg.r.x1, z0: sg.r.z0 - 12, z1: sg.r.z1 + 12 }, P + H), soft: true });
    }

    const out: Out[] = [];
    out.push(
      shape(s, 'Wing', [main.x0, P, main.z0], [len, 0, main.z1 - main.z0], {
        blocks,
        role: 'main',
        alongX: true,
        storeys: mainStoreys,
        split,
        heart,
        adjH: 0,
        top,
        zoff: plan.zoff,
        entranceX: ex + origin,
      }),
    );
    for (const sd of sides) {
      out.push(
        shape(s, 'Wing', [sd.x0, P, sd.z0], [sd.x1 - sd.x0, 0, sd.z1 - sd.z0], {
          blocks,
          role: 'side',
          // A side wing always runs south, away from the main wing it stands against,
          // however its proportions fall: its north face is the one the main wing covers.
          alongX: false,
          storeys: sd.storeys,
          split: sd.split,
          adjH: heartTop(mainStoreys[sd.at], sd.at === heart && mainStoreys[sd.at] === top, ctx, s.data.style?.roof ?? 'mono').top,
          top,
          group: sd.group,
        }),
      );
    }

    out.push(
      shape(s, 'Entrance', [entrance.x0, 0, STREET], [5, 0, entrance.z1 - STREET], {
        lotX: entrance.x0,
        lotZ: STREET,
        pad: P,
        gap: plan.gap ? { w: plan.gap.x1 - plan.gap.x0, d: main.z1 - main.z0 } : null,
        door: plan.door ? { side: plan.door.side, z: plan.door.z - STREET } : null,
      }),
    );
    if (arcade) out.push(shape(s, 'Arcade', [arcade.x0, P, arcade.z0], [arcade.x1 - arcade.x0, 2.9, 2.4]));
    out.push(shape(s, 'Courtyard', [court.x0, P, court.z0], [court.x1 - court.x0, 0, court.z1 - court.z0], { hasArcade: !!arcade, courtRect: court }));

    // Positive Outdoor Space: where neither a wing nor a tree holds a side of the court,
    // a planted edge does, a low planter grown over.
    for (const h of plan.hedges ?? []) {
      out.push(box(s, ctx, 'card', [h.x0, P, h.z0], [h.x1 - h.x0, 0.5, h.z1 - h.z0], '106'));
      const cx = (h.x0 + h.x1) / 2;
      for (let z = h.z0 + 0.35; z < h.z1 - 0.2; z += 0.32) {
        if ((s.data.keep as Keep[]).some((k) => Math.hypot(k.x - cx, k.z - z) < 1)) continue;
        out.push(...ball(s, ctx, 'green', [cx + (ctx.rng() - 0.5) * 0.3, P + 0.65 + ctx.rng() * 0.35, z], 0.3 + ctx.rng() * 0.15, '106'));
      }
    }

    const obstacles = [main, ...(plan.back ? [plan.back] : []), ...sides, entrance, ...(plan.hedges ?? []), court].map((r) => inflate(r, 0.6));
    out.push(shape(s, 'Garden', [0, 0, 0], [LOT.w, 0, LOT.d], { obstacles, court }));
    return out;
  },
};

/** How high the knee walls of the heart's roof room stand, by roof form. */
const kneeOf = (form: string) => (form === 'butterfly' ? 1.9 : form === 'saw' ? 1.5 : 0.9);

/**
 * Whether a storey count at the heart puts its top floor in a roof room (Sheltering Roof),
 * and how high its walls then stand: a neighbour leans on that wall, not on the roof.
 */
function heartTop(n: number, isHeart: boolean, ctx: Ctx, form: string) {
  const room = isHeart && n >= 2 && ctx.on('117') && ctx.on('116') && form !== 'canopy';
  return { room, top: room ? (n - 1) * H + kneeOf(form) : n * H };
}

const wing: Rule = {
  label: 'Wing',
  pattern: '96',
  level: 2,
  pending: (s, ctx) => [box(s, ctx, 'ghost', [0, 0, 0], [s.size.x, 0.06, s.size.z], '107')],
  apply(s, ctx) {
    const alongX: boolean = s.data.alongX ?? s.size.x >= s.size.z;
    const L = alongX ? s.size.x : s.size.z;
    const D = alongX ? s.size.z : s.size.x;
    const storeys: number[] = s.data.storeys;
    const fr: number[] = s.data.split;
    const form: string = s.data.style?.roof ?? 'mono';
    const isHeart = (j: number) => s.data.role === 'main' && storeys[j] === s.data.top && j === s.data.heart;
    // Each neighbour's height is the top of its walls: under the heart's roof room that is
    // its knee walls, so a lower volume leans in below the heart's eaves, never into them.
    const topOf = (j: number) => heartTop(storeys[j], isHeart(j), ctx, form).top;
    const out: Out[] = [];
    // A Z's set-back bar: across the step, each end wall is open, and stands alone.
    const zoff: number[] = s.data.zoff ?? storeys.map(() => 0);
    let at = 0;
    storeys.forEach((n, i) => {
      const len = L * fr[i];
      const pos: V3 = alongX ? [at, 0, zoff[i]] : [0, 0, at];
      const jogW = i > 0 && zoff[i - 1] !== zoff[i];
      const jogE = i < storeys.length - 1 && zoff[i + 1] !== zoff[i];
      // The passage of a split bar: nothing is built here.
      if (n === 0) {
        at += len;
        return;
      }
      const lo = i === 0 ? s.data.adjH : jogW ? 0 : topOf(i - 1);
      const hi = i === storeys.length - 1 || jogE ? 0 : topOf(i + 1);
      const tallest = isHeart(i);
      // Sheltering Roof: the heart's top floor is lived in under its roof, lit by the
      // clerestory, so its walls stop a storey lower and the roof comes down to meet them.
      const room = heartTop(n, tallest, ctx, form).room;
      const m = room ? n - 1 : n;
      const h = m * H;
      // Which faces of the top storey carry a glazed gable end: the roof rule below makes
      // the same choice, and the windows under a gable run up to meet its glass.
      const minor: string = s.data.style?.minor ?? 'flat';
      const lowerSeg = Math.max(lo, hi) > n * H + 0.01;
      const ownSeg = s.data.role === 'side' && hi <= h + 0.01 && ['elder', 'studio', 'lodger'].includes(s.data.group);
      let gables: Side[] = [];
      if (room) gables = [];
      else if (tallest && ctx.on('117') && form !== 'canopy') gables = ['W', 'E'];
      else if (lowerSeg && ctx.on('116') && (m === 1 || s.data.role === 'side')) {
        const up = lo >= hi ? (alongX ? 'W' : 'N') : alongX ? 'E' : 'S';
        gables = up === 'N' || up === 'S' ? ['W', 'E'] : ['N', 'S'];
      } else if (!tallest && (!lowerSeg || ownSeg) && m === 1 && ctx.on('solar') && ctx.on('116') && minor !== 'flat' && minor !== 'canopy') gables = ['W', 'E'];
      const living = s.data.role === 'main' && ctx.on('living') && (i === 0 || i === storeys.length - 1) ? (i === 0 ? 'W' : 'E') : null;
      // In a split bar the front door opens off the passage, in the heart's side wall.
      // In a Z it opens off the entry court, in the heart's end wall.
      const doorSide = s.data.role === 'main' && i === s.data.heart ? (storeys[i - 1] === 0 || jogW ? 'W' : storeys[i + 1] === 0 || jogE ? 'E' : null) : null;
      // A bar lower than the one across the step has a roof terrace, not a roof leaning on it.
      const jogLower = (jogW && topOf(i - 1) > h + 0.01) || (jogE && topOf(i + 1) > h + 0.01);
      // The walls either side of the passage keep their windows flush, so nothing juts into it.
      const gapSides = s.data.role === 'main' ? [storeys[i - 1] === 0 ? 'W' : null, storeys[i + 1] === 0 ? 'E' : null].filter(Boolean) : [];
      const data = { n: m, lo, hi, alongX, segIndex: i, tallest, living, gables, doorSide, gapSides };
      out.push(shape(s, 'Mass', pos, alongX ? [len, h, D] : [D, h, len], data));
      out.push(
        shape(s, 'Roof', [pos[0], h, pos[2]], alongX ? [len, 0, D] : [D, 0, len], {
          ...data,
          room,
          lower: Math.max(lo, hi) > n * H + 0.01 || jogLower,
          jogLower,
          // A wing of its own, against the main wing, takes the house's minor roof.
          own: s.data.role === 'side' && hi <= h + 0.01 && ['elder', 'studio', 'lodger'].includes(s.data.group),
        }),
      );
      at += len;
    });
    return out;
  },
};

// ── Roofs ──────────────────────────────────────────────────────────────────

/**
 * The space under a sloping roof, in a frame centred on it with the high side at -z:
 * a wall on the high side (with a clerestory band cut into it, if given) and, as in
 * many mid-century houses, the triangular ends glazed between thin mullions.
 */
function underRoof(s: Shape, ctx: Ctx, frame: THREE.Matrix4, L: number, rise: number, D: number, band: { g0: number; inset: number } | null, p?: string, bays?: number): Out[] {
  const out: Out[] = [];
  const at = (mat: Mat, geom: Geom, c: V3, size: V3) =>
    out.push(prim(s, ctx, geom, mat, frame.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(...c), new THREE.Quaternion(), new THREE.Vector3(...size))), p));
  const zc = -D / 2 + T / 2;
  if (band && rise - 0.25 - band.g0 > 0.2) {
    const y0 = -rise / 2 + band.g0;
    const y1 = rise / 2 - 0.25;
    at('card', 'box', [0, (-rise / 2 + y0) / 2, zc], [L, y0 + rise / 2, T]);
    at('card', 'box', [0, (y1 + rise / 2) / 2, zc], [L, rise / 2 - y1, T]);
    for (const sx of [-1, 1]) at('card', 'box', [sx * (L / 2 - band.inset / 2), (y0 + y1) / 2, zc], [band.inset, y1 - y0, T]);
  } else at('card', 'box', [0, 0, zc], [L, rise, T]);
  if (rise < 0.45) {
    // Too shallow to glaze: close the ends.
    for (const sx of [-1, 1]) at('card', 'wedge', [sx * (L / 2 - 0.05), 0, 0], [0.1, rise, D]);
    return out;
  }
  const n = bays ?? Math.max(1, Math.round(D / 1.3));
  for (const sx of [-1, 1]) {
    const x = sx * (L / 2 - 0.04);
    at('glass', 'wedge', [x, 0, 0], [0.04, rise, D]);
    at('card', 'box', [x, -rise / 2 + 0.04, 0], [0.1, 0.08, D]);
    at('card', 'box', [x, 0, -D / 2 + T / 2], [0.1, rise, T]);
    for (let k = 1; k < n; k++) {
      const z = -D / 2 + (k * D) / n;
      const h = rise / 2 - (rise * z) / D;
      if (h > 0.25) at('card', 'box', [x, -rise / 2 + h / 2, z], [0.08, h, 0.08]);
    }
  }
  return out;
}

/**
 * A pitch over [z0, z0 + Zd] in a roof's frame, high at its north edge over a clerestory
 * (dir 1, facing south, with panels) or high at its south edge (dir -1, facing north).
 */
function pitch(s: Shape, ctx: Ctx, z0: number, Zd: number, rise: number, oX: number, oLow: number, oHigh: number, dir = 1, y0 = 0, bays?: number): Out[] {
  const X = s.size.x;
  const out: Out[] = [];
  const flip = new THREE.Quaternion().setFromAxisAngle(Y, dir > 0 ? 0 : Math.PI);
  // The clerestory: a band of glass under the high edge.
  const g0 = Math.max(0.2, rise - 1.4);
  const frame = new THREE.Matrix4().compose(new THREE.Vector3(X / 2, y0 + rise / 2, z0 + Zd / 2), flip, new THREE.Vector3(1, 1, 1));
  out.push(...underRoof(s, ctx, frame, X, rise, Zd, { g0, inset: 0.5 }, undefined, bays));
  out.push(box(s, ctx, 'glass', [0.5, y0 + g0, dir > 0 ? z0 - 0.04 : z0 + Zd], [X - 1, rise - 0.25 - g0, 0.04]));
  const a = Math.atan2(rise, Zd);
  const hyp = Math.hypot(Zd, rise) + oLow + oHigh;
  // Centre of the slab along the slope, shifted toward the longer overhang.
  const shift = (oLow - oHigh) / 2;
  const base = new THREE.Matrix4().compose(
    new THREE.Vector3(X / 2, y0 + rise / 2 + 0.13 - Math.sin(a) * shift, z0 + Zd / 2 + dir * Math.cos(a) * shift),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dir * a),
    new THREE.Vector3(1, 1, 1),
  );
  out.push(prim(s, ctx, 'box', 'card', base.clone().multiply(new THREE.Matrix4().makeScale(X + 2 * oX, 0.22, hyp))));
  if (dir > 0 && ctx.on('solar')) {
    const cols = Math.floor((X + 2 * oX - 0.6) / 1.1);
    const rows = Math.max(1, Math.floor((hyp - 0.6) / 1.75));
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const px = (c - (cols - 1) / 2) * 1.1;
        const pz = (r - (rows - 1) / 2) * 1.75;
        const m = base.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(px, 0.15, pz), new THREE.Quaternion(), new THREE.Vector3(1.0, 0.05, 1.65)));
        out.push(prim(s, ctx, 'box', 'pv', m, 'solar'));
      }
  }
  return out;
}

/**
 * How a pitched form divides its depth Z: the number of pitches and the gable mullion
 * bays in each, shared with the walls below so their mullions line up.
 */
function bays(form: string, Z: number) {
  const pitches = form === 'saw' ? (Z > 8 ? 3 : 2) : form === 'butterfly' ? 2 : 1;
  return { pitches, per: Math.max(1, Math.round(Z / pitches / 1.3)) };
}

/** The pitched roof forms, at full size over the heart or smaller (k < 1) over low wings. */
function pitched(s: Shape, ctx: Ctx, form: string, k: number, y0 = 0): Out[] {
  const Z = s.size.z;
  const out: Out[] = [];
  const { pitches: n, per } = bays(form, Z);
  if (form === 'saw') {
    for (let i = 0; i < n; i++) out.push(...pitch(s, ctx, (i * Z) / n, Z / n, 1.15 * k, 0.3 * k, i === n - 1 ? 0.5 * k : 0.02, i === 0 ? 0.3 * k : 0.02, 1, y0, per));
  } else if (form === 'butterfly') {
    // Two wings of roof falling to a valley gutter: the north one faces the sun.
    out.push(...pitch(s, ctx, 0, Z / 2, 1.2 * k, 0.6 * k, 0.02, 0.7 * k, 1, y0, per));
    out.push(...pitch(s, ctx, Z / 2, Z / 2, 1.2 * k, 0.6 * k, 0.02, 0.7 * k, -1, y0, per));
  } else out.push(...pitch(s, ctx, 0, Z, (1.4 + Z * 0.08) * k, 0.8 * k, 0.8 * k, 0.8 * k, 1, y0, per));
  return out;
}

/** Low walls under a roof room, with a ribbon of glass on every side but the north. */
function knee(s: Shape, ctx: Ctx, h: number, form: string): Out[] {
  const { x: X, z: Z } = s.size;
  const out: Out[] = [];
  // The end walls are glass right up to the glazed gables above them.
  for (const [pos, size] of [
    [[0, 0, 0], [X, h, T]],
    [[0, 0, Z - T], [X, h, T]],
    [[0, 0, 0], [T, 0.3, Z]],
    [[X - T, 0, 0], [T, 0.3, Z]],
  ] as [V3, V3][])
    out.push(box(s, ctx, 'card', pos, size, '117'));
  const g = h - 0.5;
  if (g > 0.3) out.push(box(s, ctx, 'glass', [0.4, 0.3, Z + 0.005], [X - 0.8, g, 0.04], '117'));
  // Mullions under each gable mullion above.
  const { pitches, per } = bays(form, Z);
  const nm = pitches * per;
  for (const x of [0, X - T]) {
    out.push(box(s, ctx, 'glass', [x + T / 2 - 0.02, 0.3, 0], [0.04, h - 0.3, Z], '117'));
    for (let k = 0; k <= nm; k++) out.push(box(s, ctx, 'card', [x + T / 2 - 0.04, 0.3, Math.min(Z - 0.08, (k * Z) / nm - 0.04 * Math.sign(k))], [0.08, h - 0.3, 0.08], '117'));
  }
  return out;
}

/**
 * Cascade of Roofs: a lean-to that rises against the taller volume on one side, so a
 * lower roof reads as leaning on the higher one. The roof frame's sides are N (z = 0),
 * S, W (x = 0) and E.
 */
function lean(s: Shape, ctx: Ctx, side: Side, rise: number, o: number): Out[] {
  const { x: X, z: Z } = s.size;
  const ns = side === 'N' || side === 'S';
  const L = ns ? X : Z;
  const D = ns ? Z : X;
  const turn = { N: 0, S: Math.PI, W: Math.PI / 2, E: -Math.PI / 2 }[side];
  const frame = new THREE.Matrix4().compose(new THREE.Vector3(X / 2, 0, Z / 2), new THREE.Quaternion().setFromAxisAngle(Y, turn), new THREE.Vector3(1, 1, 1));
  const out: Out[] = [];
  out.push(...underRoof(s, ctx, frame.clone().multiply(new THREE.Matrix4().makeTranslation(0, rise / 2, 0)), L, rise, D, null, '116'));
  const a = Math.atan2(rise, D);
  const hyp = Math.hypot(D, rise) + o;
  const shift = o / 2;
  const base = frame.clone().multiply(
    new THREE.Matrix4().compose(
      new THREE.Vector3(0, rise / 2 + 0.13 - Math.sin(a) * shift, Math.cos(a) * shift),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a),
      new THREE.Vector3(1, 1, 1),
    ),
  );
  out.push(prim(s, ctx, 'box', 'card', base.clone().multiply(new THREE.Matrix4().makeScale(L + 2 * o * 0.6, 0.2, hyp)), '116'));
  // Panels only where the slope faces somewhere other than north.
  if (ctx.on('solar') && side !== 'S') {
    const cols = Math.floor((L - 0.6) / 1.1);
    const rows = Math.max(1, Math.floor((hyp - 0.6) / 1.75));
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const m = base.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3((c - (cols - 1) / 2) * 1.1, 0.13, (r - (rows - 1) / 2) * 1.75), new THREE.Quaternion(), new THREE.Vector3(1.0, 0.05, 1.65)));
        out.push(prim(s, ctx, 'box', 'pv', m, 'solar'));
      }
  }
  return out;
}

/** The most a lean-to rises against the wall behind it. */
const LEAN = 1.3;

/** A thin solar table on slender posts over a roof room, planted at its edges. */
function canopy(s: Shape, ctx: Ctx, y: number, o: number): Out[] {
  const { x: X, z: Z } = s.size;
  const out: Out[] = [];
  const nx = Math.max(2, Math.round(X / 3.2));
  for (let i = 0; i <= nx; i++)
    for (const z of [0.6, Z - 0.6]) out.push(cyl(s, ctx, 'card', [0.6 + (i * (X - 1.2)) / nx, 0, z], [0.6 + (i * (X - 1.2)) / nx, y, z], 0.08));
  out.push(box(s, ctx, 'card', [-o, y, -o], [X + 2 * o, 0.18, Z + 2 * o]));
  if (ctx.on('solar')) {
    const cols = Math.floor((X + 2 * o - 0.4) / 1.1);
    const rows = Math.floor((Z + 2 * o - 0.4) / 1.75);
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++)
        out.push(box(s, ctx, 'pv', [X / 2 + (c - (cols - 1) / 2) * 1.1 - 0.5, y + 0.18, Z / 2 + (r - (rows - 1) / 2) * 1.75 - 0.82], [1.0, 0.05, 1.65], 'solar'));
  }
  const n = Math.max(1, Math.floor((X - 1) / 2.4));
  for (let i = 0; i < n; i++) {
    const x = 0.5 + i * 2.4;
    out.push(box(s, ctx, 'card', [x, 0, Z - 1.1], [1.8, 0.5, 0.7]));
    for (let k = 0; k < 3; k++) out.push(...ball(s, ctx, 'green', [x + 0.35 + k * 0.55, 0.65 + ctx.rng() * 0.15, Z - 0.75], 0.28 + ctx.rng() * 0.15));
  }
  return out;
}

const roof: Rule = {
  label: 'Roof',
  pattern: '117',
  level: 3,
  pending: () => [],
  apply(s, ctx) {
    const { x: X, z: Z } = s.size;
    const out: Out[] = [];
    const form: string = s.data.style?.roof ?? 'mono';
    if (s.data.room) {
      // Sheltering Roof over the heart, a room inside it: low walls, then a deep monopitch
      // over a clerestory, a sawtooth of north lights, or a butterfly round a valley.
      const kh = kneeOf(form);
      return [...knee(s, ctx, kh, form), ...pitched(s, ctx, form, 1.25, kh)];
    }
    if (s.data.tallest && ctx.on('117') && form !== 'canopy') return pitched(s, ctx, form, 1);
    // Cascade of Roofs: a lower roof leans on the taller volume beside it.
    if (s.data.lower && !s.data.jogLower && ctx.on('116') && (s.data.n === 1 || s.data.role === 'side') && wells(s).length === 0) {
      const { lo, hi, alongX } = s.data;
      const up = lo >= hi ? (alongX ? 'W' : 'N') : alongX ? 'E' : 'S';
      const run = up === 'N' || up === 'S' ? Z : X;
      const rise = Math.max(0.5, Math.min(LEAN, Math.max(lo, hi) - s.data.n * H - 0.3, 0.7 + run * 0.06));
      return lean(s, ctx, up as Side, rise, 0.5);
    }
    // A single-storey wing with a solar roof may echo the heart with a smaller roof of
    // its own, of one kind for the whole house.
    const minor: string = s.data.style?.minor ?? 'flat';
    const low = !s.data.tallest && !s.data.jogLower && (!s.data.lower || s.data.own) && s.data.n === 1 && ctx.on('solar') && ctx.on('116') && minor !== 'flat' && wells(s).length === 0;
    if (low && minor !== 'canopy') return pitched(s, ctx, minor, 0.6);
    const roofRoom = (s.data.tallest && ctx.on('117') && form === 'canopy') || (low && minor === 'canopy');

    if (s.data.lower && !roofRoom && ctx.on('118')) {
      // Roof Garden: the lower roofs are terraces off the rooms above.
      const p = '118';
      for (const [pos, size] of [
        [[0, 0, 0], [X, 1.0, 0.04]],
        [[0, 0, Z - 0.04], [X, 1.0, 0.04]],
        [[0, 0, 0], [0.04, 1.0, Z]],
        [[X - 0.04, 0, 0], [0.04, 1.0, Z]],
      ] as [V3, V3][])
        out.push(box(s, ctx, 'glass', pos, size, p));
      // A sedum bed and planters along the south edge, railed off around any light well.
      const holes = wells(s).map((w) => inflate(w, 0.25));
      for (const w of wells(s)) out.push(...ring(s, ctx, 'glass', w, 0, 1.0, 0.04, p));
      out.push(...slab(s, ctx, 'green', [0.5, 0, Z * 0.5], [X - 1, 0.08, Z * 0.5 - 1.4], holes, p));
      const n = Math.max(1, Math.floor((X - 1) / 2.4));
      for (let i = 0; i < n; i++) {
        const x = 0.5 + i * 2.4;
        if (holes.some((w) => overlaps(w, { x0: x, z0: Z - 1.2, x1: x + 1.8, z1: Z - 0.4 }))) continue;
        out.push(box(s, ctx, 'card', [x, 0, Z - 1.2], [1.8, 0.5, 0.8], p));
        for (let k = 0; k < 3; k++) out.push(...ball(s, ctx, 'green', [x + 0.35 + k * 0.55, 0.65 + ctx.rng() * 0.15, Z - 0.8], 0.28 + ctx.rng() * 0.15, p));
      }
      if (!holes.some((w) => overlaps(w, { x0: 0.8, z0: 0.8, x1: 2.4, z1: 1.3 }))) out.push(box(s, ctx, 'card', [0.8, 0, 0.8], [1.6, 0.45, 0.5], p));
      return out;
    }

    // A plain flat roof with a parapet, and racks of panels if the roof is solar.
    for (const [pos, size] of [
      [[0, 0, 0], [X, 0.45, 0.15]],
      [[0, 0, Z - 0.15], [X, 0.45, 0.15]],
      [[0, 0, 0], [0.15, 0.45, Z]],
      [[X - 0.15, 0, 0], [0.15, 0.45, Z]],
    ] as [V3, V3][])
      out.push(box(s, ctx, 'card', pos, size, '96'));
    const holes = wells(s);
    for (const w of holes) out.push(...ring(s, ctx, 'card', w, 0, 0.45, 0.15, '104'));
    if (roofRoom) {
      // Sheltering Roof as a canopy: a solar table over a roof room open to the breeze.
      out.push(...(s.data.tallest ? canopy(s, ctx, 2.7, 0.9) : canopy(s, ctx, 2.3, 0.5)));
    } else if (ctx.on('solar')) {
      const rows = Math.floor((Z - 1) / 2);
      for (let r = 0; r < rows; r++) {
        const z = 1.2 + r * 2;
        if (holes.some((w) => z + 0.8 > w.z0 - 0.2 && z - 0.8 < w.z1 + 0.2)) continue;
        const m = new THREE.Matrix4().compose(
          new THREE.Vector3(X / 2, 0.55, z),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4),
          new THREE.Vector3(X - 1.4, 0.05, 1.3),
        );
        out.push(prim(s, ctx, 'box', 'pv', m, 'solar'));
      }
    }
    return out;
  },
};

// ── Rooms and walls ────────────────────────────────────────────────────────

const mass: Rule = {
  label: 'Mass',
  pattern: '159',
  level: 4,
  pending: (s, ctx) => slab(s, ctx, 'card', [0, 0, 0], [s.size.x, s.size.y, s.size.z], wells(s), ctx.on('116') ? '116' : '96'),
  apply(s, ctx) {
    const { x: X, y: Yh, z: Z } = s.size;
    const { n, lo, hi, alongX, segIndex, role, living } = s.data;
    const out: Out[] = [];
    const holes = wells(s);
    // Slabs stop a hair inside the walls, so their edges never share a face with them
    // (which flickers once the two are coloured differently by a highlight).
    const e = 0.012;
    for (let i = 0; i < n; i++) out.push(...slab(s, ctx, 'card', [e, i * H, e], [X - 2 * e, 0.2, Z - 2 * e], holes, '96'));
    out.push(...slab(s, ctx, 'card', [e, Yh - 0.25, e], [X - 2 * e, 0.245, Z - 2 * e], holes, '96'));
    // Site Repair: a kept tree stands in a glazed light well through every floor.
    for (const w of holes) {
      out.push(...ring(s, ctx, 'glass', w, 0.2, Yh - 0.45, 0.04, '104'));
      for (const [x, z] of [[w.x0, w.z0], [w.x1, w.z0], [w.x0, w.z1], [w.x1, w.z1]])
        out.push(box(s, ctx, 'card', [x - 0.08, 0, z - 0.08], [0.16, Yh, 0.16], '104'));
      out.push(box(s, ctx, 'green', [w.x0, 0, w.z0], [w.x1 - w.x0, 0.12, w.z1 - w.z0], '104'));
    }

    // Intimacy Gradient: the common room at the heart, by the entrance, is open; rooms
    // get smaller and more private further in and higher up.
    const L = alongX ? X : Z;
    const heart = role === 'main' && segIndex === s.data.heart;
    for (let i = 0; i < n; i++) {
      const privacy = i > 0 ? 2 : heart ? 0 : 1;
      if (privacy === 0 && ctx.on('129')) continue;
      const target = ctx.on('127') ? [6, 4.6, 3.4][privacy] : 4.2;
      const parts = divide(L, target);
      let p = 0;
      for (let k = 0; k < parts.length - 1; k++) {
        p += parts[k];
        if (holes.some((w) => (alongX ? p > w.x0 - 0.3 && p < w.x1 + 0.3 : p > w.z0 - 0.3 && p < w.z1 + 0.3))) continue;
        out.push(
          alongX
            ? box(s, ctx, 'card', [p - 0.06, i * H + 0.2, T], [0.12, H - 0.45, Z - 2 * T], '127')
            : box(s, ctx, 'card', [T, i * H + 0.2, p - 0.06], [X - 2 * T, H - 0.45, 0.12], '127'),
        );
      }
    }

    const sides: Side[] = ['N', 'S', 'E', 'W'];
    const h0Of = (side: Side) => (alongX ? (side === 'W' ? lo : side === 'E' ? hi : 0) : side === 'N' ? lo : side === 'S' ? hi : 0);
    // Natural Doors and Windows: windows are chosen for the rooms behind them, but each
    // elevation is composed as a whole: a base of its own, then a mirrored rhythm of
    // columns (A B A, A B B A …) repeated on every upper floor, so windows stack.
    // The house's two upper window types alternate in a form chosen per wall.
    const st = s.data.style;
    const elevation = new Map<Side, Record<string, any>>();
    for (const side of sides) elevation.set(side, { base: st.base, rhythm: { a: st.a, b: st.b, form: pick(ctx.rng, ['ends', 'alt', 'centre', 'all']) } });
    for (let i = 0; i < n; i++) {
      // Without the Intimacy Gradient every room is dressed alike.
      const privacy = i === 0 && heart && ctx.on('129') ? 0 : i > 0 && ctx.on('127') ? 2 : 1;
      const open = sides.filter((sd) => i * H >= h0Of(sd) - 0.01 && living !== sd);
      // Corner windows come on every open corner of a floor or on none, so they pair up.
      const cornerFloor = ctx.on('221') && i > 0 && ctx.rng() < 0.45;
      const corners = cornerFloor ? (['SE', 'SW', 'NE', 'NW'] as const).filter((c) => open.includes(c[0] as Side) && open.includes(c[1] as Side)) : [];
      for (const side of sides) {
        const h0 = h0Of(side);
        if (h0 >= Yh - 0.01 || i * H < h0 - 0.01) continue;
        out.push(
          face(s, side, 'Facade', i * H, (i + 1) * H, {
            toGable: i === n - 1 && (s.data.gables ?? []).includes(side),
            ...elevation.get(side),
            floor: i,
            privacy,
            // Common Areas at the Heart: the shared room's court wall is glass for two storeys.
            heartRoom: heart && i <= 1 && ctx.on('129'),
            family: privacy === 0 ? 'open' : privacy === 1 ? elevation.get(side)!.base : 'rhythm',
            corners,
            onRoof: h0 > 0 && Math.abs(i * H - h0) < 0.01,
            blank: living === side,
          }),
        );
      }
    }
    if (living) out.push(face(s, living, 'LivingWall', 0, Yh));
    return out;
  },
};

type Opening = { ox: number; ow: number; sill: number; head: number; kind: string; p: string; framed?: boolean; deep?: Box2; bay?: Box2 };

// Which corners a facade's two ends touch, by the side it faces.
const ENDS: Record<Side, [string, string]> = { S: ['SW', 'SE'], N: ['NE', 'NW'], E: ['SE', 'NE'], W: ['NW', 'SW'] };

const facade: Rule = {
  label: 'Facade',
  pattern: '159',
  level: 4,
  apply(s, ctx) {
    const W = s.size.x;
    const Hf = s.size.y;
    const d = s.data;
    const side: Side = d.side;
    const lit = ctx.on('159') || side === 'S';
    const wallP = lit ? '159' : '96';
    const bays = divide(W, 3.3);
    // The centre of the elevation: one bay, or the two either side of the axis.
    const isMid = (j: number) => Math.abs(j - (bays.length - 1) / 2) < 0.6;
    // The bay nearest the street, for a door off a split bar's passage.
    let nearStreet = -1;
    if (d.doorSide === side) {
      let best = Infinity;
      let at = 0;
      bays.forEach((bw, j) => {
        const wz = v.set(at + bw / 2, 0, 0).applyMatrix4(s.m).z;
        if (wz < best) [best, nearStreet] = [wz, j];
        at += bw;
      });
    }
    const out: Out[] = [];
    const wall = (pos: V3, size: V3) => {
      if (size[0] > 0.005 && size[1] > 0.005) out.push(box(s, ctx, 'card', pos, size, wallP));
    };
    const pane = (x: number, y: number, w: number, h: number, p: string) => {
      out.push(box(s, ctx, 'glass', [x, y, -T * 0.5 - 0.02], [w, h, 0.04], p));
      const k = Math.round(w / 1.2);
      for (let j = 1; j < k; j++) out.push(box(s, ctx, 'card', [x + (j * w) / k - 0.03, y, -T * 0.5 - 0.04], [0.06, h, 0.06], p));
    };
    const corners: string[] = d.corners ?? [];
    const [startCorner, endCorner] = ENDS[side];
    const shade = ctx.on('238') && side !== 'N' && d.floor > 0;
    // How this facade sets its off-centre windows and shapes its pods.
    const { lowGlass, inward, pod, reveal: revealStyle } = d.style;
    const nb = bays.length;
    // Window seats come in mirrored pairs (or one at the centre).
    const seatK = ctx.rng() < 0.6 ? Math.floor(ctx.rng() * Math.ceil(nb / 2)) : -1;
    // Where a bay sits in the mirrored composition: -1 left half, 0 centre, 1 right half.
    const halfOf = (j: number) => Math.sign(j - (nb - 1) / 2);
    const familyAt = (j: number): string => {
      if (d.family !== 'rhythm') return d.family;
      const { a, b, form } = d.rhythm;
      const k = Math.min(j, nb - 1 - j); // steps in from the nearer end
      const centre = Math.abs(j - (nb - 1) / 2) < 1;
      if (form === 'ends') return k === 0 ? a : b;
      if (form === 'centre') return centre ? b : a;
      if (form === 'all') return a;
      return k % 2 ? b : a;
    };

    // Whether the space in front of a stretch of this wall, out to a depth, is free of the
    // house's other volumes; the margin widens the stretch, for pods near an inside corner.
    const blocks: Block[] = d.blocks ?? [];
    const clear = (x0: number, x1: number, depth: number, margin: number, y0 = 0.4, y1 = Hf - 0.4) => {
      for (let k = 0; k <= 6; k++)
        for (const dz of [0.08, depth])
          for (const y of [y0, (y0 + y1) / 2, y1]) {
            v.set(x0 - margin + ((x1 - x0 + 2 * margin) * k) / 6, y, dz).applyMatrix4(s.m);
            if (blocks.some((b) => (!b.soft || dz > 0.3) && v.x > b.x0 + 0.01 && v.x < b.x1 - 0.01 && v.z > b.z0 + 0.01 && v.z < b.z1 - 0.01 && v.y < b.y1 - 0.01)) return false;
          }
      return true;
    };

    let x = 0;
    bays.forEach((bw, j) => {
      const wa = v.set(x, 0, 0).applyMatrix4(s.m).x;
      const wb = v.set(x + bw, 0, 0).applyMatrix4(s.m).x;
      const door =
        (d.role === 'main' && d.segIndex === d.heart && side === 'N' && d.floor === 0 && d.entranceX >= Math.min(wa, wb) && d.entranceX < Math.max(wa, wb)) ||
        (d.doorSide === side && d.floor === 0 && j === nearStreet);
      const c = (ox: number, ow: number, sill: number, head: number, kind = 'glass', p = '221', framed = false): Opening => ({ ox: x + ox, ow, sill, head, kind, p, framed });

      let os: Opening[] = [];
      if (door) os = [c((bw - 1.8) / 2, 1.8, 0, 2.6, 'door', '110')];
      else if (d.blank) os = [];
      else if (d.heartRoom && side === 'S') os = [c(0.2, bw - 0.4, d.floor === 0 ? 0 : 0.05, Hf - 0.05, 'glass', '129')];
      else if (d.onRoof && isMid(j)) os = [c((bw - Math.min(2.4, bw - 0.6)) / 2, Math.min(2.4, bw - 0.6), 0, 2.6, 'glass', '118')];
      else if (side === 'S' && d.floor > 0 && isMid(j) && ctx.on('167')) os = [c((bw - 2.4) / 2, 2.4, 0, 2.6, 'balcony', '167')];
      // Common Areas at the Heart: the shared room is glass through from street to court.
      else if (d.privacy === 0 && side !== 'E' && side !== 'W' && ctx.on('129')) os = [c(0.25, bw - 0.5, 0, Hf - 0.35, 'glass', '129')];
      // Intimacy Gradient: private rooms show the street only a high band.
      else if (d.privacy === 2 && side === 'N' && ctx.on('127')) os = [c(0.4, bw - 0.8, 2.05, 2.6, 'glass', '127')];
      else if (lit && j === 0 && corners.includes(startCorner)) os = [c(0, Math.min(2.4, bw - 0.4), 0.9, 2.5)];
      else if (lit && j === bays.length - 1 && corners.includes(endCorner)) os = [c(bw - Math.min(2.4, bw - 0.4), Math.min(2.4, bw - 0.4), 0.9, 2.5)];
      else if (lit) {
        const seat = d.floor === 0 && d.privacy === 1 && side !== 'N' && ctx.on('180') && Math.min(j, nb - 1 - j) === seatK;
        if (seat) os = [{ ...c((bw - 2) / 2, 2.0, 0.5, 2.5, 'bay', '180'), bay: { x0: x + (bw - 2) / 2 - 0.3, y0: 0.2, x1: x + (bw + 2) / 2 + 0.3, y1: 2.8 } }];
        else if (!ctx.on('221')) {
          const ow = d.privacy === 2 ? 1.3 : 1.7;
          os = [c((bw - ow) / 2, ow, 0.9, 2.5, 'glass', '159')];
        } else
          switch (familyAt(j).replace('reveal', revealStyle === 'square' ? 'framed' : 'offset')) {
            case 'pairs': // tall and narrow, in pairs
              os = [c(bw / 2 - 1.15, 0.75, 0.3, 2.55), c(bw / 2 + 0.4, 0.75, 0.3, 2.55)];
              break;
            case 'wide': // low and wide, to sit by
              os = [c((bw - Math.min(2.5, bw - 0.6)) / 2, Math.min(2.5, bw - 0.6), 0.6, 2.3)];
              break;
            case 'full': // floor to ceiling
              os = [c(0.3, bw - 0.6, 0, 2.95)];
              break;
            case 'high': // a high, narrow band: light above a headboard, privacy below
              os = [c(0.4, bw - 0.8, 2.05, 2.6)];
              break;
            case 'ribbon': // a band at standing eye height, nearly unbroken
              os = [c(0.12, bw - 0.24, 1.15, 2.5)];
              break;
            case 'tall': // a single tall slot, off-centre
              os = [c(halfOf(j) < 0 ? 0.45 : halfOf(j) > 0 ? bw - 1.35 : (bw - 0.9) / 2, 0.9, 0.15, 2.65)];
              break;
            case 'offset': {
              // A deep frame much larger than its window, which sits in one corner of it.
              // The frame (with its 0.12 rim) fills the bay, so neighbouring frames lock together.
              const aw = bw - 0.24;
              const ax = (bw - aw) / 2;
              const [ay0, ay1] = [0.35, 2.75];
              const gw = Math.min(2.2, Math.round(aw * 0.72 * 20) / 20);
              const gh = 1.9;
              // Mirrored about the elevation's centre: glass toward the ends, or toward the middle.
              const h = halfOf(j) * (inward ? -1 : 1);
              const gx = h < 0 ? ax : h > 0 ? ax + aw - gw : ax + (aw - gw) / 2;
              const gy = lowGlass ? ay0 : ay1 - gh;
              os = [{ ...c(gx, gw, gy, gy + gh), deep: { x0: x + ax, y0: ay0, x1: x + ax + aw, y1: ay1 } }];
              break;
            }
            case 'bay':
              if (ctx.on('180')) {
                // A slant-sided pod stands out from the wall, its glass at the front.
                const pw = Math.min(2.6, bw - 0.6);
                const px = (bw - pw) / 2;
                os = [{ ...c(px + 0.3, pw - 0.6, 0.6, 2.6, 'bay', '180'), bay: { x0: x + px, y0: 0.3, x1: x + px + pw, y1: 2.9 } }];
              } else os = [c(halfOf(j) < 0 ? 0.45 : halfOf(j) > 0 ? bw - 1.35 : (bw - 0.9) / 2, 0.9, 0.15, 2.65)];
              break;
            default: // framed squares with deep reveals
              os = [c((bw - 1.5) / 2, 1.5, 0.8, 2.3, 'glass', '221', true)];
          }
      }

      // Under a glazed gable the windows run up to the ceiling, so they and the gable read
      // as one wall of glass, broken only by the edge of the roof slab.
      if (d.toGable) os = os.map((o) => (o.kind === 'glass' && !o.framed && !o.deep && !o.bay ? { ...o, head: Hf } : o));

      // Along the passage of a split bar, pods, frames and balconies become plain flush windows.
      if (d.gapSides?.includes(side))
        os = os.map((o) => (o.kind === 'door' || (!o.framed && !o.deep && !o.bay && o.kind !== 'balcony') ? o : { ox: o.ox, ow: o.ow, sill: o.kind === 'balcony' ? 0.9 : o.sill, head: o.head, kind: 'glass', p: o.p }));

      // Nothing opens into a neighbouring volume or crashes into it: a pod, frame or
      // balcony that would becomes a plain window, and a window that would is left out.
      os = os.flatMap((o) => {
        if (o.kind === 'door') return [o];
        const bal = o.kind === 'balcony';
        const span = o.bay ?? o.deep ?? (bal ? { x0: x + bw / 2 - Math.min(1.9, bw / 2), x1: x + bw / 2 + Math.min(1.9, bw / 2) } : { x0: o.ox, x1: o.ox + o.ow });
        const depth = o.bay ? 0.85 : bal ? 1.8 : o.deep ? 0.45 : o.framed ? 0.35 : 0.25;
        const [y0, y1] = o.bay ? [o.bay.y0, o.bay.y1] : o.deep ? [o.deep.y0, o.deep.y1] : [o.sill + 0.1, o.head - 0.1];
        if (clear(span.x0, span.x1, depth, depth > 0.3 ? 0.9 : 0.15, y0, y1)) return [o];
        if (depth > 0.3 && clear(o.ox, o.ox + o.ow, 0.25, 0.15, o.sill + 0.1, o.head - 0.1)) return [{ ox: o.ox, ow: o.ow, sill: bal ? 0.9 : o.sill, head: o.head, kind: 'glass', p: o.p }];
        return [];
      });

      // Walls around the openings: piers between them, a sill below and a head above each.
      let cur = x;
      for (const o of os) {
        wall([cur, 0, -T], [o.ox - cur, Hf, T]);
        if (o.sill > 0) wall([o.ox, 0, -T], [o.ow, o.sill, T]);
        wall([o.ox, o.head, -T], [o.ow, Hf - o.head, T]);
        cur = o.ox + o.ow;
        if (o.kind === 'door') out.push(shape(s, 'Door', [o.ox, 0, -T], [o.ow, o.head, T]));
        else if (o.bay) {
          const b = o.bay;
          out.push(shape(s, 'Bay', [b.x0, b.y0, 0], [b.x1 - b.x0, b.y1 - b.y0, 0.85], { pod: pod, hole: { x0: o.ox - b.x0, y0: o.sill - b.y0, x1: o.ox + o.ow - b.x0, y1: o.head - b.y0 } }));
        }
        else {
          pane(o.ox, o.sill, o.ow, o.head - o.sill, o.p);
          if (o.kind === 'balcony') out.push(shape(s, 'Balcony', [x + bw / 2 - Math.min(1.9, bw / 2), 0, 0], [Math.min(3.8, bw), 1.1, 1.8], { flip: halfOf(j) < 0 }));
          if (o.framed) out.push(shape(s, 'Reveal', [o.ox, o.sill, 0], [o.ow, o.head - o.sill, 0.35]));
          else if (o.deep) {
            const a = o.deep;
            out.push(shape(s, 'Reveal', [a.x0, a.y0, 0], [a.x1 - a.x0, a.y1 - a.y0, 0.45], { glass: { x0: o.ox - a.x0, y0: o.sill - a.y0, x1: o.ox + o.ow - a.x0, y1: o.head - a.y0 } }));
          }
          else if (shade && o.kind === 'glass' && o.sill > 0 && clear(o.ox, o.ox + o.ow, 0.8, 0.2, o.sill, o.head)) out.push(shape(s, 'Shade', [o.ox, o.sill, 0], [o.ow, o.head - o.sill, 0], { across: side === 'S' }));
        }
      }
      wall([cur, 0, -T], [x + bw - cur, Hf, T]);
      x += bw;
    });

    // Filtered Light, toward the street: a pierced breeze block screen a step out from the
    // ground floor, broken for the entrance and its canopy, so the rooms behind see out
    // through it without being seen.
    if (side === 'N' && d.floor === 0 && d.role === 'main' && ctx.on('238')) {
      const w0 = v.set(0, 0, 0).applyMatrix4(s.m).x;
      const w1 = v.set(W, 0, 0).applyMatrix4(s.m).x;
      const local = (wx: number) => ((wx - w0) / (w1 - w0)) * W;
      const g = [local(d.entranceX - 2.7), local(d.entranceX + 2.7)].sort((a, b) => a - b);
      const spans = [[0.3, Math.min(W - 0.3, g[0])], [Math.max(0.3, g[1]), W - 0.3]];
      for (let [a, b] of spans) {
        if (b - a < 1.2) continue;
        // Whole blocks only, centred in the stretch.
        const n = Math.floor((b - a) / 0.4);
        a += (b - a - n * 0.4) / 2;
        if (clear(a, a + n * 0.4, 1.6, 0.1, 0.2, 2)) out.push(shape(s, 'Screen', [a, -0.3, 1.25], [n * 0.4, 2.7, 0.14]));
      }
    }
    return out;
  },
};

const reveal: Rule = {
  label: 'Reveal',
  pattern: '223',
  level: 6,
  pending: () => [],
  apply(s, ctx) {
    // Deep Reveals: a thick frame stands proud of the wall, so the light softens.
    if (!ctx.on('223')) return [];
    const { x: w, y: h, z: dz } = s.size;
    const t = 0.12;
    if (s.data.glass) {
      // Faceted: the frame's faces slope from its rim back to a window set off-centre.
      const A: Box2 = { x0: 0, y0: 0, x1: w, y1: h };
      const E = grow2(A, t, t, t, t);
      const f = new Facets();
      f.loft(E, 0, E, dz, true);
      f.ring(E, A, dz, 1);
      f.loft(A, dz, s.data.glass, 0, false);
      return [f.terminal(s, ctx, 'card')];
    }
    return [
      box(s, ctx, 'card', [-t, -t, -0.02], [w + 2 * t, t, dz]),
      box(s, ctx, 'card', [-t, h, -0.02], [w + 2 * t, t, dz]),
      box(s, ctx, 'card', [-t, 0, -0.02], [t, h, dz]),
      box(s, ctx, 'card', [w, 0, -0.02], [t, h, dz]),
    ];
  },
};

const shade: Rule = {
  label: 'Shade',
  pattern: '238',
  level: 6,
  pending: () => [],
  apply(s, ctx) {
    // Filtered Light: louvres over the sunny windows, level to the south and upright
    // fins to the east and west, where the sun is low.
    const { x: w, y: h } = s.size;
    const out: Out[] = [];
    if (s.data.across) {
      out.push(box(s, ctx, 'card', [-0.15, h + 0.12, 0], [0.06, 0.06, 0.8]));
      out.push(box(s, ctx, 'card', [w + 0.09, h + 0.12, 0], [0.06, 0.06, 0.8]));
      for (let k = 0; k < 5; k++) out.push(box(s, ctx, 'card', [-0.15, h + 0.12, 0.05 + k * 0.17], [w + 0.3, 0.04, 0.09]));
    } else {
      const n = Math.max(3, Math.round(w / 0.35) + 1);
      for (let k = 0; k < n; k++) out.push(box(s, ctx, 'card', [(k * (w - 0.04)) / (n - 1), -0.1, 0.05], [0.04, h + 0.2, 0.45]));
    }
    return out;
  },
};

const screen: Rule = {
  label: 'Screen',
  pattern: '238',
  level: 6,
  pending: () => [],
  apply(s, ctx) {
    // A breeze block wall: a grid of 0.4 m blocks on a plinth, each pierced around a
    // diamond, under a solid coping.
    const { x: w, y: h, z: t } = s.size;
    const b = 0.4;
    const base = 0.4; // sunk 0.3 into the ground, so 0.1 shows above the floor
    const rows = Math.floor((h - base - 0.08) / b);
    const top = base + rows * b;
    const out: Out[] = [box(s, ctx, 'card', [0, 0, 0], [w, base, t]), box(s, ctx, 'card', [-0.02, top, -0.02], [w + 0.04, 0.08, t + 0.04])];
    const cols = Math.round(w / b);
    for (let r = 0; r < rows; r++) out.push(box(s, ctx, 'card', [0, base + r * b, 0], [w, 0.035, t]));
    for (let c = 0; c <= cols; c++) out.push(box(s, ctx, 'card', [Math.min(w - 0.035, c * b - 0.0175 * Math.sign(c)), base, 0], [0.035, top - base, t]));
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 4);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const m = new THREE.Matrix4().compose(new THREE.Vector3((c + 0.5) * b, base + (r + 0.5) * b + 0.0175, t / 2), turn, new THREE.Vector3(0.17, 0.17, t));
        out.push(prim(s, ctx, 'box', 'card', m));
      }
    return out;
  },
};

// ── Entrance ───────────────────────────────────────────────────────────────

const door: Rule = {
  label: 'Door',
  pattern: '110',
  level: 5,
  apply(s, ctx) {
    const { x: w, y: h, z: t } = s.size;
    return [
      box(s, ctx, 'card', [0, 0, t * 0.3], [0.08, h, t * 0.4]),
      box(s, ctx, 'card', [w - 0.08, 0, t * 0.3], [0.08, h, t * 0.4]),
      box(s, ctx, 'card', [0, h - 0.08, t * 0.3], [w, 0.08, t * 0.4]),
      box(s, ctx, 'card', [0.08, 0, t * 0.45], [1.05, h - 0.08, 0.06]),
      box(s, ctx, 'glass', [1.13, 0, t * 0.48], [w - 1.21, h - 0.08, 0.03]),
    ];
  },
};

const entrance: Rule = {
  label: 'Entrance',
  pattern: '112',
  level: 5,
  pending: () => [],
  apply(s, ctx) {
    const D = s.size.z;
    const out: Out[] = [];
    const transition = ctx.on('112');
    const terrain: Terrain = s.data.terrain;
    const P: number = s.data.pad;
    const g = (x: number, z: number) => terrain.top(x + s.data.lotX, z + s.data.lotZ);
    // Entrance Transition: a gate in a low wall, then a path that turns once, so the
    // street falls away before the door.
    for (let z = 0.2; z < D - 0.4; z += 0.85) {
      const cx = transition ? (z < D * 0.5 ? 1.2 : 2.5) : 2.5;
      out.push(box(s, ctx, 'path', [cx - 0.75, g(cx, z + 0.3), z], [1.5, 0.06, 0.6], transition ? '112' : '110'));
    }
    if (transition) {
      // A low wall along the lot edge either side of the gate, stepping with the ground.
      for (let x = -3.5; x < 8.6; x += 0.5) {
        if (x + 0.5 > 0.3 && x < 2.1) continue;
        const lx = s.data.lotX + x;
        if (lx < 0.1 || lx + 0.5 > LOT.w - 0.1) continue;
        out.push(box(s, ctx, 'card', [x, g(x + 0.25, 0.3), 0.2], [0.5, 0.9, 0.2]));
      }
      out.push(box(s, ctx, 'card', [0.3, g(0.36, 0.3), 0.15], [0.12, 1.5, 0.3]));
      out.push(box(s, ctx, 'card', [1.98, g(2.04, 0.3), 0.15], [0.12, 1.5, 0.3]));
      for (let k = 0; k < 7; k++) {
        const x = 2.6 + k * 0.85;
        const z = 0.9 + ctx.rng() * 0.4;
        out.push(...ball(s, ctx, 'green', [x, g(x, z) + 0.4, z], 0.35 + ctx.rng() * 0.2));
      }
      // A bench by the door, clear of the wall it stands beside in a Z.
      const bx = s.data.door?.side === 'W' ? 0 : 3.6;
      out.push(box(s, ctx, 'card', [bx, g(bx + 0.7, D - 1.05), D - 1.3], [1.4, 0.45, 0.5]));
    }
    const gap: { w: number; d: number } | null = s.data.gap;
    if (gap) {
      // A split bar: the path runs on through the passage to the court, under a roof that
      // reaches out over the street side to mark the way in (Main Entrance).
      for (let z = D + 0.15; z < D + gap.d - 0.3; z += 0.85) out.push(box(s, ctx, 'path', [2.5 - 0.75, P, z], [1.5, 0.06, 0.6], transition ? '112' : '110'));
      out.push(box(s, ctx, 'card', [2.5 - gap.w / 2 + 0.01, P + H - 0.03, D - 1.4], [gap.w - 0.02, 0.2, gap.d + 1.4], '110'));
    } else if (s.data.door) {
      // A Z: the door is in the heart's end wall, off the entry court; a landing reaches
      // it from the path, under a canopy that stands out from the wall.
      const dz: number = s.data.door.z;
      const east = s.data.door.side === 'E';
      const wx = east ? 1.1 : 3.9;
      out.push(box(s, ctx, 'path', [east ? wx : 3.25, P, dz - 0.9], [0.65, 0.06, 1.8], transition ? '112' : '110'));
      if (ctx.on('110')) {
        out.push(box(s, ctx, 'card', [east ? wx : wx - 2.4, P + 2.85, dz - 1.3], [2.4, 0.18, 2.6], '110'));
        const px = east ? wx + 2.2 : wx - 2.2;
        for (const z of [dz - 1.1, dz + 1.1]) out.push(cyl(s, ctx, 'card', [px, g(px, z), z], [px, P + 2.85, z], 0.07, '110'));
      }
    } else if (ctx.on('110')) {
      // Main Entrance: a canopy that can be seen from the street.
      out.push(box(s, ctx, 'card', [0, P + 2.85, D - 2.4], [5, 0.18, 2.4], '110'));
      out.push(cyl(s, ctx, 'card', [0.3, g(0.3, D - 2.15), D - 2.15], [0.3, P + 2.85, D - 2.15], 0.07, '110'));
      out.push(cyl(s, ctx, 'card', [4.7, g(4.7, D - 2.15), D - 2.15], [4.7, P + 2.85, D - 2.15], 0.07, '110'));
    }
    return out;
  },
};

// ── Edges ──────────────────────────────────────────────────────────────────

const arcade: Rule = {
  label: 'Arcade',
  pattern: '119',
  level: 6,
  pending: () => [],
  apply(s, ctx) {
    if (!ctx.on('119')) return [];
    const W = s.size.x;
    const n = Math.max(2, Math.round(W / 2.8) + 1);
    // With the cascade on (116) the arcade is its last step: a lean-to off the
    // house wall, falling from the first floor line to the posts.
    if (ctx.on('116')) {
      const hi = 3.1, lo = 2.5, D = 2.6;
      const a = Math.atan2(hi - lo, D);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(W / 2, (hi + lo) / 2 + 0.1, D / 2),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a),
        new THREE.Vector3(1, 1, 1),
      );
      const out: Out[] = [
        prim(s, ctx, 'box', 'card', m.multiply(new THREE.Matrix4().makeScale(W + 0.2, 0.18, Math.hypot(D, hi - lo))), '119'),
        box(s, ctx, 'card', [0, lo - 0.25, 2.1], [W, 0.22, 0.22]),
      ];
      for (let i = 0; i < n; i++) {
        const x = 0.2 + (i * (W - 0.4)) / (n - 1);
        out.push(cyl(s, ctx, 'card', [x, 0, 2.2], [x, lo - 0.03, 2.2], 0.11));
      }
      return out;
    }
    const out: Out[] = [box(s, ctx, 'card', [0, 2.9, 0], [W, 0.22, 2.4]), box(s, ctx, 'card', [0, 2.7, 2.1], [W, 0.2, 0.22])];
    for (let i = 0; i < n; i++) {
      const x = 0.2 + (i * (W - 0.4)) / (n - 1);
      out.push(cyl(s, ctx, 'card', [x, 0, 2.2], [x, 2.9, 2.2], 0.11));
    }
    return out;
  },
};

const balcony: Rule = {
  label: 'Balcony',
  pattern: '167',
  level: 6,
  pending: () => [],
  apply(s, ctx) {
    const w = s.size.x;
    const dz = s.size.z;
    const out: Out[] = [
      box(s, ctx, 'card', [0, -0.22, 0], [w, 0.22, dz]),
      box(s, ctx, 'glass', [0, 0, dz - 0.06], [w, 1.0, 0.04]),
      box(s, ctx, 'card', [0, 1.0, dz - 0.08], [w, 0.05, 0.08]),
      box(s, ctx, 'glass', [0, 0, 0], [0.04, 1.0, dz]),
      box(s, ctx, 'glass', [w - 0.04, 0, 0], [0.04, 1.0, dz]),
      box(s, ctx, 'card', [s.data.flip ? 0.2 : w - 0.9, 0, 0.25], [0.7, 0.45, 1.2]),
    ];
    for (let k = 0; k < 3; k++) out.push(...ball(s, ctx, 'green', [s.data.flip ? 0.55 : w - 0.55, 0.6 + ctx.rng() * 0.2, 0.45 + k * 0.4], 0.25 + ctx.rng() * 0.12));
    return out;
  },
};

const bay: Rule = {
  label: 'Bay',
  pattern: '180',
  level: 6,
  pending: (s, ctx) => {
    const o: Box2 = s.data.hole;
    return [box(s, ctx, 'glass', [o.x0, o.y0, -T * 0.5 - 0.02], [o.x1 - o.x0, o.y1 - o.y0, 0.04], '159')];
  },
  apply(s, ctx) {
    // A window place as a bunker pod: its sides, soffit and sill all slant in toward
    // a smaller glazed front, so the seat inside is sheltered and the view framed.
    const { x: w, y: h, z: dz } = s.size;
    const B: Box2 = { x0: 0, y0: 0, x1: w, y1: h };
    const O: Box2 = s.data.hole;
    const F = s.data.pod === 'hex' ? grow2(B, -0.45, -0.3, -0.45, -0.55) : grow2(B, -0.28, -0.75, -0.28, 0);
    const P = grow2(F, -0.13, -0.13, -0.13, -0.13);
    const f = new Facets();
    f.loft(B, 0, F, dz, true);
    f.ring(F, P, dz, 1);
    f.loft(P, dz, O, 0, false);
    const zg = dz - 0.1;
    const g = lerp2(O, P, zg / dz);
    return [f.terminal(s, ctx, 'card'), box(s, ctx, 'glass', [g.x0, g.y0, zg - 0.015], [g.x1 - g.x0, g.y1 - g.y0, 0.03])];
  },
};

// ── Garden ─────────────────────────────────────────────────────────────────

const treeRule: Rule = {
  label: 'Tree',
  pattern: '171',
  level: 1,
  apply(s, ctx) {
    const height = s.data.height ?? 6;
    const parts = tree(ctx.rng, height);
    const p = s.data.credit ?? '171';
    const clear: number = s.data.clear ?? 0;
    const lift = (u: THREE.Vector3): V3 => [u.x, u.y + clear, u.z];
    const out: Out[] = [];
    if (clear) out.push(cyl(s, ctx, 'card', [0, 0, 0], [0, clear, 0], height * 0.03, p));
    for (const g of parts.segments) out.push(cyl(s, ctx, 'card', lift(g.a), lift(g.b), Math.max(g.r, 0.025), p));
    // Leaf clusters are billboards: the model turns them to face the camera.
    for (const l of parts.leaves) {
      out.push(leaf(s, ctx, lift(l.p), l.r * 3.2, p));
    }
    return out;
  },
};

const courtyard: Rule = {
  label: 'Courtyard',
  pattern: '115',
  level: 7,
  pending: () => [],
  apply(s, ctx) {
    if (!ctx.on('115')) return [];
    const { x: W, z: D } = s.size;
    const out: Out[] = [];
    // Courtyards Which Live: paved, with a tree to sit under and a seat facing the sun.
    // A kept tree standing in the courtyard becomes its tree.
    const c: Rect = s.data.courtRect;
    const own = (s.data.keep as Keep[]).map((k) => ({ x: k.x - c.x0, z: k.z - c.z0 })).find((k) => k.x > 0 && k.x < W && k.z > 0 && k.z < D);
    const tx = own ? own.x : W * (0.35 + ctx.rng() * 0.3);
    const tz = own ? own.z : D * 0.55;
    const nx = Math.floor(W / 1.1);
    const nz = Math.floor(D / 1.1);
    for (let i = 0; i < nx; i++)
      for (let k = 0; k < nz; k++) {
        const x = 0.1 + i * 1.1;
        const z = 0.1 + k * 1.1;
        if (Math.hypot(x + 0.5 - tx, z + 0.5 - tz) < 1.3) continue;
        out.push(box(s, ctx, 'path', [x, 0, z], [1.0, 0.05, 1.0]));
      }
    if (own || (W > 4 && D > 4)) {
      if (!own) out.push(shape(s, 'Tree', [tx, 0, tz], [0, 0, 0], { height: 3.4 + ctx.rng() * 0.8, credit: '115' }));
      out.push(box(s, ctx, 'card', [tx - 1.6, 0, tz + 1.2], [3.2, 0.45, 0.5]));
    }
    return out;
  },
};

const garden: Rule = {
  label: 'Garden',
  pattern: '172',
  level: 7,
  pending: () => [],
  apply(s, ctx) {
    const { rng } = ctx;
    const obstacles: Rect[] = [...s.data.obstacles];
    const keep: Keep[] = s.data.keep;
    const court: Rect = s.data.court;
    const courtObstacle = obstacles[obstacles.length - 1];
    const terrain: Terrain = s.data.terrain;
    const g = terrain.top;
    const bounds: Rect = { x0: 0.6, z0: STREET + 0.6, x1: LOT.w - 0.6, z1: LOT.d - 0.6 };
    const free = (r: Rect) =>
      r.x0 > bounds.x0 && r.x1 < bounds.x1 && r.z0 > bounds.z0 && r.z1 < bounds.z1 &&
      obstacles.every((o) => !overlaps(o, r)) && keep.every((k) => !rectNearCircle(r, k, 0.3));
    const out: Out[] = [];

    // Trellised Walk: from the courtyard out into the garden.
    if (ctx.on('174')) {
      const cx = (court.x0 + court.x1) / 2;
      const z0 = court.z1 + 0.2;
      const len = Math.min(9, bounds.z1 - z0);
      const walk = { x0: cx - 1.1, z0, x1: cx + 1.1, z1: z0 + len };
      if (len > 3 && obstacles.filter((o) => o !== courtObstacle).every((o) => !overlaps(o, walk)) && keep.every((k) => !rectNearCircle(walk, k, 0))) {
        const n = Math.floor(len / 1.5);
        // The trellis keeps a level top while the walk steps down the layers beneath it.
        let topY = 0;
        for (let i = 0; i <= n; i++) topY = Math.max(topY, g(cx, z0 + 0.2 + (i * (len - 0.4)) / n));
        const Y = topY + 2.4;
        for (let i = 0; i <= n; i++) {
          const z = z0 + 0.2 + (i * (len - 0.4)) / n;
          out.push(cyl(s, ctx, 'card', [cx - 0.95, g(cx - 0.95, z), z], [cx - 0.95, Y, z], 0.05, '174'));
          out.push(cyl(s, ctx, 'card', [cx + 0.95, g(cx + 0.95, z), z], [cx + 0.95, Y, z], 0.05, '174'));
          out.push(box(s, ctx, 'card', [cx - 1.1, Y, z - 0.05], [2.2, 0.1, 0.1], '174'));
          out.push(box(s, ctx, 'path', [cx - 0.6, g(cx, z), z - 0.3], [1.2, 0.05, 0.6], '174'));
        }
        for (const sx of [-0.95, -0.3, 0.3, 0.95])
          out.push(box(s, ctx, 'card', [cx + sx - 0.03, Y + 0.1, z0 + 0.15], [0.06, 0.06, len - 0.3], '174'));
        for (let k = 0; k < len * 5; k++) {
          const sd = rng() < 0.5 ? -1 : 1;
          const onTop = rng() < 0.6;
          const z = z0 + 0.3 + rng() * (len - 0.6);
          out.push(...ball(s, ctx, 'green', onTop ? [cx + (rng() - 0.5) * 2.2, Y + 0.15 + rng() * 0.2, z] : [cx + sd * 0.95, g(cx + sd * 0.95, z) + 0.3 + rng() * 2.1, z], 0.18 + rng() * 0.2, '174'));
        }
        obstacles.push(inflate(walk, 0.4));
      }
    }

    // Vegetable Garden: raised beds in full sun.
    if (ctx.on('177')) {
      for (let tries = 0; tries < 80; tries++) {
        const bw = 4.6;
        const bd = 4.2;
        const x = bounds.x0 + rng() * (bounds.x1 - bounds.x0 - bw);
        const z = bounds.z0 + 2 + rng() * (bounds.z1 - bounds.z0 - bd - 2);
        const r = { x0: x, z0: z, x1: x + bw, z1: z + bd };
        if (!free(r) || !terrain.flat(r)) continue;
        const y = g(x, z);
        for (let b = 0; b < 3; b++) {
          const bx = x + 0.1 + b * 1.55;
          out.push(box(s, ctx, 'card', [bx, y, z + 0.1], [1.15, 0.45, bd - 0.2], '177'));
          for (let k = 0; k < 6; k++)
            for (let c = 0; c < 2; c++)
              out.push(...ball(s, ctx, 'green', [bx + 0.3 + c * 0.55, y + 0.55, z + 0.45 + k * 0.62], 0.16 + rng() * 0.1, '177'));
        }
        obstacles.push(inflate(r, 0.3));
        break;
      }
    }

    // Tree Places: trees planted to make places, each with a seat beneath.
    if (ctx.on('171')) {
      const n = 2 + Math.floor(rng() * 2);
      for (let placed = 0, tries = 0; placed < n && tries < 80; tries++) {
        const x = bounds.x0 + 2 + rng() * (bounds.x1 - bounds.x0 - 4);
        const z = bounds.z0 + 2 + rng() * (bounds.z1 - bounds.z0 - 4);
        const r = { x0: x - 1.8, z0: z - 1.8, x1: x + 1.8, z1: z + 1.8 };
        const seat = { x0: x - 0.8, z0: z + 0.9, x1: x + 0.8, z1: z + 1.35 };
        if (!free(r) || !terrain.flat(seat)) continue;
        out.push(shape(s, 'Tree', [x, g(x, z), z], [0, 0, 0], { height: 3.8 + rng() * 1.4, credit: '171' }));
        out.push(box(s, ctx, 'card', [x - 0.8, g(x, z + 1.1), z + 0.9], [1.6, 0.45, 0.45], '171'));
        obstacles.push(r);
        placed++;
      }
    }

    // Garden Growing Wild: shrubs drift along the edges and around the trees.
    if (ctx.on('172')) {
      for (let k = 0; k < 160; k++) {
        const edge = rng() < 0.6;
        let x = bounds.x0 + rng() * (bounds.x1 - bounds.x0);
        let z = bounds.z0 + rng() * (bounds.z1 - bounds.z0);
        if (edge) {
          const e = Math.floor(rng() * 3);
          if (e === 0) x = bounds.x0 + rng() * 1.6;
          else if (e === 1) x = bounds.x1 - rng() * 1.6;
          else z = bounds.z1 - rng() * 1.6;
        }
        const r = 0.25 + rng() * 0.45;
        const rect = { x0: x - r, z0: z - r, x1: x + r, z1: z + r };
        if (!free(rect)) continue;
        out.push(...ball(s, ctx, 'green', [x, g(x, z) + r * 0.7, z], r, '172'));
      }
    }
    return out;
  },
};

const livingWall: Rule = {
  label: 'LivingWall',
  pattern: 'living',
  level: 7,
  pending: () => [],
  apply(s, ctx) {
    // Living Walls: planted cables up the blind gable ends.
    const { x: W, y: Hh } = s.size;
    const out: Out[] = [];
    const n = Math.floor((W - 0.8) / 0.55);
    for (let i = 0; i <= n; i++) {
      const x = 0.4 + i * 0.55;
      const h = Hh * (0.55 + ctx.rng() * 0.4);
      out.push(cyl(s, ctx, 'card', [x, 0.3, 0.06], [x, h + 0.2, 0.06], 0.015));
      for (let y = 0.5; y < h; y += 0.32 + ctx.rng() * 0.12) out.push(leaf(s, ctx, [x + (ctx.rng() - 0.5) * 0.12, y, 0.16], 0.42 + ctx.rng() * 0.2));
      out.push(leaf(s, ctx, [x, h + 0.15, 0.16], 0.55 + ctx.rng() * 0.2));
    }
    out.push(box(s, ctx, 'card', [0.2, 0, 0], [W - 0.4, 0.35, 0.45]));
    return out;
  },
};

export const RULES: Rule[] = [lot, houseZone, wing, roof, mass, facade, reveal, shade, screen, bay, door, entrance, arcade, balcony, treeRule, courtyard, garden, livingWall];

export function axiom() {
  return shape(null, 'Lot', [-LOT.w / 2, 0, -LOT.d / 2], [LOT.w, 0, LOT.d]);
}
