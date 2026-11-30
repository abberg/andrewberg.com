import * as THREE from 'three/webgpu';
import RAPIER from '@dimforge/rapier3d-compat';
import { abs, cross, fract, dot, float, Fn, fwidth, normalize, normalView, positionView, saturate, sign, uniform, uv } from 'three/tsl';
import type { Placed } from './assemble';

// Hoses hung on the finished build: each a chain of little balls joined end
// to end, plugged in at both ends on the faces of two pieces, and longer
// than the gap between them, so it drops and swings and hangs down below
// the build. They have a physics world of their own, where the pieces stand
// still as they were left.
//
// While the build goes together they can lie out on the ground round it;
// once it's done, the ends are lifted up one after another, fitting and
// all, and set onto their faces, dragging the hose up after them.

export interface HoseOptions {
  hoses: number;
  // How much longer a hose is than the gap it spans.
  slack: number;
  // Thickness, in the game's units.
  thickness: number;
}

// One end of a hose: the body it's jointed to, where that sits now, where
// it lay and where it goes, which way its fitting points at each, and when
// it sets off.
interface End {
  body: RAPIER.RigidBody;
  at: THREE.Vector3;
  from: THREE.Vector3;
  to: THREE.Vector3;
  lying: THREE.Quaternion;
  standing: THREE.Quaternion;
  fitting: THREE.Mesh;
  delay: number;
  // The piece it plugs into, and when it set off, once it has.
  piece: number;
  start?: number;
  // Let go, to hang from the hose, while it waits.
  free?: boolean;
}

interface Hose {
  links: RAPIER.RigidBody[];
  ends: [End, End];
  mesh: THREE.Mesh;
  radius: number;
  // End to end along the links.
  length: number;
}

const smooth = (x: number) => x * x * (3 - 2 * x);
// How long an end takes to go up onto its face, and how long after one
// end sets off the next one does.
const rise = 1.4, stagger = 0.45;
// Once every end is on, the hoses are damped more and more over this long,
// so they settle for good: a hose caught where pieces overlap would
// otherwise go on shaking between them.
const calm = 4;

// Hoses pass through each other but rest on the build and the ground.
const groups = {
  piece: (0b001 << 16) | 0b110,
  floor: (0b010 << 16) | 0b100,
  hose: (0b100 << 16) | 0b011,
  // The link at each end, where the hose comes out of its face: pushing its
  // way out of the piece against the joint would set the hose shaking.
  through: (0b100 << 16) | 0b010,
};

// White, like the styrene, and ribbed. The ribs are only in the shading: the
// tube's length runs along its texture's u, in the game's units, and the
// surface is tilted to and fro along it as if ridged, by bump mapping a
// height worked out right there (Mikkelsen's surface gradient). The ribs
// fade out where they'd be finer than a couple of pixels.
const pitch = uniform(0.3);
export const depth = uniform(0.02);
// The fittings a hose plugs in with: a flange on the face, a collar, a nut,
// and on top a ball joint the hose comes out of, which it swivels in. In
// units of the hose's radius, from the face outwards; the hose starts at
// the ball's middle.
const fittingLength = 2.4;
const fittingProfile = [[0, 0], [1.7, 0], [1.7, 0.3], [1.15, 0.45], [1.15, 1.3], [1.45, 1.4], [1.45, 2.1], [1.1, 2.4], [0, 2.4]]
  .map(([x, y]) => new THREE.Vector2(x, y));
const fittingMaterial = new THREE.MeshStandardMaterial({ color: 0xc9c9c4, roughness: 0.35, metalness: 0 });

const rubber = new THREE.MeshStandardNodeMaterial({ color: 0xf4f2ec, roughness: 0.5, metalness: 0 });
rubber.normalNode = Fn(() => {
  const phase = uv().x.div(pitch);
  const fade = saturate(float(1).sub(fwidth(phase).mul(2)));
  // Rounded ribs with narrow grooves between, rather than an even wave,
  // which reads as painted stripes: across each rib, 1 - u⁴.
  const across = fract(phase).mul(2).sub(1);
  const height = float(1).sub(across.mul(across).mul(across).mul(across)).mul(pitch).mul(depth).mul(fade);
  const dpdx = positionView.dFdx(), dpdy = positionView.dFdy();
  const r1 = cross(dpdy, normalView), r2 = cross(normalView, dpdx);
  const det = dot(dpdx, r1);
  const gradient = sign(det).mul(height.dFdx().mul(r1).add(height.dFdy().mul(r2)));
  return normalize(abs(det).mul(normalView).sub(gradient));
})();

export class Hoses {
  private world = new RAPIER.World({ x: 0, y: -98, z: 0 });
  private hoses: Hose[] = [];
  private pieces: RAPIER.Collider[] = [];
  // Since the ends set off, or not yet.
  private time = -1;
  private radius = 0;
  // The links near each end don't meet the piece that end plugs into: the
  // hose bends sharply there, and pushed against that piece by the fitting
  // they'd shake for good. They still rest on everything else.
  private ignore = new Map<number, number>();
  private hooks = {
    filterContactPair: (a: number, b: number) => this.ignore.get(a) === b || this.ignore.get(b) === a ? null : RAPIER.SolverFlags.COMPUTE_IMPULSE,
    filterIntersectionPair: () => true,
  };

  // `lie` lays the hoses out on the ground, to be put on with attach();
  // otherwise they start out hung.
  constructor(placed: Placed[], matrices: THREE.Matrix4[], ground: number, private parent: THREE.Object3D, options: HoseOptions, rand: () => number, lie = false) {
    this.world.timestep = 1 / 60;
    pitch.value = options.thickness * 0.6;
    this.world.integrationParameters.numSolverIterations = 12;
    const floor = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, ground - 50, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(1000, 50, 1000).setFriction(0.9).setCollisionGroups(groups.floor), floor);

    // The pieces, fixed where they stand, and every face a hose could plug into.
    const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
    const sockets: { piece: number; at: THREE.Vector3; normal: THREE.Vector3 }[] = [];
    placed.forEach(({ piece }, i) => {
      matrices[i].decompose(position, quaternion, scale);
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z).setRotation(quaternion));
      const points = new Float32Array(piece.meshes.flatMap(mesh => Array.from(mesh.geometry.attributes.position.array as Float32Array)));
      const hull = RAPIER.ColliderDesc.convexHull(points) ?? RAPIER.ColliderDesc.ball(piece.size * 0.5);
      this.pieces.push(this.world.createCollider(hull.setFriction(0.6).setCollisionGroups(groups.piece), body));
      const normals = new THREE.Matrix3().getNormalMatrix(matrices[i]);
      for (const face of piece.faces) {
        const normal = face.normal.clone().applyMatrix3(normals).normalize();
        // Faces looking up would have the hose climb out of them; the rest will do.
        if (normal.y > 0.3) continue;
        sockets.push({ piece: i, at: face.centre.clone().applyMatrix4(matrices[i]), normal });
      }
    });
    const box = new THREE.Box3();
    for (const { at } of sockets) box.expandByPoint(at);
    const span = box.getSize(new THREE.Vector3()).length();
    const middle = box.getCenter(new THREE.Vector3());
    // Only faces on the outside, looking away from the build's middle, so
    // the hoses hang clear of it rather than tangled in it.
    const outside = sockets.filter(({ at, normal }) => normal.dot(at.clone().sub(middle).setY(0).normalize()) > 0.3);
    if (outside.length < 2) return;
    // One step, with nothing to move, gets the pieces into the world's lookups.
    this.world.step();
    const radius = this.radius = options.thickness / 2;
    const ball = new RAPIER.Ball(radius * 1.1), still = { x: 0, y: 0, z: 0, w: 1 };
    const blocked = (p: THREE.Vector3) => {
      let hit = false;
      this.world.intersectionsWithShape(p, still, ball, () => { hit = true; return false; }, undefined, (0b100 << 16) | 0b001);
      return hit;
    };
    // A hose plugs in just off its face, and not where another piece is in the way.
    const plugs = outside.filter(socket => !blocked(socket.at.clone().addScaledVector(socket.normal, radius * fittingLength)));
    if (plugs.length < 2) return;
    // Picked at random, the higher up the likelier, as they've further to
    // hang, and away round the build from the hoses already hung.
    const used: number[] = [];
    const angle = (at: THREE.Vector3) => Math.atan2(at.z - middle.z, at.x - middle.x);
    const pick = (from: typeof sockets) => {
      const weights = from.map(({ at }) => Math.max(0, at.y - ground) ** 2
        * Math.min(1, ...used.map(u => (1 - Math.cos(angle(at) - u)) / 2 + 0.02)));
      let r = rand() * weights.reduce((x, y) => x + y, 0);
      return from[weights.findIndex(w => (r -= w) <= 0)] ?? from[from.length - 1];
    };
    const spacing = radius * 2.5;
    // Where they lie: on the ground in a ring just clear of where the build stands.
    let reach = 0;
    placed.forEach(({ piece }, i) => {
      position.setFromMatrixPosition(matrices[i]);
      reach = Math.max(reach, Math.hypot(position.x - middle.x, position.z - middle.z) + piece.size);
    });
    const lift = radius * 1.75;

    for (let h = 0; h < options.hoses; h++) {
      // Two faces on different pieces, a fair way apart but not right across the build.
      const a = pick(plugs);
      const others = plugs.filter(s => {
        if (s.piece === a.piece) return false;
        const d = s.at.distanceTo(a.at);
        return d > span * 0.15 && d < span * 0.6;
      });
      if (!others.length) continue;
      const b = pick(others);
      used.push(angle(a.at), angle(b.at));
      // Each end stands just off its face, so the first link clears the surface.
      const start = a.at.clone().addScaledVector(a.normal, radius * fittingLength);
      const end = b.at.clone().addScaledVector(b.normal, radius * fittingLength);
      const gap = start.distanceTo(end);
      // As long as the slack asks, but not so long it lies on the ground.
      const clearance = Math.min(start.y, end.y) - ground - radius * 3;
      const length = Math.min(gap * options.slack, gap + clearance * 1.9);
      if (length < gap * 1.05) continue;

      // Laid out to start as a loop dropping between its ends, about as
      // long as the hose, which then swings and settles under its own weight.
      const path = (drop: number, n: number) => Array.from({ length: n + 1 }, (_, i) => {
        const s = i / n;
        return start.clone().lerp(end, s).setY(start.y + (end.y - start.y) * s - Math.sin(Math.PI * s) * drop);
      });
      const along = (points: THREE.Vector3[]) => points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0);
      let low = 0, high = length;
      for (let i = 0; i < 30; i++) {
        const mid = (low + high) / 2;
        if (along(path(mid, 64)) < length) low = mid; else high = mid;
      }
      // Wherever that runs through the build, it's pushed out sideways,
      // away from the build's middle, until it's clear, so the hose starts
      // out wholly outside the pieces and can rest on them.
      // Smoothing the pushed points back into a curve can cut a corner back
      // into a piece, so it's pushed and smoothed a few times over.
      let dense = path(low, 96);
      // Or else laid out straight on the ground, across from the side of the
      // build it'll go up, its ends at the ends.
      const round = Math.atan2((a.at.z + b.at.z) / 2 - middle.z, (a.at.x + b.at.x) / 2 - middle.x);
      const out = new THREE.Vector3(Math.cos(round), 0, Math.sin(round));
      const across = new THREE.Vector3(-out.z, 0, out.x);
      const centre = middle.clone().setY(ground + lift).addScaledVector(out, reach + radius * 6);
      if (lie) {
        const n = Math.max(4, Math.round(length / spacing));
        dense = Array.from({ length: n + 1 }, (_, i) => centre.clone().addScaledVector(across, (i / n - 0.5) * length));
      }
      for (let pass = 0; pass < (lie ? 0 : 4); pass++) {
        for (let i = 1; i < dense.length - 1; i++) {
          const p = dense[i];
          const away = p.clone().sub(middle).setY(0);
          if (away.lengthSq() < 1e-6) away.set(1, 0, 0);
          away.normalize().multiplyScalar(radius * 0.5);
          for (let k = 0; k < 800 && blocked(p); k++) p.add(away);
        }
        const curve = new THREE.CatmullRomCurve3(dense, false, 'centripetal');
        dense = curve.getSpacedPoints(Math.max(4, Math.round(curve.getLength() / (spacing * (pass < 3 ? 0.5 : 1)))));
        dense[0].copy(start);
        dense[dense.length - 1].copy(end);
      }
      const points = dense;

      // Each link is a short rod from one point to the next, joined to the
      // next at their shared end, so the hose bends but doesn't stretch.
      const links: RAPIER.RigidBody[] = [];
      const middles = points.slice(1).map((p, i) => p.clone().add(points[i]).multiplyScalar(0.5));
      middles.forEach((m, i) => {
        const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(m.x, m.y, m.z)
          .setLinearDamping(0.8).setAngularDamping(3).setCcdEnabled(true));
        const end = i === 0 || i === middles.length - 1;
        const collider = this.world.createCollider(RAPIER.ColliderDesc.ball(radius).setDensity(0.5).setFriction(0.5).setCollisionGroups(end ? groups.through : groups.hose), body);
        const near = i < 5 ? a : i >= middles.length - 5 ? b : undefined;
        if (near && !end) {
          collider.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
          this.ignore.set(collider.handle, this.pieces[near.piece].handle);
        }
        const from = (j: number, at: THREE.Vector3) => { const d = at.clone().sub(middles[j]); return { x: d.x, y: d.y, z: d.z }; };
        if (i) this.world.createImpulseJoint(RAPIER.JointData.spherical(from(i - 1, points[i]), from(i, points[i])), links[i - 1], body, true);
        links.push(body);
      });
      // Plugged in at both ends, each end with its fitting: lying, it points
      // along the hose, the hose coming out of its ball.
      const up = new THREE.Vector3(0, 1, 0);
      const ends = ([[0, start, a.normal, 1, a.piece], [links.length - 1, end, b.normal, -1, b.piece]] as const).map(([index, to, normal, sign, piece], k) => {
        const from = points[index === 0 ? 0 : points.length - 1].clone();
        const at = lie ? from.clone() : to.clone();
        const body = this.world.createRigidBody((lie ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.fixed()).setTranslation(at.x, at.y, at.z));
        const d = at.clone().sub(middles[index]);
        this.world.createImpulseJoint(RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: d.x, y: d.y, z: d.z }), body, links[index], true);
        // Some weight, for when it's let go to hang, resting only on the ground.
        this.world.createCollider(RAPIER.ColliderDesc.ball(radius).setDensity(0.5).setCollisionGroups(groups.through), body);
        const fitting = new THREE.Mesh(new THREE.LatheGeometry(fittingProfile.map(p => p.clone().multiplyScalar(radius)), 6), fittingMaterial);
        const ball = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.3, 20, 12), fittingMaterial);
        ball.position.y = radius * fittingLength;
        ball.castShadow = ball.receiveShadow = true;
        fitting.add(ball);
        fitting.castShadow = fitting.receiveShadow = true;
        parent.add(fitting);
        const standing = new THREE.Quaternion().setFromUnitVectors(up, normal);
        const lying = new THREE.Quaternion().setFromUnitVectors(up, across.clone().multiplyScalar(sign));
        return { body, at, from, to, lying, standing, fitting, delay: (this.hoses.length * 2 + k) * stagger, piece } as End;
      }) as [End, End];
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), rubber);
      mesh.castShadow = mesh.receiveShadow = true;
      // It moves about, so its bounds would go stale.
      mesh.frustumCulled = false;
      parent.add(mesh);
      this.hoses.push({ links, ends, mesh, radius, length: points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0) });
    }
    // Lying out while the build goes up, they don't meet the pieces, which
    // aren't there yet.
    if (lie) for (const piece of this.pieces) piece.setEnabled(false);
    this.sync();
  }

  // Sets the ends off up onto the build, one after another.
  attach() {
    if (this.time >= 0) return;
    this.time = 0;
    for (const piece of this.pieces) piece.setEnabled(true);
    for (const hose of this.hoses) for (const end of hose.ends) end.start = end.delay;
  }

  // Sets each end off as soon as the piece it plugs into has landed, as
  // step() is told, while the build is still going up.
  follow() {
    if (this.time >= 0) return;
    this.time = 0;
  }
  private landed = new Set<number>();
  private lastStart = -Infinity;

  // `ready` says whether a piece has landed.
  step(ready?: (piece: number) => boolean) {
    if (this.time >= 0) {
      this.time += 1 / 60;
      if (ready) this.pieces.forEach((collider, i) => {
        if (this.landed.has(i) || !ready(i)) return;
        this.landed.add(i);
        collider.setEnabled(true);
      });
      for (const hose of this.hoses) for (const end of hose.ends) {
        if (end.start === undefined && this.landed.has(end.piece)) {
          // Not quite all at once, when pieces land together.
          end.start = this.lastStart = Math.max(this.time, this.lastStart + stagger * 0.4);
        }
        if (end.start === undefined) {
          // Waiting on the ground while the other end goes up, it's let go
          // once the hose is pulled near taut, to be dragged along and hang
          // from it, rather than hold the hose out between the two, which
          // can't stretch, and would shake.
          const other = hose.ends[0] === end ? hose.ends[1] : hose.ends[0];
          if (end.free) end.at.copy(end.body.translation());
          else if (end.at.distanceTo(other.at) > hose.length * 0.9) {
            end.free = true;
            end.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
          }
          continue;
        }
        const s = Math.min(1, Math.max(0, (this.time - end.start) / rise));
        if (end.free) {
          end.at.copy(end.body.translation());
          if (s <= 0) continue;
          // Taken hold of again, to go up from wherever it's hanging.
          end.free = false;
          end.from.copy(end.at);
          end.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        }
        if (s <= 0) continue;
        // Up in an arc and onto its face.
        end.at.lerpVectors(end.from, end.to, smooth(s));
        end.at.y += Math.sin(Math.PI * s) * Math.max(4, end.from.distanceTo(end.to) * 0.25);
        end.body.setNextKinematicTranslation(end.at);
      }
      const starts = this.hoses.flatMap(hose => hose.ends.map(end => end.start ?? Infinity));
      const last = Math.max(...starts) + rise;
      const k = Math.min(1, Math.max(0, (this.time - last) / calm));
      // Until both its ends are up, a hose passes through the pieces and is
      // damped a little more: half up, hung from one end and dragging the
      // rest, it would otherwise get caught on them, or pinned under pieces
      // landing on it, and thrash. Once it's up at both ends, each link goes
      // solid again as soon as it's clear of every piece, and not before,
      // so none is shoved out of one.
      for (const hose of this.hoses) {
        const up = hose.ends.every(end => end.start !== undefined && this.time - end.start >= rise);
        hose.links.forEach((link, i) => {
          if (i === 0 || i === hose.links.length - 1 || this.released.has(link)) return;
          const collider = link.collider(0);
          const solid = collider.collisionGroups() === groups.hose;
          if (!up && solid) collider.setCollisionGroups(groups.through);
          else if (up && !solid && !this.touching(link)) collider.setCollisionGroups(groups.hose);
          if (k === 0) link.setLinearDamping(up ? 0.8 : 2.5);
        });
      }
      if (k > 0) for (const hose of this.hoses) for (const link of hose.links) link.setLinearDamping(0.8 + k * k * 30);
      // Any link still shaking after that is caught between pieces: it gives
      // up on them and passes through, out of sight inside the build.
      if (k >= 1 && Math.round(this.time * 60) % 30 === 0) this.release();
    }
    this.world.step(undefined, this.hooks);
    this.moved = true;
  }

  // Lays the hoses' tubes along their links, once a frame however many
  // steps it took: rebuilding them is the costly part.
  draw() {
    if (!this.moved) return;
    this.moved = false;
    this.sync();
  }
  private moved = false;

  private release() {
    for (const hose of this.hoses) for (const link of hose.links) {
      const v = link.linvel();
      if (Math.hypot(v.x, v.y, v.z) > 0.3) {
        link.collider(0).setCollisionGroups(groups.through);
        this.released.add(link);
      }
    }
  }
  // Links given up on for good, by release().
  private released = new Set<RAPIER.RigidBody>();
  private still = { x: 0, y: 0, z: 0, w: 1 };
  // Whether a link is in or against any piece now in place.
  private touching(link: RAPIER.RigidBody) {
    let hit = false;
    this.world.intersectionsWithShape(link.translation(), this.still, new RAPIER.Ball(this.radius * 1.05), () => { hit = true; return false; }, undefined, (0b100 << 16) | 0b001);
    return hit;
  }

  // Runs the hoses on until they've come to rest, for a still picture.
  settle(seconds = 6) {
    for (let i = 0; i < seconds * 60; i++) {
      if (i === (seconds - calm) * 60) for (const hose of this.hoses) for (const link of hose.links) link.setLinearDamping(30);
      this.world.step(undefined, this.hooks);
      if (i > (seconds - calm / 2) * 60 && i % 30 === 0) this.release();
    }
    this.sync();
  }


  private sync() {
    for (const hose of this.hoses) {
      for (const end of hose.ends) {
        const s = this.time < 0 || end.start === undefined ? (end.at.equals(end.to) ? 1 : 0) : Math.min(1, Math.max(0, (this.time - end.start) / rise));
        if (end.free) {
          // Hanging, it points along the hose.
          const link = hose.links[hose.ends[0] === end ? 0 : hose.links.length - 1].translation();
          const along = new THREE.Vector3(link.x, link.y, link.z).sub(end.at);
          if (along.lengthSq() > 1e-9) end.fitting.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize());
        } else end.fitting.quaternion.slerpQuaternions(end.lying, end.standing, smooth(s));
        const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(end.fitting.quaternion);
        end.fitting.position.copy(end.at).addScaledVector(axis, -this.radius * fittingLength);
      }
      const points = [hose.ends[0].at.clone(), ...hose.links.map(link => new THREE.Vector3().copy(link.translation())), hose.ends[1].at.clone()];
      const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
      const tube = new THREE.TubeGeometry(curve, points.length * 3, hose.radius, 12, false);
      // u along the hose in the game's units, for the ribs.
      const uvs = tube.attributes.uv, length = curve.getLength();
      for (let i = 0; i < uvs.count; i++) uvs.setX(i, uvs.getX(i) * length);
      // The tube is the same size every time, so after the first its new
      // shape is copied into the buffers already on the GPU rather than
      // making new ones each frame, which some browsers choke on.
      const geometry = hose.mesh.geometry;
      if (geometry.attributes.position?.count === tube.attributes.position.count) {
        for (const name of ['position', 'normal', 'uv']) {
          const attribute = geometry.attributes[name] as THREE.BufferAttribute;
          (attribute.array as Float32Array).set(tube.attributes[name].array as Float32Array);
          attribute.needsUpdate = true;
        }
        tube.dispose();
      } else {
        geometry.dispose();
        for (const name of ['position', 'normal', 'uv']) (tube.attributes[name] as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
        hose.mesh.geometry = tube;
      }
    }
  }

  dispose() {
    for (const hose of this.hoses) {
      hose.mesh.geometry.dispose();
      this.parent.remove(hose.mesh);
      for (const { fitting } of hose.ends) {
        fitting.traverse(part => (part as THREE.Mesh).geometry?.dispose());
        this.parent.remove(fitting);
      }
    }
    this.hoses = [];
    this.world.free();
  }
}
