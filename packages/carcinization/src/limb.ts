// The shape language found on the lower leg, as a builder for any limb: a skin drawn by four outlines, split into
// two shells by one flowing seam, left open along one side for the mechanics, with every edge rolled under.
// A limb runs down its own y from its first joint, with x out to the side (outer is +x) and z forward.
import { GLYPHS, SHEET, WIDE, type Dress } from './details';
import { detail, both, clamp, ease, flat, mesh, outline, profile, type Field, type P2 } from './sdf';

/** A mark isn't a paint but a stencil, with a place on the sheet of glyphs for every point. */
export type Colour = 'body' | 'accent' | 'shade' | 'hollow' | 'dark' | 'mark';
export type Part = { name: string; colour: Colour; build: () => ReturnType<typeof mesh> & { uv?: Float32Array } };

export type Outlines = { outer: P2[]; inner: P2[]; fore: P2[]; rear: P2[]; middle?: P2[] };
/** How square a limb is across: each section is a round pulled out towards a box, so its faces are broad and taut and turn quickly at the corners. This is the power, 2.5, with its powers written out below. */
const SQUARE = 2.5;
const reached = (x: number, z: number) => { const a = Math.abs(x), b = Math.abs(z); return (a * a * Math.sqrt(a) + b * b * Math.sqrt(b)) ** (1 / SQUARE); };
/** Distance to a skin, leaving behind the angle round it (0 is the front, + the outer side) and its half width there. */
export const at = { angle: 0, width: 0 };
export function skinOf(o: Outlines): Field & { on: (angle: number, y: number) => P3 } {
  const from = Math.max(...[o.outer, o.inner, o.fore, o.rear].map((p) => p[0][0])), to = Math.min(...[o.outer, o.inner, o.fore, o.rear].map((p) => p[p.length - 1][0]));
  const [outer, inner, fore, rear] = [o.outer, o.inner, o.fore, o.rear].map((p) => profile(p));
  const middle = o.middle ? profile(o.middle) : (y: number) => (fore(y) + rear(y)) / 2;
  const n = Math.ceil(to - from) + 1, x = new Float32Array(n), z = x.slice(), w = x.slice(), f = x.slice(), b = x.slice();
  for (let i = 0; i < n; i++) {
    const y = from + i;
    z[i] = middle(y); x[i] = (outer(y) + inner(y)) / 2; w[i] = (outer(y) - inner(y)) / 2; f[i] = fore(y) - z[i]; b[i] = z[i] - rear(y);
  }
  const field: Field = (px, py, pz) => {
    const q = clamp(py - from, 0, n - 1.001), i = q | 0, t = q - i, mix = (a: Float32Array) => a[i] + (a[i + 1] - a[i]) * t;
    const width = mix(w), dz = pz - mix(z), depth = dz > 0 ? mix(f) : mix(b), X = (px - mix(x)) / width, Z = dz / depth, g = Math.max(1e-6, reached(X, Z)), u = Math.abs(X) / g, v = Math.abs(Z) / g;
    at.angle = Math.atan2(X, Z); at.width = width;
    return (g - 1) / Math.max(1e-9, Math.hypot((u * Math.sqrt(u)) / width, (v * Math.sqrt(v)) / depth));
  };
  /** The point of the skin at an angle and a height. */
  const on = (angle: number, y: number): P3 => {
    const i = Math.round(clamp(y - from, 0, n - 1)), k = 1 / reached(Math.sin(angle), Math.cos(angle)), c = Math.cos(angle) * k;
    return [x[i] + w[i] * Math.sin(angle) * k, y, z[i] + c * (c > 0 ? f[i] : b[i])];
  };
  return Object.assign(field, { on });
}

/** How far a plate's edge is rounded over, for the half width of the part there: one small even radius, as if a rounding bit followed the cut. */
export const bit = (width: number) => clamp(width * 0.085, 3.5, 8.5);
/** A shell covering a region of the skin (negative inside): cut square through, its face true to the skin right up to the cut, then rounded over at the edge. */
export const pillow = (d: number, region: number, proud = 0, wall = 0, most = 28) => {
  const thick = clamp(at.width * 0.3, 10, most), r = bit(at.width);
  return both(both(d - proud, region, r), -(d + Math.max(thick, wall)), r * 0.6);
};

export type P3 = [number, number, number];
/** Distance to a rounded rod from a to b: what's cut away where another limb passes through. */
export const rod = (a: P3, b: P3, r: number): Field => {
  const [ex, ey, ez] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = ex * ex + ey * ey + ez * ez || 1;
  return (x, y, z) => {
    const t = clamp(((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / l);
    return Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t, z - a[2] - ez * t) - r;
  };
};

type Limb = Outlines & {
  name: string;
  /**
   * Where the two shells meet, as lobes going round the limb: [the angle where a lobe starts, the y it reaches].
   * Every lobe ends in a full round, the way the shin's do, so the seam never comes to a point. Without it, one shell.
   */
  seam?: P2[];
  /** The ends of the shells: [angle, y] round the limb. */
  top: P2[]; bottom: P2[];
  /** Closed over at the top instead: y, the rounding of its rim, and the slope of the flat across x and z. */
  lid?: { y: number; round: number; x?: number; z?: number };
  /** The side left open: the angle it faces, and [y, half its width in radians]. */
  open?: { at: number; half: P2[] };
  /** The accent: [angle, y] round a patch of the lower shell, and the limb's radius there. */
  cap?: { patch: P2[]; radius: number; colour?: Colour };
  cuts?: Field[];
  /** Cuts that get a dark wall behind them, so an opening into a hollow part doesn't show daylight through it. */
  wells?: Field[];
  /** How far the corners between the seam and the other edges are rounded. */
  blunt?: number;
  gap?: number; most?: number; cell?: number; solid?: boolean;
  colours?: [Colour, Colour];
  /** Ports, holes and marks. Each settles in the clearest place near the one it asks for, or shrinks to fit. */
  dress?: Dress;
};

const TURN = Math.PI * 2;
const round = (points: P2[]) => {
  const p = points.slice().sort((a, b) => a[0] - b[0]);
  return profile([...p.map(([a, y]) => [(a - TURN) * 100, y]), ...p.map(([a, y]) => [a * 100, y]), ...p.map(([a, y]) => [(a + TURN) * 100, y])]);
};
const wrap = (a: number) => a - TURN * Math.round(a / TURN);

/** How square the lobes' ends are: 1 is a plain half ellipse, and less is tauter, flatter across the end with a quicker turn into the side. */
const TAUT = 0.7;
/** The seam unrolled: each lobe's end is a taut half round as wide as the lobe, joined to its neighbours by straight sides. */
function lobes(s: P2[], R: number): P2[] {
  const n = s.length, out: P2[] = [];
  const lobe = (i: number) => { const k = ((i % n) + n) % n, turn = ((i - k) / n) * TURN; return { from: s[k][0] + turn, y: s[k][1] }; };
  for (let i = -n; i <= 2 * n; i++) {
    const a = lobe(i - 1), b = lobe(i), c = lobe(i + 1), side = b.from * R, deep = Math.abs(b.y - a.y) / 2, way = Math.sign(b.y - a.y);
    const w0 = ((b.from - a.from) * R) / 2, w1 = ((c.from - b.from) * R) / 2, h0 = Math.min(w0 * 1.1, deep), h1 = Math.min(w1 * 1.1, deep);
    for (let k = 0; k <= 12; k++) { const t = (k / 12) * (Math.PI / 2); out.push([side - w0 + w0 * Math.sin(t) ** TAUT, a.y + way * h0 * (1 - Math.max(0, Math.cos(t)) ** TAUT)]); }
    for (let k = 0; k < 12; k++) { const t = (k / 12) * (Math.PI / 2); out.push([side + w1 * (1 - Math.max(0, Math.cos(t)) ** TAUT), b.y - way * h1 * (1 - Math.sin(t) ** TAUT)]); }
  }
  return out;
}

type Surface = { skin: ReturnType<typeof skinOf>; closed: Field; R: number; gap: number; above: (a: number, y: number) => number; room: (a: number, y: number) => number; /** Above 0 in the openings. */ bare: Field };
const unit = ([x, y, z]: P3): P3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
const slope = (f: Field, [x, y, z]: P3): P3 => unit([f(x + 1, y, z) - f(x - 1, y, z), f(x, y + 1, z) - f(x, y - 1, z), f(x, y, z + 1) - f(x, y, z - 1)]);
/** A round bar along a line, measured as it ends up on the mech, so it stays round on a stretched part. */
type Bar = { c: P3; way: P3; scale: P3; mean: number };
const along = ({ c, way, scale, mean }: Bar, x: number, y: number, z: number) => {
  const dx = (x - c[0]) * scale[0], dy = (y - c[1]) * scale[1], dz = (z - c[2]) * scale[2], t = dx * way[0] + dy * way[1] + dz * way[2];
  return [t / mean, Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - t * t)) / mean];
};

/** Makes a solid part one flat dark, drawn over the paint. */
const inked = (m: ReturnType<typeof mesh>) => {
  const at = GLYPHS.indexOf('o'), uv = new Float32Array((m.position.length / 3) * 2);
  for (let i = 0; i < uv.length; i += 2) { uv[i] = ((at % SHEET[0]) + 0.5) / SHEET[0]; uv[i + 1] = 1 - (Math.floor(at / SHEET[0]) + 0.5) / SHEET[1]; }
  return { ...m, uv };
};

/** A flat dark ring round a bar, at `t` along it. */
function ring({ c, way: w, scale, mean }: Bar, t: number, inner: number, outer: number) {
  const N = 40, position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [], at = GLYPHS.indexOf('o');
  const u = unit(Math.abs(w[1]) < 0.9 ? [w[2], 0, -w[0]] : [0, -w[2], w[1]]), v: P3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  const n = unit([w[0] * scale[0], w[1] * scale[1], w[2] * scale[2]]);
  for (let i = 0; i <= N; i++) for (const r of [inner, outer]) {
    const a = (i / N) * Math.PI * 2, p = c.map((q, k) => q + ((w[k] * t + (u[k] * Math.cos(a) + v[k] * Math.sin(a)) * r) * mean) / scale[k]), j = position.length / 3;
    position.push(p[0], -p[1], p[2]); normal.push(n[0], -n[1], n[2]);
    uv.push(((at % SHEET[0]) + 0.5) / SHEET[0], 1 - (Math.floor(at / SHEET[0]) + 0.5) / SHEET[1]);
    if (i < N && r === inner) index.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); // y is flipped on the way out, which turns these round to face out
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint32Array(index), uv: new Float32Array(uv) };
}

/** Puts the details on a limb's two shells. */
function dressed(dress: Dress | undefined, name: string, s: Surface, upper: Field, lower: Field) {
  const parts: Part[] = [], tips: P3[] = [];
  if (!dress) return { upper, lower, parts, tips };
  const e = dress.frame?.elements ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], size = (k: number) => Math.hypot(e[k], e[k + 1], e[k + 2]);
  const scale: P3 = [size(0), size(4), size(8)], mean = Math.cbrt(scale[0] * scale[1] * scale[2]), round = (scale[0] + scale[2]) / 2;
  const mirrored = e[0] * (e[5] * e[10] - e[6] * e[9]) - e[4] * (e[1] * e[10] - e[2] * e[9]) + e[8] * (e[1] * e[6] - e[2] * e[5]) < 0, upended = e[5] < 0;
  const taken: { a: number; y: number; r: number }[] = [];
  /** Distance round the limb for each radian, here. */
  const girth = (a: number, y: number) => { const p = s.skin.on(a - 0.05, y), q = s.skin.on(a + 0.05, y); return Math.hypot(p[0] - q[0], p[2] - q[2]) * 10; };
  /** The clearest place near the one asked for, and how much of `need` fits there. */
  const settle = ([a0, y0]: [number, number], need: number, stay = 0.16) => {
    let best = { a: a0, y: y0, fits: 0, score: -Infinity };
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
      const a = a0 + i * 0.1, y = y0 + j * 18, g = girth(a, y);
      let room = s.room(a, y);
      for (const t of taken) room = Math.min(room, Math.hypot((a - t.a) * g, y - t.y) - t.r);
      const score = Math.min(room, need) - Math.hypot(i * 0.1 * g, j * 18) * stay;
      if (score > best.score) best = { a, y, fits: clamp(room / need), score };
    }
    taken.push({ a: best.a, y: best.y, r: need * best.fits });
    return best;
  };
  const crown = (x: number, z: number) => {
    let y = -200;
    for (let i = 0; i < 60; i++) y += Math.max(0.5, s.closed(x, y, z) * 0.7);
    return bar(0, 0, 0, [x, y, z]);
  };
  const bar = (a: number, y: number, lean = 0, c = s.skin.on(a, y)): Bar => {
    const n = slope(s.closed, c);
    return { c, way: unit([n[0] / scale[0], n[1] / scale[1] + lean, n[2] / scale[2]]), scale, mean };
  };
  const work: { top: boolean; shape: (d: number, x: number, y: number, z: number) => number }[] = [];
  const plug = (b: Bar, from: number, r: number) => {
    const c = b.c, l = (Math.abs(from) + r + 12) * Math.max(1, mean / Math.min(...scale)) * 1.3, min = c.map((v) => v - l), max = c.map((v) => v + l);
    parts.push({ name: `${name}, plug`, colour: 'dark', build: () => mesh((x, y, z) => { const [t, q] = along(b, x, y, z); return both(q - r, Math.abs(t - from) - 4, 1); }, min, max, clamp(r / 7, 1.6, 3)) });
  };

  /** Lays stencils on the shell as it is before anything is cut into it. */
  const stamp = (glyphs: string[], a0: number, y0: number, tall: number, across: number, over = false, turn = false) => {
    const wide = glyphs.map((g) => WIDE[g]), total = wide.reduce((a, b) => a + b), shell = s.above(a0, y0) < 0 ? upper : lower, right = (mirrored ? -1 : 1) * (upended ? -1 : 1), under = upended ? -1 : 1;
    parts.push({ name: `${name}, mark`, colour: 'mark', build: () => {
      const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [], N = over ? 26 : 10;
      // One that runs over a seam lies on whichever shell is there.
      const skin: Field = over && s.above(a0, y0) !== -1e3 ? (x, y, z) => Math.min(upper(x, y, z), lower(x, y, z)) : shell;
      let u0 = -total / 2;
      glyphs.forEach((g, n) => {
        const first = position.length / 3, at = GLYPHS.indexOf(g);
        for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
          const u = u0 + (wide[n] * i) / N, v = j / N - 0.5;
          let p = turn ? s.skin.on(a0 - right * v * across, y0 + under * u * tall) : s.skin.on(a0 + right * u * across, y0 + under * v * tall);
          for (let k = 0; k < 4; k++) { const d = skin(...p) - 1.4, q = slope(skin, p); p = p.map((v, a) => v - q[a] * clamp(d, -12, 12)) as P3; }
          const q = slope(skin, p);
          position.push(p[0], -p[1], p[2]); normal.push(q[0], -q[1], q[2]);
          uv.push(((at % SHEET[0]) + i / N) / SHEET[0], 1 - (Math.floor(at / SHEET[0]) + j / N) / SHEET[1]);
          if (i < N && j < N) { const a = first + j * (N + 1) + i, t = right * under > 0 ? [a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2] : [a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1]; index.push(...t); }
        }
        u0 += wide[n];
      });
      return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint32Array(index), uv: new Float32Array(uv) };
    } });
  };
  for (const o of dress.holes ?? []) {
    // A triangle with its point up, as tight as the paint allows. Point down, it would make a face.
    const spot = settle(o.at, (o.r * 2.7) / mean, 0.6);
    if (spot.fits < 0.5) continue;
    const r = (o.r * spot.fits) / mean, g = girth(spot.a, spot.y);
    for (const [u, v] of [[0, -1.55], [-1.4, 0.85], [1.4, 0.85]]) {
      const b = bar(spot.a + (u * r * mean) / round / g, spot.y + (v * r * mean) / scale[1]), deep = Math.max(r * 1.2, 46 / mean);
      work.push({ top: s.above(spot.a, spot.y) < 0, shape: (d, x, y, z) => { const [t, q] = along(b, x, y, z); return q > r * 2 ? d : both(d, -both(q - r, -deep - t, 1), r * 0.22); } });
      plug(b, -deep, r * 1.12);
      stamp(['o'], spot.a + (u * r * mean) / round / g, spot.y + (v * r * mean) / scale[1], (r * 2.3 * mean) / scale[1], (r * 2.3 * mean) / round / g);
    }
  }
  for (const { at: [X0, Z0], wide, long, deep, slats, rise } of dress.vents ?? []) {
    // Seen from above, u runs across the vent and v down it, from the brow to the bottom edge.
    const k = 1 / mean, down = 1 / scale[1], under = 300, l = [-wide - 40, wide + 40].map((u) => (X0 + u) / scale[0]);
    const plan = flat(outline([[-wide, 0, 22], [wide, 0, 22], [wide, long, 22], [-wide, long, 22]]), [-wide - 60, -60, wide + 60, long + 60], 3);
    const soft = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
    /** The shell swells up to the brow, and down again along the vent's sides. */
    const hood = (u: number, v: number) => rise * soft(-200, -6, v) * (1 - soft(0, long, v)) * (1 - soft(wide, wide + 110, Math.abs(u)));
    /** How far outside the opening a place is, how far down it, and how far out of the shell, in the drawing's units. */
    const place = (x: number, y: number, z: number) => {
      const u = x * scale[0] - X0, v = z * scale[2] - Z0;
      return y > under ? undefined : { r: v < -50 || v > long + 50 || Math.abs(u) > wide + 50 ? 100 : plan(u, v), v, h: hood(u, v) * (1 - soft(90, 170, y)), d: s.closed(x, y, z) * scale[1] };
    };
    work.push({ top: true, shape: (d, x, y, z) => { const q = place(x, y, z); return q ? both(d - q.h * down, 4 * k - both(q.r, q.h - q.d - deep, 6) * k, 5 * k) : d; } });
    const low: P3 = [l[0], -60 - rise * down, (Z0 - 30) / scale[2]], high: P3 = [l[1], under, (Z0 + long + 30) / scale[2]];
    const inside = (shape: (q: NonNullable<ReturnType<typeof place>>) => number): Field => (x, y, z) => { const q = place(x, y, z); return q ? Math.max(shape(q) * k, s.bare(x, y, z) + 10 * k) : 50; };
    parts.push({ name: `${name}, vent well`, colour: 'dark', build: () => mesh(inside((q) => both(both(q.r - 12, q.d - q.h + 30, 2), Math.max(q.h - q.d - deep - 12, -both(q.r, q.h - q.d - deep)))), low, high, 3.5) });
    // What shows between the louvers is inked, like the holes, so the gaps stay crisp.
    parts.push({ name: `${name}, vent dark`, colour: 'mark', build: () => inked(mesh(inside((q) => both(q.r - 2, Math.abs(q.d - q.h + deep * 0.7) - 4, 1)), low, high, 3)) });
    // Each louver tucks in at the top and stands out at its lower edge, over the gap above the next.
    // They stop short of the sides, so a dark line frames them.
    const edge = 6, pitch = (long - edge) / slats, face = pitch * 0.8, tilt = 15;
    parts.push({ name: `${name}, louvers`, colour: 'body', build: () => mesh(inside((q) => {
      const n = clamp(Math.floor((q.v - edge / 2) / pitch), 0, slats - 1), t = q.v - edge - n * pitch - face / 2, at = -8 + (tilt * t) / face;
      return both(q.r + edge, both(Math.abs(t) - face / 2, Math.abs(q.d - q.h - at) - 4.5, 3));
    }), low, high, 2.4) });
    for (const [u, v] of [[0, 0], [wide, long], [-wide, long]]) tips.push([(X0 + u) / scale[0], -60 - rise * down, (Z0 + v) / scale[2]]);
    const p = crown(X0 / scale[0], (Z0 + long / 2) / scale[2]).c; s.closed(...p); taken.push({ a: at.angle, y: p[1], r: (Math.max(wide, long / 2) * 1.2) / mean });
  }
  const bores: typeof work = []; // cut once every stub is on, so neighbours can't fill each other's
  for (const p of dress.ports ?? []) {
    const spot = p.top ? { a: Math.atan2(...p.top), y: 0, fits: 1 } : settle(p.at, (p.r * 1.3) / mean);
    if (spot.fits < 0.5) continue;
    const r = (p.r * spot.fits) / mean, long = (p.long * spot.fits) / mean, b = p.top ? crown(...p.top) : bar(spot.a, spot.y, p.lean), floor = long - Math.max(r * 0.95, 46 / mean);
    if (p.sunk) {
      // Set into the shell instead, so a round one keeps its outline: a soft-edged well with a domed cap just below the rim.
      const deep = Math.max(r * 0.7, 46 / mean), fall = 0.5 / ((s.R * round) / mean), l = r * 1.5 * Math.max(1, mean / Math.min(...scale)) * 1.3, min = b.c.map((v) => v - l), max = b.c.map((v) => v + l);
      bores.push({ top: s.above(spot.a, spot.y) < 0, shape: (d, x, y, z) => { const [t, q] = along(b, x, y, z); return q > r * 2 || t < -r * 2 ? d : both(d, -both(q - r, -deep - t, r * 0.1), r * 0.16); } });
      plug(b, -deep, r * 1.06);
      const cap = r * 0.76, sill = r * 0.13;
      parts.push({ name: `${name}, port cap`, colour: 'body', build: () => mesh((x, y, z) => { const [t, q] = along(b, x, y, z); return both(both(q - cap, t + sill + q * q * fall, r * 0.14), -deep - t); }, min, max, clamp(r / 14, 1.6, 3)) });
      parts.push({ name: `${name}, port gap`, colour: 'mark', build: () => ring(b, -sill - r * r * fall - r * 0.08, cap * 0.98, r * 1.01) });
      continue;
    }
    tips.push(...[-1.4, 1.4].map((k) => b.c.map((v, i) => v + ((b.way[i] * long + k * r) * mean) / scale[i]) as P3));
    const k = r * clamp(3.2 * (long / r) - 1.85, 0.3, 0.95); // a low one gets a tighter sweep, or it would be lost in it
    work.push({ top: s.above(spot.a, spot.y) < 0, shape: (d, x, y, z) => {
      const [t, q] = along(b, x, y, z);
      if (q > r * 4 || t < -r * 3) return d;
      // Grows out of the shell in one sweep, narrows a little, and ends in a thick rolled lip.
      const stub = both(both(q - r * (1.1 - 0.14 * clamp(t / long)), t - long, r * 0.2), -t - r * 0.5), h = Math.max(k - Math.abs(d - stub), 0);
      return Math.min(d, stub) - (h * h) / (4 * k);
    } });
    bores.push({ top: s.above(spot.a, spot.y) < 0, shape: (d, x, y, z) => { const [t, q] = along(b, x, y, z); return q > r * 2 ? d : both(d, -both(q - r * 0.64, floor - t, r * 0.1), r * 0.13); } });
    plug(b, floor, r * 0.68);
    // The cap sits just below the lip, domed, with a dark gap all round it that's inked like the holes, to stay crisp.
    const c = b.c, l = (long + r) * Math.max(1, mean / Math.min(...scale)) * 1.3, top = long - r * 0.06, min = c.map((v) => v - l), max = c.map((v) => v + l);
    parts.push({ name: `${name}, port cap`, colour: 'body', build: () => mesh((x, y, z) => {
      const [t, q] = along(b, x, y, z);
      return both(both(q - r * 0.5, t - top + (q * q) / (r * 3.2), r * 0.12), floor - t);
    }, min, max, clamp(r / 12, 1.6, 3)) });
    parts.push({ name: `${name}, port gap`, colour: 'mark', build: () => ring(b, top - r * 0.1, r * 0.49, r * 0.64) });
  }
  work.push(...bores);
  const wrapped = (f: Field, top: boolean): Field => {
    const mine = work.filter((w) => w.top === top);
    return mine.length ? (x, y, z) => { let d = f(x, y, z); for (const w of mine) d = w.shape(d, x, y, z); return d; } : f;
  };
  const up = wrapped(upper, true), down = wrapped(lower, false);

  for (const m of dress.marks ?? []) {
    if (m.over || m.round) {
      const [a, y] = m.at, g = girth(a, y) * round, tall = m.tall / scale[1];
      if (m.over) stamp([...m.text], a, y, tall, m.tall / g, true, m.turn);
      else { const n = Math.max(2, Math.round((Math.PI * 2 * g) / (WIDE[m.text] * m.tall))); stamp(Array(n).fill(m.text), a, y, tall, (Math.PI * 2) / (n * WIDE[m.text]), true); }
      taken.push({ a, y, r: (m.tall * 0.6) / mean });
      continue;
    }
    const glyphs = [...m.text], wide = glyphs.map((g) => WIDE[g]), total = wide.reduce((a, b) => a + b);
    const spot = settle(m.at, (m.tall * Math.hypot(total, 1) * 0.42) / mean), tall = (m.tall * spot.fits) / scale[1], across = (m.tall * spot.fits) / round / girth(spot.a, spot.y);
    if (spot.fits < 0.55) continue;
    stamp(glyphs, spot.a, spot.y, tall, across);
  }
  return { upper: up, lower: down, parts, tips };
}

export function limb(o: Limb): Part[] {
  if (detail.hollow) return [];
  const blunt = (o.blunt ?? 30) * 0.4, skin = skinOf(o), top = round(o.top), bottom = round(o.bottom), half = o.open && profile(o.open.half), gap = o.gap ?? 5, most = o.most ?? 34;
  const ys = [...o.outer, ...o.fore].map((p) => p[0]), y0 = Math.min(...ys) - 60, y1 = Math.max(...ys) + 20;
  const R = Math.max(...o.outer.map((p) => p[1]));
  const closed: Field = (x, y, z) => { const d = skin(x, y, z); return o.lid ? both(d, o.lid.y + (o.lid.x ?? 0) * x + (o.lid.z ?? 0) * z - y, o.lid.round) : d; };
  let above: ((u: number, y: number) => number) | undefined;
  if (o.seam) {
    const line = lobes(o.seam, R), e = line[line.length - 1][0] + 10, b = line[0][0] - 10;
    above = flat([...line, [e, line[line.length - 1][1]], [e, y0 - 900], [b, y0 - 900], [b, line[0][1]]], [-3.3 * R, y0, 3.3 * R, y1], Math.max(2.5, R / 45));
  }
  /** The parts of the skin left bare: past the ends, along the open side, and where other limbs pass. */
  const bare = (x: number, y: number, z: number) => {
    let r = y - bottom(at.angle * 100);
    if (!o.lid) r = ease(r, top(at.angle * 100) - y, 10);
    if (half) r = ease(r, (half(y) - Math.abs(wrap(at.angle - o.open!.at))) * at.width, 12);
    for (const c of o.cuts ?? []) r = ease(r, -c(x, y, z), 10);
    return r;
  };
  const patch = o.cap && flat(outline(o.cap.patch.map(([a, y]) => [a * o.cap!.radius, y])), [-3.2 * o.cap.radius, Math.min(...o.cap.patch.map((p) => p[1])) - 30, 3.2 * o.cap.radius, Math.max(...o.cap.patch.map((p) => p[1])) + 30]);
  const wall = o.solid ? 400 : 0;
  const upper0: Field = (x, y, z) => { const d = closed(x, y, z), a = above ? above(at.angle * R, y) + gap : -1e3; return pillow(d, ease(a, bare(x, y, z), blunt), 0, wall, most); };
  const low = (x: number, y: number, z: number) => ease(gap - above!(at.angle * R, y), bare(x, y, z), blunt);
  const lower0: Field = (x, y, z) => {
    const d = closed(x, y, z), s = pillow(d, low(x, y, z), 0, wall, most);
    return patch ? both(s, 3 - patch(at.angle * o.cap!.radius, y), 7) : s;
  };
  const accent: Field = (x, y, z) => { const d = closed(x, y, z); return both(pillow(d, low(x, y, z), 2, wall, most), patch!(at.angle * o.cap!.radius, y) + 2, 5); };
  const lining: Field = (x, y, z) => {
    const d = closed(x, y, z), t = clamp(at.width * 0.3, 10, most), a = above!(at.angle * R, y);
    return Math.max(d + t * 0.8, -(d + t * 1.2), Math.abs(a) - t, bare(x, y, z) + t);
  };
  const worn = dressed(o.dress, o.name, {
    skin, closed, R, gap, bare: (x, y, z) => { closed(x, y, z); return bare(x, y, z); },
    above: (a, y) => (above ? above(a * R, y) : -1e3),
    /** How far a place is from the nearest edge, seam or patch. */
    room: (a, y) => {
      const p = skin.on(a, y), d = closed(...p);
      return Math.min(-bare(...p), above ? Math.abs(above(a * R, y)) - gap : 1e3, patch ? patch(wrap(a) * o.cap!.radius, y) : 1e3, d > 1 ? -1 : 1e3);
    },
  }, upper0, lower0);
  const { upper, lower } = worn;
  const reach = (p: P2[]) => Math.max(...p.map((q) => Math.abs(q[1]))) + 12;
  const cell = o.cell ?? 4, min = [-reach(o.inner), Math.min(...o.top.map((p) => p[1]), o.lid ? o.lid.y - 40 : 1e9) - 12, -reach(o.rear)], max = [reach(o.outer), Math.max(...o.bottom.map((p) => p[1])) + 12, reach(o.fore)];
  for (const p of worn.tips) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  const well: Field = (x, y, z) => {
    const d = closed(x, y, z), under = d + clamp(at.width * 0.3, 10, most) * 0.65;
    let c = 1e3, inside = 1e3;
    for (const w of o.wells!) { const v = w(x, y, z); c = Math.min(c, Math.max(v - 22, 8 - v)); inside = Math.min(inside, v); }
    return Math.max(under, c, 8 - inside);
  };
  const [a, b] = o.colours ?? ['body', 'body'];
  const parts: Part[] = [{ name: `${o.name}, upper`, colour: a, build: () => mesh(upper, min, max, cell) }];
  if (above) parts.push({ name: `${o.name}, lower`, colour: b, build: () => mesh(lower, min, max, patch ? cell * 0.8 : cell) }, { name: `${o.name}, lining`, colour: 'dark', build: () => mesh(lining, min, max, cell * 1.3) });
  if (o.wells?.length) parts.push({ name: `${o.name}, wells`, colour: 'dark', build: () => mesh(well, min, max, cell * 1.3) });
  if (patch) {
    const ps = o.cap!.patch.map((p) => p[1]);
    parts.push({ name: `${o.name}, cap`, colour: o.cap!.colour ?? 'accent', build: () => mesh(accent, [min[0], Math.min(...ps) - 10, min[2]], [max[0], Math.max(...ps) + 10, max[2]], cell * 0.7) });
  }
  return [...parts, ...worn.parts];
}

/** The same outlines at another length and thickness. */
export const scaled = (o: Outlines, along: number, across: number): Outlines => {
  const s = (p: P2[]) => p.map(([y, v]) => [y * along, v * across]);
  return { outer: s(o.outer), inner: s(o.inner), fore: s(o.fore), rear: s(o.rear) };
};

/** A solid tapering horn or claw: [y, radius], curving towards -x by `curl`, flattened across z by `flatten`. */
export const claw = (radius: P2[], curl: number, flatten = 1): Field => {
  const r = profile(radius), l = radius[radius.length - 1][0];
  return (x, y, z) => {
    const t = clamp(y / l), k = r(clamp(y, 0, l)), dx = x + curl * t * t, d = Math.hypot(dx, z / flatten) - k;
    return both(both(d, -y, k * 0.7), y - l, k * 0.7);
  };
};
