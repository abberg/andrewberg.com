// The head: one tall curved shield with no face, a jaw that cups its foot, and a dark skull and its mechanics showing behind it from the side.
// Its own space: the middle of the skull at 0,0,0, y down, z forward.
import { clamp, flat, mesh, outline, profile, through, type Field, type P2 } from './sdf';
import { at, pillow, type Part } from './limb';
import { Kit } from './works';

// Both plates are drawn from the side, z across and y down, and swept round to the sides from there.
/** How square the plates are across the front: 2 would be a plain round. */
const P = 2.5;
const BOX = [-190, -230, 190, 230];
/** A rounded solid with this side view: `half` is its half width at each height, and it curves away to the sides over the first `round` back from its edge. */
const swept = (side: P2[], half: P2[], round: number): Field => {
  const d = flat(side, BOX, 2), wide = profile(half), [from, to] = [half[0][0], half[half.length - 1][0]];
  return (x, y, z) => {
    const w = wide(clamp(y, from, to)), X = x / w, D = Math.max(0, 1 + d(z, y) / round), g = (Math.abs(X) ** P + D ** P) ** (1 / P);
    at.width = w;
    return (g - 1) / Math.max(1e-3, Math.hypot(Math.abs(X / Math.max(g, 1e-3)) ** (P - 1) / w, (D / Math.max(g, 1e-3)) ** (P - 1) / round));
  };
};

// The visor: one long curve from a crest swept up and back, down over the brow to its foremost point, low down, then sharply back underneath.
const visor = swept([...through([[-250, -158], [-112, -136], [-20, -124], [60, -92], [100, -32], [115, 16], [119, 52]]), [118, 61], [113, 68], [104, 75], [72, 97], [48, 110], [-60, 170], [-250, 170]], [[-160, 76], [-90, 88], [-20, 92], [50, 88], [110, 78]], 92);
/** What's kept of it: its rear edge drops from the crest, stands upright past the temple, then runs forward and down to bare the jaw. */
const kept = flat(outline([[-112, -170, 10], [-76, -72, 40], [-78, -6, 26], [-34, 14, 30], [46, 112, 10], [60, 200], [188, 200], [188, -220], [-116, -220]]), BOX, 2);
// The chin: it starts back under the visor's overhang and carries on down and back, to a small blunt point.
const chin = swept(outline([[62, 40], [58, 96, 20], [45, 130, 20], [32, 157, 14], [4, 150, 20], [-120, 110], [-120, 0]]), [[0, 82], [60, 78], [110, 70], [160, 58]], 48);
const jaw = flat(outline([[-66, 22, 20], [-44, 20, 16], [34, 116, 10], [90, 124], [60, 200], [-10, 200], [-12, 146, 20], [-76, 58, 24]]), BOX, 2);

export const shield: Part[] = [
  { name: 'shield', colour: 'body', build: () => mesh((x, y, z) => { const d = visor(x, y, z); return pillow(d, kept(z, y), 0, 0, 18); }, [-100, -175, -135], [100, 125, 135], 2.8) },
  { name: 'jaw', colour: 'body', build: () => mesh((x, y, z) => { const d = chin(x, y, z); return pillow(d, jaw(z, y), 0, 0, 16); }, [-90, -15, -75], [90, 172, 80], 2.4) },
  { name: 'skull', colour: 'dark', build: () => mesh((x, y, z) => Math.min(Math.max(skull(x, y, z), visor(x, y, z) + 14), Math.max(chin(x, y, z) + 9, jaw(z, y) - 24, visor(x, y, z) + 12)), [-80, -135, -120], [80, 165, 90], 2.7) },
];
const skull: Field = (x, y, z) => {
  const u = (y + 22) / (y < -22 ? 98 : 112), taper = 1 - 0.2 * Math.max(0, u), X = x / (68 * taper), Z = (z + 10) / (92 * taper), g = Math.hypot(X, u, Z) || 1e-4;
  return ((g - 1) * g) / Math.max(1e-3, Math.hypot(X / 68, u / 100, Z / 92));
};

/** What shows in the gap: jaw pistons, and a row of vents down the back of the skull. */
export function headWorks() {
  const k = new Kit();
  for (const s of [1, -1]) {
    k.piston([s * 50, 44, -40], [s * 32, 118, 24], 15, 0.5);
    k.plate('metal', 'side', [[-56, 22], [-20, 30], [16, 76], [34, 112], [18, 118], [-16, 82], [-60, 54]], s > 0 ? 38 : -48, s > 0 ? 48 : -38, 2);
    k.hose('brass', [[s * 30, 74, -60], [s * 40, 100, -30], [s * 34, 112, 0], [s * 22, 104, 26]], 5);
  }
  for (let i = 0; i < 5; i++) { const y = -62 + i * 22, z = -10 - 93 * Math.sqrt(Math.max(0, 1 - ((y + 18) / 104) ** 2)); k.plate('frame', 'front', [[-30, y], [30, y], [26, y + 11], [-26, y + 11]], z - 7, z + 26, 3); }
  k.plate('frame', 'side', [[-40, 56], [24, 56], [38, 108], [26, 122], [-16, 108], [-50, 86]], -26, 26, 4);
  return k;
}
