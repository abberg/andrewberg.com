// Cuts a shape in two down its middle, where x is 0, and closes both cut faces. Together the halves look just as the
// whole did, with no line between them, until they're drawn apart.
import * as THREE from 'three/webgpu';

/** How far from the middle the cut points are put, so each is known to belong to its own half. */
const HAIR = 0.05;
export function halved(g: THREE.BufferGeometry) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, I = g.index!.array, pos: number[] = [], nor: number[] = [], index: number[] = [];
  const snapped = (i: number) => (Math.abs(P[i * 3]) < 0.3 ? 0 : P[i * 3]), made = new Map<string, number>();
  /** The new number of an old point, or of the middle of an edge, in one of the halves. */
  const put = (key: string, side: number, make: () => number[]) => {
    const k = side + key, had = made.get(k);
    if (had !== undefined) return had;
    const [x, y, z, a, b, c] = make(), n = pos.length / 3;
    pos.push(x === 0 ? side * HAIR : x, y, z); nor.push(a, b, c); made.set(k, n);
    return n;
  };
  const old = (i: number) => [snapped(i), P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
  const cut = (i: number, j: number) => {
    const p = old(i), q = old(j), t = p[0] / (p[0] - q[0]), m = p.map((v, k) => v + (q[k] - v) * t), l = Math.hypot(m[3], m[4], m[5]) || 1;
    return [0, m[1], m[2], m[3] / l, m[4] / l, m[5] / l];
  };
  const rim = new Map<string, [string, string]>(), where = new Map<string, [number, number]>();
  for (let f = 0; f < I.length; f += 3) {
    const tri = [I[f], I[f + 1], I[f + 2]], x = tri.map(snapped);
    for (const side of [1, -1]) {
      if (!x.some((v) => v * side > 0)) continue;
      const ring: number[] = [], edge: string[] = [];
      for (let k = 0; k < 3; k++) {
        const i = tri[k], j = tri[(k + 1) % 3], a = x[k], b = x[(k + 1) % 3];
        if (a * side >= 0) {
          ring.push(put(`${i}`, side, () => old(i)));
          if (a === 0) { edge.push(`${i}`); where.set(`${i}`, [P[i * 3 + 2], P[i * 3 + 1]]); }
        }
        if (a * b < 0) {
          const [lo, hi] = i < j ? [i, j] : [j, i], key = `${lo}_${hi}`, m = cut(lo, hi);
          ring.push(put(key, side, () => m));
          edge.push(key); where.set(key, [m[2], m[1]]);
        }
      }
      for (let k = 2; k < ring.length; k++) index.push(ring[0], ring[k - 1], ring[k]);
      // The rim of the cut, as the left half sees it. An edge met twice isn't on the rim.
      if (side > 0 && edge.length === 2 && edge[0] !== edge[1]) { const key = [...edge].sort().join('|'); if (!rim.delete(key)) rim.set(key, [edge[0], edge[1]]); }
    }
  }
  // Follow the rim round into loops, then fill them, leaving out the hollows.
  const next = new Map<string, string[]>();
  for (const [a, b] of rim.values()) { next.set(a, [...(next.get(a) ?? []), b]); next.set(b, [...(next.get(b) ?? []), a]); }
  const loops: THREE.Vector2[][] = [];
  for (const start of next.keys()) {
    const loop: THREE.Vector2[] = [];
    for (let at: string | undefined = start; at; ) {
      loop.push(new THREE.Vector2(...where.get(at)!));
      const on: string | undefined = next.get(at)!.pop();
      if (on) { const back = next.get(on)!, i = back.indexOf(at); if (i >= 0) back.splice(i, 1); }
      at = on === start ? undefined : on;
    }
    if (loop.length > 2) loops.push(loop);
  }
  const inside = (p: THREE.Vector2, l: THREE.Vector2[]) => { let odd = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i].y > p.y !== l[j].y > p.y && p.x < ((l[j].x - l[i].x) * (p.y - l[i].y)) / (l[j].y - l[i].y) + l[i].x) odd = !odd; return odd; };
  const depth = loops.map((l) => loops.filter((o) => o !== l && inside(l[0], o)).length);
  const faces = pos.length / 3;
  loops.forEach((outer, i) => {
    if (depth[i] % 2) return;
    const holes = loops.filter((l, j) => depth[j] === depth[i] + 1 && inside(l[0], outer)), contour = [...outer];
    if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
    const tiles = THREE.ShapeUtils.triangulateShape(contour, holes), all = [...contour, ...holes.flat()];
    for (const side of [1, -1]) {
      const first = pos.length / 3;
      for (const p of all) { pos.push(side * HAIR, p.y, p.x); nor.push(-side, 0, 0); }
      // Anticlockwise in z and y is facing -x.
      for (const [a, b, c] of tiles) index.push(first + a, ...(side > 0 ? [first + b, first + c] : [first + c, first + b]));
    }
  });
  const out = new THREE.BufferGeometry();
  out.userData.faces = faces; // the cut faces' points come last, from here on
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
}
