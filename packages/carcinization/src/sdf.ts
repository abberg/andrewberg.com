// Solid shapes described by distance (negative inside), and the mesher that turns them into smooth surfaces.
export type P2 = number[];
export type Field = (x: number, y: number, z: number) => number;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** Intersection whose corner is rounded over by r. */
export const both = (a: number, b: number, r = 0) => {
  if (r <= 0) return Math.max(a, b);
  const p = a + r, q = b + r;
  return p > 0 && q > 0 ? Math.hypot(p, q) - r : Math.max(a, b);
};

/** Intersection that eases over where the two meet, deep inside as well, so nothing creases along the middle. */
export const ease = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0); return Math.max(a, b) + (h * h) / (4 * k); };

/** Runs a box blur over a row of numbers, in place. */
function blur(v: Float32Array, start: number, stride: number, n: number, r: number) {
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) src[i] = v[start + i * stride];
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += src[clamp(i, 0, n - 1)];
  for (let i = 0; i < n; i++) { v[start + i * stride] = sum / (2 * r + 1); sum += src[Math.min(n - 1, i + r + 1)] - src[Math.max(0, i - r)]; }
}

/** A smooth curve through [at, value] pairs, as a fast lookup. */
export function profile(points: P2[], step = 1) {
  const n = points.length, from = points[0][0], to = points[n - 1][0], count = Math.ceil((to - from) / step) + 1;
  const slope = points.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const l = (b[1] - a[1]) / (b[0] - a[0]), r = (c[1] - b[1]) / (c[0] - b[0]);
    return l * r <= 0 ? 0 : (2 * l * r) / (l + r); // never overshoots a control point
  });
  slope[0] = (points[1][1] - points[0][1]) / (points[1][0] - points[0][0]);
  slope[n - 1] = (points[n - 1][1] - points[n - 2][1]) / (points[n - 1][0] - points[n - 2][0]);
  const raw = new Float32Array(count);
  for (let k = 0, i = 0; k < count; k++) {
    const x = Math.min(to, from + k * step);
    while (i < n - 2 && x > points[i + 1][0]) i++;
    const [x0, v0] = points[i], [x1, v1] = points[i + 1], h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
    raw[k] = (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * slope[i] + (3 * t2 - 2 * t3) * v1 + (t3 - t2) * h * slope[i + 1];
  }
  for (let k = 0; k < 2; k++) blur(raw, 0, 1, count, 9);
  return (x: number) => {
    const f = clamp((x - from) / step, 0, count - 1.001), i = f | 0;
    return raw[i] + (raw[i + 1] - raw[i]) * (f - i);
  };
}

/** The drawing's closed outline: every corner blends into its neighbours, or by its own radius [x, y, r]. */
export function outline(p: P2[], steps = 14): P2[] {
  const n = p.length, out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), r = b[2] ?? Infinity;
    const ka = Math.min(r, la / 2) / la, kc = Math.min(r, lc / 2) / lc;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      out.push([0, 1].map((j) => u * u * (b[j] + (a[j] - b[j]) * ka) + 2 * u * t * b[j] + t * t * (b[j] + (c[j] - b[j]) * kc)));
    }
  }
  return out;
}

/** An open curve through points. */
export function through(p: P2[], steps = 14): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push([0, 1].map((j) => b[j] + 0.5 * t * (c[j] - a[j] + t * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + t * (3 * (b[j] - c[j]) + d[j] - a[j])))));
    }
  }
  out.push(p[p.length - 1]);
  return out;
}

/** How coarse to build: 1 up close, about 2 for mechs seen small, with roughly a quarter of the triangles. */
export const detail = { coarse: 1, /** Only where the parts go is wanted, so none are made. */ hollow: false };

/** Distance to a flat closed shape, worked out once on a grid and then looked up. */
export function flat(poly: P2[], [x0, y0, x1, y1]: number[], cell = 2.5) {
  cell *= detail.coarse;
  const w = Math.ceil((x1 - x0) / cell) + 1, h = Math.ceil((y1 - y0) / cell) + 1, grid = new Float32Array(w * h), n = poly.length;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = x0 + i * cell, y = y0 + j * cell;
    let best = Infinity, inside = false;
    for (let k = 0, m = n - 1; k < n; m = k++) {
      const a = poly[m], b = poly[k], ex = b[0] - a[0], ey = b[1] - a[1], px = x - a[0], py = y - a[1];
      const t = clamp((px * ex + py * ey) / (ex * ex + ey * ey || 1)), dx = px - ex * t, dy = py - ey * t;
      best = Math.min(best, dx * dx + dy * dy);
      if (a[1] > y !== b[1] > y && x < (ex * (y - a[1])) / ey + a[0]) inside = !inside;
    }
    grid[j * w + i] = Math.sqrt(best) * (inside ? -1 : 1);
  }
  // Away from the edge the distance is smoothed, or its creases would show on the swelling surface.
  const soft = grid.slice(), r = Math.round(12 / cell);
  for (let k = 0; k < 2; k++) {
    for (let j = 0; j < h; j++) blur(soft, j * w, 1, w, r);
    for (let i = 0; i < w; i++) blur(soft, i, w, h, r);
  }
  for (let k = 0; k < grid.length; k++) { const t = clamp(Math.abs(grid[k]) / 22), m = t * t * (3 - 2 * t); grid[k] += (soft[k] - grid[k]) * m; }
  return (x: number, y: number) => {
    const fx = clamp((x - x0) / cell, 0, w - 1.001), fy = clamp((y - y0) / cell, 0, h - 1.001), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, k = j * w + i;
    return (grid[k] * (1 - u) + grid[k + 1] * u) * (1 - v) + (grid[k + w] * (1 - u) + grid[k + w + 1] * u) * v;
  };
}

/** A field as the mesher saw it, quick to ask again: the distance at a point of the finished mesh's space, with the way up it put into `up`. */
export type Sampled = (x: number, y: number, z: number, up: number[]) => number;
/** `v` is exact near the surface, and `mids` has the middle of every block of `B` cells, for further off. */
function sampled(v: Float32Array, [nx, ny, nz]: number[], mids: Float32Array, [mx, my, mz]: number[], min: number[], cell: number, B: number): Sampled {
  const ask = (d: Float32Array, w: number, h: number, l: number, fx: number, fy: number, fz: number, per: number, up: number[]) => {
    fx = clamp(fx, 0, w - 1.001); fy = clamp(fy, 0, h - 1.001); fz = clamp(fz, 0, l - 1.001);
    const i = fx | 0, j = fy | 0, k = fz | 0, a = fx - i, b = fy - j, c = fz - k, X = w > 1 ? 1 : 0, Y = h > 1 ? w : 0, Z = l > 1 ? w * h : 0, o = i + j * w + k * w * h;
    const p = d[o], q = d[o + X], r = d[o + Y], s = d[o + X + Y], t = d[o + Z], u = d[o + X + Z], m = d[o + Y + Z], n = d[o + X + Y + Z];
    const p0 = p + (q - p) * a, p1 = r + (s - r) * a, p2 = t + (u - t) * a, p3 = m + (n - m) * a, q0 = p0 + (p1 - p0) * b, q1 = p2 + (p3 - p2) * b;
    up[0] = (((q - p) * (1 - b) + (s - r) * b) * (1 - c) + ((u - t) * (1 - b) + (n - m) * b) * c) / per;
    up[1] = ((p1 - p0) * (1 - c) + (p3 - p2) * c) / per;
    up[2] = (q1 - q0) / per;
    return q0 + (q1 - q0) * c;
  };
  return (x, y, z, up) => {
    y = -y;
    const fx = (x - min[0]) / cell + 0.5, fy = (y - min[1]) / cell + 0.5, fz = (z - min[2]) / cell + 0.5;
    let d = ask(mids, mx, my, mz, fx / B - 0.5, fy / B - 0.5, fz / B - 0.5, cell * B, up);
    if (Math.abs(d) < cell * 5) d = ask(v, nx, ny, nz, fx, fy, fz, cell, up);
    // Beyond the box it's about as much further as the box is away.
    const ox = fx - clamp(fx, 0, nx - 1), oy = fy - clamp(fy, 0, ny - 1), oz = fz - clamp(fz, 0, nz - 1), off = Math.hypot(ox, oy, oz);
    if (off > 0) { d = Math.max(d, 0) + off * cell; up[0] = up[0] * 0.3 + ox / off; up[1] = up[1] * 0.3 + oy / off; up[2] = up[2] * 0.3 + oz / off; }
    up[1] = -up[1];
    return d;
  };
}

/**
 * Meshes the surface of a field by surface nets: a vertex in each cell the surface crosses, pulled onto the
 * surface, with its normal from the field itself, so a coarse mesh still shades smoothly.
 * The drawing's y runs down, so it is flipped on the way out.
 */
export function mesh(f: Field, min: number[], max: number[], cell = 4): { position: Float32Array<ArrayBuffer>; normal: Float32Array<ArrayBuffer>; index: Uint32Array<ArrayBuffer>; field?: Sampled } {
  cell *= detail.coarse;
  const n = min.map((m, i) => Math.ceil((max[i] - m) / cell) + 2), [nx, ny, nz] = n, sx = 1, sy = nx, sz = nx * ny;
  const at = (i: number, a: number) => min[a] + (i - 0.5) * cell;
  const v = new Float32Array(nx * ny * nz).fill(1e3), B = 6, blocks = n.map((c) => Math.ceil(c / B)), mids = new Float32Array(blocks[0] * blocks[1] * blocks[2]);
  // Blocks far from the surface are skipped: only their sign matters.
  for (let bz = 0; bz < nz; bz += B) for (let by = 0; by < ny; by += B) for (let bx = 0; bx < nx; bx += B) {
    const mid = f(at(bx + B / 2, 0), at(by + B / 2, 1), at(bz + B / 2, 2)), far = Math.abs(mid) > cell * B * 2;
    mids[bx / B + (by / B) * blocks[0] + (bz / B) * blocks[0] * blocks[1]] = mid;
    for (let z = bz; z < Math.min(nz, bz + B); z++) for (let y = by; y < Math.min(ny, by + B); y++) for (let x = bx; x < Math.min(nx, bx + B); x++)
      v[x + y * sy + z * sz] = far ? mid : f(at(x, 0), at(y, 1), at(z, 2));
  }
  const ids = new Int32Array(v.length).fill(-1), pos: number[] = [], nor: number[] = [], index: number[] = [], e = cell * 0.2;
  const g = [0, 0, 0];
  const grad = (x: number, y: number, z: number) => {
    g[0] = f(x + e, y, z) - f(x - e, y, z); g[1] = f(x, y + e, z) - f(x, y - e, z); g[2] = f(x, y, z + e) - f(x, y, z - e);
  };
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const o = x + y * sy + z * sz;
    let mask = 0, c = 0, px = 0, py = 0, pz = 0;
    for (let k = 0; k < 8; k++) if (v[o + (k & 1) * sx + ((k >> 1) & 1) * sy + (k >> 2) * sz] < 0) mask |= 1 << k;
    if (mask === 0 || mask === 255) continue;
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) {
      const b = a | bit;
      if (a & bit || !(((mask >> a) ^ (mask >> b)) & 1)) continue;
      const va = v[o + (a & 1) * sx + ((a >> 1) & 1) * sy + (a >> 2) * sz], vb = v[o + (b & 1) * sx + ((b >> 1) & 1) * sy + (b >> 2) * sz], t = va / (va - vb);
      px += (a & 1) + (bit === 1 ? t : 0); py += ((a >> 1) & 1) + (bit === 2 ? t : 0); pz += (a >> 2) + (bit === 4 ? t : 0); c++;
    }
    let X = at(x + px / c, 0), Y = at(y + py / c, 1), Z = at(z + pz / c, 2);
    for (let k = 0; k < 2; k++) {
      grad(X, Y, Z);
      const l2 = (g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) / (4 * e * e), s = l2 > 0.05 ? clamp(f(X, Y, Z) / l2, -cell / 2, cell / 2) / (2 * e) : 0;
      X -= g[0] * s; Y -= g[1] * s; Z -= g[2] * s;
    }
    grad(X, Y, Z);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    ids[o] = pos.length / 3;
    pos.push(X, -Y, Z); nor.push(g[0] / l, -g[1] / l, g[2] / l);
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, b, c, d); else index.push(a, b, c, b, d, c);
  };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const o = x + y * sy + z * sz, inside = v[o] < 0;
    if (inside !== v[o + sx] < 0) quad(ids[o - sy - sz], ids[o - sz], ids[o - sy], ids[o], inside);
    if (inside !== v[o + sy] < 0) quad(ids[o - sx - sz], ids[o - sx], ids[o - sz], ids[o], inside);
    if (inside !== v[o + sz] < 0) quad(ids[o - sx - sy], ids[o - sy], ids[o - sx], ids[o], inside);
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), index: new Uint32Array(index), field: sampled(v, n, mids, blocks, min, cell, B) };
}
