// Camo colour from the reaction-diffusion field. The field is projected triplanar in each
// mesh's bind-pose space (positionGeometry), so the pattern sticks to the armour whatever
// pose the mech is in. Two colours: the base, and the pattern where B crosses the threshold.
import * as THREE from 'three/webgpu';
import { Fn, color, fwidth, mix, normalGeometry, positionGeometry, smoothstep, texture, uniform, vec3 } from 'three/tsl';
import type { ReactionDiffusion } from './rd';

export const PALETTES: Record<string, [number, number]> = {
  woodland: [0x9c9468, 0x3f4a2c],
  desert: [0xcbb48a, 0x8a6a48],
  urban: [0xb5b8b8, 0x4a4e52],
  arctic: [0xe8eaea, 0x8f979d],
  ocean: [0x8ea2b0, 0x2f4558],
};

export function camoColor(rd: ReactionDiffusion) {
  // Geometry is in centimetres (the armature is scaled 0.01), so tile metres x 100.
  const tile = uniform(10);
  const threshold = uniform(0.2);
  const base = uniform(color(PALETTES.woodland[0]));
  const mid = uniform(color(PALETTES.woodland[1]));
  const field = texture(rd.textures[0]);

  const node = Fn(() => {
    const p = positionGeometry.div(tile.mul(100));
    const w = normalGeometry.abs().pow(4).toVar();
    w.divAssign(w.x.add(w.y).add(w.z));
    const sample = (offset: THREE.Vector3) => {
      const q = p.add(vec3(offset.x, offset.y, offset.z));
      return field.sample(q.yz).y.mul(w.x)
        .add(field.sample(q.zx).y.mul(w.y))
        .add(field.sample(q.xy).y.mul(w.z));
    };
    const mask = (v: ReturnType<typeof sample>) => {
      const aa = fwidth(v).max(1e-4);
      return smoothstep(threshold.sub(aa), threshold.add(aa), v);
    };
    return mix(base, mid, mask(sample(new THREE.Vector3(0, 0, 0))));
  })();

  function palette(name: string) {
    const [b, m] = PALETTES[name];
    base.value.set(b);
    mid.value.set(m);
  }

  return { node, tile, threshold, palette };
}
