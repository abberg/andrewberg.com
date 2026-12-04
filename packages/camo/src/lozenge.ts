// Lozenge (Lozenge-Tarnung), the printed fabric on late First World War German aircraft
// like the Fokker D.VII: a repeat of irregular polygons in five colours, a darker set
// for the upper surfaces and a paler set for the undersides.
//
// The polygons are a 2D Voronoi of a jittered grid with every other row shifted half a cell
// (irregular mostly six-sided shapes, slightly stretched like the print) laid flat on
// whichever axis plane the surface faces most, as fabric would be. Faces pointing down get
// the underside colours.
//
// As on the fabric, no polygon touches another of its own colour: the colours aren't random
// but counted off across the grid (column + 2 x row, modulo five), which gives all eight
// cells around any cell a different colour from it. The jitter is kept small enough that
// polygons only ever touch those eight.
import { Fn, abs, color, float, floor, max, normalGeometry, normalWorldGeometry, positionGeometry, select, uniform, vec2, vec3 } from 'three/tsl';
import { cellRandom, type N } from './cells';

export const LOZENGE = {
  upper: [0x2e3a5c, 0x5a4766, 0x3e5540, 0x9a7a3e, 0x232838],
  lower: [0xc99b96, 0x8fa6b8, 0xc2a66b, 0x8c9a72, 0xa597a8],
};
const JITTER = 0.55; // how far a polygon's point strays, as a share of its cell
// Floored modulo: the shader's own differs between backends for negative numbers.
const wrap = (v: N, n: number): N => v.sub(floor(v.div(n)).mul(n));
/** colours[index], for a whole-number index node. */
function at(index: N, colours: N[]) {
  let out: N = colours[colours.length - 1];
  for (let i = colours.length - 2; i >= 0; i--) out = index.lessThan(i + 0.5).select(colours[i], out);
  return out;
}

export function lozengeColor() {
  const size = uniform(0.3); // metres across a polygon
  const stretch = uniform(1.35); // polygons are longer than tall
  const seed = uniform(0);
  const upper = LOZENGE.upper.map((c) => uniform(color(c)));
  const lower = LOZENGE.lower.map((c) => uniform(color(c)));
  const rand = cellRandom(seed);

  const node = Fn(() => {
    const cm: N = positionGeometry.div(100); // geometry is in centimetres
    const n: N = abs(normalGeometry);
    const xMost = n.x.greaterThan(max(n.y, n.z));
    const yMost = n.y.greaterThan(n.z);
    const uv: N = select(xMost, cm.zy, select(yMost, cm.xz, cm.xy));
    const axis: N = select(xMost, float(0), select(yMost, float(1), float(2)));

    // 2D Voronoi over the nine neighbouring cells; each plane gets its own colours.
    const p: N = uv.div(vec2(size.mul(stretch), size));
    const cell: N = floor(p);
    const best = float(1e9).toVar();
    const nearest = vec2(cell).toVar();
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
      const c: N = cell.add(vec2(x, y));
      const id = vec3(c, axis);
      const point = c.add(vec2(wrap(c.y, 2).mul(0.5), 0)).add(0.5).add(vec2(rand(id, 1), rand(id, 2)).sub(0.5).mul(JITTER));
      const d = point.sub(p).lengthSq();
      const closer = d.lessThan(best);
      nearest.assign(closer.select(c, nearest));
      best.assign(closer.select(d, best));
    }
    // counted off, with a different start on each plane and each redraw
    const start = floor(rand(vec3(axis, 0, 0), 3).mul(5));
    const pick = wrap(nearest.x.add(nearest.y.mul(2)).add(start), 5);
    // Underside test in world space (the pose), since some parts are modelled turned over;
    // on the surface's own normal, not the relief-mapped one, which speckles the edge.
    const below = normalWorldGeometry.y.lessThan(-0.7);
    return vec3(select(below, at(pick, lower), at(pick, upper)));
  })();

  return { node, size, stretch, seed };
}
