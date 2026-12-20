// Builds a whole mech as plain arrays, ready to hand from a worker to the page: one mesh for each paint, so a sheet
// of mechs stays quick to draw, and its brushstrokes if asked.
import { jointed } from './track';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBody, frames, poseOf, spans } from './body';
import type { Design } from './designs';
import type { Colour } from './limb';
import { halved } from './halves';
import { castOf, melted, type Cast, type Melt, type Piece } from './melt';
import { between, stepBetween, trackFor } from './morph';
import { reaches } from './reach';
import { bones, generate, type Theme } from './rules';
import { detail } from './sdf';
import { layStrokes, type Canvas } from './strokes';
import { walk } from './walk';
import type { Finish } from './works';

/** Room for this many joints on a mech; a page holds two mechs at once while one becomes the other. */
export const JOINTS = 80;
/** `after`: the seed of the mech this one will grow out of, whose kind it shouldn't repeat. `slot`: which of the page's two places it takes. */
export type Order = { seed: number; after?: number; slot?: 0 | 1; coarse: number; brush?: { shells: number; works: number; stray?: number } };
export type Built = { seed: number; theme: Theme; meshes: { paint: Colour | Finish; position: Float32Array; normal: Float32Array; uv?: Float32Array; index?: Uint32Array; joint: Float32Array; /** It's one of the shells, that can melt. */ shell: boolean }[]; strokes?: Float32Array; walk: Walk; /** The joint of the chest's shell, and how to get to it from where it stands. */ chest: { joint: number; frame: number[] }; morph?: Morph; slot: 0 | 1; /** Its corners, where it stands. */ box: number[] };
/** A walk as `keys` moments of one stride, each a matrix for every segment that takes it there from where it stands. */
export type Walk = { seconds: number; keys: number; joints: number; moves: Float32Array };

/** How the mech before turns into this one, as walks at `steps` moments one after another: the old one's parts, and the new one's. */
type Morph = { steps: number; from: Float32Array; to: Float32Array; /** How the two melt into each other: the old one's points, and the new one's. */ melt?: [Melt, Melt]; track?: ReturnType<typeof trackFor> };

const bare = (g: THREE.BufferGeometry) => {
  const out = g.index ? g.toNonIndexed() : g.clone();
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  return out;
};
/** The right side is the left mirrored, which turns its triangles inside out; this turns them back. */
const placed = (g: THREE.BufferGeometry, m: THREE.Matrix4) => {
  g.applyMatrix4(m);
  if (m.determinant() > 0) return g;
  if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } return g; }
  for (const { array: a } of Object.values(g.attributes) as THREE.BufferAttribute[]) for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const t = a[i + k]; a[i + k] = a[i + 3 + k]; a[i + 3 + k] = t; }
  return g;
};
const meshOf = (p: { position: Float32Array; normal: Float32Array; index: Uint32Array; uv?: Float32Array }) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(p.normal, 3));
  if (p.uv) g.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
  return g.setIndex(new THREE.BufferAttribute(p.index, 1));
};

/** The joint each point moves with, and after the point how far out from the hips it is. Joint 0 never moves. */
const on = (g: THREE.BufferGeometry, joint: number, reach: (x: number, y: number, z: number) => number) => {
  const at = g.attributes.position.array, out = new Float32Array(at.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = jointed(joint, reach(at[i * 3], at[i * 3 + 1], at[i * 3 + 2]));
  return g.setAttribute('joint', new THREE.BufferAttribute(out, 1));
};

function walked(d: Design, stood: THREE.Matrix4[]): Walk {
  const gait = walk(d), keys = 32, joints = stood.length + 1, moves = new Float32Array(keys * joints * 16), back = stood.map((m) => m.clone().invert()), m = new THREE.Matrix4();
  for (let k = 0; k < keys; k++) {
    m.identity().toArray(moves, k * joints * 16);
    frames(d, gait.at(k / keys)).forEach((f, i) => m.multiplyMatrices(f, back[i]).toArray(moves, (k * joints + i + 1) * 16));
  }
  return { seconds: gait.seconds, keys, joints, moves };
}

/** The poses of a design that's standing. */
const stands = (d: Design) => { detail.hollow = true; try { return buildBody(d).map(poseOf); } finally { detail.hollow = false; } };

const STEPS = 17;
function morphed(a: Design, b: Design, stoodA: THREE.Matrix4[], stoodB: THREE.Matrix4[]): Morph {
  const walks = [walk(a), walk(b)], keys = 32, m = new THREE.Matrix4(), sides = [stoodA, stoodB].map((stood) => ({ back: stood.map((s) => s.clone().invert()), moves: new Float32Array(STEPS * keys * (stood.length + 1) * 16) }));
  for (let k = 0; k < keys; k++) {
    const from = walks[0].at(k / keys), to = walks[1].at(k / keys);
    for (let s = 0; s < STEPS; s++) {
      const t = s / (STEPS - 1), step = stepBetween(from, to, t);
      between(a, b, t).forEach((d, i) => {
        const { back, moves } = sides[i], joints = back.length + 1, at = (s * keys + k) * joints * 16;
        m.identity().toArray(moves, at);
        frames(d, step).forEach((f, j) => m.multiplyMatrices(f, back[j]).toArray(moves, at + (j + 1) * 16));
      });
    }
  }
  return { steps: STEPS, track: trackFor(a, b), from: sides[0].moves, to: sides[1].moves };
}

/** The last mechs built, kept so the next can grow out of them. */
const casts: Cast[] = [];

export function assemble({ seed, after, slot = 0, coarse, brush }: Order, tell?: (share: number) => void): Built {
  detail.coarse = coarse;
  const shells = new Map<Colour | Finish, THREE.BufferGeometry[]>(), works = new Map<Colour | Finish, THREE.BufferGeometry[]>(), built = new Map<unknown, { g: THREE.BufferGeometry; field?: Piece['field'] }>(), pieces: (Omit<Piece, 'mesh'> & { paint: Colour | Finish })[] = [], sizes = new Map<Colour | Finish, number>();
  const canvases: Canvas[] = [], put = (to: typeof shells, paint: Colour | Finish, g: THREE.BufferGeometry) => { const l = to.get(paint); if (l) l.push(g); else to.set(paint, [g]); };
  const design = generate(seed);
  if (design.machined) { const gait = walk(design); design.rams = spans(design, Array.from({ length: 32 }, (_, i) => gait.at(i / 32))); }
  const body = buildBody(design), reach = reaches(body), first = slot * JOINTS + 1, box = new THREE.Box3();
  for (const [i, segment] of body.entries()) {
    tell?.((0.6 * i) / body.length);
    for (const part of segment.parts) {
      let ready = built.get(part.build);
      if (!ready) { const raw = part.build(); built.set(part.build, (ready = { g: meshOf(raw), field: (raw as { field?: Piece['field'] }).field })); }
      const { g, field } = ready, shell = part.colour !== 'dark' && part.colour !== 'hollow';
      // The chest can open down the middle to let a head through.
      const standing = on(placed((segment.name === 'chest' || segment.name === 'ribs') && part.colour !== 'mark' ? halved(g) : g.clone(), segment.frame), first + i, reach[i]), start = sizes.get(part.colour) ?? 0, count = standing.attributes.position.count;
      const cut = standing.userData.faces as number | undefined;
      put(shells, part.colour, standing);
      sizes.set(part.colour, start + count);
      if (part.colour !== 'mark') pieces.push({ segment: i, name: part.name, colour: part.colour, field, paint: part.colour, start, count, cut: cut === undefined ? undefined : start + cut, canvas: brush ? canvases.length : -1 });
      if (brush && part.colour !== 'mark') canvases.push({ geometry: g, joint: first + i, reach: reach[i], matrix: segment.frame, layer: shell ? 1 : 0, brush: shell ? brush.shells : brush.works, fine: brush.works });
    }
    const here = new Map<Finish, THREE.BufferGeometry[]>();
    for (const { finish, geometry } of segment.works) here.set(finish, [...(here.get(finish) ?? []), bare(geometry)]);
    // What's added on comes and goes whole, and its workings a little apart from its shell: see LATE.
    const added = /antenna|tank|skirt|shield|overlay/.test(segment.name), far = reach[i], out = added ? (x: number, y: number, z: number) => far(x, y, z) + 2 : far;
    for (const [finish, list] of here) {
      const g = mergeGeometries(list)!;
      if (brush) canvases.push({ geometry: g, joint: first + i, reach: out, matrix: segment.frame, layer: 0, brush: brush.works, fine: brush.works });
      put(works, finish, on(placed(g.clone(), segment.frame), first + i, out));
    }
  }
  const meshes: Built['meshes'] = [];
  for (const list of [shells, works]) for (const [paint, parts] of list) {
    const g = mergeGeometries(parts)!;
    g.computeBoundingBox();
    box.union(g.boundingBox!);
    meshes.push({ paint, shell: list === shells && paint !== 'mark', joint: g.attributes.joint.array as Float32Array, position: g.attributes.position.array as Float32Array, normal: g.attributes.normal.array as Float32Array, uv: g.attributes.uv?.array as Float32Array | undefined, index: g.index ? Uint32Array.from(g.index.array) : undefined });
  }
  tell?.(0.6); // laying out the strokes is most of the rest
  const laid = brush && layStrokes(canvases, seed, brush.stray), strokes = laid?.strokes, stood = body.map(poseOf), before = after === undefined ? undefined : generate(after);
  const shelled = meshes.filter((m) => m.shell), cast = castOf(seed, body, { pieces: pieces.map(({ paint, ...p }) => ({ ...p, mesh: shelled.findIndex((m) => m.paint === paint) })), positions: shelled.map((m) => m.position.slice()), strokes: strokes?.slice(), of: laid?.of });
  const last = casts.find((c) => c.seed === after), morph = before && morphed(before, design, stands(before), stood);
  if (morph && last) morph.melt = melted(last, cast, (t) => between(before!, design, t).map(stands) as [THREE.Matrix4[], THREE.Matrix4[]]);
  casts.splice(0, casts.length, ...(last ? [last] : []), cast);
  // Room for wherever the arms get to as it walks.
  const gait = walk(design);
  for (let k = 0; k < 12; k++) for (const { arm } of bones(design, gait.at(k / 12))) for (const { b, r } of arm) {
    box.min.x = Math.min(box.min.x, b[0] - r); box.max.x = Math.max(box.max.x, b[0] + r);
    box.min.z = Math.min(box.min.z, b[2] - r); box.max.z = Math.max(box.max.z, b[2] + r);
  }
  const shell = body.findIndex((s) => s.name === 'chest');
  return { seed, theme: design.theme, slot, chest: { joint: first + shell, frame: body[shell].frame.toArray() }, box: [...box.min.toArray(), ...box.max.toArray()], meshes, strokes, walk: walked(design, stood), morph };
}
