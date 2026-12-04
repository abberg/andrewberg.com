// Swedish "barracuda"-style camo, after Andrew's reference photo of the fabric: big
// angular patches of dark green and khaki on a mid green, with clusters of round dots on
// top in dark green, light green and khaki, of mixed sizes. The dots know about the patches:
// they crowd along the seams between patches of different colours, often in the colour from
// across the seam, to break up the hard edges. Both are solid 3D patterns in bind-pose space,
// so they cut cleanly across every face: Voronoi cells give flat-sided patches, and small
// spheres on a jittered grid give the dots (circles or ovals where they meet the armour).
import { Fn, color, float, floor, fwidth, mix, mx_noise_float, positionGeometry, smoothstep, uniform, vec3 } from 'three/tsl';
import { cellRandom, nearestCell, nearestTwo, weighted, type N } from './cells';

export const BARRACUDA = {
  // Patch colours and how much of the armour each covers: mostly the mid green.
  patches: [0x587230, 0x2f4524, 0x7b7344, 0x6b8536],
  weights: [0.55, 0.25, 0.12, 0.08],
  // Dot colours and their shares.
  dots: [0x2b3e22, 0x86a046, 0x958b58],
  dotWeights: [0.4, 0.35, 0.25],
};

export function barracudaColor() {
  const patchSize = uniform(0.5); // metres
  const dotSpacing = uniform(0.11); // metres
  const dotSize = uniform(0.37); // radius as a share of the spacing
  const dotDensity = uniform(0.9);
  const seed = uniform(0);
  const patchColors = BARRACUDA.patches.map((c) => uniform(color(c)));
  const dotColors = BARRACUDA.dots.map((c) => uniform(color(c)));
  const cluster = uniform(0.5); // metres: size of the blotches the dots gather in
  const seam = uniform(0.3); // metres: how far from a seam the dots reach
  const stray = uniform(0.2); // share of dots kept away from any seam

  const rand = cellRandom(seed);

  const node = Fn(() => {
    // Geometry is in centimetres (the armature is scaled 0.01).
    const cm = positionGeometry.div(100);

    // Patches: Voronoi cells, each a weighted pick of the patch colours.
    const pick = rand(nearestCell(cm.div(patchSize), rand), 4);
    const ground = vec3(weighted(pick, patchColors, BARRACUDA.weights)).toVar();

    // Dots: at most one sphere per grid cell, of varied size, kept inside its cell. Two grids
    // are laid over each other, half a cell apart, so the dots crowd and overlap as they do
    // on the fabric.
    const layer = (under: N, shift: number, salt: number): N => {
      const q = cm.div(dotSpacing).add(shift);
      const dc: N = floor(q);
      const id: N = dc.add(salt * 53.1);
      const radius = dotSize.mul(rand(id, 9).mul(0.6).add(0.55));
      const centre: N = dc.add(0.5).add(vec3(rand(id, 5), rand(id, 6), rand(id, 7)).sub(0.5).mul(float(1).sub(radius.mul(2)).max(0)));
      const dist = centre.sub(q).length();
      const aa = fwidth(dist).max(1e-4);
      const metres: N = centre.sub(shift).mul(dotSpacing); // where the dot is
      // a soft noise field, sampled at the dot so dots stay whole, thins them out in places
      const gather = smoothstep(-0.4, 0.1, mx_noise_float(metres.div(cluster).add(seed)));
      // Where the dot sits among the patches: which two it lies between and how near their
      // seam. Only a seam between two different colours counts.
      const { first, second, edge } = nearestTwo(metres.div(patchSize), rand);
      const here = vec3(weighted(rand(first, 4), patchColors, BARRACUDA.weights));
      const across = vec3(weighted(rand(second, 4), patchColors, BARRACUDA.weights));
      const differs = here.sub(across).length().greaterThan(0.01).select(float(1), float(0));
      const nearSeam = float(1).sub(smoothstep(seam.mul(0.35), seam, edge.mul(patchSize))).mul(differs);
      // crowded at the seams (thinning in places), a few strays in loose clusters elsewhere
      const chance = dotDensity.mul(nearSeam.mul(gather.mul(0.4).add(0.6)).max(stray.mul(gather)));
      const inDot = float(1).sub(smoothstep(radius.sub(aa), radius.add(aa), dist))
        .mul(rand(id, 8).lessThan(chance).select(float(1), float(0)));
      // Seam dots mostly carry the colour from the other side over the edge.
      const own = vec3(weighted(rand(id, 10), dotColors, BARRACUDA.dotWeights));
      const dot = rand(id, 11).lessThan(nearSeam.mul(0.65)).select(across, own);
      return mix(under, dot, inDot);
    };
    return layer(layer(ground, 0, 0), 0.5, 1);
  })();

  return { node, patchSize, dotSpacing, dotSize, dotDensity, cluster, seam, stray, seed };
}

export type Barracuda = ReturnType<typeof barracudaColor>;
