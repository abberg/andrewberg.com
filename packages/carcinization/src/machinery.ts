// What shows in the gaps between the shells. Seen from where the camera is, and painted over in broad strokes, fine
// mechanics turn into one dark patch, so these are few and big, and every light part sits against a dark one.
import { Kit } from './works';
import type { P2 } from './sdf';
import type { P3 } from './limb';

/** A joint's drum, lying across the limb: a dark barrel between two pale rims, with a boss on each end. `half` is half its width. */
export function drumJoint(kit: Kit, c: P2, r: number, half: number) {
  const rim = half * 0.5;
  kit.drum('dark', c, -half + rim * 0.5, half - rim * 0.5, r * 0.8, 2);
  for (const s of [1, -1]) {
    const x = (a: number, b: number): [number, number] => (s > 0 ? [a, b] : [-b, -a]);
    kit.drum('steel', c, ...x(half - rim, half), r, r * 0.1).drum('dark', c, ...x(half - 2, half + r * 0.04), r * 0.7, 1).drum('steel', c, ...x(half, half + r * 0.18), r * 0.5, r * 0.08);
  }
  return kit;
}

/** Pale rings round a dark core, from a to b: a spine, a neck or a bellows. The radius runs from r0 to r1. */
export function rings(kit: Kit, a: P3, b: P3, count: number, r0: number, r1 = r0, share = 0.56) {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), at = (t: number) => a.map((v, i) => v + (b[i] - v) * t) as P3;
  kit.turned('dark', a, b, [[0, 0], [0, r0 * 0.74], [l, r1 * 0.74], [l, 0]]);
  for (let i = 0; i < count; i++) {
    const p = (i + (1 - share) / 2) / count, h = (l * share) / count, r = r0 + (r1 - r0) * (p + share / count / 2), c = Math.min(h * 0.34, r * 0.16);
    kit.turned('steel', at(p), at(p + share / count), [[0, 0], [0, r - c], [c, r], [h - c, r], [h, r - c], [h, 0]]);
  }
  return kit;
}

/** The two halves of a ram, each drawn down from the pin it hangs on. They slide in each other as the joint bends. `span` is the least and the most its pins are ever apart: short enough never to poke out of the far end, long enough never to come apart. */
type Span = [least: number, most: number];
export const barrel = ([least]: Span, r: number) => {
  const l = least * 0.94;
  return new Kit()
    .turned('steel', [0, 0, 0], [0, l, 0], [[0, 0], [0, r * 0.7], [r * 0.4, r], [l - r * 0.9, r], [l - r * 0.9, 0]])
    .turned('dark', [0, l - r * 0.95, 0], [0, l, 0], [[0, 0], [0, r * 1.2], [r * 0.7, r * 1.2], [r * 0.95, r], [r * 0.95, 0]])
    .drum('frame', [0, 0], -r * 1.05, r * 1.05, r * 0.95, r * 0.12);
};
export const plunger = ([least, most]: Span, r: number) => {
  const l = Math.min(least * 0.97, most - least * 0.94 + Math.max(r * 1.2, most * 0.08));
  return new Kit().turned('steel', [0, 0, 0], [0, l, 0], [[0, 0], [0, r * 0.56], [l, r * 0.56], [l, 0]]).drum('frame', [0, 0], -r, r, r * 0.95, r * 0.12);
};
