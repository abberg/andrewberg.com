// MERDC, the US Army's 1975-85 vehicle scheme (named for the Mobility Equipment Research
// and Development Command that drew it up). Every variant is four colours: two major ones
// at 45% each in broad wavy swaths, and two minor ones (usually sand and black) at 5% each.
// The third colour is painted as in the manual's pattern drawings (TC 5-200, the M113):
// long slivers lying along one side of a border between the major colours, widest in the
// middle and tapering to a point at each end. Black is small three-armed shapes: two
// tapered arms running along a border and a third reaching out square to it. A unit
// moved to new ground repainted only one or two colours, so the variants share most of
// their paint. Colours and shares follow Warren
// Kuntz's MERDEC notes (On The Way Models), with FS 595 numbers; the hex values are the ones
// Andrew matched to those chips.
//
// Solid 3D noise in bind-pose space: a domain-warped fractal splits the two major colours
// (the warp gives the swept, hand-drawn edges). A sliver is the strip between that border
// and a second line that leaves it and comes back: its width is a slow noise field with the
// low part cut away, so it runs for a stretch and tapers out, and the field's sign puts it
// on one side of the border or the other.
//
// A black shape belongs to a site. Sites are points scattered over the mech's armour,
// picked once per mech (sampleSites) and handed to the shader as a list. The shader slides
// each site across its face onto the nearest border (two Newton steps of the field); a site
// that starts too far from a border gets no shape. Everything about a shape is fixed by its
// site: where it is, the border's direction there, its size and the side of its third arm.
// A pixel near a site measures two distances: across the border (at the pixel, so the arms
// bend with the seam) and along the border's tangent from the site. The two arms along the
// seam taper with the distance along; the third arm tapers with the distance across.
import * as THREE from 'three/webgpu';
import { Fn, If, Loop, abs, color, cross, dFdx, dFdy, float, fwidth, int, max, mix, mx_cell_noise_float, mx_fractal_noise_float, mx_noise_float, mx_noise_vec3, normalize, positionGeometry, sign, smoothstep, uniform, uniformArray, vec3 } from 'three/tsl';
import type { N } from './cells';

// FS 595 colours used by the scheme.
const FG = 0x535548; // forest green 34079
const FD = 0x6e5b42; // field drab 30118
const S = 0x998a71; // sand 30277
const BL = 0x373838; // black 37038
const W = 0xeff1e6; // white
const LG = 0x64633c; // light green 34151
const DG = 0x575b45; // dark green 34102
const EY = 0xb48a5c; // earth yellow 30257
const ER = 0x7e5d4d; // earth red 30117

// [major, major, minor, minor], in the order the notes list them.
export const MERDC_PALETTES = {
  'winter verdant': [FG, FD, S, BL],
  'summer verdant': [FG, LG, S, BL],
  'tropic verdant': [FG, DG, LG, BL],
  'snow with trees': [FG, W, S, BL],
  'snow, open terrain': [W, FD, S, BL],
  'grey desert': [S, FD, EY, BL],
  'red desert': [ER, EY, S, BL],
  'winter arctic': [W, W, W, W],
};
export type MerdcPalette = keyof typeof MERDC_PALETTES;

const MAX_SITES = 256;

/** Points spread evenly over a mech's armour (bind pose, metres), each with its face normal. */
export function sampleSites(root: THREE.Object3D, spacing = 0.26) {
  const tris: { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; n: THREE.Vector3; area: number }[] = [];
  let total = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.attributes.position, index = mesh.geometry.index;
    const v = (k: number) => new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(k) : k).divideScalar(100);
    for (let t = 0; t < (index ?? pos).count; t += 3) {
      const a = v(t), b = v(t + 1), c = v(t + 2);
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      const area = n.length() / 2;
      if (area < 1e-6) continue;
      tris.push({ a, b, c, n: n.normalize(), area });
      total += area;
    }
  });
  let state = 20621975; // fixed, so a mech always gets the same sites
  const random = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const points: THREE.Vector3[] = [], normals: THREE.Vector3[] = [];
  for (let tries = 0; tries < 6000 && points.length < MAX_SITES; tries++) {
    let pickArea = random() * total, tri = tris[0];
    for (const t of tris) { tri = t; if ((pickArea -= t.area) <= 0) break; }
    let u = random(), w = random();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    const p = tri.a.clone().addScaledVector(tri.b.clone().sub(tri.a), u).addScaledVector(tri.c.clone().sub(tri.a), w);
    if (points.some((q) => q.distanceTo(p) < spacing)) continue;
    points.push(p);
    normals.push(tri.n);
  }
  return { points, normals };
}

export function merdcColor() {
  const size = uniform(0.75); // metres: scale of the big swaths
  const warp = uniform(0); // how swept and irregular the edges are
  const sliverWidth = uniform(0.65); // how wide the third colour's slivers get, in field units
  const sliverAmount = uniform(0.43); // how much of the border carries a sliver
  const blackSize = uniform(0.22); // metres: length of a black shape's arms
  const blackAmount = uniform(1.55); // 0 to 3: at 3 every site near a border gets a black shape
  // Each surface the pattern goes on has its own list of sites (the mech, and the swatch).
  const sites = () => {
    const points = uniformArray(Array.from({ length: MAX_SITES }, () => new THREE.Vector3()), 'vec3');
    const normals = uniformArray(Array.from({ length: MAX_SITES }, () => new THREE.Vector3(0, 1, 0)), 'vec3');
    const count = uniform(0, 'int');
    const set = (s: ReturnType<typeof sampleSites>) => {
      s.points.forEach((p, i) => { (points.array[i] as THREE.Vector3).copy(p); (normals.array[i] as THREE.Vector3).copy(s.normals[i]); });
      count.value = s.points.length;
    };
    return { points, normals, count, set };
  };
  const seed = uniform(0);
  const c: N[] = MERDC_PALETTES['red desert'].map((v) => uniform(color(v)));
  const setPalette = (name: MerdcPalette) => MERDC_PALETTES[name].forEach((v, i) => c[i].value.set(v));

  const build = ({ points: sitePoints, normals: siteNormals, count: siteCount }: ReturnType<typeof sites>) => Fn(() => {
    const p: N = positionGeometry.div(100).div(size).add(seed); // geometry is in centimetres
    const q: N = p.add(mx_noise_vec3(p.mul(0.7)).mul(warp));
    const step = (v: N, t: N) => {
      const aa = fwidth(v).max(1e-4);
      return smoothstep(t.sub(aa), t.add(aa), v);
    };
    // The two major colours, half and half.
    const split: N = mx_fractal_noise_float(q, 3, 2, 0.5, 1);
    const out: N = mix(c[0], c[1], step(split, float(0)));
    // Slivers of the third colour: between the border and a line `width` to one side of it.
    const run = mx_noise_float(q.mul(0.75).add(vec3(5.2, 1.3, 7.7)));
    const width = max(abs(run).sub(float(0.5).sub(sliverAmount)), 0).mul(sliverWidth);
    const side = split.mul(sign(run)); // distance into the side this run lies on
    const sliver = step(side, float(0)).mul(step(width.sub(side), float(0)));
    // Black: three-armed shapes on the border, one per site.
    const field = (at: N): N => {
      const fp: N = at.div(size).add(seed);
      return mx_fractal_noise_float(fp.add(mx_noise_vec3(fp.mul(0.7)).mul(warp)), 3, 2, 0.5, 1);
    };
    const H = 0.03;
    // Distance from this pixel to the border, over the face.
    const m: N = positionGeometry.div(100);
    const mdx: N = dFdx(m), mdy: N = dFdy(m);
    const t1: N = normalize(mdx);
    const t2: N = cross(normalize(cross(mdx, mdy)), t1);
    const slope: N = t1.mul(field(m.add(t1.mul(H))).sub(split)).add(t2.mul(field(m.add(t2.mul(H))).sub(split))).mul(1 / H);
    const across: N = split.div(slope.length().max(1e-4));
    const shape = float(-1e3).toVar(); // > 0 inside a black shape
    const reachMax = blackSize.mul(1.7).add(0.15);
    Loop(MAX_SITES, ({ i }: { i: N }) => {
      const start: N = sitePoints.element(i), up: N = siteNormals.element(i);
      const id: N = vec3(float(i).add(0.5), 0.5, 0.5).add(seed.floor());
      const rand = (k: number): N => mx_cell_noise_float(id.add(vec3(0, k * 3, 0)));
      // Skip unpainted and far-off sites before doing any of the work.
      If(i.lessThan(siteCount).and(rand(1).lessThan(blackAmount.div(3))).and(m.distance(start).lessThan(reachMax)), () => {
        // Slide the site over its face onto the border: two Newton steps.
        const at: N = vec3(start).toVar();
        const flat: N = vec3(0).toVar(); // the field's slope in the face's plane
        for (let n = 0; n < 2; n++) {
          const s0: N = field(at);
          const g: N = vec3(field(at.add(vec3(H, 0, 0))), field(at.add(vec3(0, H, 0))), field(at.add(vec3(0, 0, H)))).sub(s0).mul(1 / H);
          flat.assign(g.sub(up.mul(g.dot(up))));
          at.subAssign(flat.mul(s0.div(flat.dot(flat).max(1e-4))));
        }
        // Only a site that started close to a border and ended on it: one that travels far
        // may have left the armour, and its shape would sit on no seam.
        const landed = abs(field(at)).div(flat.length().max(1e-3));
        const ok = at.distance(start).lessThan(0.15).and(landed.lessThan(0.02));
        const arm = blackSize.mul(rand(2).mul(0.5).add(0.75));
        const thick = arm.mul(0.17);
        const d: N = m.sub(at);
        const along: N = d.dot(normalize(cross(up, flat)));
        const away: N = d.dot(normalize(flat)); // straight out from the border at the site
        // The two arms along the border follow the seam itself (the pixel's own distance to
        // it), kept to the site's stretch of border so another seam nearby isn't painted.
        const seam = thick.mul(abs(along).div(arm).oneMinus()).sub(abs(across)).min(arm.mul(0.45).sub(abs(away)));
        // The third arm and the middle are measured from the site, so they stay attached.
        const out3 = away.mul(rand(3).sub(0.5).sign()); // the third arm's side
        const spur = thick.mul(out3.div(arm.mul(0.8)).oneMinus()).sub(abs(along)).sub(out3.lessThan(0).select(float(1e3), float(0)));
        const hub = thick.mul(1.2).sub(along.mul(along).add(away.mul(away)).sqrt());
        // Stay near the site and on its side of the armour.
        const near = arm.mul(1.3).sub(d.length()).min(float(0.12).sub(abs(d.dot(up))));
        shape.assign(max(shape, max(max(seam, spur), hub).min(near).sub(ok.select(float(0), float(1e3)))));
      });
    });
    // The shape value jumps where a site's reach ends, and a screen-space derivative taken
    // across that jump is huge, which drew a faint ring there. So the edge's softening is
    // capped at a centimetre: wide enough for a clean edge, far too narrow to reach the jump.
    const soft = fwidth(shape).clamp(1e-4, 0.01);
    const black = smoothstep(soft.negate(), soft, shape);
    return vec3(mix(mix(out, c[2], sliver), c[3], black));
  })();
  const mech = sites();
  const node = build(mech);
  const setSites = mech.set;
  /** The same pattern for another surface, with its own sites. */
  const another = () => { const own = sites(); return { node: build(own), setSites: own.set }; };

  return { node, size, warp, sliverWidth, sliverAmount, blackSize, blackAmount, seed, setPalette, setSites, another };
}
