// The lower legs a design can stand on. Each has its knee at 0,0, its ankle at 590 and its sole 166 below that, so any
// of them fits any thigh. The clasp, the first one designed, is in shells.ts; these two are grown from its language.
import { both, flat, mesh, outline, type Field } from './sdf';
import { limb, type Part } from './limb';
import { BALL, parts } from './shells';
import { footWorks, kneeJoint, Kit, legWorks, type Piece } from './works';

type Leg = { shin: Part[]; foot: Part[]; shinWorks: () => Piece[]; footWorks: () => Piece[]; /** Toes that bend, in the foot's own space, and where: [z, y]. */ toes?: { parts: Part[]; at: readonly [number, number]; works: () => Piece[] } };
const { PI } = Math;

// ---- Column: a heavy stump that widens all the way down to a skirt over a solid pad ------------------------------
const column: Leg = {
  shin: limb({
    name: 'column', cell: 4.5, gap: 5.5, most: 40,
    outer: [[-130, 88], [-50, 106], [40, 120], [140, 130], [250, 126], [370, 136], [490, 164], [580, 186], [660, 190]],
    inner: [[-130, -74], [-50, -90], [40, -98], [140, -106], [250, -102], [370, -110], [490, -134], [580, -152], [660, -155]],
    fore: [[-130, 88], [-50, 112], [40, 130], [140, 138], [250, 128], [370, 132], [490, 160], [580, 184], [660, 190]],
    rear: [[-130, -40], [0, -84], [100, -118], [250, -122], [380, -128], [500, -146], [660, -160]],
    top: [[-PI, 74], [-1.9, 64], [-1.3, 26], [-0.85, -70], [-0.4, -92], [0.45, -96], [0.9, -78], [1.4, 16], [1.9, 60]],
    bottom: [[-PI, 604], [-1.6, 636], [-0.3, 606], [0.5, 598], [1.6, 640]],
    // The knee's broad tongue hangs off centre, to the outside.
    seam: [[-2.7, 296], [-1.35, 176], [-0.4, 404], [1.0, 214], [1.95, 322]],
    open: { at: PI, half: [[0, 0.5], [120, 0.42], [300, 0.36], [480, 0.4], [660, 0.5]] },
    cap: { patch: [[0.95, 420], [0.5, 452], [0.42, 510], [0.72, 556], [1.2, 560], [1.5, 512], [1.4, 446]], radius: 160 },
  }),
  foot: (() => {
    // One solid pad, split across by a curve into a toe cap and a heel.
    const plan = flat(outline([[-118, -112], [-40, -150], [60, -150], [146, -112], [176, 10], [172, 140], [110, 214], [-10, 222], [-104, 186], [-146, 100], [-146, 0]]), [-200, -190, 220, 270], 3);
    const side = flat(outline([[-160, 60], [-60, 24], [60, 22], [130, 46], [214, 106], [240, 200], [240, 260], [-190, 260], [-176, 130]]), [-220, -20, 280, 210], 3);
    const split = flat(outline([[-300, 96], [-130, 92], [-60, 60], [20, 52], [90, 92], [150, 104], [300, 100], [300, 500], [-300, 500]], 10), [-200, -190, 220, 270], 3);
    const pad = (x: number, y: number, z: number) => both(both(plan(x, z) + (166 - y) * 0.42, side(z, y), 30), y - 166, 8);
    const toe: Field = (x, y, z) => both(pad(x, y, z), split(x, z) + 4, 8), heel: Field = (x, y, z) => both(pad(x, y, z), 4 - split(x, z), 8);
    return [
      { name: 'toe cap', colour: 'body', build: () => mesh(toe, [-156, 10, 30], [186, 172, 232], 4) },
      { name: 'heel pad', colour: 'shade', build: () => mesh(heel, [-156, 10, -165], [186, 172, 120], 4) },
    ];
  })(),
  shinWorks: () => {
    const k = new Kit();
    kneeJoint(k);
    k.plate('frame', 'side', [[-40, 50], [40, 50], [46, 320], [40, 600], [-40, 600], [-46, 320]], -22, 22, 4, [[-12, 130, 24, 110], [-12, 290, 24, 110], [-12, 450, 24, 90]]);
    k.plate('metal', 'front', [[-62, 118], [74, 118], [74, 160], [56, 184], [-46, 184], [-62, 160]], -96, -20, 4);
    k.piston([36, 168, -78], [44, 596, -92], 46, 0.58).piston([-26, 168, -78], [-32, 596, -92], 46, 0.46);
    k.hose('brass', [[4, 70, -70], [6, 190, -108], [5, 330, -104], [8, 470, -112], [4, 600, -70]], 7);
    k.plate('metal', 'front', [[-84, 572], [100, 572], [92, 612], [-76, 612]], -112, -30, 5);
    k.drum('frame', [0, 590], -84, 92, 60, 5);
    return k.pieces;
  },
  footWorks: () => {
    const k = new Kit();
    k.turned('frame', [10, -20, 0], [10, 80, 0], [[0, 0], [0, 96], [10, 108], [30, 108], [34, 98], [44, 98], [48, 112], [78, 112], [84, 104], [100, 104], [100, 0]], 56);
    k.plate('dark', 'side', [[30, 84], [104, 100], [118, 156], [30, 156]], -74, 96, 6);
    return k.pieces;
  },
};

// ---- Hoof: the calf carried high, a slim cannon with its tendons showing, and a flare over a solid hoof ----------
const hoof: Leg = {
  shin: limb({
    name: 'cannon', cell: 3.4, gap: 4.5, most: 30,
    outer: [[-140, 60], [-50, 70], [50, 104], [140, 124], [240, 106], [340, 70], [430, 48], [500, 50], [560, 74], [640, 98]],
    inner: [[-140, -50], [-50, -60], [50, -80], [140, -94], [240, -80], [340, -52], [430, -38], [500, -40], [560, -60], [640, -80]],
    fore: [[-140, 100], [-50, 100], [50, 110], [140, 112], [240, 96], [340, 72], [430, 54], [500, 56], [560, 82], [640, 110]],
    rear: [[-140, 10], [0, -72], [80, -130], [150, -146], [250, -118], [350, -76], [440, -52], [520, -52], [640, -70]],
    top: [[-PI, 56], [-1.9, 60], [-1.25, 26], [-0.85, -50], [-0.4, -70], [0.45, -72], [0.9, -54], [1.4, 14], [1.9, 56]],
    bottom: [[-PI, 520], [-1.7, 560], [-0.5, 612], [0.4, 620], [1.7, 574]],
    // One broad tongue runs down the front from the knee, and ends before the cannon gets too slim for a round end.
    seam: [[-2.5, 222], [-1.15, 130], [-0.75, 372], [1.0, 170]],
    open: { at: PI, half: [[0, 0.5], [110, 0.24], [230, 0.3], [340, 0.7], [440, 0.95], [640, 0.8]] },
    cap: { patch: [[1.45, 236], [1.2, 270], [1.22, 330], [1.55, 360], [1.95, 330], [1.95, 270]], radius: 84 },
  }),
  foot: limb({
    name: 'hoof', cell: 3, gap: 4, most: 26, solid: true, colours: ['body', 'shade'],
    outer: [[0, 50], [50, 66], [100, 88], [180, 112]], inner: [[0, -44], [50, -58], [100, -78], [180, -98]],
    fore: [[0, 56], [50, 92], [100, 132], [180, 178]], rear: [[0, -40], [50, -56], [100, -68], [180, -82]],
    top: [[-PI, 70], [-1.6, 50], [0, 34], [1.6, 50]], bottom: [[-PI, 166], [0, 166]],
    seam: [[-2.4, 118], [-0.9, 86], [0.25, 128], [1.5, 90]],
  }),
  shinWorks: legWorks,
  footWorks: () => {
    const k = new Kit();
    k.plate('frame', 'side', [[-34, -10], [30, -10], [44, 60], [40, 110], [-40, 110], [-46, 60]], -24, 24, 4);
    for (const s of [1, -1]) k.piston([s * 34, 2, 34], [s * 34, 84, 58], 15, 0.5);
    k.piston([0, 2, -40], [0, 96, -48], 18, 0.5);
    return k.pieces;
  },
};

export const legs = {
  clasp: { shin: parts.filter((p) => p.on === 'leg'), foot: parts.filter((p) => p.on === 'foot'), shinWorks: legWorks, footWorks,
    toes: { parts: parts.filter((p) => p.on === 'toes'), at: BALL, works: () => new Kit().drum('frame', [...BALL], -82, 92, 24, 3).drum('metal', [...BALL], -94, 104, 12, 2).pieces } } as Leg,
  column, hoof,
};
