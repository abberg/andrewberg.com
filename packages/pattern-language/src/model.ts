import * as THREE from 'three';
import type { Geom, Mat, Terminal } from './grammar';

// Turns terminals into instanced meshes: one mesh per primitive and surface kind, with
// per-instance colour, so a whole pattern can be lit up on hover.

export const COLORS: Record<Mat, number> = {
  card: 0xf6f4ef,
  board: 0xc4b595, // MDF
  path: 0xdedad1,
  glass: 0xbfd3da,
  pv: 0x404a58,
  green: 0x7a8a46,
  water: 0x9fc3cc,
  ghost: 0xffffff,
};

const HIGHLIGHT = new THREE.Color(0xff4a1c);

function wedgeGeometry() {
  // Unit prism: a full-height face at z = -0.5 sloping down to y = -0.5 at z = +0.5.
  // The triangle is drawn in (z, y) and extruded along x.
  const tri = new THREE.Shape([new THREE.Vector2(-0.5, -0.5), new THREE.Vector2(0.5, -0.5), new THREE.Vector2(-0.5, 0.5)]);
  const g = new THREE.ExtrudeGeometry(tri, { depth: 1, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(0.5, 0, 0);
  return g;
}

const GEOMS: Record<Geom, THREE.BufferGeometry> = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  ball: new THREE.IcosahedronGeometry(0.5, 1),
  wedge: wedgeGeometry(),
  leaf: new THREE.PlaneGeometry(1, 1),
  mesh: new THREE.BufferGeometry(),
};

/** A cluster of small leaves on a transparent ground, lighter on top, for billboards. */
function leafTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * size * 0.4;
    const x = size / 2 + Math.cos(a) * r;
    const y = size / 2 + Math.sin(a) * r * 0.85;
    const shade = Math.round(255 - 40 * (y / size) - rnd() * 22);
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI);
    g.fillStyle = `rgb(${shade},${shade},${shade})`;
    g.beginPath();
    g.ellipse(0, 0, 13 + rnd() * 7, 6 + rnd() * 3, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const LEAF_MAP = leafTexture();
const LEAF_MATERIAL = new THREE.MeshStandardMaterial({ color: 0xffffff, map: LEAF_MAP, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 });
const TERRAIN_MATERIAL = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
const LEAF_DEPTH = new THREE.MeshDepthMaterial({ map: LEAF_MAP, alphaTest: 0.5, depthPacking: THREE.RGBADepthPacking });

type Surface = 'solid' | 'glass' | 'ghost';
const surfaceOf = (m: Mat): Surface => (m === 'glass' || m === 'water' ? 'glass' : m === 'ghost' ? 'ghost' : 'solid');

const MATERIALS: Record<Surface, THREE.Material> = {
  solid: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 }),
  glass: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.38, depthWrite: false }),
  ghost: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.35, depthWrite: false }),
};

export interface Piece {
  mesh: THREE.InstancedMesh;
  terms: Terminal[];
  base: THREE.Matrix4[];
  /** Grow-in scale per instance. */
  k: Float32Array;
}

/** Half a unit-primitive instance's height in world space, from its matrix. */
const halfHeight = (m: THREE.Matrix4) => 0.5 * (Math.abs(m.elements[1]) + Math.abs(m.elements[5]) + Math.abs(m.elements[9]));

export class Model {
  group = new THREE.Group();
  pieces: Piece[] = [];
  /** Animation start per instance, for terminals new to this level. */
  private births = new Map<Piece, Float32Array>();
  /** Grow-in duration per instance: taller pieces rise more slowly. */
  private spans = new Map<Piece, Float32Array>();
  private clock = 0;

  set(terminals: Terminal[], newLevel: number | null) {
    for (const p of this.pieces) {
      this.group.remove(p.mesh);
      if (p.mesh.userData.ownGeometry) p.mesh.geometry.dispose();
      p.mesh.dispose();
    }
    this.pieces = [];
    this.births.clear();
    this.spans.clear();
    const groups = new Map<string, Terminal[]>();
    terminals.forEach((t, n) => {
      const key = t.geometry ? `mesh|solid|${n}` : `${t.geom}|${surfaceOf(t.mat)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    });
    for (const [key, terms] of groups) {
      const [geom, surface] = key.split('|') as [Geom, Surface];
      const billboard = geom === 'leaf';
      const own = geom === 'mesh';
      const material = billboard ? LEAF_MATERIAL : own ? TERRAIN_MATERIAL : MATERIALS[surface];
      const mesh = new THREE.InstancedMesh(own ? terms[0].geometry! : GEOMS[geom], material, terms.length);
      mesh.userData.ownGeometry = own;
      // Branches, trunks and greenery swell into place; walls and slabs rise from their base.
      mesh.userData.round = geom !== 'box' && geom !== 'wedge';
      if (billboard) {
        mesh.customDepthMaterial = LEAF_DEPTH;
        mesh.userData.billboard = true;
      }
      mesh.castShadow = surface === 'solid';
      mesh.receiveShadow = surface !== 'ghost';
      if (surface !== 'solid') mesh.renderOrder = surface === 'ghost' ? 2 : 1;
      const base = terms.map((t) => t.matrix);
      const birth = new Float32Array(terms.length).fill(-1);
      const span = new Float32Array(terms.length).fill(0.45);
      const k = new Float32Array(terms.length).fill(1);
      terms.forEach((t, i) => {
        mesh.setMatrixAt(i, t.matrix);
        mesh.setColorAt(i, new THREE.Color(COLORS[t.mat]));
        // New at this level: its own parts, and the massing still waiting on later rules.
        if (newLevel !== null && (t.level === newLevel || (t.level < 0 && t.born === newLevel))) {
          // Stagger by height so the new level grows up from the board.
          const y = t.matrix.elements[13] - halfHeight(t.matrix);
          // Trees grow strictly upward, each branch after the one it springs from, so
          // nothing appears in the air before what holds it up; walls can be looser.
          const tree = geom !== 'box' && geom !== 'wedge' && !own;
          birth[i] = this.clock + 0.05 + Math.max(0, y) * (tree ? 0.13 : 0.04) + Math.random() * (tree ? 0.04 : 0.25);
          span[i] = 0.45 + Math.min(1.1, halfHeight(t.matrix) * 0.3);
          k[i] = 0;
        }
      });
      mesh.computeBoundingSphere();
      const piece = { mesh, terms, base, k };
      this.pieces.push(piece);
      this.births.set(piece, birth);
      this.spans.set(piece, span);
      this.group.add(mesh);
    }
    this.tick(0, this.camera);
  }

  highlight(pattern: string | null) {
    const c = new THREE.Color();
    for (const p of this.pieces) {
      p.terms.forEach((t, i) => {
        c.setHex(COLORS[t.mat]);
        if (pattern && t.pattern === pattern) c.lerp(HIGHLIGHT, t.mat === 'card' || t.mat === 'board' || t.mat === 'path' ? 1 : 0.7);
        p.mesh.setColorAt(i, c);
      });
      p.mesh.instanceColor!.needsUpdate = true;
    }
  }

  private camera: THREE.Camera | null = null;

  /**
   * Advances the grow-in animation and turns leaf billboards to the camera; returns
   * true while anything is still growing.
   */
  tick(dt: number, camera: THREE.Camera | null) {
    this.camera = camera;
    this.clock += dt;
    let moving = false;
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const toOrigin = new THREE.Matrix4();
    if (camera) camera.getWorldQuaternion(q);
    for (const p of this.pieces) {
      const birth = this.births.get(p)!;
      const span = this.spans.get(p)!;
      const billboard = !!p.mesh.userData.billboard;
      let dirty = false;
      for (let i = 0; i < birth.length; i++) {
        const growing = birth[i] >= 0;
        if (growing) {
          const t = Math.min(1, Math.max(0, (this.clock - birth[i]) / span[i]));
          p.k[i] = t === 1 ? 1 : 1 - Math.pow(1 - t, 3);
          if (t < 1) moving = true;
          else birth[i] = -1;
        }
        if (!growing && !billboard) continue;
        const k = p.k[i];
        pos.setFromMatrixPosition(p.base[i]);
        if (billboard) {
          scale.setFromMatrixScale(p.base[i]).multiplyScalar(k || 1e-4);
          m.compose(pos, q, scale);
        } else if (p.mesh.userData.ownGeometry) {
          m.copy(p.base[i]).multiply(toOrigin.makeScale(1, k || 1e-4, 1));
        } else if (p.mesh.userData.round) {
          m.makeTranslation(pos.x, pos.y, pos.z)
            .multiply(new THREE.Matrix4().makeScale(k || 1e-4, k || 1e-4, k || 1e-4))
            .multiply(toOrigin.makeTranslation(-pos.x, -pos.y, -pos.z))
            .multiply(p.base[i]);
        } else {
          // Rise up from its own base, as if built, rather than swelling from its centre.
          // Not yet started, it is hidden altogether, not left as a flat sheet in the air.
          const y0 = pos.y - halfHeight(p.base[i]);
          const w = k > 0 ? 1 : 1e-4;
          m.makeTranslation(pos.x, y0, pos.z)
            .multiply(new THREE.Matrix4().makeScale(w, k || 1e-4, w))
            .multiply(toOrigin.makeTranslation(-pos.x, -y0, -pos.z))
            .multiply(p.base[i]);
        }
        p.mesh.setMatrixAt(i, m);
        dirty = true;
      }
      if (dirty) {
        p.mesh.instanceMatrix.needsUpdate = true;
        if (billboard) p.mesh.computeBoundingSphere();
      }
    }
    return moving;
  }
}
