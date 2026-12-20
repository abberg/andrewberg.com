import * as THREE from 'three/webgpu';
import { Fn, atan, attribute, cross, float, int, mat3, max, mix, mx_noise_float, normalLocal, positionLocal, positionWorld, select, sign, smoothstep, sqrt, uniform, uniformArray, varying, vec3, vec4 } from 'three/tsl';
import type { Built, Walk } from './assemble';
import type { Colour } from './limb';
import { BAND, LATE } from './track';
import type { Finish } from './works';

/** The same as in assemble.ts, which belongs to the worker. */
const JOINTS = 80;
/** `pit` is the dark inside a joint's mechanics, which doesn't melt as the dark inside the shells does. */
export type Paints = Record<Colour | Finish | 'pit', THREE.Material>;

/** How far each joint has moved from where it stands, with room for two mechs. Everything drawn on a mech rides on these: its meshes, its strokes and its marks. */
const moves = Array.from({ length: JOINTS * 2 }, () => new THREE.Matrix4());
const joints = uniformArray(moves, 'mat4') as any;
export const jointAt = (i: any) => joints.element(int(i));
/** The track that opens in each chest: its joint, its two ends and half its width now, and the way from where it stands to the space its shell was drawn in. */
const tracks = [0, 1].map(() => new THREE.Vector4(-1, 0, 1, 0)), track = uniformArray(tracks, 'vec4') as any;
const inChest = [0, 1].map(() => new THREE.Matrix4()), toChest = uniformArray(inChest, 'mat4') as any;
const acrossIt = [0, 1].map(() => new THREE.Vector4()), across = uniformArray(acrossIt, 'vec4') as any;
export const chestAt = (slot: number, joint: number, frame: number[]) => { tracks[slot].x = joint; inChest[slot].fromArray(frame); acrossIt[slot].set(...new THREE.Vector3().setFromMatrixColumn(inChest[slot], 0).toArray(), 0); inChest[slot].invert(); };
export const trackAt = (slot: number, from: number, to: number, half: number) => { tracks[slot].set(tracks[slot].x, from, to, half); };
/** A point of a mech, drawn aside if it's where the chest is open. Also says which half it's on: below 0, above 0, or 0 anywhere else. */
export const parted = (p: any, joint: any): any => {
  const slot = int(joint.div(JOINTS)), t = track.element(slot), q = toChest.element(slot).mul(vec4(p, 1)).xyz, ROUND = 0.36, REACH = 230;
  const angle = atan(q.z.sub(14), q.y.add(90)), past = max(max(t.y.sub(angle), angle.sub(t.z)), 0).div(ROUND).min(1), half = t.w.mul(sqrt(past.mul(past).oneMinus()));
  // The lower shell, the joint before, stays whole, but opens with the rest while the two are melted into one.
  const on = select(joint.floor().equal(t.x), float(1), select(joint.floor().equal(t.x.sub(1)), melting(joint), float(0))) as any, x = q.x.abs(), give = x.div(REACH).oneMinus().max(0), side = q.x.sign().mul(on);
  return { at: p.add(across.element(slot).xyz.mul(side.mul(half).mul(give).mul(give))), side: side.mul(select(half.mul(on).greaterThan(3), float(1), float(0))) };
};
/** How far the wave has come in each of the two places, and whether the mech there is the one it brings (1) or the one it takes away (-1). */
const waves = [new THREE.Vector4(2, 1), new THREE.Vector4(2, 1)], wave = uniformArray(waves, 'vec4') as any;
export const waveAt = (slot: number, at: number, sign: 1 | -1) => waves[slot].set(at, sign, 0, 0);
/** Above 0 where a point of a mech is there to be seen, from its `joint` number. */
const there = (joint: any, stray: any = 0): any => { const w = wave.element(int(joint.div(JOINTS))), f = joint.fract() as any, late = select(f.greaterThanEqual(0.5), float(1), float(0)) as any; return w.x.sub(f.sub(late.mul(0.5)).div(0.49)).add(stray).mul(w.y).sub(late.mul(LATE)); };
/** The same for a stroke, which shrinks as the wave reaches it. */
export const growing = (joint: any) => smoothstep(-0.03, 0, there(joint)) as any;
/** How far a point has flowed towards the shape halfway to the other mech: all the way as the wave gets to it, when one takes the other's place. */
export const melting = (joint: any) => smoothstep(0, BAND, there(joint)).oneMinus() as any;
/** A direction out of the one number melt.ts folded it into. */
const unfolded = (n: any): any => {
  const v = n.sub(1), a = v.div(4096).floor(), x = a.div(4095).mul(2).sub(1), y = v.sub(a.mul(4096)).div(4095).mul(2).sub(1), z = x.abs().add(y.abs()).oneMinus(), over = z.negate().max(0);
  return vec3(x.sub(sign(x).mul(over)), y.sub(sign(y).mul(over)), z).normalize();
};
/** Which way a point faces as it flows. */
export const facing = (normal: any, fold: any, share: any): any => select(fold.greaterThan(0.5), normal.mul(share.oneMinus()).add(unfolded(fold).mul(share)).add(vec3(1e-5, 0, 0)).normalize(), normal);

/** For a material's positionNode: carries each point, and the way it faces, along with its joint. `melts` if it's a shell's. */
export const riding = (melts = false) => Fn(() => {
  const m = jointAt(attribute('joint', 'float')).toVar(), [a, b, c] = [m[0].xyz, m[1].xyz, m[2].xyz];
  let at = positionLocal as any;
  if (melts) {
    const melt = attribute('melt', 'vec4') as any, share = melting(attribute('joint', 'float')).toVar();
    at = at.add(melt.xyz.mul(share));
    (normalLocal as any).assign(facing(normalLocal, melt.w, share));
  }
  // Parts stretch as one mech becomes another, so this isn't only a turn.
  (normalLocal as any).assign(mat3(cross(b, c) as any, cross(c, a) as any, cross(a, b) as any).mul(normalLocal).normalize());
  return m.mul(vec4(parted(at, attribute('joint', 'float')).at, 1)).xyz;
})();
/** For a material's maskNode: hides what the wave has taken or hasn't brought yet, along a wandering line. */
export const shown = () => {
  const joint = attribute('joint', 'float') as any, left = varying(there(joint)) as any;
  // The two overlap a little where one takes over, or there'd be a crack between them.
  return left.add(0.02).add((mx_noise_float((positionWorld as any).mul(vec3(2.6, 2.6, 2.6))) as any).mul(0.022)).greaterThan(0);
};

const blend = (slot: number, count: number, parts: [from: Float32Array, at: number, share: number][]) => {
  for (let j = 0; j < count; j++) {
    const e = moves[slot * JOINTS + j].elements;
    for (let i = 0; i < 16; i++) { let v = 0; for (const [from, at, share] of parts) v += from[(at * count + j) * 16 + i] * share; e[i] = v; }
  }
};
const beat = (phase: number, keys: number) => { const t = (phase - Math.floor(phase)) * keys, a = Math.floor(t) % keys; return [a, (a + 1) % keys, t - Math.floor(t)]; };
/** Puts every joint of the mech in a place where it is at some point of the stride, 0 to 1. */
export function pace(slot: number, { keys, joints, moves: from }: Walk, phase: number) {
  const [a, b, k] = beat(phase, keys);
  blend(slot, joints, [[from, a, 1 - k], [from, b, k]]);
}
/** The same for a mech that's `t` of the way through a change. */
export function paceBetween(slot: number, { keys, joints }: Walk, moves: Float32Array, steps: number, phase: number, t: number) {
  const [a, b, k] = beat(phase, keys), s = Math.min(steps - 2, Math.floor(t * (steps - 1))), u = t * (steps - 1) - s;
  blend(slot, joints, [[moves, s * keys + a, (1 - k) * (1 - u)], [moves, s * keys + b, k * (1 - u)], [moves, (s + 1) * keys + a, (1 - k) * u], [moves, (s + 1) * keys + b, k * u]]);
}

/** Lets go of the page's own copy of the shapes, once the graphics have theirs. It's over 50 MB a mech. */
export const lighten = (meshes: THREE.Mesh[]) => {
  for (const { geometry: g } of meshes) for (const a of [g.index, ...Object.values(g.attributes)]) if (a) (a as THREE.BufferAttribute).array = a.array.slice(0, 0);
};

/** For a shell's colorNode: they all come to the body's colour as they melt, so seams and caps dissolve. */
export const blending = (own: THREE.Color, body: THREE.Color) => mix(uniform(own) as any, uniform(body) as any, varying(melting(attribute('joint', 'float'))) as any) as any;
/** The meshes of a mech that came from the worker, one for each paint, in its own drawing units. */
export const meshesOf = ({ meshes, morph }: Built, paints: Paints) => meshes.map(({ paint, shell, position, normal, uv, index, joint }) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('joint', new THREE.BufferAttribute(joint, 1));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (index) g.setIndex(new THREE.BufferAttribute(index, 1));
  if (shell) g.setAttribute('melt', new THREE.BufferAttribute(morph?.melt?.[1].meshes[meshes.filter((m) => m.shell).findIndex((m) => m.paint === paint)] ?? new Float32Array((position.length / 3) * 4), 4));
  const m = new THREE.Mesh(g, paints[paint === 'dark' && !shell ? 'pit' : paint]);
  m.name = paint;
  m.frustumCulled = false; // its arms and legs swing out of the box it stands in
  m.receiveShadow = true;
  m.castShadow = paint !== 'mark';
  return m;
});
