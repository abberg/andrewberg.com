// Dual-Tex (Dual Texture Gradient), Timothy O'Neill's 1970s US Army pattern and the
// ancestor of digital camo: soft blotches of brown and black on forest green, but built
// out of square pixels, with single small squares (some sand, some black) scattered along
// the blotch edges so the shapes break up at a distance and still read close up.
//
// The squares are laid on whichever axis plane the surface faces most (from the bind-pose
// normal), so they stay square on the flat armour. The blotches are noise sampled at
// macro-pixel centres (2x2 small pixels), so their edges step; the micro texture is per
// small pixel.
import { Fn, abs, color, float, floor, max, min, mx_noise_float, normalGeometry, positionGeometry, select, uniform, vec3 } from 'three/tsl';
import { cellRandom, type N } from './cells';

export const DUALTEX = {
  green: 0x45502f,
  brown: 0x6f5a3b,
  black: 0x1f201d,
  sand: 0xb3a27c,
};

export function dualtexColor() {
  const pixel = uniform(0.09); // metres: the small square
  const blotch = uniform(1.1); // metres: blotch size
  const scatter = uniform(0.5); // how much micro texture
  const seed = uniform(0);
  const colours = Object.fromEntries(Object.entries(DUALTEX).map(([k, c]) => [k, uniform(color(c))])) as Record<keyof typeof DUALTEX, N>;
  const rand = cellRandom(seed);

  const node = Fn(() => {
    const cm: N = positionGeometry.div(100); // geometry is in centimetres
    const n: N = abs(normalGeometry);
    // In-plane coordinates on the dominant axis plane, plus that axis' depth.
    const xMost = n.x.greaterThan(max(n.y, n.z));
    const yMost = n.y.greaterThan(n.z);
    const uv: N = select(xMost, cm.yz, select(yMost, cm.zx, cm.xy));
    const depth: N = select(xMost, cm.x, select(yMost, cm.y, cm.z));
    const axis: N = select(xMost, float(0), select(yMost, float(1), float(2)));

    // Rebuild a 3D point from a snapped in-plane position, so neighbouring faces share
    // the noise field and the blotches carry round corners.
    const point = (snapped: N) => select(xMost, vec3(depth, snapped.x, snapped.y),
      select(yMost, vec3(snapped.y, depth, snapped.x), vec3(snapped.x, snapped.y, depth)));

    const macro = pixel.mul(2);
    const centre: N = floor(uv.div(macro)).add(0.5).mul(macro);
    const field = (p: N, off: number) => mx_noise_float(p.div(blotch).add(vec3(off, off * 1.7, off * 0.6)).add(seed));
    const browns = field(point(centre), 0);
    const blacks = field(point(centre), 11.3);
    const isBrown = browns.greaterThan(0.08);
    const isBlack = blacks.greaterThan(0.32);
    const base: N = select(isBlack, colours.black, select(isBrown, colours.brown, colours.green));

    // Micro texture: single small pixels near a blotch edge flip to the other side's colour
    // or to sand or black; a few more are sprinkled everywhere.
    const small: N = floor(uv.div(pixel));
    const id: N = vec3(small, axis.add(floor(depth.mul(0.5))));
    const r = rand(id, 1);
    const edge = max(float(0), float(1).sub(min(abs(browns.sub(0.08)), abs(blacks.sub(0.32))).div(0.12)));
    const chance = edge.mul(0.55).add(0.04).mul(scatter.mul(2));
    const flip = r.lessThan(chance);
    const kind = rand(id, 2);
    const other: N = select(isBlack, select(isBrown, colours.brown, colours.green), select(isBrown, colours.green, colours.brown));
    const micro: N = select(kind.lessThan(0.45), other, select(kind.lessThan(0.75), colours.sand, colours.black));
    return vec3(select(flip, micro, base));
  })();

  return { node, pixel, blotch, scatter, seed };
}
