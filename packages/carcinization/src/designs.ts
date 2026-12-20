// What makes one mech differ from the next. Everything here is chosen, not random: a design is a set of proportions,
// what sits on each shoulder, what each arm ends in, and which of the authored seams each part wears.
import type { P3 } from './limb';

type Ending = 'hand' | 'fist' | 'claw' | 'club';
export type Arm = {
  /** Thickness, and how much thicker again the forearm is. */
  k: number; big: number;
  /** The upper arm and the forearm, as steps from joint to joint with x outwards. */
  upper: P3; fore: P3;
  end: Ending; size: number; grip?: number; /** It walks on this fist. */ leans?: boolean;
  forearm?: 'gauntlet' | 'bell'; seam?: number;
};
export type Shoulder = { kind: 'fin' | 'stump' | 'bare'; size?: P3; /** How far a stump opens out into a dome that hangs over the arm, 0 to 1. */ dome?: number; lean?: number; splay?: number; /** Where its joint sits on the chest, when that's not where its kind usually does. */ home?: P3 };
type Head = Design['head'];
export type Design = {
  legs: { kind?: 'clasp' | 'column' | 'hoof'; thigh?: number; size: number; thick: number; foot: number; bend: number; stance: [left: number, right: number]; stride: [left: number, right: number]; toes: [left: number, right: number]; seam: number };
  pelvis: P3; waist: number;
  /** It has the bolder machinery in its joints. */ machined?: boolean; /** The least and the most each ram's pins are apart as it walks: see spans() in body.ts. */ rams?: Record<string, [least: number, most: number]>;
  chest: { shape: 'yoke' | 'barrel' | 'keel'; size: P3; stoop: number; spread: number; drop: number; /** Sideways lean: above 0 the right shoulder drops, and the hips follow a little. */ tilt?: number };
  /** Hung forward below the shoulders, or with `upright` standing on a neck of that height. `sunk` is the radius of a socket in the chest. */
  head: { size: P3; move: P3; pitch: number; upright?: number; sunk?: number; /** Partway between two ways of carrying it. */ between?: { a: Head; b: Head; t: number } };
  left: { arm: Arm; shoulder: Shoulder }; right: { arm: Arm; shoulder: Shoulder };
  /** Cylinders carried on the back: how many (one or two), their size, how far they lean back from upright and out to the sides, in radians. */
  tanks?: { count: number; size: number; rake: number; splay: number; /** A fan of them from under the back of a wide shell instead. */ fan?: boolean; /** The side its heavier arm is on, 1 for left: settled once, so it stays put while the arms change size. */ heavy?: 1 | -1 };
  /** Antenna winglets behind the shoulders: the length of the left and the right one, and how far they lean back and out, in radians. */
  antennas?: { long: [number, number]; rake: number; splay: number; /** The lengths they were made at, when a change has them at others: they're stretched to fit. */ made?: [number, number] };
  /** Skirt plates hung from the waist over the hips, like kusazuri: how long they are, and how far they flare out, in radians. */
  skirt?: { long: number; flare: number };
  /** A second plate standing off the outside of each plain shoulder pad, and how far down it hangs. */
  overlays?: { long: number; /** Which shoulders carry one, left then right: settled once, so a change can't add or drop one halfway. */ on?: [boolean, boolean] };
  /** A shield on the outside of the lighter forearm: how tall and how wide it is. */
  shield?: { tall: number; wide: number; /** The arm that carries it: settled once, so it can't swap arms halfway through a change. */ side?: 'left' | 'right' };
  /** Stencilled on it. */
  number?: string;
  /** The one red patch. */
  accent: 'left shin' | 'right shin' | 'left forearm' | 'right forearm';
};

const thin: Arm = { k: 0.56, big: 1, upper: [94, -428, -400], fore: [-40, -557, -90], end: 'hand', size: 0.56, seam: 1 };
const heavy: Arm = { k: 1.25, big: 1.5, upper: [174, -575, 225], fore: [40, -675, 225], end: 'claw', size: 1 };

/** The mech the language was designed on. */
export const hero: Design = {
  legs: { size: 1, thick: 1, foot: 1, bend: 0.925, stance: [150, 300], stride: [300, -80], toes: [8, -14], seam: 0 },
  pelvis: [1, 1, 1], waist: 1,
  chest: { shape: 'yoke', size: [1, 1, 1], stoop: 0, spread: 1, drop: 0 },
  head: { size: [1, 1, 1], move: [0, 30, 40], pitch: 0.12 },
  left: { arm: thin, shoulder: { kind: 'fin' } }, right: { arm: heavy, shoulder: { kind: 'stump' } },
  accent: 'left shin',
};

export const designs: Record<string, Design> = {
  hero,
  // A wall on short legs, with a club on one side and a big hand on the other.
  bastion: {
    number: '02',
    legs: { kind: 'column', thigh: 1.12, size: 0.84, thick: 1.5, foot: 1.5, bend: 0.94, stance: [290, 330], stride: [170, -60], toes: [16, -20], seam: 1 },
    pelvis: [1.45, 0.95, 1.3], waist: 0.5,
    chest: { shape: 'barrel', size: [1.35, 1.08, 1.4], stoop: -0.12, spread: 0.88, drop: 0 },
    head: { size: [1.3, 0.95, 1.1], move: [0, 0, 150], pitch: 0.1, upright: -110, sunk: 116 },
    left: { arm: { k: 1.3, big: 1.35, upper: [260, -400, -60], fore: [70, -500, 130], end: 'club', size: 0.95, seam: 2 }, shoulder: { kind: 'stump', size: [1.4, 1.15, 1.4] } },
    right: { arm: { k: 1.0, big: 1.25, upper: [240, -420, -40], fore: [40, -470, 130], end: 'hand', size: 1.15, seam: 0 }, shoulder: { kind: 'stump', size: [1, 0.85, 1.05] } },
    accent: 'left shin',
  },
  // Upright and drawn out, a tall fin on each shoulder and hands below the knees.
  warden: {
    number: '03',
    legs: { size: 1.15, thick: 0.85, foot: 0.95, bend: 0.965, stance: [135, 210], stride: [170, -40], toes: [4, -12], seam: 1 },
    pelvis: [0.92, 1.05, 0.9], waist: 1.8,
    chest: { shape: 'keel', size: [1.05, 1.02, 0.9], stoop: -0.32, spread: 0.86, drop: 0 },
    head: { size: [0.95, 1.05, 0.95], move: [0, 0, 10], pitch: 0.05, upright: 62 },
    left: { arm: { k: 0.62, big: 1.1, upper: [90, -680, -60], fore: [-10, -740, 120], end: 'hand', size: 0.85, seam: 1 }, shoulder: { kind: 'fin', size: [1, 1.12, 0.9], lean: 0.18, splay: -0.08 } },
    right: { arm: { k: 0.62, big: 1.1, upper: [110, -680, 40], fore: [10, -720, 200], end: 'hand', size: 0.85, seam: 1 }, shoulder: { kind: 'fin', size: [1, 0.86, 0.9], lean: 0.1, splay: -0.12 } },
    accent: 'left forearm',
  },
  // A fiddler crab: very wide, very low, one claw as big as the body.
  fiddler: {
    number: '04',
    legs: { kind: 'hoof', size: 0.76, thick: 1.15, foot: 1.1, bend: 0.8, stance: [330, 350], stride: [120, 40], toes: [26, -28], seam: 2 },
    pelvis: [1.5, 0.8, 1.2], waist: 0.3,
    chest: { shape: 'barrel', size: [1.75, 0.82, 1.35], stoop: 0.02, spread: 0.92, drop: 20 },
    head: { size: [1.75, 0.85, 1.05], move: [0, 0, 172], pitch: 0.02, upright: -178, sunk: 112 },
    left: { arm: { k: 1.45, big: 1.5, upper: [330, -60, 260], fore: [-120, -230, 560], end: 'claw', size: 1.7, grip: 0.1, seam: 0 }, shoulder: { kind: 'bare' } },
    right: { arm: { k: 0.6, big: 1, upper: [250, -230, 60], fore: [30, -270, 250], end: 'claw', size: 0.5, seam: 1 }, shoulder: { kind: 'bare' } },
    accent: 'left forearm',
  },
  // Down on its knuckles: a huge bent back, arms longer than its legs.
  knuckle: {
    number: '05',
    legs: { size: 0.78, thick: 1.15, foot: 1.1, bend: 0.82, stance: [210, 240], stride: [180, -60], toes: [12, -18], seam: 0 },
    pelvis: [1.1, 0.9, 1.1], waist: 0.8,
    chest: { shape: 'yoke', size: [1.4, 1.22, 1.35], stoop: 0.42, spread: 0.85, drop: 0 },
    head: { size: [1.2, 1.15, 1.05], move: [0, 0, 0], pitch: 0.3 },
    left: { arm: { k: 1.2, big: 1.1, upper: [180, -512, 130], fore: [-10, -544, 60], end: 'fist', size: 1.3, leans: true, forearm: 'bell', seam: 2 }, shoulder: { kind: 'stump', size: [1.2, 1.1, 1.2] } },
    right: { arm: { k: 1.2, big: 1.1, upper: [190, -492, -60], fore: [20, -545, 20], end: 'fist', size: 1.3, leans: true, forearm: 'bell', seam: 0 }, shoulder: { kind: 'stump', size: [0.9, 0.8, 0.95] } },
    accent: 'left shin',
  },
};
