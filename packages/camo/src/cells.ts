// Shared helpers for the procedural camo patterns (TSL).
import { float, floor, mx_cell_noise_float, vec3 } from 'three/tsl';

// TSL's typings are stricter than its runtime about vec3/colour mixing; keep these loose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;

/** A 0..1 value fixed per integer cell c, varied by salt and a seed uniform. */
export const cellRandom = (seed: N) => (c: N, salt: number): N =>
  mx_cell_noise_float(c.add(vec3(salt * 17.13, salt * 31.7, salt * 7.31)).add(seed));

/** Pick from colours by a 0..1 value, each colour taking its weight's share of the range. */
export function weighted(v: N, colours: N[], weights: number[]) {
  let out: N = colours[colours.length - 1];
  let edge = 0;
  const edges = weights.map((w) => (edge += w));
  for (let i = colours.length - 2; i >= 0; i--) out = v.lessThan(edges[i]).select(colours[i], out);
  return out;
}

/**
 * 3D Voronoi: the integer coordinates of the cell whose jittered point is nearest p,
 * unrolled over the 27 neighbours. Cut by a surface, the cells make flat-sided patches.
 */
export function nearestCell(p: N, rand: ReturnType<typeof cellRandom>): N {
  const cell: N = floor(p);
  const best = float(1e9).toVar();
  const nearest = vec3(cell).toVar();
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const c = cell.add(vec3(x, y, z));
    const d = c.add(vec3(rand(c, 1), rand(c, 2), rand(c, 3))).sub(p).lengthSq();
    const closer = d.lessThan(best);
    nearest.assign(closer.select(c, nearest));
    best.assign(closer.select(d, best));
  }
  return nearest;
}

/**
 * The two Voronoi cells nearest p, and how far p is from the border between them (in cell
 * units): the seam between two patches.
 */
export function nearestTwo(p: N, rand: ReturnType<typeof cellRandom>): { first: N; second: N; edge: N } {
  const cell: N = floor(p);
  const d1 = float(1e9).toVar(), d2 = float(1e9).toVar();
  const c1 = vec3(cell).toVar(), c2 = vec3(cell).toVar();
  const p1 = vec3(0).toVar(), p2 = vec3(0).toVar();
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const c = cell.add(vec3(x, y, z));
    const point = c.add(vec3(rand(c, 1), rand(c, 2), rand(c, 3)));
    const d = point.sub(p).lengthSq();
    const nearest = d.lessThan(d1), next = d.lessThan(d2);
    // the old nearest drops to second when beaten; otherwise the newcomer may take second
    c2.assign(nearest.select(c1, next.select(c, c2)));
    p2.assign(nearest.select(p1, next.select(point, p2)));
    d2.assign(nearest.select(d1, next.select(d, d2)));
    c1.assign(nearest.select(c, c1));
    p1.assign(nearest.select(point, p1));
    d1.assign(nearest.select(d, d1));
  }
  // distance from p to the plane halfway between the two points
  const edge = d2.sub(d1).div(p2.sub(p1).length().mul(2).max(1e-4));
  return { first: c1, second: c2, edge };
}
