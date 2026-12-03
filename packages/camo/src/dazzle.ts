// Dazzle camo, after the First World War ships: the armour is cut into big angular
// regions (3D Voronoi cells in bind-pose space), and each region is striped at its own
// angle and width in black and white, or painted flat black or white. Neighbouring
// regions clash, which is the point: it breaks up the outline and confuses the heading.
import { Fn, color, float, fwidth, mix, normalize, positionGeometry, sin, smoothstep, uniform, vec3 } from 'three/tsl';
import { cellRandom, nearestCell, type N } from './cells';

export const DAZZLE = { black: 0x1b1d22, white: 0xe9e8e2 };

export function dazzleColor() {
  const regionSize = uniform(1.1); // metres
  const stripeWidth = uniform(0.12); // metres, before each region's own scaling
  const flat = uniform(0.15); // share of regions painted one flat colour
  const seed = uniform(0);
  const black = uniform(color(DAZZLE.black));
  const white = uniform(color(DAZZLE.white));
  const rand = cellRandom(seed);

  const node = Fn(() => {
    const cm = positionGeometry.div(100); // geometry is in centimetres
    const region = nearestCell(cm.div(regionSize), rand);

    // The region's stripes: a random direction through 3D space, a width between half and
    // twice the base, and a random phase.
    const dir = normalize(vec3(rand(region, 5), rand(region, 6), rand(region, 7)).sub(0.5));
    const width = stripeWidth.mul(rand(region, 8).mul(1.5).add(0.5));
    const wave = sin(cm.dot(dir).div(width).mul(Math.PI).add(rand(region, 9).mul(6.283)));
    const aa = fwidth(wave).max(1e-4);
    const stripe = smoothstep(aa.negate(), aa, wave);

    // Flat regions are black or white at random.
    const solid = rand(region, 11).lessThan(flat).select(float(1), float(0));
    const fill = rand(region, 10).lessThan(0.5).select(black as N, white as N);
    return mix(mix(vec3(black as N), vec3(white as N), stripe), vec3(fill), solid);
  })();

  return { node, regionSize, stripeWidth, flat, seed };
}
