// How a design walks: where its joints are at any moment of one full stride, worked out from its own proportions. The
// feet stay put on the ground while they carry it, roll off the toe and swing through; the rest of the body answers.
import type { Design } from './designs';
import type { P3 } from './limb';
import { rig, SHIN, SOLE, THIGH, type Step } from './body';
import { bones, clearance, REACH } from './rules';

const { PI, cos, sin, hypot, max, min } = Math, TURN = PI * 2, SIDES = ['left', 'right'] as const;
/** How much of its stride each foot spends on the ground. */
const DOWN = 0.62;
const ease = (t: number) => t * t * (3 - 2 * t), part = (t: number, a: number, b: number) => max(0, min(1, (t - a) / (b - a))), wrap = (t: number) => t - Math.floor(t);

/** How each foot rolls: its heel, the ball it goes over and the tip of its toes, all from the ankle forward, how high in the foot the ball is, how far the heel comes up, and whether its toes bend. */
const ROLLS = { clasp: { heel: -142, tip: 296, ball: 150, high: 20, push: 0.78, bends: true }, column: { heel: -152, tip: 222, ball: 205, high: 0, push: 0.26, bends: false }, hoof: { heel: -82, tip: 178, ball: 165, high: 0, push: 0.42, bends: false } };
type Roll = (typeof ROLLS)['clasp'];

/** A foot through its stride, 0 to 1 from when it lands: forward, up, how far its heel is raised and how far its toes bend up. */
function foot(u: number, stride: number, size: number, lift: number, { heel, tip, ball, high, push, bends } = ROLLS.clasp as Roll) {
  const roll = (s: number) => -0.16 * (1 - ease(part(s, 0, 0.16))) + push * part(s, 0.52, 1) ** 1.8;
  // On the ground the ankle turns about the heel or the ball, whichever is down.
  const on = (s: number) => {
    const p = roll(s), b = (p > 0 ? ball : heel) * size, h = (p > 0 ? high : 0) * size, up = SOLE * size - h;
    // The toes land just after the heel does, then stay flat while it comes up.
    return { z: stride * (0.5 - s) + b + up * sin(p) - b * cos(p), y: h + up * cos(p) + b * sin(p), pitch: p, flex: bends ? max(0, p) + 0.2 * (1 - ease(part(s, 0.04, 0.22))) : 0 };
  };
  if (u < DOWN) return on(u / DOWN);
  const t = (u - DOWN) / (1 - DOWN), a = on(1), b = on(0), speed = (-stride / DOWN) * (1 - DOWN), t2 = t * t, t3 = t2 * t;
  const swung = {
    z: (2 * t3 - 3 * t2 + 1) * a.z + (t3 - 2 * t2 + t) * speed + (3 * t2 - 2 * t3) * b.z + (t3 - t2) * speed,
    y: a.y + (b.y - a.y) * ease(t) + lift * sin(PI * t ** 0.85) ** 1.4, pitch: a.pitch * (1 - ease(part(t, 0, 0.6))) + b.pitch * ease(part(t, 0.5, 1)),
    // Let go, they spring down and trail, then lift to clear the ground.
    flex: bends ? a.flex * (1 - ease(part(t, 0, 0.26))) - 0.26 * sin(PI * part(t, 0.06, 0.6)) + b.flex * ease(part(t, 0.5, 0.9)) : 0,
  };
  // High enough for whatever hangs lowest to clear the ground.
  const p = swung.pitch, q = p - swung.flex, toes = (SOLE - high) * cos(p) + ball * sin(p) + high * cos(q) + (tip - ball) * sin(q), back = SOLE * cos(p) + heel * sin(p);
  swung.y = max(swung.y, size * toes, size * back);
  return swung;
}
const about = ([x, y, z]: P3, a: number): P3 => [x, y * cos(a) - z * sin(a), y * sin(a) + z * cos(a)];
const len = (v: P3) => hypot(...v), minus = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Eases into a floor at 0 instead of stopping dead at it: well above it nothing changes, and `soft` is how far off it starts to tell. */
const eased = (v: number, soft: number) => (v > soft * 12 ? v : soft * Math.log1p(Math.exp(v / soft)));
/** The part of `v` that's square to `dir`. */
const square = (v: P3, dir: P3) => { const dot = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]; return v.map((c, i) => c - dir[i] * dot) as P3; };

/** Where the elbow goes for a hand that has to be somewhere, kept on the side that `side` points to. It never locks straight, as an elbow snaps on its way in and out of that. */
function reach(shoulder: P3, want: P3, u: number, f: number, side: P3): { upper: P3; fore: P3 } {
  const gap = minus(want, shoulder), far = len(gap), full = (u + f) * 0.995, d = full - eased(full - far, full * 0.012), dir = gap.map((v) => v / far) as P3;
  const along = (u * u - f * f + d * d) / (2 * d), out = Math.sqrt(max(0, u * u - along * along)), pole = square(side, dir), l = len(pole) || 1;
  const up = dir.map((v, i) => v * along + (pole[i] / l) * out) as P3;
  return { upper: up, fore: dir.map((v, i) => v * d - up[i]) as P3 };
}

/** A planted fist through its stride, 0 to 1 from when it lands: forward and up. It's set down and picked up gently. */
function plant(u: number, stride: number, lift: number) {
  if (u < DOWN) return { z: stride * (0.5 - u / DOWN), y: 0 };
  const t = (u - DOWN) / (1 - DOWN), speed = (-stride / DOWN) * (1 - DOWN), t2 = t * t, t3 = t2 * t;
  return { z: (stride / 2) * (6 * t2 - 4 * t3 - 1) + (2 * t3 - 3 * t2 + t) * speed, y: lift * sin(PI * t) ** 2 };
}

/** One design's walk: its pace, and its joints at any point of the stride. */
export function walk(d: Design): { seconds: number; stride: number; at: (phase: number) => Step } {
  const g = d.legs.size, size = g * d.legs.foot, leg = (SHIN + THIGH) * g, rest = rig(d), middle = -110 + (d.legs.stride[0] + d.legs.stride[1]) / 2;
  const fists = SIDES.map((n) => !!d[n].arm.leans), weigh = SIDES.map((n) => d[n].arm.k ** 2 * d[n].arm.big);
  const toe = SIDES.map((_, i) => d.legs.toes[i] * 0.6);
  // Long legs take longer strides than their length alone would give them.
  let stride = leg * (0.6 + 0.14 * ease(part(g, 1, 1.4))) * 1.3, apart = max(95 * size, (Math.abs(d.legs.stance[0]) + Math.abs(d.legs.stance[1])) * 0.36) * 1.75, base = rest.left.hip[1] * 0.5 + rest.right.hip[1] * 0.5;
  // Feet set wide give a walk its weight, but never so wide that the legs bow: a thick leg stands nearly straight under its hip.
  apart = min(apart, 135 * d.pelvis[0] + leg * (0.15 - 0.12 * ease(part(d.legs.thick, 0.8, 1.3))));
  const low = bones(d).map((s) => min(s.tip, 40));
  // An arm light enough to swing freely hangs under its shoulder, whichever way it was held while the mech stood. A heavy one keeps its pose.
  const kept = weigh.map((w) => ease(part(w, 0.9, 1.9))), tilt = (v: P3) => Math.atan2(v[2], -v[1]);
  const hung = SIDES.map((n, i) => { const { upper, fore } = d[n].arm, k = 1 - kept[i]; return { upper: about(upper, (tilt(upper) + 0.04) * k), fore: about(fore, (tilt(fore) - 0.2) * k) }; });
  // The way each elbow points.
  const sides = SIDES.map((n, i) => { const { upper, fore } = fists[i] ? d[n].arm : hung[i], out = fists[i] && i ? -1 : 1, v = [upper[0] * out, upper[1], upper[2]] as P3, all = [v[0] + fore[0] * out, v[1] + fore[1], v[2] + fore[2]] as P3, l = len(all), p = square(v, all.map((c) => c / l) as P3); return len(p) < 1 ? ([0, 0, -1] as P3) : p; });
  // One held out in front sways a little below that, so it never covers the head.
  const ahead = hung.map((h) => ease(part(tilt(h.fore), 0.8, 1.15)));
  const wide = [0, 0], calm = [1, 1], bob = 0.03 * leg, sway = () => apart * 0.32, mid = DOWN / 2;
  // It leans into its walk on bent knees, unless its arms hang too low for that (`keen`, 0 to 1). One that's already bent over has less left to lean.
  let keen = 1, folded = 0;
  const lean = 0.34 * (1 - ease(part(d.chest.stoop, 0, 0.45)));

  const at = (phase: number): Step => {
    const c = cos(TURN * phase), over = cos(TURN * (phase - mid)), up = cos(2 * TURN * (phase - mid));
    const feet = SIDES.map((_, i) => { const f = foot(wrap(phase + i * 0.5), stride, size, 0.085 * leg, ROLLS[d.legs.kind ?? 'clasp']); return { at: [(i ? -1 : 1) * apart, f.y, middle + f.z] as P3, pitch: f.pitch, toe: toe[i], flex: f.flex }; });
    const step: Step = {
      hips: [sway() * over, base + bob * up, -110 + 0.012 * leg * sin(2 * TURN * (phase - mid))], yaw: -0.33 * c, roll: 0.095 * over,
      chest: { yaw: 0.44 * c, roll: -0.165 * over, pitch: lean * keen + 0.048 * sin(2 * TURN * (phase - mid)) }, feet: { left: feet[0], right: feet[1] }, arms: { left: d.left.arm, right: d.right.arm },
    };
    const j = rig(d, step);
    SIDES.forEach((n, i) => {
      const { upper, fore } = d[n].arm, out = i ? -1 : 1;
      if (fists[i]) {
        // A fist that carries weight walks too, in step with the foot across from it, and covers the same ground.
        const h = plant(wrap(phase + (i ? 0 : 0.5)), stride, 0.07 * leg), w = rest[n].wrist;
        const got = reach(j[n].shoulder, [w[0] + out * wide[i] * len(fore), w[1] + h.y, w[2] + h.z], len(upper), len(fore), sides[i]);
        step.arms[n] = { upper: [got.upper[0] * out, got.upper[1], got.upper[2]], fore: [got.fore[0] * out, got.fore[1], got.fore[2]] };
        return;
      }
      const hang = hung[i];
      // The others swing against the leg on their own side, the heavy ones hardly at all and a little late.
      const loose = ((0.72 * calm[i]) / (1 + weigh[i] * 0.6)) * (1 - 0.6 * ahead[i]), drop = ahead[i] * loose, late = 0.03 + 0.05 * min(1, weigh[i]), a = out * loose * cos(TURN * (phase - late)), b = out * loose * cos(TURN * (phase - late - 0.07));
      const spread = (v: P3, t: number): P3 => [v[0] * cos(t) - v[1] * sin(t), v[0] * sin(t) + v[1] * cos(t), v[2]];
      step.arms[n] = { upper: spread(about(hang.upper, a + drop), wide[i]), fore: spread(about(hang.fore, a + drop * 1.6 + b * 0.35 - loose * 0.1), wide[i] * 0.6) };
    });
    // A long arm's hand glides just over the ground rather than scrape it, and the elbow gives to let it. It eases in and out of that.
    const b = bones(d, step);
    SIDES.forEach((n, i) => {
      if (fists[i]) return;
      const held = step.arms[n], lift = low[i] + eased(b[i].tip - low[i], 0.05 * leg) - b[i].tip;
      const f = len(held.fore), hand = REACH[d[n].arm.end] * d[n].arm.size, whole = (f + hand) / f, u = len(held.upper);
      const tip = [held.upper[0] + held.fore[0] * whole, held.upper[1] + held.fore[1] * whole + lift, held.upper[2] + held.fore[2] * whole] as P3;
      const got = reach([0, 0, 0], tip, u, f + hand, sides[i]);
      const fore = got.fore.map((v) => v / whole) as P3;
      step.arms[n] = { upper: got.upper, fore };
      folded = max(folded, Math.acos(min(1, (fore[0] * held.fore[0] + fore[1] * held.fore[1] + fore[2] * held.fore[2]) / (len(fore) * f))));
    });
    return step;
  };

  const PHASES = Array.from({ length: 16 }, (_, i) => i / 16);
  // A fist's stride is as long as its arm allows, and the feet keep to it.
  const stands = base;
  const settle = () => {
    // Low enough for both legs to reach the ground all the way through.
    base = stands - 0.09 * keen * leg;
    for (const p of PHASES) { const s = at(p), j = rig(d, s); for (const n of SIDES) { const f = s.feet[n].at, h = j[n].hip, flat = hypot(h[0] - f[0], h[2] - f[2]); base = min(base, base - (h[1] - f[1] - Math.sqrt(max(0, (leg * 0.985) ** 2 - flat ** 2)))); } }
  };
  settle();
  SIDES.forEach((n, i) => {
    if (!fists[i]) return;
    for (let k = 0; k < 12 && stride > leg * 0.3; k++) {
      const s = rig(d, at(0))[n].shoulder, w = rest[n].wrist, most = (len(d[n].arm.upper) + len(d[n].arm.fore)) * 0.995;
      if ([0.5, -0.5].every((e) => hypot(s[0] - w[0], s[1] - w[1], s[2] - w[2] - stride * e) < most)) break;
      stride *= 0.92;
    }
  });
  settle();
  const FINE = Array.from({ length: 48 }, (_, i) => i / 48);
  // The knees pass close by each other, so the feet keep just far enough apart, and the arms clear of the legs: held wider, and if that isn't enough, swung less.
  for (let k = 0; k < 30 && PHASES.some((p) => clearance(bones(d, at(p))).legs < 6); k++) apart *= 1.04;
  settle();
  // An arm folded up to clear the ground hides the mech behind it, so the mech stands taller instead.
  for (const k of [0.75, 0.5, 0.25, 0]) {
    folded = 0;
    for (const p of PHASES) at(p);
    if (folded < 0.35) break;
    keen = k;
    settle();
  }
  for (let k = 0; k < 44; k++) {
    const tight = [false, false];
    for (const p of FINE) clearance(bones(d, at(p))).arms.forEach((c, i) => { if (c < 14) tight[i] = true; });
    if (!tight.some(Boolean)) break;
    tight.forEach((t, i) => { if (t) { wide[i] += 0.025; if (k > 8) calm[i] *= 0.94; } });
  }
  const bulk = d.chest.size[0] * d.chest.size[1] * d.chest.size[2] + weigh[0] * 0.3 + weigh[1] * 0.3;
  return { seconds: (1.35 + 0.18 * min(4, bulk)) * Math.sqrt(stride / 600), stride, at };
}
