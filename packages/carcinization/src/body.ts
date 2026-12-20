// The whole body: where its joints are, and what hangs on them. World units are the drawing's, with y up from the
// ground, z forward and +x the mech's left: the side of the tall fin and the thin arm. The heavy arm is on the right.
import * as THREE from 'three/webgpu';
import { both, clamp, detail, flat, mesh, outline, profile, type Field, type P2 } from './sdf';
import { at as skinAt, limb, rod, skinOf, scaled, type Colour, type Outlines, type P3, type Part } from './limb';
import { details, GLYPHS, SHEET, WIDE, type Dress } from './details';
import { legs as lowerLegs } from './legs';
import { hero, type Arm, type Design, type Shoulder } from './designs';
import { headWorks, shield } from './head';
import { Kit, type Piece } from './works';
import { barrel, drumJoint, plunger, rings } from './machinery';
import { walk } from './walk';

/** `stretch` is how long and thick it was drawn, for a part that's drawn to fit rather than sized by its frame. */
export type Segment = { name: string; frame: THREE.Matrix4; stretch?: THREE.Matrix4; parts: Part[]; works: Piece[] };
const { PI } = Math;
const V = (p: P3) => new THREE.Vector3(...p);

/** A frame that runs from a towards b, with its own z kept as near to `forward` as it can be. Mirrored for the right side. */
function frame(a: P3, b: P3, mirror = false, forward: P3 = [0, 0, 1]) {
  const y = V(a).sub(V(b)).normalize(), z = V(forward).addScaledVector(y, -V(forward).dot(y)).normalize(), x = new THREE.Vector3().crossVectors(y, z);
  if (mirror) x.negate();
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(...a);
}
/** Where a segment is, its drawn size included, so two of these say how to take it from one mech's proportions to another's. */
export const poseOf = (s: Segment) => (s.stretch ? s.frame.clone().multiply(s.stretch) : s.frame);
/** The pose of every segment of a design at one moment of its walk, in the order buildBody gives them. */
export function frames(d: Design, step: Step) {
  detail.hollow = true;
  try { return buildBody(d, step).map(poseOf); } finally { detail.hollow = false; }
}
export const KNEE = { t: [96, 360, -10], s: [64, 170, -20] };
/** How close and how far apart the pins of each ram get at these moments of a design's walk. */
export function spans(d: Design, steps: Step[]) {
  const out: Record<string, [number, number]> = {}, pin = (s: Segment) => new THREE.Vector3().setFromMatrixPosition(s.frame);
  detail.hollow = true;
  try {
    for (const step of [undefined, ...steps]) buildBody(d, step).forEach((s, i, all) => {
      if (!s.name.endsWith(' ram') || all[i + 1]?.name !== s.name) return;
      const l = pin(s).distanceTo(pin(all[i + 1])), had = (out[s.name] ??= [l, l]);
      had[0] = Math.min(had[0], l); had[1] = Math.max(had[1], l);
    });
  } finally { detail.hollow = false; }
  return out;
}
/** A world point in a frame's own drawing space, where y runs down. */
const local = (m: THREE.Matrix4, p: P3): P3 => { const q = V(p).applyMatrix4(m.clone().invert()); return [q.x, -q.y, q.z]; };
const world = (m: THREE.Matrix4, [x, y, z]: P3): P3 => V([x, -y, z]).applyMatrix4(m).toArray() as P3;
const far = (a: P3, b: P3) => V(a).distanceTo(V(b));

export const SHIN = 590, THIGH = 595, SOLE = 166;
/** The knee that joins a hip to an ankle, bending forward. */
export function kneeBetween(hip: P3, ankle: P3, size: number): P3 {
  const h = V(hip), a = V(ankle), line = a.clone().sub(h), d = line.length(), t = THIGH * size, s = SHIN * size, along = (t ** 2 - s ** 2 + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, t ** 2 - along ** 2)), dir = line.normalize(), f = new THREE.Vector3(0, 0, 1);
  f.addScaledVector(dir, -f.dot(dir)).normalize();
  return h.addScaledVector(dir, along).addScaledVector(f, out).toArray() as P3;
}

// Where the parts sit on the mech they were drawn for. A design moves, turns and stretches them about their joints.
export const HOME = {
  pelvis: frame([0, 1408, -95], [0, 1130, -112]), hips: [0, 1262, -110] as P3,
  chest: frame([0, 2030, 130], [0, 1475, -85]), waist: [0, 1475, -85] as P3,
  head: new THREE.Matrix4().makeRotationX(0.5).setPosition(0, 1800, 415),
  fin: frame([450, 2660, -300], [405, 1690, 150]), finAt: [392, 1800, 60] as P3,
  stump: frame([444, 2046, 138], [474, 1680, 168]), stumpAt: [426, 1850, 150] as P3,
};
const turned = (x = 0, z = 0, y = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z, 'YZX'));
/** A part's home frame with one of its points moved somewhere else, turned and stretched about it. */
function moved(home: THREE.Matrix4, from: P3, to: P3, turn: THREE.Matrix4, size: P3) {
  const at = V(from).applyMatrix4(home.clone().invert());
  return new THREE.Matrix4().makeTranslation(...to).multiply(turn).multiply(new THREE.Matrix4().extractRotation(home)).multiply(new THREE.Matrix4().makeScale(...size)).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));
}
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const flip = (p: P3, right: boolean): P3 => (right ? [-p[0], p[1], p[2]] : p);
const plus = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

type Foot = { at: P3; pitch: number; toe: number; /** How far the toes bend up. */ flex: number };
/** One moment of a walk: where the hips and feet are, how far everything is turned from how it stands, and the arms' steps from joint to joint. */
export type Step = { hips: P3; yaw: number; roll: number; chest: { yaw: number; roll: number; pitch: number }; feet: { left: Foot; right: Foot }; arms: { left: { upper: P3; fore: P3 }; right: { upper: P3; fore: P3 } } };

/** Every joint of a design, in the world, standing or at one moment of its walk. */
/** A shield's slate core, by its size: made once, as it's the same at every step. */
const lenses = new Map<string, THREE.BufferGeometry>();
export function rig(d: Design, step?: Step) {
  const g = d.legs.size, sole = SOLE * g * d.legs.foot, hips: P3 = step?.hips ?? [0, sole + (SHIN + THIGH) * g * d.legs.bend, -110];
  const tilt = d.chest.tilt ?? 0, roll = tilt * 0.35 + (step?.roll ?? 0), rise = 146 * d.pelvis[1] + 67 * d.waist;
  const seat = turned(0, roll, step?.yaw), from = (p: P3) => plus(hips, V(p).applyMatrix4(seat).toArray() as P3);
  const pelvis = moved(HOME.pelvis, HOME.hips, hips, seat, d.pelvis);
  const waist = from([0, rise, 25]);
  const chest = moved(HOME.chest, HOME.waist, waist, turned(d.chest.stoop + (step?.chest.pitch ?? 0), tilt + (step?.chest.roll ?? 0), step?.chest.yaw), d.chest.size);
  const onChest = (p: P3, by: P3 = [0, 0, 0]) => world(chest, plus(local(HOME.chest, p), by));
  const side = (right: boolean) => {
    const { shoulder: s } = right ? d.right : d.left, arm = step ? step.arms[right ? 'right' : 'left'] : (right ? d.right : d.left).arm, foot = step?.feet[right ? 'right' : 'left'], n = right ? 1 : 0, w = 135 * d.pelvis[0], out = right ? -1 : 1;
    const home = s.home ?? (s.kind === 'stump' ? HOME.stumpAt : HOME.finAt), shoulder = onChest([out * home[0] * d.chest.spread, home[1], home[2]], [0, d.chest.drop, 0]);
    const elbow = plus(shoulder, flip(arm.upper, right)), wrist = plus(elbow, flip(arm.fore, right));
    return {
      hip: from([out * w, 0, 0]), ankle: foot?.at ?? flip([d.legs.stance[n], sole, -110 + d.legs.stride[n]], right), toe: foot?.toe ?? d.legs.toes[n], pitch: foot?.pitch ?? 0, flex: foot?.flex ?? 0,
      shoulder, elbow, wrist,
    };
  };
  return { left: side(false), right: side(true), pelvis, chest, head: onChest([0, 1800, 415], d.head.move) };
}

// ---- Outlines ------------------------------------------------------------------------------------------------
const thighShape: Outlines = {
  outer: [[-90, 54], [0, 90], [120, 108], [240, 105], [360, 93], [480, 79], [560, 74]],
  inner: [[-90, -44], [0, -60], [120, -72], [240, -70], [360, -62], [480, -56], [560, -56]],
  fore: [[-90, 56], [0, 94], [120, 112], [240, 108], [360, 96], [480, 82], [560, 76]],
  rear: [[-90, -50], [0, -88], [120, -104], [240, -98], [360, -84], [480, -70], [560, -66]],
};
/** The cuts in a thigh's inner side, unrolled: [angle in hundredths, y]. Each is open at the top, where the pelvis reaches in, and runs down and forward to a narrow round end, with the mechanics showing inside. A design picks how far down. */
const groins = [372, 336, 384].map((end) => [false, true].map((thick) => {
  // Behind the cut, a slim thigh's plate runs up in a long round tongue. On a thick one that would stick out as a horn, so the edge stays low and sweeps round level.
  const behind = thick ? [[-150, end - 8, 60], [-230, end - 22, 60], [-330, end - 22]] : [[-142, end - 52, 40], [-168, 222, 60], [-204, 134, 60], [-330, 156]];
  const cut = flat(outline([[-330, -300], [-40, -300], [-40, 20, 40], [-52, 150, 60], [-84, end - 62, 60], [-112, end, 24], ...behind] as never), [-330, -200, 330, 620], 3);
  return ((_x, y) => cut(skinAt.angle * 100, y)) as Field;
}));
/** The cap over the knee end of a thigh: low across the front and under the cut, and stepping up the outside to carry the knee's ram. */
/** A thigh's skin, for things that have to keep clear of it. */
const thighSkin = skinOf(thighShape);
/** How far an antenna's vane is turned on its length from edge-on, seen from the front. */
const TOE = 0.8;
const thighCaps: P2[][] = [[[-2.1, 420], [0.55, 312]], [[-2.1, 408], [0.1, 318]], [[-2.1, 424], [0.95, 306]]];
/** How far the pelvis's bosses reach round the hip, in the thigh's own units. */
const BOSS = 62;
const upperArm: Outlines = {
  outer: [[-20, 92], [70, 118], [200, 104], [380, 74], [520, 62], [670, 66]],
  inner: [[-20, -80], [70, -96], [200, -84], [380, -62], [520, -56], [670, -60]],
  fore: [[-20, 96], [80, 118], [240, 98], [420, 72], [560, 60], [670, 62]],
  rear: [[-20, -100], [80, -120], [240, -100], [420, -74], [560, -62], [670, -64]],
};
const forearm: Outlines = {
  outer: [[-110, 40], [-40, 70], [40, 110], [140, 138], [280, 130], [440, 92], [580, 60], [680, 54], [760, 60]],
  inner: [[-110, -34], [-40, -50], [40, -70], [140, -82], [280, -78], [440, -62], [580, -48], [680, -46], [760, -50]],
  fore: [[-110, 40], [-40, 56], [40, 82], [160, 98], [320, 94], [480, 68], [620, 52], [760, 56]],
  rear: [[-110, -84], [-40, -108], [30, -126], [150, -145], [300, -126], [460, -86], [620, -56], [760, -58]],
};

/** A forearm that's a little fuller towards the wrist. */
const bell: Outlines = {
  outer: [[-110, 34], [-40, 54], [40, 80], [140, 93], [280, 101], [440, 106], [580, 104], [680, 93], [760, 80]],
  inner: [[-110, -30], [-40, -44], [40, -60], [140, -68], [280, -74], [440, -80], [580, -80], [680, -74], [760, -64]],
  fore: [[-110, 36], [-40, 50], [40, 70], [160, 82], [320, 92], [480, 98], [620, 94], [760, 78]],
  rear: [[-110, -70], [-40, -86], [30, -96], [150, -103], [300, -106], [460, -106], [620, -98], [760, -80]],
};
/** What either turns into as it gets heavy: full from end to end, so it grows as one mass instead of flaring at one end. */
const cask: Outlines = {
  outer: [[-110, 62], [-40, 80], [40, 96], [140, 103], [280, 106], [440, 102], [580, 91], [680, 78], [760, 66]],
  inner: [[-110, -32], [-40, -46], [40, -62], [140, -70], [280, -73], [440, -71], [580, -65], [680, -58], [760, -50]],
  fore: [[-110, 38], [-40, 56], [40, 76], [160, 88], [320, 92], [480, 87], [620, 76], [760, 62]],
  rear: [[-110, -94], [-40, -102], [30, -107], [150, -110], [300, -108], [460, -99], [620, -84], [760, -66]],
};
/** Two sets of outlines drawn at the same heights, `t` of the way from one to the other. */
const blend = (a: Outlines, b: Outlines, t: number): Outlines => {
  const mix = (p: P2[], q: P2[]) => p.map(([y, v], i) => [y, v + (q[i][1] - v) * t] as P2);
  return { outer: mix(a.outer, b.outer), inner: mix(a.inner, b.inner), fore: mix(a.fore, b.fore), rear: mix(a.rear, b.rear) };
};
const heft = (big: number) => clamp((big - 1.05) / 0.5);
const heavier = (o: Outlines, big: number): Outlines => {
  const t = heft(big), made = blend(o, cask, t), up = (p: P2[], v: number): P2[] => [[-260, p[0][1] + (v - p[0][1]) * t], ...p];
  // Room above the elbow for its plate.
  return t ? { outer: up(made.outer, 58), inner: up(made.inner, -30), fore: up(made.fore, 30), rear: up(made.rear, -84) } : made;
};
const even = (p: P2[]) => ({ outer: p, inner: p.map(([y, v]) => [y, -v]) });
const chests = {
  yoke: {
    ...even([[-10, 170], [60, 268], [140, 322], [220, 318], [300, 258], [380, 178], [460, 122], [540, 96], [610, 84]]),
    fore: [[-10, 130], [60, 190], [160, 235], [280, 208], [400, 146], [500, 100], [610, 84]], rear: [[-10, -120], [60, -170], [160, -206], [280, -184], [400, -126], [500, -92], [610, -80]],
    middle: [[-10, 0], [120, -34], [240, -30], [360, 6], [610, 2]], // widest behind the arms, so the back wraps over the shoulder bar
    seam: [[-2.3, 315], [-1.75, 214], [-0.82, 345], [0.82, 214], [1.75, 315]],
  },
  barrel: {
    ...even([[-10, 180], [60, 262], [150, 318], [260, 330], [360, 306], [450, 246], [540, 164], [610, 108]]),
    fore: [[-10, 140], [60, 200], [160, 250], [280, 266], [400, 236], [500, 168], [610, 98]], rear: [[-10, -130], [60, -180], [160, -216], [280, -210], [400, -168], [500, -120], [610, -86]],
    middle: [[-10, 0], [120, -24], [280, -10], [610, 4]],
    seam: [[-2.4, 320], [-1.6, 212], [0.35, 350], [1.6, 212], [2.4, 320]],
  },
  keel: {
    ...even([[-10, 120], [60, 200], [140, 250], [240, 244], [340, 200], [440, 146], [540, 108], [610, 88]]),
    fore: [[-10, 116], [60, 176], [160, 232], [280, 256], [400, 206], [500, 130], [610, 88]], rear: [[-10, -116], [60, -160], [160, -196], [280, -176], [400, -124], [500, -92], [610, -80]],
    middle: [[-10, 0], [120, -26], [240, -20], [610, 2]],
    seam: [[-2.3, 300], [-1.6, 410], [-0.62, 196], [0.62, 345], [1.6, 300]],
  },
} satisfies Record<string, Outlines & { seam: P2[] }>;

/** The arch cut up into the front of a chest's lower edge, unrolled like the thigh's: [angle in hundredths, y]. It gives the spine room to bend, and stops short of the seam above it. */
const arch = (top: number): Field => {
  const cut = flat(outline([[-84, 760], [-80, 560, 60], [-66, top + 70, 60], [-34, top, 40], [34, top, 40], [66, top + 70, 60], [80, 560, 60], [84, 760]]), [-330, top - 80, 330, 800], 3);
  return (_x, y) => cut(skinAt.angle * 100, y);
};
const arches = { yoke: arch(392), barrel: arch(396), keel: arch(366) };

// The authored seams. A design picks one for each part.
const upperArmSeams: P2[][] = [[[-2.9, 210], [-1.05, 138], [0.15, 378], [1.6, 180]], [[-0.7, 205], [1, 345]], [[-2.6, 170], [-0.75, 360], [0.8, 160], [2.1, 250]]];
const forearmSeams: P2[][] = [[[-2.9, 285], [-1.1, 192], [0.15, 450], [1.65, 225]], [[-2, 175], [-0.45, 350], [1.3, 205]], [[-2.6, 230], [-0.7, 420], [0.9, 250], [2.1, 330]]];

// ---- Mechanics shared by the limbs -----------------------------------------------------------------------------
/** A bone with a bolted joint at its far end and a pair of pistons along its open side. */
function boneWorks(l: number, k: number, side: P2, joint: boolean) {
  const kit = new Kit(), [ox, oz] = side, w = 17 * k;
  kit.plate('frame', 'side', [[-26 * k, 10], [26 * k, 10], [18 * k, l * 0.5], [16 * k, l], [-16 * k, l], [-18 * k, l * 0.5]], -w, w, 3 * k, [[-7 * k, l * 0.2, 14 * k, l * 0.14], [-6 * k, l * 0.42, 12 * k, l * 0.14], [-6 * k, l * 0.64, 12 * k, l * 0.12]]);
  for (const s of [1, -1]) {
    const x = ox + s * 19 * k * (Math.abs(oz) > Math.abs(ox) ? 1 : 0.2), z = oz + s * 19 * k * (Math.abs(oz) > Math.abs(ox) ? 0.1 : 1);
    kit.piston([x, l * 0.16, z], [x * 0.7, l * 0.94, z * 0.7], 24 * k, s > 0 ? 0.56 : 0.48);
  }
  kit.hose('brass', [[ox * 0.3, l * 0.1, oz * 0.3], [ox * 0.95, l * 0.3, oz * 0.95], [ox * 0.8, l * 0.6, oz * 0.85], [ox * 0.6, l * 0.8, oz * 0.6], [ox * 0.3, l * 0.97, oz * 0.3]], 5 * k);
  if (joint) hub(kit, [0, l], k);
  return kit;
}
/** The knee's bolted drum, at any size. */
function hub(kit: Kit, c: P2, k: number) {
  kit.drum('frame', c, -44 * k, 44 * k, 52 * k, 4 * k);
  for (const s of [1, -1]) {
    const x = (a: number, b: number): [number, number] => (s > 0 ? [a * k, b * k] : [-b * k, -a * k]);
    kit.drum('metal', c, ...x(40, 56), 45 * k, 3 * k).drum('frame', c, ...x(52, 61), 27 * k, 2 * k).drum('metal', c, ...x(57, 65), 16 * k, 2 * k);
    kit.bolts('dark', c, 36 * k, 10, s * 54 * k, s * 59 * k, 3.4 * k);
  }
}

/** A round bar that tapers from one end to the other. */
const taper = (a: P3, b: P3, r0: number, r1: number): Field => {
  const [ex, ey, ez] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = ex * ex + ey * ey + ez * ez || 1;
  return (x, y, z) => {
    const t = clamp(((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / l);
    return Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t, z - a[2] - ez * t) - (r0 + (r1 - r0) * t);
  };
};
/** One part's solid, seen from another part: for cutting the second back where the first is, with a gap left between them. */
const seenFrom = (solid: Field, its: THREE.Matrix4, from: THREE.Matrix4, gap: number): Field => {
  const flipY = new THREE.Matrix4().makeScale(1, -1, 1), e = flipY.clone().multiply(its.clone().invert()).multiply(from).multiply(flipY).elements;
  const size = (m: THREE.Matrix4) => Math.cbrt(Math.abs(m.determinant())), k = size(its), mine = size(from);
  return (x, y, z) => {
    const { angle, width } = skinAt, v = solid(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
    skinAt.angle = angle; skinAt.width = width;
    return (v * k - gap) / mine;
  };
};

// ---- The parts -------------------------------------------------------------------------------------------------
export function buildBody(d: Design = hero, step?: Step): Segment[] {
  const J = rig(d, step), worn = details(d), wear = (name: string, frame: THREE.Matrix4) => ({ dress: worn[name] && { ...worn[name], frame } });
  const out: Segment[] = [];
  const add = (name: string, m: THREE.Matrix4, parts: Part[], kit?: Kit | Piece[], stretch?: THREE.Matrix4) => out.push({ name, frame: m, stretch, parts, works: kit instanceof Kit ? kit.pieces : kit ?? [] });
  const sized = (x: number, y: number, z = x) => new THREE.Matrix4().makeScale(x, y, z);
  const recolour = (parts: Part[], from: Colour, to: Colour) => parts.map((p) => (p.colour === from ? { ...p, colour: to } : p));

  /** A ram across a joint, from a pin on one limb to a pin on the next. Its two halves slide in each other as the joint bends. */
  const ram = (name: string, a: P3, b: P3, r: number, k: number, l: number) => {
    const span = d.rams?.[name] ?? [far(a, b), far(a, b)] as [number, number];
    add(name, frame(a, b), [], barrel(span, r), sized(k, l));
    add(name, frame(b, a), [], plunger(span, r), sized(k, l));
  };

  // Legs: a thigh, and one of the designed lower legs.
  const g = d.legs.size, limbSize = new THREE.Vector3(g * d.legs.thick, g, g * d.legs.thick), footSize = g * d.legs.foot;
  const lower = lowerLegs[d.legs.kind ?? 'clasp'], thighSize = limbSize.clone().multiply(new THREE.Vector3(d.legs.thigh ?? 1, 1, d.legs.thigh ?? 1));
  const thighFrames: THREE.Matrix4[] = [];
  for (const right of [false, true]) {
    const j = right ? J.right : J.left, n = right ? 'right' : 'left', knee = kneeBetween(j.hip, j.ankle, g);
    const shinFrame = frame(knee, j.ankle, right).scale(limbSize), shinWorks = lower.shinWorks();
    if (d.machined) { const kk = new Kit(); drumJoint(kk, [0, 0], 62, 64); shinWorks.push(...kk.pieces); }
    add(`${n} shin`, shinFrame, recolour(lower.shin, 'accent', 'shade'), shinWorks);
    const t = (j.toe * PI) / 180;
    const footFrame = frame(j.ankle, [j.ankle[0], 0, j.ankle[2]], right, [Math.sin(t), 0, Math.cos(t)]).multiply(new THREE.Matrix4().makeRotationX(j.pitch)).scale(new THREE.Vector3(footSize, footSize, footSize));
    add(`${n} foot`, footFrame, lower.foot, lower.footWorks());
    if (lower.toes) {
      const [z, y] = lower.toes.at, hinge = new THREE.Matrix4().makeTranslation(0, -y, z);
      add(`${n} toes`, footFrame.clone().multiply(hinge).multiply(new THREE.Matrix4().makeRotationX(-j.flex)).multiply(hinge.clone().invert()), lower.toes.parts, lower.toes.works());
    }
    const kit = boneWorks(THIGH - 10, 1.1, [0, -46], false);
    if (d.machined) drumJoint(kit, [0, 0], 66, 58); else hub(kit, [0, 0], 1.25);
    // What shows in the cut: one fat actuator, banded, from the hip down to the knee.
    kit.turned('frame', [-26, 70, 26], [-12, 430, 18], [[0, 0], [0, 22], [26, 34], [110, 40], [114, 36], [124, 36], [128, 40], [200, 37], [204, 33], [214, 33], [218, 36], [300, 24], [360, 16], [360, 0]]);
    const thighFrame = frame(j.hip, knee, right).scale(thighSize); thighFrames.push(thighFrame); const groin = groins[d.legs.seam][d.legs.thick > 1.05 ? 1 : 0];
    add(`${n} thigh`, thighFrame, limb({
      ...wear(`${n} thigh`, thighFrame), ...thighShape, name: 'thigh', cell: 4.2, seam: thighCaps[d.legs.seam], cuts: [groin], wells: [groin],
      top: [[-PI, 30], [-1.6, 20], [-0.4, -24], [0.6, -60], [1.5, -70], [2.4, -16]],
      bottom: [[-PI, 455], [-1.6, 492], [0, 478], [1.6, 502]],
      open: { at: PI, half: [[0, 0.22], [150, 0.34], [300, 0.5], [420, 0.7], [560, 0.6]] },
    }), kit);
    // Behind the knee, where the thigh and the calf are both open.
    if (d.machined) { const s = g * d.legs.thick; ram(`${n} knee ram`, world(thighFrame, KNEE.t as P3), world(shinFrame, KNEE.s as P3), 25 * s, s, g); }
  }

  // Pelvis: one saddle, cut away round the hips, with a tongue before and behind.
  const pelvis = J.pelvis, hipCuts = [J.left.hip, J.right.hip].map((h) => { const p = local(pelvis, h); return rod([p[0] * 0.9, p[1] + 10, p[2]], [p[0] * 3, p[1] + 60, p[2]], Math.max(80, (112 * g * Math.sqrt(d.legs.thick)) / ((d.pelvis[0] + d.pelvis[1]) / 2))); });
  const pk = new Kit();
  { const [l, r] = [local(pelvis, J.left.hip), local(pelvis, J.right.hip)]; pk.turned('frame', r, l, [[0, 0], [0, 46], [far(l, r), 46], [far(l, r), 0]]); }
  pk.plate('frame', 'front', [[-52, 0], [52, 0], [44, 150], [20, 200], [-20, 200], [-44, 150]], -60, 50, 6);
  // A boss on each side reaches into the cut in the thigh and caps the joint from inside. It's round about the hip, so the leg swings clear of it.
  const bosses: Part[] = [J.left.hip, J.right.hip].map((h) => {
    const p = local(pelvis, h), k = thighSize.x, s = d.pelvis, way = Math.sign(p[0]), end = Math.abs(p[0]) - (46 * k) / s[0], mean = (s[1] + s[2]) / 2, r = (BOSS * k) / mean, low = [Math.min(way * end, way * 20), p[1] - (BOSS * k) / s[1], p[2] - (BOSS * k) / s[2]], high = [Math.max(way * end, way * 20), p[1] + (BOSS * k) / s[1], p[2] + (BOSS * k) / s[2]];
    return { name: 'pelvis, boss', colour: 'body', build: () => mesh((x, y, z) => {
      const q = Math.hypot((y - p[1]) * s[1], (z - p[2]) * s[2]) / mean, X = x * way, dish = both(q - r * 0.56, end - X - 7, 0);
      return both(both(both(q - r, X - end, 7), 20 - X), -dish, 2.5);
    }, low.map((v) => v - 8), high.map((v) => v + 8), 3.6) };
  });
  add('pelvis', pelvis, [...bosses, ...limb({
    name: 'pelvis', cell: 4.5, gap: 5, most: 30,
    outer: [[-40, 92], [20, 120], [90, 130], [170, 108], [260, 74], [350, 46]], inner: [[-40, -92], [20, -120], [90, -130], [170, -108], [260, -74], [350, -46]],
    fore: [[-40, 88], [20, 106], [100, 112], [190, 98], [280, 72], [350, 50]], rear: [[-40, -90], [20, -130], [100, -146], [190, -126], [280, -88], [350, -60]],
    top: [[-PI, 10], [-1.5, 34], [0, 14], [1.5, 34]], bottom: [[-PI, 245], [-1.5, 200], [0, 296], [1.5, 200]],
    open: { at: PI, half: [[-40, 0.2], [100, 0.16], [260, 0.22]] }, cuts: hipCuts,
  })], pk);

  // A hung plate is two shells with a seam between them, and sometimes a painted band under the seam. `cut` is how far below the seam a place is.
  const shells = (name: string, f: Field, cut: Field, min: number[], max: number[], cell: number, band = 0): Part[] => [
    { name, colour: 'body', build: () => mesh((x, y, z) => both(f(x, y, z), cut(x, y, z) + 2.5, 2), min, max, cell) },
    ...(band ? [{ name: `${name}, band`, colour: 'accent' as const, build: () => mesh((x, y, z) => both(both(f(x, y, z), 2.5 - cut(x, y, z), 2), cut(x, y, z) - band, 2), min, max, cell) }] : []),
    { name: `${name}, lower`, colour: 'body', build: () => mesh((x, y, z) => both(f(x, y, z), band + (band ? 0 : 2.5) - cut(x, y, z), 2), min, max, cell) },
  ];
  // Skirt: a plate hung from the waist over each hip and one behind, flared clear of the legs. Each is a bowed slab with a
  // crisp outline and a small round, narrower at its hem.
  if (d.skirt) {
    const { long, flare } = d.skirt, k = thighSize.x, s = d.pelvis;
    const slab = (wide: number, hem: number, l: number, bow: number, step: number): Part[] => shells('skirt', (x, y, z) => {
      const w = wide + (hem - wide) * clamp(y / l), face = Math.abs(z + (x * x) / (2 * bow) + (y * y) / (9 * bow)) - 7;
      return both(both(both(Math.abs(x) - w, y - l, 26), -y, 10), face, 2.5);
    }, (x, y) => y - l * 0.66 - step * l * 0.09 * Math.tanh(x / (wide * 0.25)), [-wide - 10, -10, -wide * wide / (2 * bow) - l * l / (9 * bow) - 20], [wide + 10, l + 10, 20], 3.6);
    // A side plate hangs along its leg as the mech stands, so a wide stance carries its plates out with it. They turn with the pelvis.
    const stood = step ? rig(d) : J, turn = new THREE.Matrix4().extractRotation(pelvis).multiply(new THREE.Matrix4().extractRotation(stood.pelvis).invert());
    // A plate swings on its hinge. `room` says how far a plate posed like this is from what it mustn't touch: where that's less than
    // nothing, the plate is lifted outward by the least that clears it, the way a leg coming up under a hung plate would lift it.
    const hang = (at: P3, out: P3, tilt: number, wide: number, part: Part[], along?: THREE.Vector3, room?: (m: THREE.Matrix4) => number) => {
      const a = V(world(pelvis, at)), n = V(world(pelvis, plus(at, out))).sub(a).normalize(), down = along ? along.clone().applyMatrix4(turn) : V(world(pelvis, plus(at, [0, 100, 0]))).sub(a).normalize();
      const posed = (t: number) => frame(a.toArray() as P3, a.clone().addScaledVector(down, Math.cos(t)).addScaledVector(n, Math.sin(t)).toArray() as P3, false, n.toArray() as P3);
      let swung = tilt;
      if (room && room(posed(tilt)) < 0) { let lo = tilt, hi = tilt + 1.4; for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (room(posed(mid)) < 0) lo = mid; else hi = mid; } swung = hi; }
      add('skirt', posed(swung), part, new Kit().turned('frame', [-wide * 0.6, 4, -16], [wide * 0.6, 4, -16], [[0, 0], [0, 13], [3, 16], [wide * 1.2 - 3, 16], [wide * 1.2, 13], [wide * 1.2, 0]], 24).turned('dark', [0, 4, -16], [0, 4, -60], [[0, 0], [0, 12], [44, 12], [44, 0]], 16));
    };
    for (const [i, h] of [J.left.hip, J.right.hip].entries()) {
      const p = local(pelvis, h), way = Math.sign(p[0]), leg = i ? stood.right : stood.left, knee = kneeBetween(leg.hip, leg.ankle, g), along = new THREE.Vector3(knee[0] - leg.hip[0], knee[1] - leg.hip[1], 0).normalize();
      // The plate's inner face, as a handful of places to test against its thigh.
      const wide = 92 * k, hem = 66 * k, l = 300 * k * long, bow = 240 * k, spots: P3[] = [], thigh = thighFrames[i], size = thighSize.x;
      for (let b = 0; b <= 8; b++) for (let c = -2; c <= 2; c++) { const y = (l * b) / 8, x = ((wide + (hem - wide) * (b / 8)) * c) / 2; spots.push([x, y, -(x * x) / (2 * bow) - (y * y) / (9 * bow) - 7]); }
      const room = (m: THREE.Matrix4) => spots.reduce((least, q) => { const [x, y, z] = local(thigh, world(m, q)); return Math.min(least, Math.max(thighSkin(x, y, z), -64 - y, y - 505) * size - 7); }, Infinity);
      hang([p[0] + (way * 100 * k) / s[0], p[1] - (140 * k) / s[1], p[2]], [way * 100, 0, 0], flare, wide, slab(wide, hem, l, bow, way), along, room);
    }
    hang([0, 40, -138], [0, 0, -100], flare + 0.2, 110, slab(110, 78, 280 * long, 300, 0));
  }

  // The waist is all mechanics: a stack of discs between the pelvis and the ribs, and two pistons that hold the stoop.
  const spine = new Kit(), spineFrame = frame(world(pelvis, [0, 30, 0]), world(pelvis, [0, 300, 0]));
  const chest = J.chest, ribs = local(spineFrame, world(chest, [0, 340, 0]));
  if (d.machined) rings(spine, [0, 0, 0], ribs, 8, 62, 66);
  else for (let i = 0; i < 7; i++) {
    const t = i / 7, u = (i + 0.72) / 7, p = (s: number): P3 => [ribs[0] * s, ribs[1] * s, ribs[2] * s];
    const h = far(p(t), p(u));
    spine.turned(i % 2 ? 'metal' : 'frame', p(t), p(u), [[0, 0], [0, 50], [5, 56], [h - 5, 56], [h, 50], [h, 0]]);
  }
  spine.turned('dark', [0, 20, 0], ribs, [[0, 0], [0, 40], [far([0, 20, 0], ribs), 40], [far([0, 20, 0], ribs), 0]]);
  for (const s of [1, -1]) {
    spine.piston([s * 66, 46, 14], local(spineFrame, world(chest, [s * 58, 470, 6])), d.machined ? 36 : 28, 0.52);
    spine.hose('brass', [[s * 50, 20, -70], [s * 66, -50, -96], local(spineFrame, world(chest, [s * 48, 470, -70])), local(spineFrame, world(chest, [s * 40, 380, -60]))], d.machined ? 12 : 8);
  }
  // It leans and stretches as a whole to stay on the ribs.
  add('waist', spineFrame, [], spine, new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(ribs[0], -ribs[1], ribs[2]).divideScalar(300), new THREE.Vector3(0, 0, 1)));

  // Chest: the yoke's tongue runs down the front between two ribs that rise to meet it; the back is open on the spine.
  const L = local(chest, J.left.shoulder), R = local(chest, J.right.shoulder), up = d.head.upright !== undefined;
  const faces = headAt(d, chest), neck = local(chest, plus(hungAt(d.head, chest), [0, 10, -130 * d.head.size[2]]));
  // A sunk head sits in a socket that follows it.
  const [low, high] = [local(chest, world(faces, [0, 60, 0])), local(chest, world(faces, [0, -60, 0]))], socket = d.head.sunk && rod(low, high, d.head.sunk + 40 * d.head.size[0] - 4);
  const ck = new Kit();
  ck.plate('frame', 'side', [[-60, 60], [70, 60], [120, 180], [60, 400], [40, 520], [-50, 520], [-110, 360], [-120, 180]], -46, 46, 8);
  ck.turned('frame', R, L, [[0, 0], [0, 54], [far(L, R), 54], [far(L, R), 0]]);
  if (d.machined) for (const [p, w] of [[L, 1], [R, -1]] as [P3, number][]) {
    // Bellows where each shoulder leaves the chest.
    const q: P3 = [p[0] - w * 150, p[1], p[2]];
    rings(ck, q, p, 4, 74);
  }
  for (let i = 0; i < 6; i++) { // vertebrae in the open back
    const y = 90 + i * 68, z = -150 + Math.max(0, i - 2) * 16;
    ck.plate('metal', 'front', [[-30, y], [30, y], [24, y + 46], [-24, y + 46]], z - 12, z + 60, 5).drum('frame', [z + 4, y + 23], -46, 46, 12, 2);
  }
  for (const s of [1, -1]) ck.piston([s * 66, 130, -120], [s * 52, 480, -62], 26, 0.55);
  ck.hose('brass', [[18, 100, -150], [40, 220, -170], [30, 340, -140], [34, 480, -80]], 7);
  // The arms' openings sit low and forward of the bar, leaving the back and the top of it under the shell.
  const openings = [
    rod([L[0] * 0.8, L[1] + 34, L[2] + 34], [L[0], L[1] + 34, L[2] + 34], 80), rod([R[0] * 0.78, R[1] + 36, R[2] + 30], [R[0], R[1] + 36, R[2] + 30], 84),
    socket ? socket : up ? rod([0, -80, 14], [0, 70, 14], 66) : rod([0, neck[1], neck[2] - 40], [0, neck[1], neck[2] + 200], 88),
  ];
  // A squat mech's chest hangs close over its pelvis, so its lower edge is trimmed to let the waist turn.
  const trim = 75 * clamp((155 - far(world(pelvis, [0, 30, 0]), world(chest, [0, 560, 0]))) / 45);
  const trunk = limb({
    ...wear('chest', chest), name: 'chest', cell: 6 / Math.max(1, ...d.chest.size), gap: 6, most: 46,
    ...chests[d.chest.shape],
    lid: { y: 8, round: 48 },
    top: [[0, 0], [PI, 0]], bottom: ([[-PI, 500], [-1.6, 552], [-0.95, 578], [0, 578], [0.95, 578], [1.6, 552]] as P2[]).map(([a, y]): P2 => [a, y - trim]),
    open: { at: PI, half: [[20, -0.7], [70, -0.35], [120, 0.1], [180, 0.32], [300, 0.42], [560, 0.62]] },
    cuts: [...openings, arches[d.chest.shape]], wells: [...(up && !socket ? openings.slice(0, 2) : openings), arches[d.chest.shape]],
  });
  // Only the upper shell opens to let a head through. The lower one only opens with it while the two are melted into one.
  const whole = (p: Part) => p.name === 'chest, lower';
  add('ribs', chest, trunk.filter(whole), ck);
  add('chest', chest, trunk.filter((p) => !whole(p)));

  // Tanks: plain capped cylinders carried high on the back, each on a short arm from the spine. One alone sits on the heavy side.
  if (d.tanks) {
    const { count, size, rake, splay, fan } = d.tanks, heavySide = d.tanks.heavy ?? (d.right.arm.k * d.right.arm.big > d.left.arm.k * d.left.arm.big ? -1 : 1);
    const turn = new THREE.Matrix4().extractRotation(chest).multiply(new THREE.Matrix4().extractRotation(step ? rig(d).chest : chest).invert()), r = 86;
    // Each one: where it hangs from in the chest, which way it points on a mech standing straight, its size, and how far it stands off the back.
    const high = rake > PI / 2 ? 150 : 230;
    const mounts: { at: P3; way: P3; k: number; long: number; off: number; s: number }[] = fan
      // A fan of them, big and small by turns, radiating from under the back edge of a wide shell.
      ? Array.from({ length: count }, (_, i) => {
        const a = (count > 1 ? i / (count - 1) - 0.5 : 0) * 2.0 * heavySide, dip = [0.75, 0.35, 1, 0.5, 0.85, 0.4][i % 6];
        return { at: [Math.sin(a) * 220, 520, -50 - Math.cos(a) * 70] as P3, way: [Math.sin(a), -dip, -Math.cos(a)] as P3, k: size * [0.8, 0.52, 0.94, 0.6, 0.72, 0.5][i % 6], long: [1, 0.6, 0.85, 1.15, 0.55, 0.9][i % 6], off: 0, s: a < 0 ? -1 : 1 };
      })
      : (count === 2 ? [1, -1] : [heavySide]).map((s) => ({ at: [s * 112, high, -150] as P3, way: [s * Math.sin(splay), Math.cos(rake), -Math.sin(rake)] as P3, k: size * (count === 2 && s !== heavySide ? 0.82 : 1), long: 1, off: 170, s }));
    for (const { at: hang, way: aim, k, long, off, s } of mounts) {
      const l = 600 * long;
      // They turn with the chest as it walks, however far it stoops.
      const root = world(chest, hang), way = V(aim).normalize().applyMatrix4(turn);
      const base = V(root).addScaledVector(way, 40 * k).add(V(world(chest, [hang[0], hang[1], hang[2] - off * k])).sub(V(root))), tip = base.clone().addScaledVector(way, l * k);
      const m = frame(tip.toArray() as P3, base.toArray() as P3, s < 0).scale(new THREE.Vector3(k, k, k)), kit = new Kit(), hung = local(m, root);
      // The arm it hangs on, and the clamp that holds it.
      kit.turned('frame', hung, [0, l * 0.74, 0], [[0, 0], [0, 30], [8, 34], [far(hung, [0, l * 0.74, 0]), 26], [far(hung, [0, l * 0.74, 0]), 0]]);
      rings(kit, hung, [hung[0] * 0.6, hung[1] + (l * 0.74 - hung[1]) * 0.4, hung[2] * 0.6], 3, 38);
      kit.turned('frame', [0, l * 0.66, 0], [0, l * 0.82, 0], [[0, 0], [0, r + 4], [4, r + 9], [l * 0.16 - 4, r + 9], [l * 0.16, r + 4], [l * 0.16, 0]], 56);
      // The valve end: a recessed core, a collar and a short neck.
      kit.turned('dark', [0, l - 30, 0], [0, l + 26, 0], [[0, 0], [0, r * 0.84], [56, r * 0.84], [56, 0]], 56);
      kit.turned('frame', [0, l + 10, 0], [0, l + 62, 0], [[0, 0], [0, r * 0.62], [14, r * 0.66], [20, r * 0.66], [24, r * 0.5], [46, r * 0.5], [52, r * 0.36], [52, 0]], 48);
      add('tank', m, limb({
        name: 'tank', cell: 5, gap: 6, most: 40,
        outer: [[-10, r], [l, r]], inner: [[-10, -r], [l, -r]], fore: [[-10, r], [l, r]], rear: [[-10, -r], [l, -r]],
        lid: { y: 8, round: 20 },
        seam: [[-2.6, l * 0.36], [0.5, l * 0.3]],
        top: [[0, 0], [PI, 0]], bottom: [[-PI, l], [0, l]],
      }), kit);
    }
  }

  // Antennas: a tall, nearly even vane on a small foot behind each shoulder, the pair standing in a V at about 45 degrees and swept back, one longer than the other.
  if (d.antennas) {
    const { long, rake, splay } = d.antennas, turn = new THREE.Matrix4().extractRotation(chest).multiply(new THREE.Matrix4().extractRotation(step ? rig(d).chest : chest).invert());
    for (const [i, s] of [1, -1].entries()) {
      // In a change it's as long as it has got to by then, and the vane it was made as is stretched to that from its foot.
      const l = d.antennas.made?.[i] ?? long[i], grown = long[i] / l, hang: P3 = [s * 190, 14, -90], root = world(chest, hang), way = new THREE.Vector3(s * Math.sin(splay), Math.cos(splay) * Math.cos(rake), -Math.cos(splay) * Math.sin(rake)).applyMatrix4(turn);
      // Each is a flat vane, turned on its length so that from the front its face shows on the diagonal, the pair cupped inward.
      const chord = new THREE.Vector3(s * Math.sin(TOE), 0, Math.cos(TOE)).applyMatrix4(turn);
      const base = V(root).addScaledVector(way, 34), tip = base.clone().addScaledVector(way, l), m = frame(tip.toArray() as P3, base.toArray() as P3, s < 0, chord.toArray() as P3), kit = new Kit();
      // Its foot is small: the vane draws in to a neck, which stands in a boot with a dark collar under it and a pin through it.
      kit.turned('dark', [0, l + 10, 0], [0, l + 44, 0], [[0, 0], [0, 20], [34, 20], [34, 0]], 20);
      const wide = (a: number, b: number, neck = 1): P2[] => [[-10, a], [l * 0.5, a + (b - a) * 0.5], [l - 120, b], [l - 62, b + (b * neck - b) * 0.8], [l, b * neck]], back = (p: P2[]): P2[] => p.map(([y, v]) => [y, -v]);
      const boot: Field = (x, y, z) => both(Math.hypot(x, z) - (25 + 15 * clamp((y - l + 64) / 70) ** 1.5), Math.max(l - 64 - y, y - l - 22), 7);
      const box = [[-48, l - 76, -48], [48, l + 40, 48]];
      add('antenna', m, [...limb({
        name: 'antenna', cell: 3.4, gap: 5, most: 30,
        outer: wide(10, 13), inner: back(wide(10, 13)), fore: wide(40, 52, 0.4), rear: back(wide(40, 52, 0.4)),
        lid: { y: 6, round: 9 },
        seam: [[-2.6, l * 0.42], [0.5, l * 0.38]],
        top: [[0, 0], [PI, 0]], bottom: [[-PI, l], [0, l]],
      }),
      { name: 'antenna, boot', colour: 'shade' as const, build: () => mesh((x, y, z) => both(both(boot(x, y, z), 9 - Math.hypot(y - l + 14, z), 2), 3 - Math.abs(y - l + 44), 1.5), box[0], box[1], 2.6) },
      { name: 'antenna, pin', colour: 'dark' as const, build: () => mesh((x, y, z) => both(Math.hypot(y - l + 14, z) - 7, Math.abs(x) - 30, 2), box[0], box[1], 2.4) },
      { name: 'antenna, collar', colour: 'dark' as const, build: () => mesh((x, y, z) => both(Math.hypot(x, z) - 45, Math.abs(y - l - 22) - 9, 4), box[0], box[1], 2.6) }], kit, grown === 1 ? undefined : new THREE.Matrix4().makeTranslation(0, -l, 0).multiply(new THREE.Matrix4().makeScale(1, grown, 1)).multiply(new THREE.Matrix4().makeTranslation(0, l, 0)));
    }
  }

  // Shoulders: the tall fin is the knee's plate again at full stretch, clasped at its foot by a cup; the stump is the
  // same cup cut off flat; a bare shoulder shows its joint.
  // A stump or a dome is a pauldron: it sits on the shoulder and swings with the upper arm, so the arm never moves inside it, and it's cut back
  // wherever the chest comes as it swings. A fin is fixed to the chest and turns with it, and is cut back wherever the arm swings instead.
  const stood = step ? rig(d) : J, poses = step || detail.hollow ? [] : [0, 1, 2, 3, 4, 5, 6, 7].map((i) => rig(d, walk(d).at(i / 8)));
  const chestSkin = skinOf(chests[d.chest.shape]), chestSolid: Field = (x, y, z) => both(chestSkin(x, y, z), 8 - y, 48);
  const padAt = (at: typeof J, right: boolean, { kind, size = [1, 1, 1], lean = 0, splay = 0 }: Shoulder) => {
    const j = right ? at.right : at.left, j0 = right ? stood.right : stood.left, home = kind === 'stump' ? HOME.stump : HOME.fin, from = kind === 'stump' ? HOME.stumpAt : HOME.finAt;
    const way = (k: typeof j) => V(flip(k.elbow, right)).sub(V(flip(k.shoulder, right))).normalize(), chestTurn = new THREE.Matrix4().extractRotation(at.chest).multiply(new THREE.Matrix4().extractRotation(stood.chest).invert());
    const rides = kind === 'stump' ? new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(way(j0), way(j))) : right ? MIRROR.clone().multiply(chestTurn).multiply(MIRROR) : chestTurn;
    const m = moved(home, from, flip(j.shoulder, right), rides.multiply(turned(lean, splay + (d.chest.tilt ?? 0) * (right ? -0.7 : 0.7))), size);
    return right ? m.premultiply(MIRROR) : m;
  };
  const shoulder = (right: boolean, pad: Shoulder, arm: Arm) => {
    const { kind, size = [1, 1, 1], dome = 0 } = pad, j = right ? J.right : J.left, m = padAt(J, right, pad), across = (size[0] + size[2]) / 2;
    const at = local(m, j.shoulder), elbow = local(m, j.elbow), inner = local(m, [j.shoulder[0] * 0.38, j.shoulder[1], j.shoulder[2]]);
    const room = kind === 'stump' ? 10 : 32 + 40 * clamp((arm.big - 1.5) / 0.4);
    // The opening flares towards the elbow like the mouth of a bell, so no thin hoop of rim is left under the arm.
    const sleeve = (to: P3) => taper(at, to, (126 * arm.k + room) / across, (215 * arm.k + room) / across);
    // A big forearm bends up towards the pad, plate first. The pad ends in a level hem short of the nearest it comes.
    const reach = Math.min(...poses.map((p) => {
      const q = right ? p.right : p.left, e = V(q.elbow), u = e.clone().sub(V(q.shoulder)), lu = u.length(), v = V(q.wrist).sub(e), f = v.length() / 740, thick = arm.k * arm.big;
      u.normalize(); v.normalize(); const side = Math.sqrt(Math.max(0, 1 - u.dot(v) ** 2));
      return Math.min(...[[-230, 80], [-100, 110], [0, 132], [150, 138]].map(([y, r]) => lu + v.dot(u) * y * f - r * thick * side));
    })) - 12;
    const line = V(elbow).sub(V(at)), scale = line.length() / far(j.shoulder, j.elbow); line.normalize();
    const hem: Field = (x, y, z) => Math.max(reach, far(j.shoulder, j.elbow) * 0.5) * scale - ((x - at[0]) * line.x + (y - at[1]) * line.y + (z - at[2]) * line.z);
    const clear = kind === 'stump'
      ? [sleeve(elbow), ...poses.map((p) => seenFrom(chestSolid, p.chest, padAt(p, right, pad), 15)), ...(poses.length ? [hem] : [])]
      : [...poses.map((p) => sleeve(local(m, V((right ? p.right : p.left).elbow).applyMatrix4(J.chest.clone().multiply(p.chest.clone().invert())).toArray() as P3))), seenFrom(chestSolid, J.chest, m, 8)];
    if (kind === 'bare') {
      const bk = new Kit(), k = 1.1 * arm.k ** 0.7;
      hub(bk, [0, 0], 1.7 * k);
      return add('shoulder', new THREE.Matrix4().makeTranslation(...j.shoulder), [], bk, sized(k, k));
    }
    if (kind === 'fin') {
      const fk = new Kit();
      fk.plate('frame', 'side', [[-18, 260], [18, 260], [46, 900], [-46, 900]], -14, 14, 4, [[-9, 340, 18, 110], [-12, 500, 24, 130], [-14, 680, 28, 130]]);
      fk.piston([-18, 400, -34], [-22, 880, -62], 30, 0.5);
      fk.hose('brass', [[-26, 300, 0], [-44, 480, -20], [-40, 700, -30], [-30, 880, -10]], 7);
      fk.drum('frame', [at[2], at[1]], at[0] - 74, at[0] + 74, 76, 5).drum('metal', [at[2], at[1]], at[0] - 84, at[0] + 84, 48, 4);
      add('fin', m, limb({
        ...wear(`${right ? 'right' : 'left'} fin`, m), name: 'fin', cell: 4.6, gap: 6, most: 38, blunt: 50,
        outer: [[-10, 46], [200, 82], [500, 124], [760, 156], [900, 162], [1040, 136], [1140, 96]], inner: [[-10, -36], [200, -54], [500, -74], [760, -90], [900, -92], [1040, -78], [1140, -60]],
        fore: [[-10, 62], [200, 102], [500, 150], [780, 194], [920, 196], [1060, 152], [1140, 114]], rear: [[-10, -62], [200, -100], [500, -146], [780, -184], [920, -184], [1060, -142], [1140, -106]],
        lid: { y: 6, round: 14, z: -0.18 },
        seam: [[-2.7, 870], [-1.1, 742], [0.5, 1015], [2.0, 770]],
        top: [[0, 0], [PI, 0]], bottom: [[-PI, 1030], [-1.6, 960], [0, 1070], [1.6, 1110]],
        open: { at: -2.1, half: [[0, -0.3], [170, -0.1], [330, 0.32], [700, 0.55], [1000, 0.6]] },
        cuts: [rod(at, elbow, (50 + 75 * arm.k) / across), rod(at, inner, 84), ...clear],
      }), fk);
      return;
    }
    const sk = new Kit();
    if (d.machined) { const c = new Kit(); drumJoint(c, [0, 0], 104, 112); for (const p of c.pieces) sk.add(p.finish, p.geometry.translate(at[0], -at[1], at[2])); }
    else sk.drum('frame', [at[2], at[1]], at[0] - 96, at[0] + 96, 96, 6).drum('metal', [at[2], at[1]], at[0] - 108, at[0] + 108, 62, 4);
    // A claw arm is held up and out, so a plate hung over it would only lie propped on the arm: it goes without.
    const overlaid = d.overlays && (d.overlays.on ? d.overlays.on[right ? 1 : 0] : dome < 0.5 && arm.end !== 'claw');
    // Where an overlay hangs, two lugs stand off the pad to carry its bar.
    // The lugs its bar hangs in are the pad's, but they come and go with the plate.
    const lugs = new Kit();
    if (overlaid) for (const z of [-72, 72]) lugs.turned('frame', [150, 52, z], [200, 52, z], [[0, 0], [0, 17], [50, 17], [50, 0]], 16);
    add('stump', m, limb({
      ...wear(`${right ? 'right' : 'left'} stump`, m), name: 'stump', cell: 4.8, gap: 6, most: 42, blunt: 70,
      // A dome keeps its width all the way down and ends in a long lip on the outside, clear of the arm.
      ...blend({
        outer: [[-20, 110], [70, 166], [180, 186], [300, 166], [420, 124]], inner: [[-20, -100], [70, -140], [180, -146], [300, -120], [420, -90]],
        fore: [[-20, 120], [80, 172], [200, 186], [320, 160], [420, 124]], rear: [[-20, -120], [80, -176], [200, -190], [320, -164], [420, -126]],
      }, {
        outer: [[-20, 176], [70, 206], [180, 226], [300, 232], [420, 218]], inner: [[-20, -130], [70, -148], [180, -154], [300, -144], [420, -130]],
        fore: [[-20, 180], [80, 208], [200, 224], [320, 222], [420, 206]], rear: [[-20, -180], [80, -210], [200, -228], [320, -226], [420, -210]],
      }, dome),
      lid: { y: 14 - 44 * dome, round: 46 + 150 * dome, x: 0.2 + 0.1 * dome },
      // It's one shell: a seam would cut the dome into bands.
      ...(dome > 0.5 ? {} : { seam: [[-2.8, 178], [-0.95, 122], [0.4, 276], [1.8, 140]] as P2[] }),
      top: [[0, 0], [PI, 0]], bottom: [[-PI, 318], [-1.6, 210 - 20 * dome], [0, 330 - 20 * dome], [1.6, 376 + 34 * dome]], cuts: [rod(at, elbow, (34 + 75 * arm.k) / across), taper(at, inner, 92, 92 + 150 * dome), ...clear],
    }), sk);
    // An overlay: a second, longer plate standing off the outside of a plain pad on two posts, bowed round it and narrower at its hem.
    if (d.overlays && overlaid) {
      const l = 400 * d.overlays.long, bow = 250, wide = 168, out = (y: number, z: number) => 214 + 0.05 * y - (z * z) / (2 * bow), ok = new Kit(), half = (y: number) => wide + (118 - wide) * clamp((y - 30) / l);
      // It hangs from a bar under its top edge, and swings out on it by the least that clears the arm underneath, as a skirt plate does for a thigh.
      const pin: [number, number] = [198, 52];
      ok.turned('frame', [pin[0], pin[1], -104], [pin[0], pin[1], 104], [[0, 0], [0, 9], [3, 12], [205, 12], [208, 9], [208, 0]], 20);
      const side = right ? J.right : J.left, lu = far(side.shoulder, side.elbow), lf = far(side.elbow, side.wrist), upper = frame(side.shoulder, side.elbow, right), lower = frame(side.elbow, side.wrist, right);
      const upperSkin = skinOf(scaled(upperArm, lu / 660, arm.k)), lowerSkin = skinOf(scaled(heavier((arm.forearm ?? 'gauntlet') === 'bell' ? bell : forearm, arm.big), lf / 740, arm.k * arm.big)), spots: P3[] = [];
      for (let b = 0; b <= 8; b++) for (let c = -2; c <= 2; c++) { const y = 30 + (l * b) / 8, z = (half(y) * c) / 2; spots.push([out(y, z) - 7, y, z]); }
      // Where the forearm's shell begins, round it: the same brim it's built with, in straight runs.
      const h = heft(arm.big), rim: P2[] = [[-PI, -78 - 62 * h], [-2.3, -30], [-1.5, 74], [0, 92], [1.5, 78 - 116 * h], [2.3, -50 - 122 * h], [PI, -78 - 62 * h]];
      const brim = (a: number) => { let i = 0; while (i < rim.length - 2 && a > rim[i + 1][0]) i++; const [a0, y0] = rim[i], [a1, y1] = rim[i + 1]; return ((y0 + (y1 - y0) * clamp((a - a0) / (a1 - a0))) * lf) / 740 - 12; };
      const posed = (t: number) => m.clone().multiply(new THREE.Matrix4().makeTranslation(pin[0], -pin[1], 0)).multiply(new THREE.Matrix4().makeRotationZ(t)).multiply(new THREE.Matrix4().makeTranslation(-pin[0], pin[1], 0));
      const room = (at: THREE.Matrix4) => spots.reduce((least, q) => {
        const w = world(at, q), [x, y, z] = local(upper, w), [X, Y, Z] = local(lower, w);
        return Math.min(least, Math.max(upperSkin(x, y, z), (40 * lu) / 660 - y, y - (596 * lu) / 660) - 8, Math.max(lowerSkin(X, Y, Z), brim(skinAt.angle) - Y, Y - (730 * lf) / 740) - 8);
      }, Infinity);
      let swung = 0;
      if (room(posed(0)) < 0) { let lo = 0, hi = 1.3; for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (room(posed(mid)) < 0) lo = mid; else hi = mid; } swung = hi; }
      add('overlay', m, [], lugs);
      add('overlay', posed(swung), shells('overlay', (x, y, z) => both(both(both(Math.abs(z) - half(y), y - 30 - l, 30), 30 - y, 14), Math.abs(x - out(y, z)) - 7, 2.5),
        (_x, y, z) => y - 30 - l * 0.34 - l * 0.08 * Math.tanh(z / 40), [80, 16, -wide - 12], [260, l + 44, wide + 12], 3.8), ok);
    }
  };
  shoulder(false, d.left.shoulder, d.left.arm);
  shoulder(true, d.right.shoulder, d.right.arm);

  // Arms: one set of outlines at any length and thickness, with two kinds of forearm and three kinds of ending.
  const arm = (right: boolean, { k, big, end, size, leans, grip = pose.grip, forearm: shape = 'gauntlet', seam = 0 }: Arm) => {
    const j = right ? J.right : J.left, n = right ? 'right' : 'left', lu = far(j.shoulder, j.elbow), lf = far(j.elbow, j.wrist), u = lu / 660, f = lf / 740, cell = k > 0.9 ? 4.5 : 3;
    const seamed = (p: P2[], s: number) => p.map(([a, y]) => [a, y * s]);
    const up = frame(j.shoulder, j.elbow, right), bone = boneWorks(lu, 1.15 * k, [-30 * k, -44 * k], false);
    if (d.machined) {
      drumJoint(bone, [-12 * k, lu], 74 * k, 46 * k);
      // A collar where the arm goes up under its shoulder.
      rings(bone, [0, -30 * u, 0], [0, 84 * u, 0], 3, 92 * k, 98 * k);
    } else hub(bone, [0, lu], 1.25 * k);
    add(`${n} upper arm`, up, limb({
      ...wear(`${n} upper arm`, up),
      ...scaled(upperArm, u, k), name: 'upper arm', cell, gap: 5 * Math.sqrt(k), most: 34 * k,
      seam: seamed(upperArmSeams[seam], u),
      top: seamed([[-PI, 40], [0, 40]], u), bottom: seamed([[-PI, 560], [-1.6, 590], [0, 596], [1.6, 590]], u),
      open: { at: -2.45, half: seamed([[0, 0.3], [200, 0.36], [420, 0.55], [660, 0.7]], 1).map(([y, h]) => [y * u, h]) },
    }), bone, sized(k, u));
    const accent = d.accent === `${n} forearm`, capped = accent || (big > 1.2 && shape === 'gauntlet');
    const low = frame(j.elbow, j.wrist, right), works = boneWorks(lf, 1.15 * k, [-34 * k * big, -52 * k * big], false);
    if (end === 'hand') works.drum('frame', [0, lf], -50 * k * big, 50 * k * big, 42 * k * Math.sqrt(big), 4 * k).drum('metal', [0, lf], -56 * k * big, 56 * k * big, 28 * k * Math.sqrt(big), 3 * k);
    add(`${n} forearm`, low, limb({
      ...wear(`${n} forearm`, low),
      ...scaled(heavier(shape === 'bell' ? bell : forearm, big), f, k * big), name: 'forearm', cell, gap: 5 * Math.sqrt(k), most: 36 * k * Math.sqrt(big),
      // The upper shell stands up behind the elbow as a spur, the way the knee's plate stands up in front of it.
      seam: seamed(forearmSeams[seam], f),
      top: seamed([[-PI, -78 - 62 * heft(big)], [-2.3, -30], [-1.5, 74], [0, 92], [1.5, 78 - 116 * heft(big)], [2.3, -50 - 122 * heft(big)]], f), bottom: seamed(end === 'fist' ? [[-PI, 712], [-1.6, 722], [0, 728], [1.6, 722]] : [[-PI, 668], [-1.6, 690], [0, 700], [1.6, 690]], f),
      open: { at: -2.2, half: [[-100, -0.2], [40, 0.1], [160, 0.34], [420, 0.5], [740, 0.66]].map(([y, h]) => [y * f, h]) },
      ...(capped ? { cap: { patch: [[0.9, 486], [0.3, 520], [0.15, 580], [0.5, 640], [1.1, 652], [1.6, 600], [1.5, 520]].map(([a, y]) => [a, y * f]), radius: (shape === 'bell' ? 92 : 64) * k * big, colour: 'shade' as const } } : {}),
    }), works, sized(k * big, f));
    // A shield on the outside of the lighter forearm: a pale frame all the way round a sunk slate panel. It's long, widest a third of the
    // way down, round-shouldered at its head and drawn to a round point at its foot. It's folded down its middle, so its sides fall back
    // from a ridge, and its head and foot sweep back towards the arm; the panel has a crease down it; a block with a bolt stands on each
    // edge where it's widest, which is where it's carried; and seams part the frame into a head, two rails and a foot.
    const other = right ? d.left.arm : d.right.arm, lighter = k * big < other.k * other.big || (k * big === other.k * other.big && !right);
    if (d.shield && (d.shield.side ? d.shield.side === n : lighter && end !== 'club')) {
      const thick = 150 * k * big, out = V(world(low, [1, 0, 0])).sub(V(world(low, [0, 0, 0]))).normalize(), along = V(j.wrist).sub(V(j.elbow)).normalize();
      const T = Math.max(lf * 1.15, 620) * d.shield.tall, W = Math.max(112, T * 0.185) * d.shield.wide, top = V(j.elbow).addScaledVector(along, lf * 0.5 - T * 0.46).addScaledVector(out, thick + 50);
      const sm = frame(top.toArray() as P3, top.clone().add(along).toArray() as P3, false, out.toArray() as P3), sk2 = new Kit(), either = (p: number, q: number, r = 0) => -both(-p, -q, r);
      for (const y of [T * 0.46 - lf * 0.22, T * 0.46 + lf * 0.22]) sk2.turned('frame', [0, y, -4], [0, y, -74], [[0, 0], [0, 20], [70, 20], [70, 0]], 16);
      const box = [[-W * 1.3, -14, -30 - 0.85 * W - 0.1 * T], [W * 1.3, T + 14, 40]], wideAt = 0.32;
      // How far back from the ridge its face is at a place: the fold, with a small round on the ridge, and the sweep of its ends.
      const lift = (x: number, y: number) => -0.65 * (Math.hypot(x, 0.05 * W) - 0.05 * W) - 0.1 * T * ((y - 0.4 * T) / (0.6 * T)) ** 2, bent = (f: Field): Field => (x, y, z) => f(x, y, z - lift(x, y));
      // Half its width down its length: one swell, from a head a little over half as wide to a foot a third as wide.
      const half = (y: number) => { const t = clamp(y / T), base = 0.52 - 0.3 * t; return W * (base + (1 - base) * Math.sin(PI * t ** 0.6) ** 1.25); };
      const rim = (x: number, y: number) => both(both(Math.abs(x) - half(y), -y, W * 0.42), y - T, W * 0.2);
      const rail = 0.2 * W, well = (x: number, y: number) => both(both(Math.abs(x) - (half(y) - rail), 0.13 * T - y, W * 0.3), y - 0.8 * T, W * 0.22);
      const lug = (x: number, y: number) => both(Math.abs(Math.abs(x) - half(wideAt * T) + 0.02 * W) - 0.25 * W, Math.abs(y - wideAt * T) - 0.075 * T, 12);
      const seams = (x: number, y: number) => Math.min(Math.abs(y - 0.215 * T + Math.abs(x) * 0.25), Math.abs(y - 0.83 * T + Math.abs(x) * 0.5)) - 3;
      const framed: Field = (x, y, z) => {
        let f = both(both(rim(x, y), -well(x, y), 3), Math.abs(z - 1) - 13, 3.5);
        f = both(f, -seams(x, y), 1.5);
        // Each block has a socket sunk in its face with a pin standing in it.
        const r = Math.hypot(Math.abs(x) - half(wideAt * T) + 0.02 * W, y - wideAt * T);
        return both(either(f, both(lug(x, y), Math.abs(z - 7) - 19, 5), 2), -both(both(r - 0.13 * W, 0.05 * W - r, 1.5), 17 - z, 1.5), 1.5);
      };
      const panel: Field = (x, y, z) => both(both(well(x, y) - 4, Math.max(z - 1 - 9 * clamp(1 - Math.abs(x) / (half(y) - rail)), -9 - z), 1), -both(both(Math.abs(x) - 2.2, Math.abs(y - 0.47 * T) - 0.27 * T, 2), 4 - z), 1);
      const key = `${W.toFixed(1)} ${T.toFixed(1)}`;
      if (!detail.hollow) {
        if (!lenses.has(key)) { const g = mesh(bent(panel), box[0], box[1], 3.2), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(g.position, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3)); geo.setIndex(new THREE.BufferAttribute(g.index, 1)); lenses.set(key, geo); }
        sk2.add('frame', lenses.get(key)!.clone());
      }
      // Stencils lie on one flank of the frame, clear of the ridge: the number on its head, small print on its foot.
      const decal = (text: string, cx: number, cy: number, high: number): Part => ({ name: 'shield, mark', colour: 'mark', build: () => {
        const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [], glyphs = [...text], total = glyphs.reduce((sum, g) => sum + WIDE[g], 0), N = 6;
        let u0 = -total / 2;
        for (const g of glyphs) {
          const first = position.length / 3, at = GLYPHS.indexOf(g);
          for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const x = cx + (u0 + (WIDE[g] * i) / N) * high, y = cy + (j / N - 0.5) * high; position.push(x, -y, 15.8 + lift(x, y)); normal.push(0, 0, 1); uv.push(((at % SHEET[0]) + i / N) / SHEET[0], 1 - (Math.floor(at / SHEET[0]) + j / N) / SHEET[1]); }
          for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = first + j * (N + 1) + i; index.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); }
          u0 += WIDE[g];
        }
        return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint32Array(index), uv: new Float32Array(uv) };
      } });
      add(`${n} shield`, sm, [{ name: 'shield', colour: 'body', build: () => mesh(bent(framed), box[0], box[1], 2.8) }, { name: 'shield, sockets', colour: 'dark', build: () => mesh(bent((x, y, z) => both(Math.hypot(Math.abs(x) - half(wideAt * T) + 0.02 * W, y - wideAt * T) - 0.15 * W, Math.abs(z - 12) - 6, 1)), box[0], box[1], 2.6) }, decal(d.number ?? '01', 0.3 * W, 0.07 * T, 0.056 * T), decal('=', 0.13 * W, 0.86 * T, 0.026 * T)], sk2);
    }
    // Down the outside of the elbow, out of the mouth of one shell and into the other's.
    if (d.machined) ram(`${n} elbow ram`, world(up, [44 * k, lu - 130 * u, 40 * k]), world(low, [86 * k, 140 * f, 48 * k]), 25 * k, k, (u + f) / 2);
    const dir = V(j.wrist).sub(V(j.elbow)).normalize(), m = frame(j.wrist, V(j.wrist).addScaledVector(dir, 100).add(new THREE.Vector3(0, -22, 0)).toArray() as P3, right).scale(new THREE.Vector3(size, size, size));
    if (end === 'claw') buildClaw(add, m, grip);
    else if (end === 'club') buildClub(add, j.wrist, dir, size, right, worn[`${n} club`]);
    else if (end === 'fist') buildFist(add, m.multiply(new THREE.Matrix4().makeRotationY(leans ? -0.5 : -1.15)));
    else buildHand(add, m, grip);
  };
  arm(false, d.left.arm); arm(true, d.right.arm);

  head(add, J.chest, d, faces);
  return out;
}

// Hands, drawn once and scaled to the arm. The palm faces -x, so the fingers curl that way. Each has three bones:
// the knuckle swings side to side on a pin through the palm and curls on a roller across it, the other two joints
// only curl. Every bone's back runs up over its joint as a hood and its underside is cut away, leaving room for a fist.
/** How far the hands close unless a design says: 0 hangs loose, 1 is a fist. */
export const pose = { grip: 0 };
type Bone = { length: number; from: number; to: number; tip?: number };
const cast = new Map<string, Part>(); // both hands use the same bones
function bone(b: Bone, joint: number, next: number): Part {
  const { length: l, from, to, tip } = b, key = JSON.stringify([b, joint, next]), had = cast.get(key);
  if (had) return had;
  const wide = profile(tip ? [[-20, from * 0.94], [0, from], [l * 0.3, from * 0.96], [l * 0.7, from * 0.56], [l, 3]] : [[-20, from * 0.94], [0, from], [l * 0.45, (from + to) * 0.47], [l, to]]);
  const field: Field = (x, y, z) => {
    const t = clamp(y / l), w = wide(y), h = w * 1.08, X = x + (tip ?? 0) * t * t, g = Math.hypot(X / h, z / w);
    let d = both((g - 1) * w, -from * 0.85 - y, 7);
    d = both(d, joint + 2.5 - Math.hypot(x, y), 3); // the roller it turns on
    d = both(d, Math.min(joint + 5 - y, -x - 5), 5); // open underneath
    return tip ? both(d, y - l, 2) : both(d, next - Math.hypot(x, y - l), 3); // clear of the next bone's hood
  };
  const made: Part = { name: tip ? 'claw' : 'finger', colour: tip ? 'shade' : 'body', build: () => mesh(field, [-from * 1.3 - (tip ?? 0), -from - 4, -from * 1.2], [from * 1.3, l + 4, from * 1.2], 1.6) };
  cast.set(key, made);
  return made;
}
/** A hinge across the finger: a roller with a bright pin through it. */
const roller = (kit: Kit, y: number, r: number, w: number) => kit
  .turned('frame', [0, y, -w], [0, y, w], [[0, 0], [0, r - 2], [2, r], [2 * w - 2, r], [2 * w, r - 2], [2 * w, 0]])
  .turned('metal', [0, y, -w - 3], [0, y, w + 3], [[0, 0], [0, r * 0.55], [2 * w + 6, r * 0.55], [2 * w + 6, 0]]);

function buildHand(add: (name: string, m: THREE.Matrix4, parts: Part[], kit?: Kit) => void, m: THREE.Matrix4, grip: number) {
  const palm = new Kit();
  palm.plate('frame', 'side', [[-28, 0], [28, 0], [78, 138], [80, 160], [-80, 156], [-76, 130]], -4, 26, 4);
  add('hand', m, limb({
    name: 'palm', cell: 3.4, most: 24, solid: true,
    outer: [[0, 34], [60, 50], [130, 50], [200, 36]], inner: [[0, -16], [60, -22], [130, -22], [200, -16]],
    fore: [[0, 40], [70, 80], [140, 98], [200, 100]], rear: [[0, -40], [70, -78], [140, -96], [200, -98]],
    top: [[-PI, 28], [0, 28]], bottom: [[-PI, 152], [0, 152]],
  }), palm);
  const turn = (x: number, y: number, z: number) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
  /** `splay` swings the finger in the palm's plane, `twist` turns it about its own length, `curl` bends each joint. */
  const finger = (name: string, [x, y, z]: P3, splay: number, twist: number, curl: number[], bones: Bone[]) => {
    const thumb = name === 'thumb', fist = thumb ? [0.7, 0.85, 0.5] : [1.45, 1.6, 0.95], bend = curl.map((c, i) => c + (fist[i] - c) * grip);
    let f = m.clone().multiply(new THREE.Matrix4().makeTranslation(x, -y, z)).multiply(turn(splay * (thumb ? 1 + 0.15 * grip : 1 - grip), 0, 0)).multiply(turn(0, twist, 0));
    const knuckle = new Kit(), r = (b: Bone) => b.from * 0.74, first = bones[0];
    knuckle.drum('frame', [0, -24], -17, 17, 15, 2).drum('metal', [0, -24], -20, 20, 8.5, 1.5);
    knuckle.plate('frame', 'side', [[-12, -26], [12, -26], [first.from * 0.7, 0], [-first.from * 0.7, 0]], -9, 9, 2);
    roller(knuckle, 0, r(first), first.from * 0.86);
    add(name, f, [], knuckle);
    bones.forEach((b, i) => {
      f = f.clone().multiply(turn(0, 0, -bend[i]));
      const next = bones[i + 1], kit = new Kit();
      if (next) {
        kit.plate('frame', 'side', [[-7, 14], [7, 14], [next.from * 0.55, b.length], [-next.from * 0.55, b.length]], -6, 6, 1.5);
        roller(kit, b.length, r(next), next.from * 0.86);
      }
      add(name, f, [bone(b, r(b), next ? next.from * 1.08 + 3 : 0)], kit);
      f = f.clone().multiply(new THREE.Matrix4().makeTranslation(0, -b.length, 0));
    });
  };
  const bones = (a: number, b: number, c: number, w: number): Bone[] => [{ length: a, from: w, to: w * 0.86 }, { length: b, from: w * 0.9, to: w * 0.78 }, { length: c, from: w * 0.8, to: 3, tip: 20 }];
  finger('index finger', [14, 182, 74], -0.16, 0, [0.1, 0.22, 0.16], bones(96, 68, 104, 21.5));
  finger('middle finger', [16, 191, 25], -0.04, 0, [0.14, 0.26, 0.18], bones(106, 76, 112, 22));
  finger('ring finger', [16, 188, -25], 0.07, 0, [0.2, 0.32, 0.2], bones(99, 70, 104, 21));
  finger('little finger', [14, 176, -73], 0.2, 0, [0.28, 0.38, 0.22], bones(78, 54, 86, 18.5));
  finger('thumb', [0, 84, 98], -0.85, -0.9, [0.12, 0.25, 0.2], [{ length: 62, from: 24, to: 20 }, { length: 62, from: 21, to: 17 }, { length: 84, from: 18, to: 3, tip: 16 }]);
}

// A fist: one broad plate over the back of the hand, as wide as the sleeve it sits in, with the knuckles set into its
// edge and the fingers folded under. It's a block first and a hand second, so it holds its own under a heavy forearm.
function buildFist(add: Add, m: THREE.Matrix4) {
  const box = (x: number, y: number, z: number, [x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2, r: number) => {
    const a = Math.abs(x - (x0 + x1) / 2) - (x1 - x0) / 2 + r, b = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2 + r, c = Math.abs(z - (z0 + z1) / 2) - (z1 - z0) / 2 + r;
    return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - r;
  };
  const made = (name: string, field: Field, [x0, x1]: P2, [y0, y1]: P2, [z0, z1]: P2): Part => ({ name, colour: 'body', build: () => mesh(field, [x0 - 6, y0 - 6, z0 - 6], [x1 + 6, y1 + 6, z1 + 6], 2.4) });
  const rows = [[75, 22, 196], [25.5, 23.5, 205], [-25.5, 23, 201], [-74, 21, 187]], parts: Part[] = [], kit = new Kit();
  kit.turned('dark', [0, -90, 0], [0, 30, 0], [[0, 0], [0, 66], [120, 66], [120, 0]], 40).plate('dark', 'side', [[-84, 16], [84, 16], [92, 160], [-92, 160]], -62, 46, 8);
  parts.push(made('back', (x, y, z) => {
    // Wider at the knuckles, and domed across.
    const wide = 0.88 + 0.12 * clamp(y / 110), bow = 12 * (1 - (z / 104) ** 2);
    let d = box(x - bow, y, z / wide, [-34, 72], [2, 164], [-104, 104], 20) * 0.9;
    for (const [at, r] of rows) d = both(d, r + 8 - Math.hypot(x - 62, y - 166, z - at), 6);
    return d;
  }, [-34, 84], [2, 164], [-104, 104]));
  for (const [at, r, low] of rows) {
    const across: P2 = [at - r, at + r];
    parts.push(made('finger', (x, y, z) => Math.min(box(x, y, z, [-44, 78], [140, low], across, 12), Math.hypot(x - 62, y - 166, z - at) - r), [-44, 86], [136, low], across));
    parts.push(made('finger', (x, y, z) => box(x, y, z, [-96, -49], [66, low - 5], across, 11), [-96, -49], [66, low - 5], across));
  }
  const pill = (x: number, y: number, z: number, a: P3, b: P3, r: number) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], t = clamp(((x - a[0]) * u[0] + (y - a[1]) * u[1] + (z - a[2]) * u[2]) / (u[0] ** 2 + u[1] ** 2 + u[2] ** 2));
    return Math.hypot(x - a[0] - u[0] * t, y - a[1] - u[1] * t, z - a[2] - u[2] * t) - r;
  };
  parts.push(made('thumb', (x, y, z) => both(box(x, y, z, [-66, 34], [14, 132], [103, 148], 13), 4 - pill(x, y, z, [-74, 138, 112], [-118, 154, 34], 26), 4), [-66, 34], [14, 132], [103, 148]));
  parts.push(made('thumb', (x, y, z) => pill(x, y, z, [-74, 138, 112], [-118, 154, 34], 26), [-146, -46], [110, 182], [6, 140]));
  add('fist', m, parts, kit);
}

type Add = (name: string, m: THREE.Matrix4, parts: Part[], kit?: Kit) => void;
/** The turning cuff that takes the place of a wrist under the claw and the club. */
const cuff = (kit: Kit, l: number, r: number) => kit
  .turned('dark', [0, -60, 0], [0, l, 0], [[0, 0], [0, r * 0.82], [l + 60, r * 0.82], [l + 60, 0]], 56)
  .turned('frame', [0, 2, 0], [0, l, 0], [[0, 0], [0, r - 5], [5, r], [l * 0.42, r], [l * 0.46, r - 6], [l * 0.54, r - 6], [l * 0.58, r], [l - 7, r], [l - 2, r - 5], [l - 2, 0]], 56);

// A claw in place of the hand, after the Inbit: two great talons on the outside and a third against them.
function buildClaw(add: Add, m: THREE.Matrix4, grip: number) {
  const base = m.clone().multiply(new THREE.Matrix4().makeRotationY(0.5)), kit = new Kit();
  cuff(kit, 62, 94);
  kit.turned('frame', [0, 60, 0], [0, 108, 0], [[0, 0], [0, 78], [20, 74], [40, 52], [48, 0]], 48);
  add('claw cuff', base, [], kit);
  const talon = (l: number, w: number, bulge: number, curl: number): Part => {
    const r = profile([[-60, w * 0.8], [0, w], [l * 0.25, w * 1.04], [l * 0.6, w * 0.66], [l, 6]]), joint = w * 0.62;
    return { name: 'talon', colour: 'body', build: () => mesh((x, y, z) => {
      const t = clamp(y / l), X = x - bulge * Math.sin(Math.PI * t) + curl * t * t, slope = (bulge * Math.PI * Math.cos(Math.PI * t) - 2 * curl * t) / l, k = r(y);
      const g = Math.hypot(X / (k * 1.18), z / k), d = ((g - 1) * k) / Math.hypot(1, slope);
      const open = Math.min(joint + 8 - y, -x - 8); // the hood over the hinge, open underneath
      return both(both(both(both(d, -w * 0.9 - y, 14), joint + 4 - Math.hypot(x, y), 4), open, 10), y - l, 5);
    }, [-w * 1.6 - curl, -w - 8, -w * 1.2], [w * 1.6 + bulge, l + 5, w * 1.2], 4) };
  };
  const finger = (round: number, out: number, lean: number, l: number, w: number, bulge: number, curl: number) => {
    const root = base.clone().multiply(new THREE.Matrix4().makeRotationY(round)).multiply(new THREE.Matrix4().makeTranslation(out, -92, 0)), hinge = new Kit();
    hinge.plate('frame', 'front', [[-out * 0.7, -34], [18, -30], [w * 0.5, 0], [0, w * 0.5], [-w * 0.6, 6]], -w * 0.4, w * 0.4, 4);
    hinge.turned('frame', [0, 0, -w * 0.84], [0, 0, w * 0.84], [[0, 0], [0, w * 0.6 - 4], [4, w * 0.6], [w * 1.68 - 4, w * 0.6], [w * 1.68, w * 0.6 - 4], [w * 1.68, 0]]);
    hinge.turned('metal', [0, 0, -w * 0.96], [0, 0, w * 0.96], [[0, 0], [0, w * 0.36], [w * 1.92, w * 0.36], [w * 1.92, 0]]);
    add('talon hinge', root, [], hinge);
    add('talon', root.clone().multiply(new THREE.Matrix4().makeRotationZ(lean - grip * 0.42)), [talon(l, w, bulge, curl)]);
  };
  finger(0.72, 66, 0.3, 400, 68, 52, 160);
  finger(-0.72, 66, 0.3, 365, 64, 48, 146);
  finger(Math.PI, 62, 0.36, 315, 62, 44, 120);
}

// A club: the forearm simply ends in a mass, two shells clasped by one seam and flattened at the striking end.
function buildClub(add: Add, wrist: P3, dir: THREE.Vector3, size: number, right: boolean, dress?: Dress) {
  const l = 470, grow = new THREE.Vector3(size, size, size), end = V(wrist).addScaledVector(dir, l * size), m = frame(end.toArray() as P3, wrist, !right).scale(grow), kit = new Kit();
  // Drawn from the striking end up, so the closed end is the lid.
  cuff(kit, 60, 92);
  const up = frame(wrist, end.toArray() as P3, right).scale(grow);
  add('club cuff', up, [], kit);
  const wide: P2[] = [[-20, 120], [50, 186], [140, 214], [240, 190], [330, 132], [410, 98], [l, 92]], s = (k: number) => wide.map(([y, v]) => [y, v * k]);
  add('club', m, limb({
    dress: dress && { ...dress, frame: m }, name: 'club', cell: 6, gap: 7, most: 46,
    outer: s(0.96), inner: s(0.8).map(([y, v]) => [y, -v]), fore: s(1.06), rear: s(1).map(([y, v]) => [y, -v]),
    lid: { y: 10, round: 56, z: 0.12 },
    seam: [[-2.7, 285], [-1.05, 150], [0.45, 300], [2.0, 140]],
    top: [[0, 0], [PI, 0]], bottom: [[-PI, 408], [0, 408]],
  }));
}

type Head = Design['head'];
const hungAt = (h: Head, chest: THREE.Matrix4) => world(chest, plus(local(HOME.chest, [0, 1800, 415]), h.move));
/** Something that depends on how a head is carried, blended for a head that's partway between two ways. */
const carried = (h: Head, of: (h: Head) => P3): P3 => {
  if (!h.between) return of(h);
  const { a, b, t } = h.between, p = of({ ...a, size: h.size }), q = of({ ...b, size: h.size });
  return p.map((v, i) => v + (q[i] - v) * t) as P3;
};
/** The three ways of carrying a head: standing on a neck, sunk into the chest, or hung forward. */
export const carriage = (h: Head) => (h.upright === undefined ? 'hung' : h.sunk ? 'sunk' : 'up');
/** Where the neck starts, in the chest. */
const rootOf = (h: Head, chest: THREE.Matrix4): P3 => { if (h.upright !== undefined) return [0, 90, 14]; const n = local(chest, plus(hungAt(h, chest), [0, 10, -130 * h.size[2]])); return [0, n[1], n[2] - 120]; };
/** Where the shield sits: hung forward below the shoulders, or standing on the chest with `upright` as its height. */
function headAt(d: Design, chest: THREE.Matrix4) {
  const held = (h: Head) => (h.upright === undefined ? hungAt(h, chest) : plus(world(chest, [0, 0, 14]), [h.move[0], h.upright + 120 * h.size[1] + h.move[1], 12 + h.move[2]]));
  let at = carried(d.head, held);
  if (d.head.between && carriage(d.head.between.a) !== carriage(d.head.between.b)) {
    // It swings round the root of the neck, reaching out on the way to pass clear of the chest.
    const { a, b, t } = d.head.between, root = world(chest, carried(d.head, (h) => rootOf(h, chest))), from = (h: Head) => V(held({ ...h, size: d.head.size })).sub(V(world(chest, rootOf({ ...h, size: d.head.size }, chest))));
    const p = from(a), q = from(b), turn = p.angleTo(q), axis = new THREE.Vector3().crossVectors(p, q).normalize();
    at = p.clone().normalize().applyAxisAngle(axis, turn * t).multiplyScalar(p.length() + (q.length() - p.length()) * t + 150 * d.chest.size[2] * Math.min(1, turn) * Math.sin(Math.PI * t)).add(V(root)).toArray() as P3;
  }
  return new THREE.Matrix4().makeRotationX(d.head.pitch).scale(new THREE.Vector3(...d.head.size)).setPosition(...at);
}
function head(add: (name: string, m: THREE.Matrix4, parts: Part[], kit?: Kit, stretch?: THREE.Matrix4) => void, chest: THREE.Matrix4, d: Design, m: THREE.Matrix4) {
  add('head', m, shield, headWorks());
  // Neck: ringed, with two hoses, up into the base of the skull or forward into the back of it.
  const stands = (h: Head) => h.upright !== undefined, up = stands(d.head);
  const root = carried(d.head, (h) => rootOf(h, chest));
  const from = world(chest, root), to = world(m, carried(d.head, (h) => (stands(h) ? [0, 70, -20] : [0, 22, -70]))), n = frame(from, to, false, carried(d.head, (h) => (stands(h) ? [0, 0, 1] : [0, 1, 0]))), l = far(from, to), nk = new Kit();
  nk.turned('dark', [0, 0, 0], [0, l, 0], [[0, 0], [0, 40], [l, 34], [l, 0]]);
  if (d.machined) rings(nk, [0, 4, 0], [0, l - 4, 0], Math.max(3, Math.round(l / 42)), 58, 48);
  else for (let y = 10; y < l - 14; y += 24) { const r = 54 - 14 * (y / l); nk.turned('frame', [0, y, 0], [0, y + 15, 0], [[0, 0], [0, r - 4], [4, r], [11, r], [15, r - 4], [15, 0]]); }
  for (const s of [1, -1]) nk.hose('brass', up ? [[s * 30, 0, -50], [s * 36, l * 0.4, -62], [s * 34, l * 0.75, -60], [s * 26, l + 14, -30]] : [[s * 40, 0, -44], [s * 56, l * 0.35, -78], [s * 54, l * 0.7, -70], [s * 40, l + 10, -30]], d.machined ? 10 : 7.5);
  add('neck', n, [], nk, new THREE.Matrix4().makeScale(1, l / 200, 1));
}
