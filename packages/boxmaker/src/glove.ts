import * as THREE from 'three/webgpu';
import * as P from './physics';

// A kid glove from the T-A heirlooms, as a Jolt soft body. Jolt simulates a coarse closed cage
// (scripts/convert_glove.py), and the drawn glove rides on it: each drawn vertex is bound to
// its nearest cage triangle (barycentric position plus an offset along the normal).
// A few vertices at the cuff can be pinned, to be carried by a hand or fixed in a box.

const LENGTH = 0.27; // in scene units
const MASS = 0.12; // kg

export class Glove {
  obj = new THREE.Group(); // follows the cuff, for anything that needs to aim at the glove
  mesh: THREE.Mesh;
  body: P.Body;
  private n: number;
  private tris: Uint32Array;
  private local: Float32Array; // cage vertex positions relative to the body, refreshed each frame
  private bind: { tri: Int32Array; bary: Float32Array; off: Float32Array };
  private cuff: number[];
  private pins: { i: number; at: THREE.Vector3; goal: THREE.Vector3 }[] = []; // pinned vertices, in the frame they follow
  private invMass: number;
  private base = 0;
  private stride = 0;
  private imOff = -1;
  private static PO = P.Jolt.SoftBodyVertexTraits.prototype.mPositionOffset;
  private static VO = P.Jolt.SoftBodyVertexTraits.prototype.mVelocityOffset;
  private at(i: number, off: number) { return (this.base + i * this.stride + off) >> 2; }

  constructor(model: THREE.Object3D, scene: THREE.Scene, at: THREE.Vector3, rot: THREE.Quaternion) {
    const cageMesh = model.getObjectByName('cage') as THREE.Mesh;
    const draw = model.getObjectByName('glove') as THREE.Object3D;
    const base = new THREE.Box3().setFromObject(cageMesh).getSize(new THREE.Vector3());
    const s = LENGTH / Math.max(base.x, base.y, base.z);
    const place = new THREE.Matrix4().compose(at, rot, new THREE.Vector3(s, s, s));

    // The cage, welded by position, in the world.
    const g = cageMesh.geometry;
    const pos = g.getAttribute('position');
    const key = new Map<string, number>(), remap: number[] = [], verts: THREE.Vector3[] = [];
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const k = `${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)}`;
      let j = key.get(k);
      if (j === undefined) { j = verts.length; key.set(k, j); verts.push(v.clone().applyMatrix4(place)); }
      remap.push(j);
    }
    const idx = g.getIndex()!;
    const tris: number[] = [];
    for (let i = 0; i < idx.count; i += 3) {
      const a = remap[idx.getX(i)], b = remap[idx.getX(i + 1)], c = remap[idx.getX(i + 2)];
      if (a !== b && b !== c && a !== c) tris.push(a, b, c);
    }
    this.n = verts.length;
    this.tris = new Uint32Array(tris);
    this.local = new Float32Array(this.n * 3);

    // The cuff: the cage vertices at the open end of the glove (its -X end in the model).
    const lx = verts.map((p) => p.clone().applyMatrix4(place.clone().invert()).x);
    const minX = Math.min(...lx), maxX = Math.max(...lx);
    this.cuff = lx.flatMap((x, i) => (x < minX + 0.1 * (maxX - minX) ? [i] : []));

    // Jolt: stiff in stretch like leather, soft in bending, a little pressure so it stays plump.
    const shared = new P.Jolt.SoftBodySharedSettings();
    this.invMass = this.n / MASS;
    const sv = new P.Jolt.SoftBodySharedSettingsVertex();
    for (const p of verts) {
      sv.mPosition = new P.Jolt.Float3(p.x - at.x, p.y - at.y, p.z - at.z);
      sv.mInvMass = this.invMass;
      shared.mVertices.push_back(sv);
    }
    P.Jolt.destroy(sv);
    for (let i = 0; i < tris.length; i += 3) {
      const f = new P.Jolt.SoftBodySharedSettingsFace(tris[i], tris[i + 1], tris[i + 2], 0);
      shared.AddFace(f);
      P.Jolt.destroy(f);
    }
    const attr = new P.Jolt.SoftBodySharedSettingsVertexAttributes();
    attr.mCompliance = 1e-5;
    attr.mShearCompliance = 1e-4;
    attr.mBendCompliance = 1e-6;
    // Distance bending: dihedral bending blew up on contact with this cage (slivers from decimation).
    shared.CreateConstraints(attr, 1, P.Jolt.SoftBodySharedSettings_EBendType_Distance);
    P.Jolt.destroy(attr);
    shared.Optimize();
    const cs = new P.Jolt.SoftBodyCreationSettings(shared, new P.Jolt.RVec3(at.x, at.y, at.z), new P.Jolt.Quat(0, 0, 0, 1), 1);
    cs.mGravityFactor = 0;
    cs.mPressure = 0; // any pressure inflated it violently on contact
    cs.mNumIterations = 6;
    cs.mLinearDamping = 0.3;
    cs.mVertexRadius = 0.004;
    cs.mFriction = 0.8;
    cs.mAllowSleeping = false;
    this.body = P.bodies.CreateSoftBody(cs);
    P.Jolt.destroy(cs);
    P.bodies.AddBody(this.body.GetID(), P.Jolt.EActivation_Activate);
    // Read and write the vertices straight in WASM memory, as the JoltPhysics.js examples do.
    const arr = this.props().GetVertices();
    this.base = P.Jolt.getPointer(arr.at(0));
    this.stride = P.Jolt.getPointer(arr.at(1)) - this.base;
    const F = P.Jolt.HEAPF32, want = Math.fround(this.invMass);
    for (let o = 0; o < this.stride; o += 4) if (F[(this.base + o) >> 2] === want && F[(this.base + this.stride + o) >> 2] === want) { this.imOff = o; break; }

    // The drawn glove, in the world, bound to the cage.
    const src = (draw as THREE.Mesh).isMesh ? (draw as THREE.Mesh) : (draw.children[0] as THREE.Mesh);
    const meshes: THREE.Mesh[] = [];
    draw.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    // One mesh per material: bind them all into one geometry with groups.
    const geo = mergeWithGroups(meshes);
    geo.applyMatrix4(place);
    this.mesh = new THREE.Mesh(geo, meshes.map((m) => m.material as THREE.Material));
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    scene.add(this.obj);
    void src;
    this.bind = bindTo(geo.getAttribute('position') as THREE.BufferAttribute, verts, this.tris);
    this.read();
    this.draw();
  }

  private _o = new THREE.Vector3();
  // Soft body vertices are relative to the body's position (its rotation is kept at identity).
  private origin() {
    const o = this.body.GetPosition();
    return this._o.set(o.GetX(), o.GetY(), o.GetZ());
  }

  private props() {
    return P.Jolt.castObject(this.body.GetMotionProperties(), P.Jolt.SoftBodyMotionProperties);
  }

  // Pin the cuff to follow `frame` (a world matrix): carried, or fixed in place. With `centre`
  // (in the frame's own coordinates), the cuff is drawn over a moment to sit there.
  pin(frame: THREE.Matrix4, centre?: THREE.Vector3) {
    const inv = frame.clone().invert();
    const F = P.Jolt.HEAPF32, o = this.origin();
    this.pins = this.cuff.map((i) => {
      if (this.imOff >= 0) F[this.at(i, this.imOff)] = 0;
      const q = this.at(i, Glove.PO);
      const at = new THREE.Vector3(F[q] + o.x, F[q + 1] + o.y, F[q + 2] + o.z).applyMatrix4(inv);
      return { i, at, goal: at.clone() };
    });
    if (centre) {
      const c = new THREE.Vector3();
      for (const p of this.pins) c.add(p.at);
      c.divideScalar(this.pins.length).sub(centre);
      for (const p of this.pins) p.goal.sub(c);
    }
  }

  unpin() {
    if (this.imOff >= 0) for (const { i } of this.pins) P.Jolt.HEAPF32[this.at(i, this.imOff)] = this.invMass;
    this.pins = [];
  }

  get pinned() { return this.pins.length > 0; }

  // Before the physics step: move the pinned vertices to where their frame has them.
  follow(frame: THREE.Matrix4, dt: number) {
    if (!this.pins.length) return;
    const F = P.Jolt.HEAPF32, o = this.origin();
    const w = new THREE.Vector3();
    const k = Math.min(1, dt * 3);
    for (const { i, at, goal } of this.pins) {
      at.lerp(goal, k);
      w.copy(at).applyMatrix4(frame).sub(o);
      // Pinned (zero inverse mass) vertices move by their velocity: aim them at the frame.
      const q = this.at(i, Glove.PO), v = this.at(i, Glove.VO);
      F[v] = (w.x - F[q]) / dt; F[v + 1] = (w.y - F[q + 1]) / dt; F[v + 2] = (w.z - F[q + 2]) / dt;
    }
  }

  // Nudge the whole glove's velocity (for drifting it in the swarm).
  nudge(dv: THREE.Vector3) {
    const F = P.Jolt.HEAPF32;
    for (let i = 0; i < this.n; i++) {
      const v = this.at(i, Glove.VO);
      F[v] += dv.x; F[v + 1] += dv.y; F[v + 2] += dv.z;
    }
  }

  velocity(out: THREE.Vector3) {
    const F = P.Jolt.HEAPF32;
    out.set(0, 0, 0);
    let k = 0;
    for (let i = 0; i < this.n; i += 8, k++) {
      const v = this.at(i, Glove.VO);
      out.x += F[v]; out.y += F[v + 1]; out.z += F[v + 2];
    }
    return out.divideScalar(k);
  }

  // After the physics step: read the cage back, and redraw.
  read() {
    const F = P.Jolt.HEAPF32, o = this.origin();
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < this.n; i++) {
      const q = this.at(i, Glove.PO);
      this.local[i * 3] = F[q] + o.x;
      this.local[i * 3 + 1] = F[q + 1] + o.y;
      this.local[i * 3 + 2] = F[q + 2] + o.z;
    }
    for (const i of this.cuff) { cx += this.local[i * 3]; cy += this.local[i * 3 + 1]; cz += this.local[i * 3 + 2]; }
    this.obj.position.set(cx, cy, cz).divideScalar(this.cuff.length);
  }

  draw() {
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const L = this.local, T = this.tris, { tri, bary, off } = this.bind;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const t = tri[i] * 3;
      a.fromArray(L, T[t] * 3); b.fromArray(L, T[t + 1] * 3); c.fromArray(L, T[t + 2] * 3);
      n.subVectors(b, a).cross(e.subVectors(c, a)).normalize();
      const u = bary[i * 3], v = bary[i * 3 + 1], w = bary[i * 3 + 2];
      pos.setXYZ(i,
        a.x * u + b.x * v + c.x * w + n.x * off[i],
        a.y * u + b.y * v + c.y * w + n.y * off[i],
        a.z * u + b.z * v + c.z * w + n.z * off[i]);
    }
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

function mergeWithGroups(meshes: THREE.Mesh[]) {
  const geo = new THREE.BufferGeometry();
  const P3: number[] = [], UV: number[] = [], I: number[] = [];
  let base = 0;
  meshes.forEach((m, k) => {
    m.updateWorldMatrix(true, false);
    const g = m.geometry, p = g.getAttribute('position'), uv = g.getAttribute('uv');
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      P3.push(v.x, v.y, v.z);
      UV.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    }
    const idx = g.getIndex()!;
    const start = I.length;
    for (let i = 0; i < idx.count; i++) I.push(idx.getX(i) + base);
    geo.addGroup(start, idx.count, k);
    base += p.count;
  });
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  geo.setIndex(I);
  geo.computeVertexNormals();
  return geo;
}

// For each point, its nearest triangle of the cage: barycentric coordinates of the closest point
// on it, and the signed distance along the triangle's normal.
function bindTo(pos: THREE.BufferAttribute, verts: THREE.Vector3[], tris: Uint32Array) {
  const n = pos.count, tri = new Int32Array(n), bary = new Float32Array(n * 3), off = new Float32Array(n);
  const t = new THREE.Triangle(), p = new THREE.Vector3(), q = new THREE.Vector3(), best = new THREE.Vector3(), nrm = new THREE.Vector3(), bc = new THREE.Vector3();
  const centres = [];
  for (let k = 0; k < tris.length; k += 3) centres.push(new THREE.Vector3().add(verts[tris[k]]).add(verts[tris[k + 1]]).add(verts[tris[k + 2]]).divideScalar(3));
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    let bd = Infinity, bk = 0;
    for (let k = 0; k < tris.length; k += 3) {
      if (centres[k / 3].distanceToSquared(p) > bd + 0.01) continue;
      t.set(verts[tris[k]], verts[tris[k + 1]], verts[tris[k + 2]]);
      t.closestPointToPoint(p, q);
      const d = q.distanceToSquared(p);
      if (d < bd) { bd = d; bk = k; best.copy(q); }
    }
    t.set(verts[tris[bk]], verts[tris[bk + 1]], verts[tris[bk + 2]]);
    t.getBarycoord(best, bc);
    t.getNormal(nrm);
    tri[i] = bk / 3;
    bary.set([bc.x, bc.y, bc.z], i * 3);
    // The lining sits well inside the cage, which wraps only the outside: keep it just under the
    // skin, or a large offset along a bent triangle's normal throws it out in spikes.
    off[i] = THREE.MathUtils.clamp(q.subVectors(p, best).dot(nrm), -0.006, 0.006);
  }
  return { tri, bary, off };
}
