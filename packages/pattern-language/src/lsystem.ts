import * as THREE from 'three';

// A bracketed, stochastic 3D L-system for the trees, read by a turtle.
//   F  grow a segment        A  apex (rewritten)       L  leaf cluster
//   &  pitch down            /  roll                    !  thinner
//   [  push                  ]  pop

export function rewrite(axiom: string, rules: Record<string, (rng: () => number) => string>, n: number, rng: () => number) {
  let s = axiom;
  for (let i = 0; i < n; i++) {
    let next = '';
    for (const c of s) next += rules[c] ? rules[c](rng) : c;
    s = next;
  }
  return s;
}

export interface TreeParts {
  segments: { a: THREE.Vector3; b: THREE.Vector3; r: number }[];
  leaves: { p: THREE.Vector3; r: number }[];
}

export function tree(rng: () => number, height: number): TreeParts {
  const rules = {
    A: (r: () => number) => {
      const branch = () => (r() < 0.88 ? '[&F!AL]' : '');
      return `F${branch()}/${branch()}/${branch()}${r() < 0.4 ? '/[&F!AL]' : ''}`;
    },
  };
  const str = rewrite('FFA', rules, 5, rng);

  const segments: TreeParts['segments'] = [];
  const leaves: TreeParts['leaves'] = [];
  type T = { p: THREE.Vector3; q: THREE.Quaternion; len: number; r: number; depth: number };
  let t: T = { p: new THREE.Vector3(), q: new THREE.Quaternion(), len: height * 0.2, r: height * 0.03, depth: 0 };
  const stack: T[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const rot = new THREE.Quaternion();
  const axisX = new THREE.Vector3(1, 0, 0);
  for (const c of str) {
    switch (c) {
      case 'F': {
        const d = up.clone().applyQuaternion(t.q);
        // Gentle phototropism: bend each step a little back toward the sky.
        d.lerp(up, 0.12).normalize();
        t.q.setFromUnitVectors(up, d);
        const b = t.p.clone().addScaledVector(d, t.len);
        segments.push({ a: t.p.clone(), b, r: t.r });
        t.p = b;
        break;
      }
      case '&':
        t.q.multiply(rot.setFromAxisAngle(axisX, THREE.MathUtils.degToRad(26 + rng() * 14)));
        break;
      case '/':
        t.q.multiply(rot.setFromAxisAngle(up, THREE.MathUtils.degToRad(120 + (rng() - 0.5) * 40)));
        break;
      case '!':
        t.r *= 0.66;
        t.len *= 0.8;
        break;
      case '[':
        stack.push({ ...t, p: t.p.clone(), q: t.q.clone() });
        t.depth++;
        break;
      case ']':
        t = stack.pop()!;
        break;
      case 'L':
        if (t.depth >= 3) leaves.push({ p: t.p.clone(), r: height * (0.035 + rng() * 0.025) });
        break;
    }
  }
  return { segments, leaves };
}
