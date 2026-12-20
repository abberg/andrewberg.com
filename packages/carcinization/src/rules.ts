// The rules that make a new mech from a seed. Nothing is scattered: a mech is given one thing to exaggerate, it may
// borrow its legs, arms or shoulders from another kind for contrast, everything else is chosen to suit that, the two sides are made uneven for a reason, and then it's fitted so it can stand and move.
import { kneeBetween, rig, type Step } from './body';
import type { Arm, Design, Shoulder } from './designs';
import type { P3 } from './limb';

/** The one thing a mech is about. */
export type Theme = 'arm' | 'legs' | 'width' | 'fins' | 'reach' | 'trunks';
const THEMES: Theme[] = ['arm', 'trunks', 'fins', 'width', 'reach', 'legs'];

function dice(seed: number) {
  let s = (seed * 0x9e3779b1) >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, between: (a: number, b: number) => a + (b - a) * next(), pick: <T>(...of: T[]): T => of[Math.floor(next() * of.length)], chance: (p: number) => next() < p };
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A fist's size against its forearm's thickness: it fills the end of the sleeve. */
const FIST = 0.74;

/** The mechs trying out the bolder machinery in their joints. */

export function generate(seed: number): Design & { theme: Theme; from?: string } {
  const { next, between, pick, chance } = dice(seed);
  // Themes come round in turn, shuffled within each six, so neighbouring seeds never repeat a build.
  const round = dice(Math.floor(seed / 6) + 7001), order = THEMES.map((t) => [round.next(), t] as const).sort((a, b) => a[0] - b[0]);
  const theme = order[((seed % 6) + 6) % 6][1];
  // Most borrow one group from another theme, and the wide and the finned always do, or they'd all look alike. A mech never
  // lends out the thing it's about.
  const own = { arm: 'arms', legs: 'legs', width: '', fins: 'shoulders', reach: 'arms', trunks: 'legs' }[theme];
  const asked = chance(theme === 'width' || theme === 'fins' ? 1 : 0.72) ? pick('legs', 'arms', 'shoulders', 'legs', 'arms') : undefined;
  const borrowed = asked !== own ? asked : own === 'legs' ? 'arms' : 'legs';
  // Some pairs can't work: fists only reach the ground from a low, bent body, and a wide one looks perched on tall legs.
  const low: Theme[] = ['width', 'trunks', 'reach'];
  const lent = pick(...THEMES.filter((t) => t !== theme && !(t === 'reach' && borrowed === 'arms') && !(theme === 'reach' && borrowed === 'legs' && (t === 'legs' || t === 'fins')) && !(theme === 'width' && borrowed === 'legs' && !low.includes(t))));
  const from: Theme = theme === 'legs' && borrowed === 'arms' && lent === 'width' ? 'arm' : lent;
  const legsOf = borrowed === 'legs' ? from : theme, armsOf = borrowed === 'arms' ? from : theme, topsOf = borrowed === 'shoulders' ? from : theme;
  const of = <T>(t: Record<Theme, T>, group = theme) => t[group], range = (t: Record<Theme, [number, number]>, group = theme) => between(...of(t, group));

  // ---- Mass, and the body that goes with it
  const bulk = range({ arm: [0.25, 0.65], legs: [0.1, 0.4], width: [0.6, 1], fins: [0.05, 0.4], reach: [0.5, 0.9], trunks: [0.75, 1] });
  const stoop = range({ arm: [-0.02, 0.2], legs: [-0.28, -0.1], width: [-0.04, 0.06], fins: [-0.36, -0.18], reach: [0.3, 0.46], trunks: [-0.14, 0] });
  const chest: P3 = [
    range({ arm: [0.95, 1.2], legs: [0.62, 0.78], width: [1.62, 1.95], fins: [0.84, 1.02], reach: [1.25, 1.5], trunks: [1.15, 1.4] }),
    range({ arm: [0.95, 1.12], legs: [0.72, 0.9], width: [0.76, 0.86], fins: [0.95, 1.15], reach: [1.1, 1.28], trunks: [1, 1.15] }), mix(0.88, 1.4, bulk),
  ];
  const shape = theme === 'width' || theme === 'trunks' ? 'barrel' as const : bulk < 0.42 && stoop < -0.05 ? 'keel' as const : 'yoke' as const;

  // ---- Legs: the heavier the body, the more they're columns. The rest are thin, to set off what they carry. Low and long-legged mechs go on hooves.
  const kind = of({ arm: chance(0.3) ? 'hoof' : 'clasp', legs: chance(0.6) ? 'hoof' : 'clasp', width: chance(0.7) ? 'hoof' : 'column', fins: chance(0.25) ? 'hoof' : 'clasp', reach: chance(0.35) ? 'column' : 'clasp', trunks: 'column' } as Record<Theme, 'clasp' | 'column' | 'hoof'>, legsOf);
  const size = range({ arm: [0.92, 1.08], legs: [1.28, 1.5], width: [0.68, 0.84], fins: [1.05, 1.22], reach: [0.72, 0.86], trunks: [0.82, 0.98] }, legsOf);
  const thick = kind === 'column' ? mix(1.25, 1.95, bulk) * (legsOf === 'trunks' ? 1 : 0.85) : mix(0.54, 0.74, bulk) * (legsOf === 'legs' || legsOf === 'fins' ? 1.22 : 1), thigh = kind === 'column' ? between(1.05, 1.15) : 1;
  const foot = kind === 'column' ? thick * between(0.94, 1.04) : mix(0.78, 0.9, bulk) * (legsOf === 'legs' ? 0.9 : 1);
  const bend = range({ arm: [0.9, 0.95], legs: [0.9, 0.96], width: [0.78, 0.86], fins: [0.94, 0.968], reach: [0.8, 0.88], trunks: [0.93, 0.955] }, legsOf);

  // ---- The heavy side. It stands wider and further back; the other leg steps forward under it.
  // A giant claw on a slim body is more than it can hold up: the arm drags that shoulder down, the hips sink after it, and
  // the other leg braces wide.
  const burdened = armsOf === 'width' && bulk < 0.5;
  const rightHeavy = chance(0.5), big = rightHeavy ? 1 : 0, two = <T>(heavy: T, light: T): [T, T] => (rightHeavy ? [light, heavy] : [heavy, light]);
  const thighIn = 74 * thick * thigh * size, hips = Math.max(mix(0.92, 1.45, bulk) * (theme === 'width' ? 1.1 : 1), (thighIn + (kind === 'column' ? 135 : 34)) / 135, 0.9 * size * Math.sqrt(thick));
  const pelvis: P3 = [hips, Math.max(range({ arm: [0.95, 1.05], legs: [1, 1.15], width: [0.78, 0.86], fins: [1, 1.1], reach: [0.86, 0.95], trunks: [0.92, 1] }), 0.82 * size * Math.sqrt(thick)), mix(0.9, 1.3, bulk)];
  const footIn = { clasp: 84, column: 150, hoof: 92 }[kind] * size * foot, inner = Math.max(135 * hips * 0.95, footIn + 26);
  const step = size * range({ arm: [280, 380], legs: [300, 460], width: [60, 130], fins: [160, 260], reach: [200, 300], trunks: [170, 260] }, legsOf), splay = between(60, 140) * size;
  const turn = kind === 'column' ? between(10, 18) : between(5, 14), wide = legsOf === 'width' ? 14 : 0;
  const stance = two(inner + splay * (legsOf === 'width' ? 1.2 : 1), inner + (legsOf === 'width' ? splay : 0)), stride = two(-step * 0.4, step * 0.6), toes: [number, number] = [turn + wide + (big ? 0 : 7), -turn - wide - (big ? 7 : 0)];

  // ---- Arms. One is always the stronger. They swing against the legs: the heavy one comes forward as its leg goes back.
  const reach = armsOf === 'reach', claws = armsOf === 'width' || chance(0.25), seams = pick([0, 1], [2, 1], [0, 2], [2, 0]);
  const arm = (k: number, over: number, l: [number, number], out: number, swing: number, end: Arm['end'], s: number, seam: number, more: Partial<Arm> = {}): Arm => {
    const [u, f] = l, side = Math.sin(out) * u, a = swing, b = swing * 0.35 + (swing > 0 ? 0.32 : 0.12);
    return { k, big: over, upper: [side, -Math.cos(a) * Math.cos(out) * u, Math.sin(a) * u], fore: [f * 0.04, -Math.cos(b) * f, Math.sin(b) * f], end, size: s, seam, ...more };
  };
  const strong = range({ arm: [1.3, 1.6], legs: [0.6, 0.76], width: [1.35, 1.6], fins: [0.6, 0.76], reach: [1.2, 1.4], trunks: [1.15, 1.4] }, armsOf);
  const over = range({ arm: [1.75, 2.05], legs: [1.2, 1.45], width: [1.55, 1.8], fins: [1.2, 1.45], reach: [1.5, 1.75], trunks: [1.55, 1.8] }, armsOf);
  const given = range({ arm: [0.95, 1.08], legs: [0.98, 1.14], width: [0.78, 0.9], fins: [0.98, 1.12], reach: [0.95, 1.1], trunks: [0.78, 0.88] }, armsOf);
  // Long legs only work under long arms.
  const length = legsOf === 'legs' && given < 0.98 ? 0.98 + (given - 0.72) * 0.3 : given;
  // A heavy arm is mostly forearm.
  const down = 120 * Math.min(1, Math.max(0, (over - 1.2) / 0.5)), l: [number, number] = [(650 - down) * length, (720 + down) * length], swing = between(0.2, 0.5);
  const ends = (v: number, fist: number, claw: number): Arm['end'] => (v < fist ? 'fist' : v < fist + claw ? 'claw' : 'club');
  const heavyEnd: Arm['end'] = of({ arm: ends(next(), 0.45, 0.33), legs: claws ? 'claw' : 'hand', width: 'claw', fins: 'hand', reach: 'fist', trunks: ends(next(), 0.45, 0.2) } as Record<Theme, Arm['end']>, armsOf);
  const gap = of({ arm: between(0.3, 0.4), legs: between(0.65, 0.85), width: between(0.28, 0.36), fins: between(0.8, 0.95), reach: between(0.7, 0.88), trunks: between(0.48, 0.66) }, armsOf);
  const bell = reach || chance(0.2) ? 'bell' as const : 'gauntlet' as const, fit = { hand: 1.3, fist: FIST * over, claw: 0.8, club: 0.74 };
  const heavy = burdened
    ? { ...arm(strong, over, l, 0, 0, 'claw', strong * between(1.12, 1.34), seams[0], { grip: 0.25 }), upper: [110, -l[0] * 0.97, 60] as P3, fore: [10, -l[1] * 0.96, 190 * between(0.9, 1.05)] as P3 }
    : armsOf === 'width'
    // Held out to the side and folded forward, the way a fiddler crab carries its claw.
    ? { ...arm(strong, over, l, 0, 0, 'claw', strong * between(1.12, 1.34), seams[0], { grip: 0.1 }), upper: [330, -60, 260] as P3, fore: [-110, -230, 560 * between(0.9, 1.05)] as P3 }
    : arm(strong, over, l, between(0.24, 0.36), swing, heavyEnd, strong * fit[heavyEnd], seams[0], reach ? { leans: true, forearm: bell } : { forearm: bell });
  const thin = strong * gap, thinEnd: Arm['end'] = armsOf === 'width' ? 'claw' : reach ? heavyEnd : chance(0.85) ? 'hand' : 'claw';
  const thinLength: [number, number] = armsOf === 'width' ? [l[0] * 0.55, l[1] * 0.5] : [l[0] * mix(0.84, 1, gap), l[1] * mix(0.84, 1, gap)];
  const light = arm(thin, mix(1, over, gap * gap), thinLength, armsOf === 'width' ? 0.8 : between(0.16, 0.3), armsOf === 'width' ? 0.2 : reach ? -swing * 0.5 : -swing, thinEnd, thin * (thinEnd === 'hand' ? 1.15 : thinEnd === 'fist' ? FIST * mix(1, over, gap * gap) : 0.8), seams[1], reach ? { leans: true, forearm: bell } : {});

  // The free arm is thrown out and back as a counterweight.
  if (burdened) { light.upper = [l[0] * 0.66, -l[0] * 0.36, -l[0] * 0.2]; light.fore = [l[1] * 0.5, -l[1] * 0.42, l[1] * 0.16]; }

  // ---- Shoulders. A tall fin stands over the light arm, to balance the heavy one; two fins are never the same height.
  const tall = between(0.95, 1.25) * (topsOf === 'fins' ? 1.2 : 1), stump = (s: number): Shoulder => ({ kind: 'stump', size: [s, s * between(0.85, 0.95), s] });
  const fin = (h: number, w: number, lean: number): Shoulder => ({ kind: 'fin', size: [w, h, w], lean, splay: between(-0.14, -0.02) });
  const [first, over2]: [Shoulder, Shoulder] = of<() => [Shoulder, Shoulder]>({
    // The big arm is answered by a tall fin, capped by a great stump, left as the only covered one, or given the fin itself.
    arm: () => pick<() => [Shoulder, Shoulder]>(
      () => [stump(mix(0.95, 1.2, bulk)), fin(tall, between(0.9, 1.05), between(-0.1, 0.12))],
      () => [stump(between(1.35, 1.55)), { kind: 'bare' }],
      () => [stump(between(1.1, 1.25)), stump(between(0.7, 0.8))],
      () => [fin(tall * between(0.6, 0.75), 1.3, between(-0.3, -0.15)), stump(between(0.75, 0.9))],
    )(),
    legs: () => [stump(between(0.72, 0.85)), chance(0.5) ? { kind: 'bare' } : stump(0.6)],
    width: () => [{ kind: 'bare' }, { kind: 'bare' }],
    // Four ways to wear them (swept much further back, the cup tears where the arm comes through): a pair of uneven towers, a pair swept back, one huge one, or one up and one swept.
    fins: () => pick<() => [Shoulder, Shoulder]>(
      () => [fin(tall * between(0.55, 0.75), 0.9, 0.12), fin(tall, 1, 0.18)],
      () => [fin(tall * between(0.6, 0.75), 1.15, -0.34), fin(tall * 0.95, 1.1, -0.26)],
      () => [stump(between(0.8, 0.95)), fin(tall * 1.25, 1.3, between(0, 0.15))],
      () => [fin(tall * 0.6, 1.2, -0.36), fin(tall * 1.1, 1, 0.16)],
    )(),
    reach: () => [stump(between(1.15, 1.35)), chance(0.35) ? fin(between(0.6, 0.8), 0.95, -0.36) : stump(between(0.85, 1))],
    trunks: () => [stump(between(1.3, 1.5)), chance(0.3) ? fin(between(0.7, 0.9), 1.05, 0) : stump(between(0.9, 1.1))],
  }, topsOf)();
  // An arm held straight out to the side leaves no room for a fin above it.
  // A heavy arm hangs from a dome, and only that one: the other side stays small to set it off.
  const domed = first.kind === 'stump' && over > 1.45 && armsOf !== 'width', wide1 = Math.max(1.2, first.size?.[0] ?? 1, heavy.k * 0.92);
  const over1: Shoulder = armsOf === 'width' && first.kind === 'fin' ? stump(1) : domed ? { ...first, dome: 1, size: [wide1, wide1 * 0.92, wide1] } : first;

  // ---- The shield: carried high by the upright, sunk into the heavy, hung forward by the stooped.
  const face = between(0.9, 1.1), head: Design['head'] = theme === 'width'
    ? { size: [between(1.5, 1.8), 0.85, 1.05], move: [0, 0, 172], pitch: 0.02, upright: -178, sunk: 112 }
    : theme === 'trunks' ? { size: [between(1.15, 1.35), 0.95, 1.1], move: [0, 0, 107 * chest[2]], pitch: 0.1, upright: -110, sunk: 116 }
      : stoop < -0.08 ? { size: [face * 0.95, face * between(1, 1.15), face * 0.95], move: [0, 0, 10], pitch: 0.05, upright: between(50, 95) }
        : { size: [mix(0.95, 1.2, bulk), mix(0.95, 1.15, bulk), 1.02], move: [0, 30 - stoop * 70, 40 - stoop * 90], pitch: 0.12 + stoop * 0.45 };

  const [left, right] = two({ arm: heavy, shoulder: over1 }, { arm: light, shoulder: over2 }), forward = rightHeavy ? 'left' as const : 'right' as const;
  // One red patch: on the leg that steps forward, or on the heavy forearm when that's what the mech is about.
  const marked = armsOf === 'width' || ((armsOf === 'arm' || armsOf === 'fins') && chance(0.4)) ? `${rightHeavy ? 'right' : 'left'} forearm` as const : `${forward} shin` as const;
  // Everything leans toward its heavier arm, by as much as that arm outweighs the other for the size of the body. A wide body
  // on bent legs carries it better, and fists on the ground carry themselves.
  const lean = between(0.26, 0.36), excess = (heavy.k ** 2 * heavy.big - light.k ** 2 * light.big) / (chest[0] * chest[1] * chest[2]);
  const sag = burdened ? lean : reach ? 0 : Math.min(0.28, excess * (theme === 'width' ? 0.06 : 0.13)), tilt = sag < 0.03 ? 0 : sag;
  if (tilt && !burdened) {
    // The far leg braces out as the body goes over, and the free arm lifts away from it.
    const f = rightHeavy ? 0 : 1, t = tilt / 0.3, [x, y, z] = light.upper, [a, b, c] = light.fore;
    stance[f] += 210 * size * t;
    // A club that heavy hangs; it isn't held out in front.
    if ((heavy.end === 'club' || heavy.end === 'fist') && tilt > 0.12) for (const v of [heavy.upper, heavy.fore]) { const long = Math.hypot(...v); v[2] *= 1 - 0.75 * t; v[1] = -Math.sqrt(long ** 2 - v[0] ** 2 - v[2] ** 2); }
    if (theme !== 'width') { light.upper = [x + l[0] * 0.42 * t, y * (1 - 0.3 * t), z]; light.fore = [a + l[1] * 0.3 * t, b * (1 - 0.14 * t), c]; }
  }
  if (burdened) { const [h, f] = rightHeavy ? [1, 0] : [0, 1]; stance[h] = inner + 20 * size; stance[f] = inner + 300 * size; stride[h] = 130 * size; stride[f] = -90 * size; toes[f] += f ? -14 : 14; }
  // Add-ons roll their own dice, so adding one never changes the mech under it.
  const extra = dice(seed * 31 + 7), finned = [left, right].some((s) => s.shoulder.kind === 'fin');
  // A lone tank standing up reads as a chimney, so it is always slung low. A wide flat body carries a fan of them from under the back of its shell.
  const t = { pair: extra.chance(0.6), size: extra.between(0.85, 1.2), raised: extra.chance(0.5), up: extra.between(0.8, 1.1), slung: extra.between(2.5, 2.8), splay: extra.between(0.15, 0.35) };
  const tanks: Design['tanks'] = !finned && extra.chance(0.5) ? theme === 'width' ? { count: t.pair ? 6 : 5, size: t.size, rake: t.slung, splay: t.splay, fan: true } : { count: t.pair ? 2 : 1, size: t.size, rake: t.raised && t.pair ? t.up : t.slung, splay: t.splay } : undefined;
  // Antennas want the sky to themselves: not beside a fin, raised tanks or the crab's flat shell.
  const aerial = { has: extra.chance(0.45), tall: extra.between(1000, 1400), short: extra.between(0.55, 0.9), rake: extra.between(0.15, 0.5), splay: extra.between(0.72, 0.85), flip: extra.chance(0.5) };
  const antennas: Design['antennas'] = aerial.has && !finned && theme !== 'width' && !(tanks && tanks.rake < 1.5) ? { long: aerial.flip ? [aerial.tall, aerial.tall * aerial.short] : [aerial.tall * aerial.short, aerial.tall], rake: aerial.rake, splay: aerial.splay } : undefined;
  const hem = { has: extra.chance(0.4), long: extra.between(0.8, 1.2), flare: extra.between(0.1, 0.22) };
  const skirt: Design['skirt'] = hem.has ? { long: hem.long, flare: hem.flare } : undefined;
  const lap = { has: extra.chance(0.45), long: extra.between(0.9, 1.25) };
  const overlays: Design['overlays'] = lap.has ? { long: lap.long } : undefined;
  const guard = { has: extra.chance(0.3), tall: extra.between(0.95, 1.3), wide: extra.between(0.85, 1.15) };
  const shield: Design['shield'] = guard.has ? { tall: guard.tall, wide: guard.wide } : undefined;
  return settled(fitted({
    machined: true, tanks, antennas, skirt, overlays, shield,
    theme, from: borrowed && `${borrowed} of ${from}`, number: String(((seed % 100) + 100) % 100).padStart(2, '0'), accent: marked, left, right, pelvis, head,
    legs: { kind, size, thick, thigh, foot, bend: burdened ? 0.86 : bend, stance, stride, toes, seam: pick(0, 1, 2) },
    waist: range({ arm: [0.8, 1.4], legs: [0.9, 1.5], width: [0.28, 0.4], fins: [1.4, 2.1], reach: [0.7, 1], trunks: [0.45, 0.7] }),
    chest: { shape, size: chest, tilt: rightHeavy ? tilt : -tilt, stoop: burdened ? 0.12 : stoop, spread: of({ arm: 0.96, legs: 0.84, width: 0.92, fins: 0.87, reach: 0.85, trunks: 0.88 }) + next() * 0.04, drop: theme === 'width' ? 20 : 0 },
  }, tilt > 0.12 && heavy.end === 'claw' && (burdened || armsOf !== 'width') ? (rightHeavy ? 'right' : 'left') : undefined));
}
/** Which side each add-on goes on depends on the arms and shoulders. It's decided here, once, from the mech as designed: partway through a change its arms are other sizes, and nothing may swap sides or come and go then. */
function settled<T extends Design>(d: T): T {
  const weight = (n: 'left' | 'right') => d[n].arm.k * d[n].arm.big, light = weight('left') <= weight('right') ? 'left' : 'right';
  const plated = (n: 'left' | 'right') => d[n].shoulder.kind === 'stump' && (d[n].shoulder.dome ?? 0) < 0.5 && d[n].arm.end !== 'claw';
  return {
    ...d,
    tanks: d.tanks && { ...d.tanks, heavy: weight('right') > weight('left') ? -1 : 1 },
    overlays: d.overlays && { ...d.overlays, on: [plated('left'), plated('right')] },
    shield: d.shield && d[light].arm.end !== 'club' ? { ...d.shield, side: light } : undefined,
  };
}

// ---- Fitting -------------------------------------------------------------------------------------------------
type Bone = { a: P3; b: P3; r: number };
const along = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** How far apart two limbs are, by walking along both. */
const between = (p: Bone, q: Bone) => {
  let least = Infinity;
  for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) { const a = along(p.a, p.b, i / 10), b = along(q.a, q.b, j / 10); least = Math.min(least, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }
  return least - p.r - q.r;
};
export const REACH = { hand: 415, fist: 206, claw: 480, club: 575 }, GIRTH = { hand: 85, fist: 125, claw: 150, club: 135 };

export function bones(d: Design, step?: Step) {
  const j = rig(d, step), g = d.legs.size, w = g * d.legs.thick, calf = { clasp: 112, column: 165, hoof: 116 }[d.legs.kind ?? 'clasp'];
  return (['left', 'right'] as const).map((n) => {
    const s = j[n], { arm } = d[n], knee = kneeBetween(s.hip, s.ankle, g), t = (s.toe * Math.PI) / 180, f = g * d.legs.foot;
    const { end } = arm, l = Math.hypot(s.wrist[0] - s.elbow[0], s.wrist[1] - s.elbow[1], s.wrist[2] - s.elbow[2]), dir = along([0, 0, 0], [s.wrist[0] - s.elbow[0], s.wrist[1] - s.elbow[1], s.wrist[2] - s.elbow[2]], 1 / l);
    const tip: P3 = [s.wrist[0] + dir[0] * REACH[end] * arm.size, s.wrist[1] + dir[1] * REACH[end] * arm.size, s.wrist[2] + dir[2] * REACH[end] * arm.size];
    return {
      /** A thick calf flares outwards, and is slimmer on the side that faces the other leg. */
      slim: d.legs.kind === 'column' ? 0.84 : 1,
      tip: tip[1] - (end === 'club' ? 30 * arm.size : 0), fist: !!arm.leans, limit: Math.hypot(s.hip[0] - s.ankle[0], s.hip[1] - s.ankle[1], s.hip[2] - s.ankle[2]) / ((590 + 595) * g),
      leg: [{ a: s.hip, b: knee, r: 105 * w * (d.legs.thigh ?? 1) }, { a: knee, b: s.ankle, r: calf * w }, { a: s.ankle, b: [s.ankle[0] + Math.sin(t) * 220 * f, 60, s.ankle[2] + Math.cos(t) * 220 * f] as P3, r: 95 * f }] as Bone[],
      arm: [{ a: along(s.elbow, s.wrist, 0.05), b: s.wrist, r: 112 * arm.k * arm.big }, { a: s.wrist, b: tip, r: GIRTH[end] * arm.size }] as Bone[],
      upper: { a: along(s.shoulder, s.elbow, 0.5), b: s.elbow, r: 95 * arm.k } as Bone,
    };
  });
}

/** The room between the legs, and between each arm and the legs. */
export const clearance = (both: ReturnType<typeof bones>) => {
  let legs = Infinity;
  const [p, q] = both.map((s) => s.leg.slice(1).map((b, i) => (i ? b : { ...b, r: b.r * s.slim })));
  for (const a of p) for (const b of q) legs = Math.min(legs, between(a, b));
  return { legs, arms: both.map((s) => Math.min(...s.arm.flatMap((a) => both.flatMap((o) => o.leg.map((b) => between(a, b)))))) };
};

/** What's wrong with a design, in words; empty when it can stand, walk and swing its arms. */
export function faults(d: Design): string[] {
  const out: string[] = [], both = bones(d);
  both.forEach((s, i) => {
    const n = i ? 'right' : 'left';
    if (s.limit > 0.992) out.push(`${n} leg can't reach its foot`);
    if (s.tip < (s.fist ? -4 : 25)) out.push(`${n} arm in the ground`);
    if (s.arm.some((a) => both.some((o) => o.leg.some((b) => between(a, b) < 0)))) out.push(`${n} arm through a leg`);
  });
  if (both[0].leg.slice(1).some((a) => both[1].leg.slice(1).some((b) => between(a, b) < 0))) out.push('legs through each other');
  return out;
}

/** Adjusts a design until it stands: feet under the weight and within reach, arms clear of the legs and off the ground. */
function fitted<T extends Design>(d: T, drags?: 'left' | 'right'): T {
  // The weight sits ahead of the hips as the body stoops and the heavy arm swings forward, so both feet follow it.
  const j = rig(d), chestAt = along(j.left.shoulder, j.right.shoulder, 0.5), load = (n: 'left' | 'right') => d[n].arm.k ** 2 * d[n].arm.big * 0.5;
  const body = d.chest.size[0] * d.chest.size[1] * d.chest.size[2] * 2.4, a = load('left'), b = load('right');
  const weight = (chestAt[2] * 0.75 * body + j.left.wrist[2] * a + j.right.wrist[2] * b - 110 * 2) / (body + a + b + 2), feet = -110 + (d.legs.stride[0] + d.legs.stride[1]) / 2 + 60 * d.legs.foot * d.legs.size;
  const shift = Math.max(-120, Math.min(170, (weight - feet) * 0.7)) * d.legs.size;
  d.legs.stride = [d.legs.stride[0] + shift, d.legs.stride[1] + shift];
  for (let i = 0; i < 40 && bones(d).some((s) => s.limit > 0.985); i++) { d.legs.stride = [d.legs.stride[0] * 0.94, d.legs.stride[1] * 0.94]; d.legs.bend *= 0.997; }
  for (let i = 0; i < 40; i++) {
    const [p, q] = bones(d);
    if (!p.leg.slice(1).some((x) => q.leg.slice(1).some((y) => between(x, y) < 12))) break;
    d.legs.stance = [d.legs.stance[0] + 8, d.legs.stance[1] + 8];
  }
  // A claw that already hangs near the ground is let down onto it.
  const planted = drags && bones(d)[drags === 'right' ? 1 : 0].tip < 260 ? drags : undefined;
  for (let i = 0; i < 160; i++) {
    const all = bones(d); let moved = false;
    (['left', 'right'] as const).forEach((n, k) => {
      const s = all[k], arm = d[n].arm, short = (v: P3, by: number): P3 => [v[0], v[1] * by, v[2] * by];
      // A dragged claw rests its points on the ground.
      const dragged = n === planted, want = s.fist ? 0 : dragged ? 36 : 60 * d.legs.size;
      if (s.tip < want) { const by = s.fist || dragged ? 0.994 : 0.975; arm.upper = short(arm.upper, by); arm.fore = short(arm.fore, by); moved = true; if (i > 14 && !s.fist && !dragged) arm.size *= 0.985; }
      if (s.arm.some((x) => all.some((o) => o.leg.some((y) => between(x, y) < 26)))) { arm.upper = [arm.upper[0] + 16, arm.upper[1], arm.upper[2]]; arm.fore = [arm.fore[0] + 5, arm.fore[1], arm.fore[2]]; moved = true; }
      // A fist carries weight, so it comes down to the ground.
      if ((s.fist && s.tip > 10) || (dragged && s.tip > 46)) { arm.upper = short(arm.upper, 1.004); arm.fore = short(arm.fore, 1.004); moved = true; }
    });
    if (!moved) break;
  }
  return d;
}
