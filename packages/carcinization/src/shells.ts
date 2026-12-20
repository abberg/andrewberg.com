// The lower leg's soft shells. Units are the drawing's: the knee at 0,0, y down to the ankle at 590,
// x out to the side (outer is +x) and z forward.
import { both, clamp, ease, flat, mesh, outline, profile, through, type Field } from './sdf';
import { at, pillow, skinOf, type Part } from './limb';

// The outside of the whole leg, as the drawing's outlines from the front and the side.
const outer = ([[-130, 21], [-100, 33], [-50, 50], [0, 72], [50, 94], [100, 110], [160, 114], [250, 115], [300, 111], [350, 99], [375, 84], [400, 58], [425, 36], [450, 26], [480, 23], [505, 27], [530, 39], [555, 51], [600, 49]]);
const inner = ([[-130, -19], [-100, -31], [-50, -46], [0, -64], [50, -80], [100, -89], [160, -90], [250, -91], [290, -82], [325, -56], [350, -36], [375, -22], [400, -17], [425, -22], [450, -35], [480, -50], [515, -57], [550, -55], [600, -46]]);
const fore = ([[-130, 86], [-75, 91], [0, 97], [75, 103], [125, 103], [200, 98], [275, 92], [330, 92], [355, 89], [385, 77], [415, 58], [445, 44], [480, 38], [510, 40], [545, 54], [600, 55]]);
const rear = ([[-130, 10], [0, -70], [40, -112], [80, -125], [130, -131], [190, -129], [240, -116], [300, -84], [370, -60], [450, -46], [600, -40]]);
/** Where the section is widest, between its front and its back. */
const middle = ([[-130, 38], [0, 34], [60, 10], [120, -14], [300, -8], [400, 0], [600, 4]]);

const skin = skinOf({ outer, inner, fore, rear, middle });

// The seam, unrolled: [angle, y]. The knee's tongue comes down the front, the shin's two lobes rise either side
// of it, and the knee's two calf lobes hang behind them, the outer one longer.
const ROUND = 95;
const seam = through([[-3.6, 236], [-2.6, 236], [-2.15, 228], [-1.85, 205], [-1.6, 180], [-1.2, 168], [-0.8, 172], [-0.5, 190], [-0.42, 222], [-0.46, 258], [-0.34, 292], [-0.02, 308],
  [0.34, 294], [0.54, 256], [0.52, 210], [0.56, 168], [0.78, 137], [1.15, 125], [1.5, 130], [1.72, 160], [1.84, 205], [2.02, 244], [2.4, 260], [2.8, 256], [3.6, 250]])
  .map(([a, y]) => [a * ROUND, y]);
const above = flat([...seam, [600, 250], [600, -700], [-600, -700], [-600, 236]], [-320, -160, 320, 620]);
// Cut from the side: room for the knee joint, and the shin's rear edge.
const joint = flat(outline([[-260, 100], [-150, 110], [-108, 18], [-58, 40], [-30, 104], [34, 76], [36, -20], [14, -72], [10, -260], [-260, -260]]), [-180, -170, 140, 320]);
const shinSide = flat(outline([[2, 700, 5], [2, 598, 5], [-4, 546], [-42, 480], [-30, 384], [18, 324], [-40, 290], [-54, 186], [-40, 100], [-40, -100], [300, -100], [300, 700]]), [-180, 80, 180, 620]);
// Cut from behind: the open back between the calf's lobes.
const open = flat(outline([[70, 8], [24, 24], [18, 70], [56, 122], [40, 190], [30, 250], [30, 420], [-30, 420], [-32, 200], [-50, 140], [-16, 90], [-16, 26], [-56, 8], [-40, -90], [40, -90]]), [-140, -100, 140, 340]);
// The accent cap, wrapped round the outer front of the waist: [angle, y].
const WAIST = 42;
const cap = flat(outline([[0.95, 360], [0.2, 398], [0.02, 462], [0.4, 528], [1.1, 540], [1.62, 486], [1.6, 400]].map(([a, y]) => [a * WAIST, y])), [-140, 330, 140, 580]);

const GAP = 4;
/** How far the knee plate tips, in degrees: + leans its top forward. */
export const pose = { knee: 25 };
const eased = (t: number) => { const c = clamp(t); return c * c * (3 - 2 * c); };
const knee: Field = (x, y0, z0) => {
  // The plate bends out of the shell on a soft hinge above the seam; the calf lobes and the tongue stay put.
  const bend = (Math.PI / 180) * pose.knee * eased((150 - y0) / 190) * eased((z0 + 5) / 35), c = Math.cos(bend), t = Math.sin(bend), dy = y0 - 80, dz = z0 - 62;
  const y = 80 + dy * c - dz * t, z = 62 + dz * c + dy * t;
  const d = skin(x, y, z), a = above(at.angle * ROUND, y);
  const back = -Math.max(open(x, y), z + 34);
  return pillow(d, both(ease(ease(a + GAP, -joint(z, y), 40), back, 30), -126 - y, 10), 0, 120 * clamp((60 - y) / 60)); // solid above the joint
};
const shinRegion = (y: number, z: number) => both(ease(GAP - above(at.angle * ROUND, y), shinSide(z, y), 30), y - 596, 8);
/** Below the calf the shin is too slim to be hollow, so it's solid with a channel up its back for the bone. */
const solid = (y: number) => 90 * clamp((y - 330) / 70) ** 2;
const channel = (d: number, x: number, y: number, z: number) => both(d, -Math.max(Math.abs(x - 2) - 11.5, z - 5, 345 - y), 3);
const shin: Field = (x, y, z) => {
  const d = skin(x, y, z);
  return channel(both(pillow(d, shinRegion(y, z), 0, solid(y)), 1.8 - cap(at.angle * WAIST, y), 5), x, y, z);
};
const accent: Field = (x, y, z) => { const d = skin(x, y, z); return both(pillow(d, shinRegion(y, z), 1.2), cap(at.angle * WAIST, y) + 1.3, 4); };
/** Dark lining that closes the seam from behind. */
const lining: Field = (x, y, z) => {
  const d = skin(x, y, z), a = above(at.angle * ROUND, y);
  return Math.max(d + 21, -(d + 32), Math.abs(a) - 20, (Math.abs(at.angle) - 1.75) * ROUND);
};

// The foot, in its own space: the ankle joint at 0,0 and the ground at 166.
const toeSide = flat(outline([[10, 6], [66, 10], [110, 60], [150, 104], [290, 124], [308, 172], [300, 230], [126, 230], [126, 166], [134, 130], [74, 122], [40, 96], [44, 54]]), [-20, -20, 330, 190], 2);
const heelSide = flat(outline([[-96, -8], [-42, 14], [-34, 80], [-70, 130], [-88, 172], [-90, 230], [-150, 230], [-142, 172], [-112, 70]]), [-170, -30, 0, 190], 2);
const toeOut = profile([[0, 26], [26, 40], [60, 62], [90, 80], [130, 96], [170, 102]]), toeIn = profile([[0, 5], [60, 4], [110, 6], [170, 12]]);
/** Where the toes bend, [z, y], and the round end they turn on. The instep is hollowed to fit over it. */
export const BALL = [150, 146] as const;
const ROLL = 41;
const toe = (side: 1 | -1, front: boolean): Field => (X, y, z) => {
  const x = X * side, scale = side > 0 ? 1 : 0.9, tip = 1 - 0.3 * clamp((z - 170) / 130) ** 2, b = toeOut(y) * scale * tip, a = toeIn(y);
  const h = (b - a) / 2, d = both(both(toeSide(z, y), Math.abs(x - (a + b) / 2) - h, clamp(h * 0.5, 4, 15)), y - 166, 5);
  const roll = Math.hypot(z - BALL[0], y - BALL[1]) - ROLL;
  return front ? both(d, Math.min(BALL[0] - z, roll), 5) : both(d, Math.max(z - BALL[0], 4 - roll), 5);
};
const heelHalf = profile([[-10, 18], [30, 27], [80, 35], [130, 31], [170, 26]]);
const heel: Field = (x, y, z) => { const h = heelHalf(y); return both(both(heelSide(z, y), Math.abs(x + 2) - h, h * 0.5), y - 166, 5); };

/** Which joint each part moves with: the leg's or the foot's. */
export const parts: (Part & { on: 'leg' | 'foot' | 'toes' })[] = [
  { name: 'knee', on: 'leg', colour: 'body', build: () => mesh(knee, [-105, -170, -140], [130, 325, pose.knee > 0 ? 112 + pose.knee * 4 : 112], 3.4) },
  { name: 'shin', on: 'leg', colour: 'body', build: () => mesh(shin, [-105, 110, -70], [130, 605, 112], 3) },
  { name: 'cap', on: 'leg', colour: 'accent', build: () => mesh(accent, [-30, 340, -50], [120, 560, 105], 2.4) },
  { name: 'lining', on: 'leg', colour: 'dark', build: () => mesh(lining, [-95, 90, -110], [115, 330, 90], 4) },
  { name: 'outer instep', on: 'foot', colour: 'body', build: () => mesh(toe(1, false), [-5, -10, 0], [112, 172, 160], 3) },
  { name: 'inner instep', on: 'foot', colour: 'body', build: () => mesh(toe(-1, false), [-112, -10, 0], [5, 172, 160], 3) },
  { name: 'outer toe', on: 'toes', colour: 'body', build: () => mesh(toe(1, true), [-5, 95, 100], [112, 172, 312], 3) },
  { name: 'inner toe', on: 'toes', colour: 'body', build: () => mesh(toe(-1, true), [-112, 95, 100], [5, 172, 312], 3) },
  { name: 'heel', on: 'foot', colour: 'shade', build: () => mesh(heel, [-45, -15, -155], [42, 172, -20], 3) },
];
