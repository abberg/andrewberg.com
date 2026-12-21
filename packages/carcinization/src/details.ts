// Surface detail, and where it belongs. A mech gets three things and no more: one group of ports, on whatever works
// hardest; a small triangle of holes at the top of the panels that carry the limbs; and a few stencilled marks, gathered near the ends of the big
// plain shells. Everything else is left empty, so the detail has something to be seen against. Nothing is smaller than
// a broad brushstroke, or the paint would swallow it.
import type * as THREE from 'three/webgpu';
import type { Design } from './designs';

/** Sizes are in the drawing's units as they end up on the mech, whatever the part is stretched by. Angles go round the limb, and y runs down it. */
/** A short stub with a rolled lip, closed by a cap seated just inside it. `long` is how far it stands out. */
type Port = { at: [angle: number, y: number]; r: number; long: number; /** Out of the closed top instead, at x and z. */ top?: [x: number, z: number]; /** Leans towards the limb's far end, or its near one below 0. */ lean?: number; /** Set into the shell, so it doesn't stand out of it. */ sunk?: boolean };
type Holes = { at: [angle: number, y: number]; r: number };
/** Glyphs in a row: 0-9, ^ a triangle, = lines of small print, - a short block of it, : a pair of ticks, o the mouth of a hole, # a solid red band, / red warning stripes. */
type Mark = { at: [angle: number, y: number]; text: string; tall: number; /** Too big to fit: goes exactly where it's put, over seams and round corners, and is cropped by whatever's in the way. */ over?: boolean; /** Reads down the limb instead of round it. */ turn?: boolean; /** Goes all the way round, repeated as often as it takes. */ round?: boolean };
/** A vent in a closed top, with louvers across it: where the middle of its upper edge is, seen from above, half its width, how far down it runs, and how far the shell swells up to it. */
type Vent = { at: [x: number, z: number]; wide: number; long: number; deep: number; slats: number; rise: number };
export type Dress = { vents?: Vent[]; ports?: Port[]; holes?: Holes[]; marks?: Mark[]; frame?: THREE.Matrix4 };
export const GLYPHS = '0123456789^=-:o#/';
/** The sheet of stencils is this many glyphs across and down. */
export const SHEET = [4, 5];
/** How wide each glyph is, for a height of 1. */
export const WIDE: Record<string, number> = { ...Object.fromEntries([...'0123456789'].map((g) => [g, 0.62])), '^': 1.1, '=': 1.5, '-': 1.5, ':': 0.5, o: 1, '#': 2.2, '/': 3 };

export function details(d: Design): Record<string, Dress> {
  const out: Record<string, Dress> = {}, on = (name: string) => (out[name] ??= {}), weight = (s: 'left' | 'right') => d[s].arm.k * d[s].arm.big;
  const heavy = weight('left') >= weight('right') ? 'left' as const : 'right' as const, light = heavy === 'left' ? 'right' as const : 'left' as const, strong = d[heavy], out1 = heavy === 'left' ? 1 : -1;
  const number = d.number ?? '01', put = (name: string, ...marks: Mark[]) => { on(name).marks = [...(on(name).marks ?? []), ...marks]; };

  // ---- Ports: on the arm if it drives a claw or a club, on the back of a mech that's bent over, or else on a thigh.
  // On the arms and the chest they sit low, so they don't break up the outline.
  const fists = strong.arm.end === 'hand' || strong.arm.end === 'fist';
  const domes = (['left', 'right'] as const).filter((s) => d[s].shoulder.kind === 'stump' && (d[s].shoulder.dome ?? 0) > 0.5);
  if (domes.length) {
    // A dome carries the only one, and a big one, turned to the front.
    for (const s of domes) { const k = d[s].shoulder.size?.[0] ?? 1; on(`${s} stump`).ports = [{ at: [0.35, 185], r: 92 * k, long: 0, sunk: true }]; }
  } else if (!fists && weight(heavy) > 1.35) {
    const k = weight(heavy) / 1.9;
    on(`${heavy} forearm`).ports = [{ at: [0.35, 350], r: 76 * k, long: 40 * k, lean: -0.12 }, { at: [1.2, 170], r: 60 * k, long: 32 * k, lean: -0.12 }];
  } else if (d.chest.stoop > 0.24 && d.head.upright === undefined) {
    // A big one and a small one, side by side with their lips almost touching.
    const [w, , deep] = d.chest.size;
    on('chest').ports = [{ at: [0, 0], top: [out1 * 100, -20], r: 82, long: 55 }, { at: [0, 0], top: [out1 * (100 - 122 / w), -20 + 92 / deep], r: 58, long: 39 }];
  } else {
    on(`${light} thigh`).ports = [{ at: [1.35, 150], r: 56, long: 0, sunk: true }];
  }

  // ---- A louvered vent: in the top of the back, where it's broad enough to leave a big empty shell, on the side with less to carry.
  if (d.chest.size[0] > 1.5) on('chest').vents = [{ at: [-out1 * (215 + 75 * d.head.size[0]), -64], wide: 78, long: 136, deep: 56, slats: 4, rise: 20 }];

  // ---- Holes: always the same small triangle, point up, at the top of a panel. Both thighs wear it in front, and both shoulder caps on their outer sides.
  const caps = (['left', 'right'] as const).filter((s) => d[s].shoulder.kind === 'stump' && (d[s].shoulder.size?.[0] ?? 1) > 0.78).sort((a, b) => (d[b].shoulder.size?.[0] ?? 1) - (d[a].shoulder.size?.[0] ?? 1));
  for (const s of ['left', 'right']) on(`${s} thigh`).holes = [{ at: [0.3, 78], r: 17.5 }];
  for (const s of ['left', 'right'] as const) if (d[s].shoulder.kind === 'stump' && !domes.includes(s)) on(`${s} stump`).holes = [{ at: [1.5, 112], r: 20 * Math.min(1, d[s].shoulder.size?.[0] ?? 1) }];

  // ---- Marks: the number big on the tallest plain shell, a warning where the machine can hurt you, small print at the ends.
  const fins = (['left', 'right'] as const).filter((s) => d[s].shoulder.kind === 'fin').sort((a, b) => (d[b].shoulder.size?.[1] ?? 1) - (d[a].shoulder.size?.[1] ?? 1));
  // A fin is dipped in red at its root. A tall one wears the number down its side as well.
  const high = fins.length ? d[fins[0]].shoulder.size?.[1] ?? 1 : 0;
  if (fins.length) put(`${fins[0]} fin`, { at: [0, 800], text: '#', tall: 260 * Math.min(1, high), round: true });
  if (high > 0.75) put(`${fins[0]} fin`, { at: [1.15, 430], text: number, tall: 270 * Math.min(1, high), over: true, turn: true });
  else if (caps.length) { const dome = domes.includes(caps[0]); put(`${caps[0]} stump`, { at: dome ? [0.98, 160] : [1, 215], text: number, tall: dome ? 210 : 300, over: true }); }
  else put('chest', { at: [(d.chest.shape === 'barrel' ? 1 : -out1) * 0.66, 240], text: number, tall: 250, over: true });
  if (strong.arm.end === 'club') put(`${heavy} club`, { at: [0.7, 230], text: '/', tall: 210, round: true });
  else if (fists) put(`${heavy} forearm`, { at: [0.35, 400], text: '/', tall: 210, round: true });
  else put(`${heavy} forearm`, { at: [0.5, 470], text: '/', tall: 200, round: true });
  put(`${heavy} thigh`, { at: [0.4, 250], text: '-', tall: 46 });
  // One red band round the arm that carries less, to answer the heavy one.
  put(`${light} upper arm`, { at: [0.4, 330], text: '#', tall: 170, round: true });
  put(`${light} forearm`, { at: [0.6, 180], text: ':', tall: 40 });
  return out;
}
