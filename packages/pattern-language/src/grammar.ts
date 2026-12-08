import * as THREE from 'three';

// A small 3D shape grammar in the spirit of CGA (Müller et al.): a shape is a labelled
// box scope placed by a matrix, and a rule replaces a label with child shapes or
// terminal geometry, written in the matched shape's own frame. Each rule is one of
// Alexander's patterns and belongs to a level; deriving up to a level leaves the
// shapes of later levels as placeholders, so the house can be grown step by step.

export type Geom = 'box' | 'cyl' | 'ball' | 'wedge' | 'leaf' | 'mesh';
export type Mat = 'card' | 'board' | 'path' | 'glass' | 'pv' | 'green' | 'water' | 'ghost';

export interface Shape {
  kind: 'shape';
  label: string;
  /** Scope frame: local → world. The scope spans [0, size] on each local axis. */
  m: THREE.Matrix4;
  size: THREE.Vector3;
  data: Record<string, any>;
  id: string;
  /** The level at which this shape first appears in the derivation. */
  born?: number;
}

export interface Terminal {
  kind: 'terminal';
  geom: Geom;
  mat: Mat;
  /** Unit primitive (centred, size 1) → world. */
  matrix: THREE.Matrix4;
  pattern: string;
  level: number;
  /** For a pending terminal (level -1), the level at which it first appears. */
  born?: number;
  /** Geometry of a one-off 'mesh' terminal, such as a terrain layer. */
  geometry?: THREE.BufferGeometry;
}

export type Out = Shape | Terminal | Omit<Shape, 'id'>;

export interface Ctx {
  rng: () => number;
  on: (pattern: string) => boolean;
  /** Pattern credited for terminals emitted by the running rule. */
  pattern: string;
}

export interface Rule {
  label: string;
  pattern: string;
  level: number;
  apply: (s: Shape, ctx: Ctx) => Out[];
  /** What a not-yet-derived shape looks like; a ghost box by default. */
  pending?: (s: Shape, ctx: Ctx) => Out[];
}

const tmp = new THREE.Matrix4();

export function shape(
  parent: Shape | null,
  label: string,
  pos: [number, number, number],
  size: [number, number, number],
  data: Record<string, any> = {},
  rot?: THREE.Matrix4,
): Omit<Shape, 'id'> {
  const m = parent ? parent.m.clone() : new THREE.Matrix4();
  m.multiply(tmp.makeTranslation(pos[0], pos[1], pos[2]));
  if (rot) m.multiply(rot);
  return { kind: 'shape', label, m, size: new THREE.Vector3(...size), data: { ...(parent?.data ?? {}), ...data } };
}

/** A box terminal spanning [pos, pos + size] in the shape's frame. */
export function box(
  s: Shape,
  ctx: Ctx,
  mat: Mat,
  pos: [number, number, number],
  size: [number, number, number],
  pattern = ctx.pattern,
): Terminal {
  const matrix = s.m
    .clone()
    .multiply(tmp.makeTranslation(pos[0] + size[0] / 2, pos[1] + size[1] / 2, pos[2] + size[2] / 2))
    .multiply(new THREE.Matrix4().makeScale(Math.max(size[0], 1e-3), Math.max(size[1], 1e-3), Math.max(size[2], 1e-3)));
  return { kind: 'terminal', geom: 'box', mat, matrix, pattern, level: 0 };
}

/** Any primitive with a local matrix in the shape's frame. */
export function prim(s: Shape, ctx: Ctx, geom: Geom, mat: Mat, local: THREE.Matrix4, pattern = ctx.pattern): Terminal {
  return { kind: 'terminal', geom, mat, matrix: s.m.clone().multiply(local), pattern, level: 0 };
}

/** The scope as a whole box. */
export function fill(s: Shape, ctx: Ctx, mat: Mat, pattern = ctx.pattern): Terminal {
  return box(s, ctx, mat, [0, 0, 0], [s.size.x, s.size.y, s.size.z], pattern);
}

/** Split a scope along an axis into parts of the given sizes. */
export function split(
  s: Shape,
  axis: 'x' | 'y' | 'z',
  parts: { size: number; label: string; data?: Record<string, any> }[],
): Omit<Shape, 'id'>[] {
  let at = 0;
  return parts.map((p) => {
    const pos: [number, number, number] = [0, 0, 0];
    const size: [number, number, number] = [s.size.x, s.size.y, s.size.z];
    const i = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    pos[i] = at;
    size[i] = p.size;
    at += p.size;
    return shape(s, p.label, pos, size, p.data ?? {});
  });
}

/** Split a length into n ≈ equal parts of about `target`. */
export function divide(length: number, target: number): number[] {
  const n = Math.max(1, Math.round(length / target));
  return Array.from({ length: n }, () => length / n);
}

export type Side = 'N' | 'S' | 'E' | 'W';

/**
 * Facade scope on one side of a box scope: x runs along the wall, y up, z out of the
 * building. `world` is the compass side assuming the box itself is unrotated
 * (south = +z, east = +x).
 */
export function face(s: Shape, side: Side, label: string, y0 = 0, y1 = s.size.y, data: Record<string, any> = {}) {
  const { x: X, z: Z } = s.size;
  const r = new THREE.Matrix4();
  switch (side) {
    case 'S':
      return shape(s, label, [0, y0, Z], [X, y1 - y0, 0], { ...data, side }, r);
    case 'N':
      return shape(s, label, [X, y0, 0], [X, y1 - y0, 0], { ...data, side }, r.makeRotationY(Math.PI));
    case 'E':
      return shape(s, label, [X, y0, Z], [Z, y1 - y0, 0], { ...data, side }, r.makeRotationY(Math.PI / 2));
    case 'W':
      return shape(s, label, [0, y0, 0], [Z, y1 - y0, 0], { ...data, side }, r.makeRotationY(-Math.PI / 2));
  }
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Derivation {
  terminals: Terminal[];
  /** Patterns whose rules ran. */
  applied: Set<string>;
}

/**
 * Derive from the axiom. Every shape gets its own random stream keyed by its path in
 * the derivation, so a house keeps its earlier choices as later levels are added.
 */
export function derive(
  axiom: Omit<Shape, 'id'>,
  rules: Rule[],
  opts: { seed: number; maxLevel: number; on: (p: string) => boolean },
): Derivation {
  const byLabel = new Map(rules.map((r) => [r.label, r]));
  const terminals: Terminal[] = [];
  const applied = new Set<string>();
  const stack: Shape[] = [{ ...axiom, id: 'A' }];
  let guard = 0;
  while (stack.length && guard++ < 200000) {
    const s = stack.pop()!;
    const rule = byLabel.get(s.label);
    if (!rule) continue;
    const ctx: Ctx = { rng: mulberry32(hash(`${opts.seed}:${s.id}`)), on: opts.on, pattern: rule.pattern };
    const ready = rule.level <= opts.maxLevel;
    const out = ready ? rule.apply(s, ctx) : (rule.pending ?? ghost)(s, ctx);
    if (ready) applied.add(rule.pattern);
    out.forEach((o, i) => {
      if (o.kind === 'terminal') {
        terminals.push({ ...o, level: ready ? rule.level : -1, born: ready ? rule.level : s.born ?? 0 });
        if (ready) applied.add(o.pattern);
      } else stack.push({ ...o, id: `${s.id}/${i}`, born: ready ? rule.level : s.born ?? 0 });
    });
  }
  return { terminals, applied };
}

export function ghost(s: Shape, ctx: Ctx): Out[] {
  const t = 0.06;
  return [box(s, ctx, 'ghost', [0, 0, 0], [s.size.x, Math.max(s.size.y, t), Math.max(s.size.z, t)])];
}
