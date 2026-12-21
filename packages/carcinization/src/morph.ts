// Partway from one mech to another: their proportions and their steps blended. Each keeps its own kinds of part, so both
// can be drawn at the same in-between size and in the same place, and one can take over from the other.
import type { Arm, Design } from './designs';
import { carriage, HOME, type Step } from './body';
import type { P3 } from './limb';
import { arrival, ease, travel } from './track';

const mix = (a: number, b: number, t: number) => a + (b - a) * t, mix3 = (a: P3, b: P3, t: number) => a.map((v, i) => mix(v, b[i], t)) as P3;
/** How far through a change the mech is when the wave gets to its shoulders, and to its wrists. */
const TURN = arrival(0.42), WRIST = arrival(0.82);
/** Where the neck comes through the shell for each way of carrying a head, as an angle round the top of the chest: 0 is straight up, and a quarter turn is straight ahead. */
const THROUGH = { up: -0.05, sunk: 1, hung: 1.85 };
/** The track a head needs to get from one way of being carried to another, if it does: where it runs, and half its width as the shell was drawn. */
export function trackFor(a: Design, b: Design) {
  const ends = [THROUGH[carriage(a.head)], THROUGH[carriage(b.head)]].sort((p, q) => p - q);
  return ends[0] === ends[1] ? undefined : { from: ends[0], to: ends[1], half: 66 / Math.min(a.chest.size[0], b.chest.size[0]) };
}
/** From one direction and length to another, swinging round rather than cutting across. */
function swing(a: P3, b: P3, t: number): P3 {
  const la = Math.hypot(...a), lb = Math.hypot(...b), dot = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb))), angle = Math.acos(dot), l = mix(la, lb, t);
  if (angle < 1e-3) return mix3(a, b, t);
  const u = Math.sin((1 - t) * angle) / Math.sin(angle) / la, v = Math.sin(t * angle) / Math.sin(angle) / lb;
  return a.map((x, i) => (x * u + b[i] * v) * l) as P3;
}

/** Two designs with the same proportions, `t` of the way from a to b: the first made of a's parts and the second of b's. */
export function between(a: Design, b: Design, t: number): [Design, Design] {
  const size = mix(a.legs.size, b.legs.size, t), both = (of: (d: Design) => number) => mix(of(a), of(b), t), each = (of: (d: Design) => number) => mix(of(a) * a.legs.size, of(b) * b.legs.size, t) / size;
  const pair = (of: (d: Design) => [number, number]) => [0, 1].map((i) => mix(of(a)[i], of(b)[i], t)) as [number, number];
  const side = (own: Design, n: 'left' | 'right') => {
    const other = own === a ? b : a, A = a[n].arm, B = b[n].arm, k = mix(A.k, B.k, t), mine = own[n], theirs = other[n], same = mine.arm.end === theirs.arm.end, to = own === a ? t : 1 - t;
    const arm: Arm = {
      ...mine.arm, k, big: mix(A.big, B.big, t), upper: swing(A.upper, B.upper, t), fore: swing(A.fore, B.fore, t),
      // An ending of another kind keeps its size for the arm it's on, but draws in to be replaced, so the two are about as long.
      size: same ? mix(mine.arm.size, theirs.arm.size, to) : ((mine.arm.size * k) / mine.arm.k) * (1 - 0.5 * (own === a ? ease(t / WRIST) : 1 - ease((t - WRIST) / (1 - WRIST)))), grip: same ? mix(mine.arm.grip ?? 0, theirs.arm.grip ?? 0, to) : mine.arm.grip,
    };
    const s = mine.shoulder, o = theirs.shoulder, alike = s.kind === o.kind, at = (d: Design) => (d[n].shoulder.kind === 'stump' ? HOME.stumpAt : HOME.finAt);
    // A shoulder that gives way to another kind draws in to do it, and the other grows out from there.
    const gone = own === a ? ease(t / TURN) : 1 - ease((t - TURN) / (1 - TURN) / 0.9), small = s.size ?? [1, 1, 1], drawn: P3 = o.kind === 'bare' ? [1 - gone * 0.92, 1 - gone * 0.92, 1 - gone * 0.92] : s.kind === 'fin' ? [1 - gone * 0.35, 1 - gone * 0.74, 1 - gone * 0.35] : [1 - gone * 0.3, 1 - gone * 0.3, 1 - gone * 0.3];
    return { arm, shoulder: { ...s, home: mix3(at(a), at(b), t), ...(!alike ? { size: small.map((v, i) => v * drawn[i]) as P3 } : { size: mix3(s.size ?? [1, 1, 1], o.size ?? [1, 1, 1], to), dome: mix(s.dome ?? 0, o.dome ?? 0, to), lean: mix(s.lean ?? 0, o.lean ?? 0, to), splay: mix(s.splay ?? 0, o.splay ?? 0, to) }) } };
  };
  const made = (own: Design): Design => ({
    ...own,
    legs: { ...own.legs, size, thick: each((d) => d.legs.thick), thigh: each((d) => d.legs.thick * (d.legs.thigh ?? 1)) / each((d) => d.legs.thick), foot: each((d) => d.legs.foot), bend: both((d) => d.legs.bend), stance: pair((d) => d.legs.stance), stride: pair((d) => d.legs.stride), toes: pair((d) => d.legs.toes) },
    pelvis: mix3(a.pelvis, b.pelvis, t), waist: both((d) => d.waist),
    chest: { ...own.chest, size: mix3(a.chest.size, b.chest.size, t), stoop: both((d) => d.chest.stoop), spread: both((d) => d.chest.spread), drop: both((d) => d.chest.drop), tilt: both((d) => d.chest.tilt ?? 0) },
    head: { ...own.head, size: mix3(a.head.size, b.head.size, t), pitch: both((d) => d.head.pitch), between: { a: a.head, b: b.head, t: carriage(a.head) === carriage(b.head) ? t : travel(t) } },
    left: side(own, 'left'), right: side(own, 'right'),
    // Two pairs of antennas stand the same way and as long as each other all through, so one pair can take the other's place.
    antennas: own.antennas && { ...own.antennas, made: own.antennas.made ?? own.antennas.long, ...(a.antennas && b.antennas ? { long: pair((d) => d.antennas!.long), rake: both((d) => d.antennas!.rake), splay: both((d) => d.antennas!.splay) } : {}) },
  });
  return [made(a), made(b)];
}

/** The same for a moment of their walks. Legs that can reach in both can reach all the way between. */
export function stepBetween(a: Step, b: Step, t: number): Step {
  const foot = (n: 'left' | 'right') => ({ at: mix3(a.feet[n].at, b.feet[n].at, t), pitch: mix(a.feet[n].pitch, b.feet[n].pitch, t), toe: mix(a.feet[n].toe, b.feet[n].toe, t), flex: mix(a.feet[n].flex, b.feet[n].flex, t) });
  const arm = (n: 'left' | 'right') => ({ upper: swing(a.arms[n].upper, b.arms[n].upper, t), fore: swing(a.arms[n].fore, b.arms[n].fore, t) });
  return {
    hips: mix3(a.hips, b.hips, t), yaw: mix(a.yaw, b.yaw, t), roll: mix(a.roll, b.roll, t),
    chest: { yaw: mix(a.chest.yaw, b.chest.yaw, t), roll: mix(a.chest.roll, b.chest.roll, t), pitch: mix(a.chest.pitch, b.chest.pitch, t) },
    feet: { left: foot('left'), right: foot('right') }, arms: { left: arm('left'), right: arm('right') },
  };
}
