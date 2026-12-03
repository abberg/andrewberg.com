// Gray-Scott reaction diffusion on the GPU: two chemicals (A in .x, B in .y) on a
// wrapping SIZE x SIZE grid, ping-ponged between two storage textures by a compute pass.
// The result tiles, so it can be projected onto the mechs at any scale.
import * as THREE from 'three/webgpu';
import { Fn, float, hash, instanceIndex, ivec2, textureLoad, textureStore, uniform, uvec2, vec2, vec4 } from 'three/tsl';

export const SIZE = 512;

// Feed and kill rates for a few well-known Gray-Scott regimes.
export const PRESETS: Record<string, [number, number]> = {
  coral: [0.0545, 0.062],
  maze: [0.029, 0.057],
  spots: [0.024, 0.0595],
  worms: [0.078, 0.061],
  holes: [0.039, 0.058],
};

function makeTexture() {
  const t = new THREE.StorageTexture(SIZE, SIZE);
  t.type = THREE.HalfFloatType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}

export class ReactionDiffusion {
  readonly textures = [makeTexture(), makeTexture()];
  readonly feed = uniform(PRESETS.coral[0]);
  readonly kill = uniform(PRESETS.coral[1]);
  readonly seed = uniform(0);
  /** Index of the texture holding the latest state. */
  current = 0;
  private readonly steps: THREE.ComputeNode[];
  private readonly seeders: THREE.ComputeNode[];

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    const coords = () => {
      const x = instanceIndex.mod(SIZE).toInt();
      const y = instanceIndex.div(SIZE).toInt();
      return { x, y };
    };

    // One explicit Euler step (dt 1, diffusion A 1, B 0.5, 3x3 Laplacian), src -> dst.
    const step = (src: THREE.StorageTexture, dst: THREE.StorageTexture) => Fn(() => {
      const { x, y } = coords();
      const at = (dx: number, dy: number) =>
        textureLoad(src, ivec2(x.add(dx + SIZE).mod(SIZE), y.add(dy + SIZE).mod(SIZE))).xy;
      const c = at(0, 0);
      const lap = at(-1, 0).add(at(1, 0)).add(at(0, -1)).add(at(0, 1)).mul(0.2)
        .add(at(-1, -1).add(at(1, -1)).add(at(-1, 1)).add(at(1, 1)).mul(0.05))
        .sub(c);
      const a = c.x, b = c.y;
      const abb = a.mul(b).mul(b);
      const na = a.add(lap.x.sub(abb).add(this.feed.mul(float(1).sub(a)))).clamp(0, 1);
      const nb = b.add(lap.y.mul(0.5).add(abb).sub(this.kill.add(this.feed).mul(b))).clamp(0, 1);
      textureStore(dst, uvec2(x.toUint(), y.toUint()), vec4(na, nb, 0, 1)).toWriteOnly();
    })().compute(SIZE * SIZE);

    // Start as all A, with B dropped into a scatter of small square cells.
    const seeder = (dst: THREE.StorageTexture) => Fn(() => {
      const { x, y } = coords();
      const cell = x.div(6).add(y.div(6).mul(1000)).toUint().add(this.seed.toUint().mul(7919));
      const b = hash(cell).lessThan(0.06).select(float(1), float(0));
      textureStore(dst, uvec2(x.toUint(), y.toUint()), vec4(vec2(float(1).sub(b.mul(0.5)), b), 0, 1)).toWriteOnly();
    })().compute(SIZE * SIZE);

    this.steps = [step(this.textures[0], this.textures[1]), step(this.textures[1], this.textures[0])];
    this.seeders = [seeder(this.textures[0])];
  }

  reseed(seed = Math.floor(Math.random() * 1e6)) {
    this.seed.value = seed;
    this.renderer.compute(this.seeders[0]);
    this.current = 0;
  }

  /** Run n simulation steps; the latest state ends up in textures[current]. */
  run(n: number) {
    for (let i = 0; i < n; i++) {
      this.renderer.compute(this.steps[this.current]);
      this.current = 1 - this.current;
    }
  }
}
