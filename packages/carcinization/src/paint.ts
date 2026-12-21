// Paints the mech with brushstrokes. The strokes lie on the surface and keep their places as it turns. Each runs
// the way the form runs: along a limb, or along a rolled edge, broad on the swells and fine where the surface bends
// tightly. Every frame the mech is first rendered as usual, out of sight, and each stroke takes one colour from it.
import * as THREE from 'three/webgpu';
import { Fn, If, attribute, fwidth, instanceIndex, instancedArray, cameraProjectionMatrix, cross, dot, float, floor, hash, int, ivec2, max, min, mix, mx_noise_float, normalize, positionGeometry, screenUV, positionView, select, smoothstep, texture, textureLoad, textureSize, uniform, uv, varying, vec2, vec3, vec4, cameraViewMatrix } from 'three/tsl';

import { facing, growing, jointAt, melting, parted, riding, shown } from './meshes';

const varied = (node: any) => varying(node) as any;

export function painter(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, scale: number, lit: any, viewZ: any, paper: string, sheet: THREE.Texture, back: { texture: THREE.Texture; paint: () => void }) {
  /** The painted ground behind everything, as a share of the plain paper's colour. */
  const behind = (c: any) => c.mul((texture(back.texture, screenUV) as any).rgb);
  const ribbon = new THREE.BufferGeometry(), STEPS = 8, pos: number[] = [], index: number[] = [];
  for (let i = 0; i <= STEPS; i++) pos.push(i / STEPS, -1, 0, i / STEPS, 1, 0);
  for (let i = 0; i < STEPS; i++) { const a = i * 2; index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ribbon.setIndex(index);

  // The usual picture, with the distance to each point kept beside its colour.
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const under = new THREE.RenderTarget(size.x, size.y, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const first = new THREE.NodeMaterial();
  first.fragmentNode = vec4(lit.rgb, viewZ.negate());
  const before = new THREE.QuadMesh(first);
  const seen = (uv: any) => textureLoad(under.texture, ivec2(uv.clamp(0, 0.9999).mul(vec2(textureSize(textureLoad(under.texture), int(0)) as any))), int(0)) as any;

  /** How the paint is mixed: lights go warm, shadows go cool, in a few clear steps. */
  const knobs = { steps: uniform(7), shift: uniform(0.55), jitter: uniform(0.5), relief: uniform(1), /** How much lighter or darker than its neighbours a stroke can be mixed. It's the stroke's own for good, so it can't flicker. */ tone: uniform(0) };
  const mixed = Fn(([raw, seed]: any[]) => {
    // A glint on bare metal is white, where the armor is cream. Strokes crossing one would blink as they move, so metal is never mixed lighter than a lit joint.
    const bright = max(dot(raw, vec3(0.2126, 0.7152, 0.0722)), 1e-4).toVar(), cream = smoothstep(0.12, 0.28, raw.r.sub(raw.b).div(bright)), c = raw.mul(mix(min(float(0.4).div(bright), 1), float(1), cream)).toVar();
    const l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4).toVar(), v = l.pow(1 / 2.2).mul(knobs.steps);
    const x = v.add(seed.sub(0.5).mul(knobs.jitter)).toVar();
    // The steps have soft edges, so a stroke eases from one to the next as the light moves over it.
    const step = floor(x).add(smoothstep(0.2, 0.8, x.fract())).div(knobs.steps).max(0.05).pow(2.2);
    const tint = mix(vec3(0.72, 0.86, 1.42), vec3(1.07, 1, 0.87), smoothstep(0.08, 0.62, l));
    const own = (hash(seed.mul(1733).add(5)) as any).sub(0.5).mul(2).mul(knobs.tone).add(1);
    return c.mul(step.div(l)).mul(mix(vec3(1), tint, knobs.shift)).mul(own);
  });

  /** Boil: as if every few frames were a fresh drawing, traced over the last by hand. Which drawing this is, and how far each strays. The colours don't change with it, or it would flicker. */
  const boil = { beat: uniform(0), much: uniform(0), /** Drawings a second. */ rate: 8 };
  const seeing = { view: uniform(new THREE.Matrix4()), lens: uniform(new THREE.Matrix4()), far: uniform(1), colour: uniform(1), sight: uniform(1), /** How fast strokes take a new colour, and how big a change in lightness they let pass. */ haste: 5, hold: uniform(0), /** The floor's shadow has to keep up with the feet. */ floor: uniform(1) };
  // A stroke keeps its colour until the picture has clearly changed, so it doesn't waver at the edge of a shadow.
  const lightness = (c: any) => max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4).pow(1 / 2.2), steady = (was: any, told: any) => smoothstep(seeing.hold.mul(0.5), seeing.hold.add(1e-3), lightness(told).sub(lightness(was)).abs());
  const scene = new THREE.Scene(), sets: { mesh: THREE.Mesh; on: THREE.Object3D; place: { value: THREE.Matrix4 }; remember: any; kept: any }[] = [];

  /** Paints with strokes laid out in `on`'s own units, wherever it goes. There's room for as many as `most`, so other strokes can take their place. */
  const add = (strokes: Float32Array, on: THREE.Object3D, { floor = false, most = strokes.length / 16 } = {}) => {
    const g = new THREE.InstancedBufferGeometry(), data = new THREE.InstancedInterleavedBuffer(new Float32Array(most * 16), 16), place = uniform(new THREE.Matrix4());
    g.setAttribute('position', ribbon.attributes.position);
    g.setIndex(ribbon.index);
    ['tail', 'bow', 'head', 'up'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(data, 4, i * 4)));

    // Where each stroke goes as its part melts into the next mech's: see melt.ts.
    const ways = new THREE.InstancedInterleavedBuffer(new Float32Array(most * 12), 12);
    ['tailGo', 'bowGo', 'headGo'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(ways, 4, i * 4)));

    const laid = attribute('up', 'vec4') as any, share = floor ? float(0) : melting(laid.w), up = floor ? laid : vec4(facing(laid.xyz, (attribute('tailGo', 'vec4') as any).w, share), laid.w) as any;
    const flowed = (name: string): any => { const a = attribute(name, 'vec4') as any; return floor ? a : vec4(a.xyz.add((attribute(`${name}Go`, 'vec4') as any).xyz.mul(share)), a.w); };
    // Where the chest is open, strokes go with their own half, and any that lay across the cut are left out.
    const [from, bow, to] = ['tail', 'bow', 'head'].map((name) => { const a = flowed(name); return floor ? a : vec4(parted(a.xyz, up.w).at, a.w); }) as any[];
    const whole = floor ? float(1) : (select(parted(flowed('tail').xyz, up.w).side.mul(parted(flowed('head').xyz, up.w).side).lessThan(0), float(0), float(1)) as any);
    const seed = varied(bow.w), along = varied(positionGeometry.x), across = varied(positionGeometry.y), isFloor = varied(to.w), wide = varied(from.w), long = varied(to.xyz.sub(from.xyz).length().div(from.w.mul(2)));
    const joint = jointAt(up.w), view = (p: any): any => (cameraViewMatrix as any).mul((place as any).mul(joint.mul(vec4(p, 1)))).xyz;
    // As a part stretches its strokes widen with it, or they'd come apart. Their length takes care of itself.
    const run = normalize(to.xyz.sub(from.xyz)) as any, limb = (p: any): any => (joint as any).mul(vec4(p, 0)).xyz, ran = limb(run), faced = cross(ran, limb(cross(up.xyz, run))) as any, wider = faced.length().div(ran.length());
    const anchor = view(from.xyz.add(to.xyz).mul(0.25).add(bow.xyz.mul(0.5)));

    // Every stroke remembers its colour and how far it has come into sight, and eases towards what the picture now
    // says. Reading the picture afresh each frame made the strokes shimmer as the mech turned.
    const places = [0, 1, 2].map(() => instancedArray(most, 'vec4') as any), [middle, ...sides] = places, kept = instancedArray(most, 'vec4') as any, going = [0, 1, 2].map(() => instancedArray(floor ? 1 : most, 'vec4') as any);
    const remember = Fn(() => {
      const m = middle.element(instanceIndex), was = kept.element(instanceIndex), joined = sides[0].element(instanceIndex).w, flow = floor ? float(0) : melting(joined).toVar(), moved = (p: any, n: number) => (floor ? p : parted(p.add(going[n].element(instanceIndex).xyz.mul(flow)), joined).at), stood = (place as any).mul(jointAt(joined)).toVar(), at = (seeing.view as any).mul(stood.mul(vec4(moved(m.xyz, 0), 1))).xyz.toVar();
      const clip = (seeing.lens as any).mul(vec4(at, 1)).toVar(), uv = clip.xy.div(clip.w).mul(vec2(0.5, -0.5)).add(0.5).toVar();
      const size = vec2(textureSize(textureLoad(under.texture), int(0)) as any);
      If((uv.x.greaterThan(0) as any).and(uv.x.lessThan(1)).and(uv.y.greaterThan(0)).and(uv.y.lessThan(1)), () => {
        const here = seen(uv).toVar(), sum = here.rgb.toVar(), n = float(1).toVar();
        // A few points round the middle, as long as they're on the same surface.
        for (const [x, y] of [[2, 1], [-1, 2], [-2, -1], [1, -2]]) {
          const s = seen(uv.add(vec2(x, y).div(size))).toVar(), same = s.w.sub(here.w).abs().lessThan(0.08).select(float(1), float(0));
          sum.addAssign(s.rgb.mul(same)); n.addAssign(same);
        }
        const own = sum.div(n).toVar(), others = sides.map((side, n) => {
          // The same a quarter of the way in from each end, where that end can be seen.
          const q = (seeing.view as any).mul(stood.mul(vec4(moved(side.element(instanceIndex).xyz, n + 1), 1))).xyz.toVar(), c = (seeing.lens as any).mul(vec4(q, 1)).toVar();
          const s = seen(c.xy.div(c.w).mul(vec2(0.5, -0.5)).add(0.5)).toVar();
          return (select(q.z.negate().sub(s.w).abs().lessThan(0.06), s.rgb, own) as any).toVar();
        });
        // The middle one of the three, so a long stroke isn't dark all over because it crosses one dark spot.
        const told = max(min(own, others[0]), min(max(own, others[0]), others[1])).toVar();
        // Just behind something else, a stroke would take that thing's colour, so there it's stricter.
        const behind = at.z.negate().sub(here.w), inSight = select(m.w.greaterThan(0.5), select(here.w.greaterThan(seeing.far), float(1), float(0)), smoothstep(0.03, 0.08, behind.negate()).oneMinus().mul(smoothstep(0.02, 0.06, behind).oneMinus()) as any).toVar() as any;
        const before = was.toVar();
        // Out of sight, what the picture shows there is something else's colour.
        const pace = select(before.w.lessThan(0.02), float(1), (floor ? seeing.floor.mul(inSight) : seeing.colour.mul(inSight).mul(steady(before.rgb, told))) as any) as any;
        was.assign(vec4(mix(before.rgb, told, pace) as any, mix(before.w, inSight, seeing.sight)));
      });
    })().compute(most);
    const memory = kept.toAttribute(), colour = varied(memory.rgb);

    const depthHere = varied(view(mix(mix(from.xyz, bow.xyz, positionGeometry.x), mix(bow.xyz, to.xyz, positionGeometry.x), positionGeometry.x)).z.negate());

    const paint = new THREE.NodeMaterial();
    paint.transparent = true;
    paint.depthTest = paint.depthWrite = false;
    paint.side = THREE.DoubleSide;
    // Where a corner of the ribbon goes; `pull` draws it in towards the stroke's middle, in drawing units.
    const corner = (pull: number) => Fn(() => {
      const t = positionGeometry.x, a = view(from.xyz), b = view(bow.xyz), c = view(to.xyz);
      const p = mix(mix(a, b, t), mix(b, c, t), t).toVar(), T = mix(b.sub(a), c.sub(b), t).add(vec3(1e-6, 0, 0)).toVar();
      // This drawing's own way of laying the stroke: a little across, a little along, and a little turned.
      const luck = (n: number) => (hash((bow.w as any).mul(99991).add(boil.beat.mul(127)).add(n * 7001)) as any).sub(0.5).mul(2).mul(boil.much), over = normalize(cross(T as any, p as any)).mul(from.w.mul(scale)) as any;
      p.addAssign(over.mul(luck(1).mul(0.3).add(luck(2).mul(0.6).mul(t.sub(0.5)))).add(c.sub(a).mul(luck(3).mul(0.12))));
      const facing = dot(normalize((cameraViewMatrix as any).mul((place as any).mul(vec4(faced, 0))).xyz), (normalize(anchor) as any).negate());
      // Strokes going out of sight shrink away, so none pop.
      const show = mix(smoothstep(0.02, 0.45, facing), float(1), to.w).mul(memory.w).mul(floor ? float(1) : growing(up.w).mul(wider)).mul(whole);
      const side = normalize(cross(T as any, p as any)).mul(from.w.sub(pull).max(from.w.mul(pull ? 0.4 : 1)).mul(scale)).mul(luck(4).mul(0.18).add(1)).mul(show).mul(positionGeometry.y);
      return cameraProjectionMatrix.mul(vec4(p.add(side), 1));
    })();
    paint.vertexNode = corner(0);
    const inner = varied(corner(7));
    paint.fragmentNode = Fn(() => {
      // Bristles: each runs the stroke's length, and lifts off at its own place.
      // A broader brush has more of them, not thicker ones.
      const fresh = boil.beat.mul(boil.much.min(1)).mul(3.7); // the bristles part in other places each time
      const v = across.mul(0.5).add(0.5), many = wide.div(15).max(1), bristle = mx_noise_float(vec2(v.mul(many.mul(11)).add(seed.mul(91)), along.mul(long).mul(0.35).add(seed.mul(37)).add(fresh))).toVar();
      // Seen small, bristles finer than a pixel would only sparkle.
      bristle.mulAssign(smoothstep(0.25, 0.9, fwidth(v.mul(many.mul(11)))).oneMinus());
      const coarse = mx_noise_float(vec2(v.mul(many.mul(1.5).add(2.5)).add(seed.mul(53)), seed.mul(17).add(fresh.mul(0.13))));
      const rounded = across.mul(across).mul(0.22); // the ends are rounded off
      const lift = along.oneMinus().mul(long).sub(coarse.mul(0.5).add(bristle.mul(0.3)).add(0.22).add(rounded)), land = along.mul(long).sub(coarse.mul(0.18).add(0.1).add(rounded));
      const round = across.abs().add(bristle.mul(0.2)).oneMinus();
      let alpha: any = smoothstep(0, float(0.16).div(many), lift).mul(smoothstep(0, float(0.12).div(many), land)).mul(smoothstep(0.02, float(0.2).div(many).add(0.02), round));
      // Something nearer stays in front, and a stroke may stray a little past the edge of its surface, as a brush
      // does, but not far. Each is asked at four points round the pixel, so the cut edges are soft and don't crawl.
      const step = vec2(1).div(vec2(textureSize(textureLoad(under.texture), int(0)) as any)), inside = inner.xy.div(inner.w).mul(vec2(0.5, -0.5)).add(0.5);
      let clear: any = float(0), within: any = float(0);
      for (const [x, y] of [[0.75, 0.25], [-0.25, 0.75], [-0.75, -0.25], [0.25, -0.75]]) {
        const off = step.mul(vec2(x, y));
        clear = clear.add(smoothstep(0.05, 0.1, depthHere.sub(seen((screenUV as any).add(off)).w)).oneMinus());
        within = within.add(smoothstep(0.08, 0.13, seen(inside.add(off)).w.sub(depthHere)).oneMinus());
      }
      alpha = alpha.mul(clear.div(4)).mul(select(isFloor.greaterThan(0.5), float(1), within.div(4)));
      const c = select(isFloor.greaterThan(0.5), colour, mixed(colour, hash(seed.mul(7919))) as any) as any;
      const ridge = bristle.mul(0.09).add(smoothstep(0.5, 0.95, across.mul(-1)).mul(0.07)).mul(knobs.relief).add(1);
      // On the floor only the shadow is painted.
      const bare = smoothstep(0.02, 0.1, dot(uniform(new THREE.Color(paper)) as any, vec3(0.333)).sub(dot(colour, vec3(0.333))));
      // The shadow on the ground is cooler, like more of the same paint.
      return vec4(floor ? behind(c.mul(ridge).mul(vec3(0.84, 0.94, 1.06))) : c.mul(ridge), alpha.mul(select(isFloor.greaterThan(0.5), bare, float(1))));
    })();

    /** Puts these strokes in place of the last. */
    const fill = (strokes: Float32Array) => { for (const step of filling(strokes, undefined, 1)) step(); };
    /** The same in a few steps, to take one a frame: sending it all at once takes longer than a frame. */
    const filling = (strokes: Float32Array, melt?: Float32Array, parts = 5) => {
      const count = Math.min(most, strokes.length / 16), share = Math.ceil(count / parts);
      return [
        () => { g.instanceCount = 0; remember.count = 1; },
        ...Array.from({ length: parts }, (_, n) => () => send(strokes, n * share, Math.min(count, (n + 1) * share))),
        ...(melt ? routed(melt, parts) : []),
        // Sending what each remembered again, which is nothing on this side, makes it forget.
        () => { kept.value.needsUpdate = true; },
        () => { g.instanceCount = remember.count = count; },
      ];
    };
    /** Tells the strokes there now where they go as they melt, in a few steps. */
    const routed = (melt: Float32Array, parts = 5) => {
      const count = Math.min(most, melt.length / 12), share = Math.ceil(count / parts);
      return Array.from({ length: parts }, (_, n) => () => {
        const from = n * share, to = Math.min(count, from + share), [middles, tails, heads] = going.map((p) => p.value.array as Float32Array);
        for (let i = from, o = from * 12; i < to; i++, o += 12) for (let a = 0; a < 3; a++) {
          const t = melt[o + a], b = melt[o + a + 4], h = melt[o + a + 8];
          middles[i * 4 + a] = (t + h) / 4 + b / 2; tails[i * 4 + a] = t * 0.56 + b * 0.375 + h * 0.065; heads[i * 4 + a] = h * 0.56 + b * 0.375 + t * 0.065;
        }
        ways.array.set(melt.subarray(from * 12, to * 12), from * 12);
        for (const [b, size] of [[ways, 12], ...going.map((p) => [p.value, 4])] as [THREE.InterleavedBuffer, number][]) { b.addUpdateRange(from * size, (to - from) * size); b.needsUpdate = true; }
      });
    };
    const send = (strokes: Float32Array, from: number, to: number) => {
      const [middles, tails, heads] = places.map((p) => p.value.array as Float32Array);
      for (let i = from, o = from * 16; i < to; i++, o += 16) {
        for (let a = 0; a < 3; a++) {
          const t = strokes[o + a], b = strokes[o + a + 4], h = strokes[o + a + 8];
          middles[i * 4 + a] = (t + h) / 4 + b / 2; tails[i * 4 + a] = t * 0.56 + b * 0.375 + h * 0.065; heads[i * 4 + a] = h * 0.56 + b * 0.375 + t * 0.065;
        }
        middles[i * 4 + 3] = strokes[o + 11]; tails[i * 4 + 3] = strokes[o + 15];
      }
      data.array.set(strokes.subarray(from * 16, to * 16), from * 16);
      for (const [b, size] of [[data, 16], ...places.map((p) => [p.value, 4])] as [THREE.InterleavedBuffer, number][]) { b.addUpdateRange(from * size, (to - from) * size); b.needsUpdate = true; }
    };
    fill(strokes);
    const mesh = new THREE.Mesh(g, paint);
    mesh.frustumCulled = false;
    mesh.renderOrder = floor ? -0.5 : 0;
    scene.add(mesh);
    sets.push({ mesh, on, place, remember, kept });
    return { filling, melting: routed, /** Whether they're painted at all. */ show(on: boolean) { mesh.visible = on; } };
  };

  // The marks, rubbed on thinly: a little ragged at the edges, with the paint showing through in places.
  const ink = new THREE.NodeMaterial();
  ink.transparent = true;
  ink.positionNode = riding();
  ink.depthTest = ink.depthWrite = false;
  const faded = smoothstep(0.02, 0.25, varying(melting(attribute('joint', 'float')))).oneMinus(); // gone before the shell under them flows
  ink.fragmentNode = Fn(() => {
    const at = uv() as any, rag = vec2(mx_noise_float(at.mul(90)), mx_noise_float(at.mul(90).add(17))).mul(0.0035).add(vec2(mx_noise_float(vec3(at.mul(26), boil.beat.mul(11.3))), mx_noise_float(vec3(at.mul(26).add(9), boil.beat.mul(11.3)))).mul(0.0022).mul(boil.much)), look = texture(sheet, at.add(rag)) as any, cut = look.r, hole = smoothstep(0.1, 0.5, look.g), soft = fwidth(cut).clamp(0.08, 0.5);
    const here = seen(screenUV), off = (positionView as any).z.negate().sub(here.w), near = smoothstep(0.05, 0.1, mix(off.abs(), off, hole)).oneMinus(); // only where the shell it lies on is what's seen, so gaps and ports crop it
    const worn = smoothstep(-0.75, -0.35, mx_noise_float(at.mul(vec2(38, 14)))).mul(0.3).add(0.64);
    return vec4(mix(mix(here.rgb.mul(vec3(0.1, 0.105, 0.125)).add(0.012), here.rgb.mul(vec3(0.74, 0.2, 0.12)), look.b), vec3(0.004, 0.006, 0.016), hole) as any, smoothstep(float(0.5).sub(soft), float(0.5).add(soft), cut).mul(near).mul(mix(worn, float(1), hole)).mul(select(shown(), float(1), float(0))).mul(faded));
  })();
  const marks: [THREE.Mesh, THREE.Mesh][] = [];
  const mark = (of: THREE.Mesh) => {
    const m = new THREE.Mesh(of.geometry, ink);
    m.matrixAutoUpdate = m.frustumCulled = false;
    m.renderOrder = 1;
    scene.add(m);
    marks.push([m, of]);
  };
  /** Takes off the marks that came from these. */

  const unmark = (these: THREE.Object3D[]) => { for (let i = marks.length; i--;) if (these.includes(marks[i][1])) scene.remove(marks.splice(i, 1)[0][0]); };

  const ground = new THREE.NodeMaterial();
  ground.depthTest = ground.depthWrite = false;
  ground.vertexNode = vec4(positionGeometry.xy, 0, 1);
  ground.fragmentNode = Fn(() => { const c = seen(screenUV); return vec4(select(c.w.greaterThan(seeing.far), behind(c.rgb), mixed(c.rgb, float(0.5)) as any) as any, 1); })();
  const wash = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ground);
  wash.frustumCulled = false;
  wash.renderOrder = -1;
  scene.add(wash);

  // The outline, drawn over the strokes with a soft pen. It runs where the distance jumps: round the whole mech, where
  // one part passes in front of another, and along the seams. It's heavier on the sides away from the light.
  const pen = { on: uniform(1), /** Half the line's width, in pixels. */ reach: uniform(3), jump: uniform(0.14), seams: uniform(1), world: uniform(new THREE.Matrix4()), lens: uniform(new THREE.Vector2()), /** In drawing units. */ width: 12, /** How far off the mech is. */ off: 40 };
  const line = new THREE.NodeMaterial();
  line.transparent = true;
  line.depthTest = line.depthWrite = false;
  line.vertexNode = vec4(positionGeometry.xy, 0, 1);
  line.fragmentNode = Fn(() => {
    const step = vec2(1).div(vec2(textureSize(textureLoad(under.texture), int(0)) as any)), at = (uv: any): any => min(seen(uv).w, seeing.far);
    const here = at(screenUV).toVar(), near = here.toVar();
    const PAIRS = 8, heavy = 0.9, shine = [-0.5, 0.87]; // up and to the left of the picture, where the sun is
    for (const [far, n] of [[0.7, 6], [1.6, 10], [2.7, 16]]) for (let i = 0; i < n; i++) { const a = ((i + far) / n) * Math.PI * 2; near.assign(min(near, at((screenUV as any).add(step.mul(vec2(Math.cos(a), Math.sin(a))).mul(pen.reach.mul(far)))))); }
    // Nothing but paper for as far as the pen reaches.
    near.greaterThanEqual(seeing.far).discard();
    // Each drawing's line runs a little off the last one's, in slow waves, as a traced line does.
    const along = (screenUV as any).div(step).div(pen.reach.mul(16)), drawing = boil.beat.mul(17.3), spot = (screenUV as any).add(vec2(mx_noise_float(vec3(along, drawing)), mx_noise_float(vec3(along.add(41), drawing))).mul(pen.reach).mul(step).mul(boil.much).mul(0.75)).toVar(), mid = at(spot).toVar();
    // The pressure of the hand wanders along the line, and stays put on the mech as it's turned.
    const ndc = (screenUV as any).mul(vec2(2, -2)).add(vec2(-1, 1)), place = (pen.world as any).mul(vec4(ndc.mul(pen.lens).mul(near), near.negate(), 1)).xyz;
    const press = mx_noise_float(place.mul(1.7).add(boil.beat.mul(boil.much.min(1)).mul(5.7))).mul(0.55).add(0.85).clamp(0.35, 1.4).toVar();
    let edge: any = float(0), fold: any = float(0), weight: any = float(0), slim: any = float(0), fine: any = float(0);
    for (let i = 0; i < PAIRS; i++) {
      const a = (i / PAIRS) * Math.PI + 0.1, dir = vec2(Math.cos(a), Math.sin(a)).mul(step).mul(pen.reach).mul(press);
      const p = at(spot.add(dir)).toVar(), q = at(spot.sub(dir)).toVar(), turn = p.add(q).sub(mid.mul(2)).toVar(), bend = turn.abs();
      edge = edge.add(smoothstep(pen.jump.mul(0.7), pen.jump, bend));
      // On something slim, like a finger or a cable, a full line from each side would leave none of it showing.
      const wide = dir.mul(1.6), thin = dir.mul(0.4), drop = min(at(spot.add(wide)), at(spot.sub(wide))).sub(mid);
      slim = max(slim, smoothstep(pen.jump.mul(0.5), pen.jump, drop));
      fine = fine.add(smoothstep(pen.jump.mul(0.7), pen.jump, at(spot.add(thin)).add(at(spot.sub(thin))).sub(mid.mul(2)).abs()));
      fold = fold.add(smoothstep(0.03, 0.06, turn.negate())); // only down in the groove, or every seam would get two lines
    }
    // Further out on the shadow side: a longer reach towards the light.
    const sunwards = Math.atan2(-shine[1], shine[0]), FAN = 14;
    for (let i = 0; i < FAN; i++) {
      const off = ((i + 0.5) / FAN - 0.5) * Math.PI * 0.95;
      const s = at(spot.add(vec2(Math.cos(sunwards + off), Math.sin(sunwards + off)).mul(step).mul(pen.reach).mul(press).mul(1 + heavy * Math.cos(off))));
      weight = weight.add(smoothstep(pen.jump.mul(1.4), pen.jump.mul(2), mid.sub(s)));
    }
    const soft = (n: any, of = PAIRS) => smoothstep(0.03, 0.34, n.div(of));
    const ink = max(mix(max(soft(edge), soft(weight, FAN)), soft(fine), slim), soft(fold).mul(pen.seams)).toVar();
    return vec4(vec3(0.006, 0.008, 0.02), ink.mul(pen.on).mul(0.94));
  })();
  const outline = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), line);
  outline.frustumCulled = false;
  outline.renderOrder = 0.5;
  scene.add(outline);
  let frames = 0, clock = 0;
  return {
    knobs, boil, seeing, pen, sets, add, mark, unmark,
    resize() { renderer.getDrawingBufferSize(size); under.setSize(size.x, size.y); back.paint(); },
    /** Draw a frame, `dt` seconds after the last. */
    render(dt: number) {
      clock += Math.min(dt, 0.1);
      boil.beat.value = boil.much.value ? Math.floor(clock * boil.rate + 1e-3) % 61 : 0;
      dt = frames++ < 3 ? 10 : Math.min(dt, 0.1);
      seeing.colour.value = 1 - Math.exp(-dt * seeing.haste);
      seeing.floor.value = 1 - Math.exp(-dt * 5);
      seeing.sight.value = 1 - Math.exp(-dt * 8);
      camera.updateMatrixWorld();
      seeing.view.value.copy(camera.matrixWorldInverse);
      seeing.lens.value.copy(camera.projectionMatrix);
      seeing.far.value = camera.far * 0.98;
      // The line thins as the mech gets small, down to a pixel or so.
      const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), ratio = renderer.getPixelRatio();
      pen.reach.value = Math.max(0.75 * ratio, (pen.width * scale * size.y) / (2 * tall * pen.off));
      pen.lens.value.set(tall * camera.aspect, tall);
      pen.world.value.copy(camera.matrixWorld);
      outline.visible = pen.on.value > 0;
      renderer.setRenderTarget(under);
      before.render(renderer);
      renderer.setRenderTarget(null);
      for (const s of sets) if (s.mesh.visible) { s.place.value.copy(s.on.matrixWorld); renderer.compute(s.remember); }
      for (const [m, of] of marks) { m.matrix.copy(of.matrixWorld); m.visible = of.parent!.visible; }
      renderer.render(scene, camera);
    },
  };
}
