import * as THREE from 'three';

// The site as a contour model: a height field cut into card layers of equal thickness,
// each layer the region above its height, traced with marching squares.

export interface Rect { x0: number; z0: number; x1: number; z1: number }

export interface Terrain {
  /** Layer thickness. */
  t: number;
  /** Height of the pad the house stands on (a layer top). */
  pad: number;
  /** Smooth height at a point in lot coordinates. */
  h: (x: number, z: number) => number;
  /** Top of the card stack at a point. */
  top: (x: number, z: number) => number;
  /** True if a rectangle lies on a single layer. */
  flat: (r: Rect) => boolean;
}

function valueNoise(rng: () => number) {
  const N = 16;
  const v = Array.from({ length: N * N }, () => rng() * 2 - 1);
  const at = (i: number, j: number) => v[((j % N) + N) % N * N + (((i % N) + N) % N)];
  const s = (u: number) => u * u * (3 - 2 * u);
  return (x: number, z: number) => {
    const i = Math.floor(x);
    const j = Math.floor(z);
    const u = s(x - i);
    const w = s(z - j);
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
    return a + (b - a) * w;
  };
}

const smooth = (e0: number, e1: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
};

const rectDist = (r: Rect, x: number, z: number) => Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));

export function makeTerrain(
  rng: () => number,
  opts: { street: number; pads: Rect[]; graded: boolean },
): Terrain {
  const t = 0.4;
  const n1 = valueNoise(rng);
  const n2 = valueNoise(rng);
  const ox = rng() * 50;
  const oz = rng() * 50;
  const tilt = rng() * Math.PI * 2;
  const raw = (x: number, z: number) => {
    // Gentle: broad swells and a slight tilt, a few layers from low to high.
    const slope = 0.025 * (Math.cos(tilt) * (x - 16) + Math.sin(tilt) * (z - 15));
    const v = 1.1 + 0.75 * n1(ox + x / 15, oz + z / 15) + 0.12 * n2(ox + x / 6, oz + z / 6) + slope;
    return v;
  };
  // Site Repair grades a level pad for the house at the layer nearest the ground there.
  let mean = 0;
  let n = 0;
  for (const r of opts.pads.slice(0, 1))
    for (let x = r.x0; x <= r.x1; x += 1)
      for (let z = r.z0; z <= r.z1; z += 1) {
        mean += raw(x, z);
        n++;
      }
  const pad = opts.graded ? Math.max(t, Math.round(mean / Math.max(n, 1) / t) * t) : 0;
  const h = (x: number, z: number) => {
    const v = raw(x, z);
    if (!opts.graded) return Math.max(0, v);
    const d = Math.min(...opts.pads.map((r) => rectDist(r, x, z)));
    const w = 1 - smooth(0.8, 5, d);
    return Math.max(0, v + (pad - t / 2 - v) * w);
  };
  const top = (x: number, z: number) => {
    const v = h(x, z);
    return v <= 0 ? 0 : Math.ceil(v / t - 1e-6) * t;
  };
  const flat = (r: Rect) => {
    const y = top(r.x0, r.z0);
    return [top(r.x1, r.z0), top(r.x0, r.z1), top(r.x1, r.z1), top((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2)].every((v) => Math.abs(v - y) < 1e-3);
  };
  return { t, pad, h, top, flat };
}

/**
 * One geometry per card layer, with y from 0 to t (the layer's base is at i·t).
 * The lot edge is closed with walls, so the stack reads as a cut model.
 */
export function layerGeometries(terrain: Terrain, W: number, D: number, res = 0.25) {
  const nx = Math.round(W / res);
  const nz = Math.round(D / res);
  // A ring of nodes on the lot edge itself, far below ground, closes the layers there.
  const X = (i: number) => Math.min(W, Math.max(0, (i - 1) * res));
  const Z = (j: number) => Math.min(D, Math.max(0, (j - 1) * res));
  const NX = nx + 3;
  const NZ = nz + 3;
  const hv = new Float32Array(NX * NZ);
  let max = 0;
  for (let j = 0; j < NZ; j++)
    for (let i = 0; i < NX; i++) {
      const edge = i === 0 || j === 0 || i === NX - 1 || j === NZ - 1;
      const v = edge ? -1e4 : terrain.h(X(i), Z(j));
      hv[j * NX + i] = v;
      max = Math.max(max, v);
    }
  const { t } = terrain;
  const layers: { geometry: THREE.BufferGeometry; base: number }[] = [];
  for (let L = 0; L * t < max; L++) {
    const lvl = L * t;
    const pos: number[] = [];
    // Tops wound to face up; walls wound to face out of the layer, downhill.
    const tri = (a: number[], b: number[], c: number[]) => pos.push(a[0], t, a[1], c[0], t, c[1], b[0], t, b[1]);
    const wall = (a: number[], b: number[]) => {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      // (-dz, dx) is the facing of the quad below; flip it if that points uphill.
      const mx = (a[0] + b[0]) / 2 - (dz / len) * 0.02;
      const mz = (a[1] + b[1]) / 2 + (dx / len) * 0.02;
      const out = mx < 0 || mz < 0 || mx > W || mz > D || terrain.h(mx, mz) <= lvl;
      if (!out) [a, b] = [b, a];
      pos.push(a[0], 0, a[1], b[0], 0, b[1], b[0], t, b[1], a[0], 0, a[1], b[0], t, b[1], a[0], t, a[1]);
    };
    for (let j = 0; j < NZ - 1; j++)
      for (let i = 0; i < NX - 1; i++) {
        const idx = [j * NX + i, j * NX + i + 1, (j + 1) * NX + i + 1, (j + 1) * NX + i];
        const P = [
          [X(i), Z(j)],
          [X(i + 1), Z(j)],
          [X(i + 1), Z(j + 1)],
          [X(i), Z(j + 1)],
        ];
        const f = idx.map((k) => hv[k] - lvl);
        const inside = f.map((v) => v > 0);
        const count = inside.filter(Boolean).length;
        if (count === 0) continue;
        if (count === 4) {
          tri(P[0], P[1], P[2]);
          tri(P[0], P[2], P[3]);
          continue;
        }
        const cross = (e: number) => {
          const a = e;
          const b = (e + 1) % 4;
          const u = f[a] / (f[a] - f[b]);
          return [P[a][0] + (P[b][0] - P[a][0]) * u, P[a][1] + (P[b][1] - P[a][1]) * u];
        };
        const saddle = count === 2 && inside[0] === inside[2];
        const centreIn = (f[0] + f[1] + f[2] + f[3]) / 4 > 0;
        if (saddle && !centreIn) {
          // Two separate corner pieces.
          for (let c = 0; c < 4; c++) {
            if (!inside[c]) continue;
            const a = cross((c + 3) % 4);
            const b = cross(c);
            tri(a, P[c], b);
            wall(b, a);
          }
          continue;
        }
        // Walk the cell: inside corners and the crossings between them.
        const poly: number[][] = [];
        const crossings: number[][] = [];
        for (let c = 0; c < 4; c++) {
          if (inside[c]) poly.push(P[c]);
          if (inside[c] !== inside[(c + 1) % 4]) {
            const p = cross(c);
            poly.push(p);
            crossings.push(p);
          }
        }
        for (let k = 1; k < poly.length - 1; k++) tri(poly[0], poly[k], poly[k + 1]);
        if (saddle) {
          // Centre inside: the two outside corners are cut off.
          for (let c = 0; c < 4; c++) if (!inside[c]) wall(cross((c + 3) % 4), cross(c));
        } else wall(crossings[0], crossings[1]);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    layers.push({ geometry: g, base: lvl });
  }
  return layers;
}
