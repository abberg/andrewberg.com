// The painted ground behind the mech: one flat shade, with broad strokes of a second brushed over nearly all of it.
// It's painted once for each size of window and kept, as a share of the plain paper's colour.
import * as THREE from 'three/webgpu';
import { Fn, Loop, abs, cos, int, dot, float, floor, fract, mix, mx_noise_float, sin, smoothstep, uniform, uv, vec2, vec4 } from 'three/tsl';

const noise = (p: any) => mx_noise_float(p) as any;
const pair = (a: any, b: any) => vec2(a, b) as any;
const chance = (p: any, n: number) => fract(sin(dot(p, vec2(127.1 + n * 17.3, 311.7 - n * 9.1))).mul(43758.5453)) as any;
/** How far apart the rows of strokes are, in heights of the window, how long a stroke is in rows, and which way they run. */
const ROW = 0.15, LONG = 5.2, LEAN = 0.3;
/** Half a stroke's width, in rows: this covers 90% of the ground. */
const LOAD = 0.54;
/** The share of strokes to keep for a share of the ground covered. */
const keptFor = (cover: number) => Math.min(1, cover / 0.9);

/** Strokes that cross leave gaps that rows of them don't, so this share of a second lot is laid over the first to make up for it. */
const extraFor = (turn: number) => Math.min(1, Math.max(0, (turn - 6) / 60));
/** How many rows away a stroke can reach from, turned this far. */
const reachFor = (turn: number) => { const a = turn * Math.PI / 180; return Math.max(2, Math.ceil(3.5 * Math.sin(a) + 1.5 * Math.cos(a) - 0.33)); };

/** What can be set: the two shades as they look on screen, and how solid each stroke is, how big and how closely laid the strokes are, and how far each is turned at random, in degrees either way. A size of 1 and a density of 0.9 are as first drawn, and the density is about how much of the ground is covered. */
export type Ground = { ground: string; strokes: string; opacity: number; size: number; density: number; turn: number };
export const GROUND: Ground = { ground: '#37557b', strokes: '#527bbc', opacity: 0.79, size: 0.63, density: 1, turn: 28 };

/** How much of the second shade there is at a point, 0 to 1. `c` is the middle of the picture, `load` how wide the strokes are, `kept` the share of them that's there, `opacity` how solid each one is, `turn` how far they're turned, `reach` the rows to look through and `extra` the share of the second lot. */
const brushed = (at: any, c: any, scale: any, load: any, kept: any, opacity: any, turn: any, reach: any, extra: any) => {
  // Bigger or smaller, they grow from the middle.
  const p = at.sub(c).div(scale).add(c).toVar();
  const q = vec2(p.x.mul(Math.cos(LEAN)).add(p.y.mul(Math.sin(LEAN))), p.y.mul(Math.cos(LEAN)).sub(p.x.mul(Math.sin(LEAN)))).div(ROW).add(vec2(40, 40)).toVar();
  const out = float(0).toVar(), step = LONG * 0.86, first = q.toVar(), lots = extra.greaterThan(0).select(int(2), int(1));
  Loop({ start: int(0), end: lots, type: 'int', name: 'lot' } as any, ({ lot }: any) => {
  // The second lot lies between the rows of the first, and far off in the pattern so it's different strokes.
  q.assign(first.add(vec2(lot.toFloat().mul(161.3), lot.toFloat().mul(90.5))));
  const row = floor(q.y).toVar(), there = lot.equal(int(0)).select(kept, kept.mul(extra)).toVar();
  Loop({ start: reach.negate(), end: reach, type: 'int', condition: '<=' } as any, ({ i }: any) => {
    const r = row.add(float(i)).toVar(), slide = chance(vec2(r, 3), 1).mul(step).toVar(), place = floor(q.x.sub(slide).div(step)).toVar();
    Loop(3, ({ i: k }: any) => {
      const own = vec2(place.add(float(k).sub(1)), r).toVar() as any, d = q.sub(vec2(own.x.add(0.5).add(chance(own, 2).sub(0.5).mul(0.3)).mul(step).add(slide), r.add(0.5).add(chance(own, 3).sub(0.5).mul(0.34)))).toVar();
      const a = chance(own, 4).sub(0.5).mul(2).mul(turn).toVar(), s = d.x.mul(cos(a)).add(d.y.mul(sin(a))).toVar();
      const t = d.y.mul(cos(a)).sub(d.x.mul(sin(a))).add(s.mul(s).mul(chance(own, 5).sub(0.5)).mul(0.05)).toVar(), half = chance(own, 6).mul(0.4).add(0.8).mul(LONG / 2).toVar();
      // The bristles run the length of the stroke, and each lets go of the paint at its own place.
      const along = s.mul(chance(own, 7).greaterThan(0.5).select(float(1), float(-1))).div(half).toVar();
      const coarse = noise(pair(t.mul(5), s.mul(0.06)).add(own.mul(7.3))).toVar(), fine = noise(pair(t.mul(26), s.mul(0.22)).add(own.mul(5.1))).toVar();
      const lift = float(1).sub(along).mul(half).add(coarse.mul(0.9)).add(fine.mul(0.55)), land = along.add(1).mul(half).add(coarse.mul(0.25)).add(fine.mul(0.1));
      const side = float(load).mul(chance(own, 8).mul(0.24).add(0.88)).sub(abs(t)).add(noise(pair(s.mul(0.5), t.sign()).add(own)).mul(0.07)).add(fine.mul(0.13));
      // Running out of paint, it skips.
      const dry = fine.add(coarse.mul(0.5)).add(0.95).sub(smoothstep(0.1, 1, along).mul(0.75));
      const mark = smoothstep(0, 0.02, lift).mul(smoothstep(0, 0.02, land)).mul(smoothstep(0, 0.015, side)).mul(smoothstep(0, 0.08, dry)).mul(chance(own, 9).lessThan(there).select(float(1), float(0)));
      // Each lets through what's under it, other strokes too, so the paint builds up where they cross.
      out.assign(out.add(out.oneMinus().mul(mark).mul(opacity)));
    });
  });
  });
  return out as any;
};

/** The colour that comes out as this one once the picture's tones are mapped. */
function before(shade: string) {
  const c = new THREE.Color(shade), low = Math.min(c.r, c.g, c.b), top = Math.max(c.r, c.g, c.b);
  // The very brightest are squeezed together, so they're spread out again first.
  if (top > 0.76) c.multiplyScalar(Math.min(4, 0.0576 / Math.max(1 - top, 0.015) + 0.52) / top);
  const lift = low < 0.04 ? Math.sqrt(low / 6.25) - low : 0.04;
  return c.set(c.r + lift, c.g + lift, c.b + lift);
}

export function backdrop(renderer: THREE.WebGPURenderer, paper: string, first: Ground = GROUND) {
  const target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }), aspect = uniform(1), material = new THREE.NodeMaterial();
  const ground = uniform(new THREE.Vector3()), strokes = uniform(new THREE.Vector3()), opacity = uniform(1), scale = uniform(1), load = uniform(LOAD), kept = uniform(1), turn = uniform(0.1), reach = uniform(2, 'int'), extra = uniform(0), plain = new THREE.Color(paper);
  material.fragmentNode = Fn(() => { const on = brushed((uv() as any).mul(vec2(aspect, 1)), vec2(aspect.mul(0.5), 0.5), scale, load, kept, opacity, turn, reach, extra); return vec4(mix(ground, strokes, on), on); })();
  const quad = new THREE.QuadMesh(material), size = new THREE.Vector2();
  const paint = () => {
    renderer.getDrawingBufferSize(size);
    target.setSize(size.x, size.y);
    aspect.value = size.x / size.y;
    const last = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(last);
  };
  const set = (to: Ground) => {
    for (const [shade, share] of [[to.ground, ground], [to.strokes, strokes]] as const) { const c = before(shade); share.value.set(c.r / plain.r, c.g / plain.g, c.b / plain.b); }
    opacity.value = to.opacity;
    scale.value = to.size;
    // Up to nine tenths covered, strokes are left out. Past that they're all there, and broader.
    kept.value = keptFor(to.density);
    load.value = LOAD + 0.46 * Math.max(0, (to.density - 0.9) / 0.1) ** 2.6;
    turn.value = to.turn * Math.PI / 180;
    reach.value = reachFor(to.turn);
    extra.value = extraFor(to.turn);
    paint();
  };
  set(first);
  return { texture: target.texture, target, kept, load, extra, paint, set };
}
