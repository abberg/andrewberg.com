import * as THREE from 'three/webgpu';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Placed } from './assemble';
import type { Piece } from './kit';

// Where a piece is and how it's moving, in the build's own units.
export interface Pose { position: THREE.Vector3; quaternion: THREE.Quaternion; linvel: THREE.Vector3; angvel: THREE.Vector3 }

await RAPIER.init();

export interface PhysicsOptions {
  // How many pieces may be flying in at once, and the least time between
  // one setting off and the next, in seconds, so they go in a stream rather
  // than in batches.
  together: number;
  every: number;
  // How hard the attractors pull, and how fast a piece may travel, in the
  // game's units (a unit is about 10 cm on the figure).
  pull: number;
  speed: number;
  // The whirlwind: how fast the build spins as it goes together, in degrees
  // a second, how many extra times round each piece swirls on its way up to
  // its join, and roughly how long that trip takes, in seconds.
  spin: number;
  swirl: number;
  flight: number;
}

const smooth = (x: number) => x * x * (3 - 2 * x);

// The build, put together for real, as a whirlwind. The pieces start tipped
// out on the ground round where the build will stand, the first piece right
// under its place, which it rises up into before the rest follow. Then the
// build turns round on itself as it grows, and in the order they were
// planned the pieces are swept up off the ground towards it: each spirals
// in round the build's upright axis, rising fast and closing in late, so it
// arcs up and over onto its join, turning as it goes to arrive lying the way
// it should. At the end an attractor at the join, a spring pulling the
// piece's plug onto the socket or face it goes on, settles it, and once it's
// close and still it locks there, turning with the build and solid for the
// loose pieces to knock against.
export class Assembly {
  readonly world = new RAPIER.World({ x: 0, y: -98, z: 0 });
  private bodies: RAPIER.RigidBody[] = [];
  private state: ('loose' | 'flying' | 'locked')[] = [];
  private targets: { position: THREE.Vector3; quaternion: THREE.Quaternion }[] = [];
  private next = 0;
  private time = 0;
  private launched = -Infinity;
  // Pieces in the last stretch of their flight, settling onto their join.
  // They no longer hold a place in the queue, so the next piece sets off
  // while they settle and there is no lull between one lot and the next.
  private arriving = new Set<number>();
  // The build's upright axis, where it turns and the pieces swirl round, and
  // how far round it has turned.
  private axis = new THREE.Vector3();
  private turned = 0;
  private turning = 0;
  // Each flying piece's way up: where its plug set off from, as distance out
  // from the axis, angle round it and height, how it was turned, when it set
  // off, how long it takes and how many extra times round it swirls.
  private paths = new Map<number, { out: number; round: number; height: number; quaternion: THREE.Quaternion; start: number; length: number; swirl: number }>();
  private rand: () => number;
  // Collision groups: the ground, loose and locked pieces collide with each
  // other; flying pieces pass through everything, so they can't jam on their way in.
  // Debris from a blown-up build hits the ground but passes through other
  // pieces, which it may be tangled up with as it flies apart.
  private static solid = (0b011 << 16) | 0b011;
  private static ghost = (0b100 << 16) | 0b000;
  private static debris = (0b1000 << 16) | 0b0001;
  private static floor = (0b1111 << 16) | 0b1111;
  // Blown apart: the pieces just fly and fall.
  private exploded = false;
  // How long the pieces lie on the ground before the build starts.
  private wait = 1.2;

  // `from` gives the pieces where they already are, flying from the last
  // build as it blew up; any piece not in it starts tipped out as usual.
  constructor(private placed: Placed[], ground: number, private options: PhysicsOptions, rand: () => number, private from?: Map<Piece, Pose>) {
    this.rand = rand;
    if (from) this.wait = 2.4;
    // A deep floor, so pieces blown apart fast can't pass right through it.
    const floor = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, ground - 50, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(1000, 50, 1000).setFriction(0.9).setCollisionGroups(Assembly.floor), floor);

    // The spread of the tipped-out pieces: a ring round the build's footprint.
    const middle = new THREE.Vector3(), position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
    for (const { matrix } of placed) middle.add(position.setFromMatrixPosition(matrix));
    middle.divideScalar(placed.length);
    this.axis.set(middle.x, 0, middle.z);
    const reach = Math.max(...placed.map(({ matrix }) => position.setFromMatrixPosition(matrix).setY(0).distanceTo(middle.clone().setY(0)))) + 6;

    placed.forEach(({ piece, matrix }, i) => {
      matrix.decompose(position, quaternion, scale);
      this.targets.push({ position: position.clone(), quaternion: quaternion.clone() });
      const desc = RAPIER.RigidBodyDesc.dynamic();
      const pose = from?.get(piece);
      if (pose) {
        // Never under the ground: a piece left there would take forever to come back up.
        desc.setTranslation(pose.position.x, Math.max(pose.position.y, ground + piece.size * 0.5), pose.position.z).setRotation(pose.quaternion)
          .setLinvel(pose.linvel.x, pose.linvel.y, pose.linvel.z).setAngvel(pose.angvel)
          .setLinearDamping(0.2).setAngularDamping(0.4);
      } else if (i === 0) {
        // The first piece lies on the ground right under where it will stand.
        desc.setTranslation(position.x, ground + piece.size, position.z)
          .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.3, rand() * 6.3, rand() * 6.3)))
          .setLinearDamping(0.2).setAngularDamping(0.4);
      } else {
        const angle = rand() * Math.PI * 2, distance = reach * (0.8 + rand() * 0.7);
        desc.setTranslation(middle.x + Math.cos(angle) * distance, ground + piece.size + rand() * 6, middle.z + Math.sin(angle) * distance)
          .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.3, rand() * 6.3, rand() * 6.3)))
          .setLinearDamping(0.2).setAngularDamping(0.4);
      }
      const body = this.world.createRigidBody(desc);
      const points = new Float32Array(piece.meshes.flatMap(mesh => Array.from(mesh.geometry.attributes.position.array as Float32Array)));
      const collider = (RAPIER.ColliderDesc.convexHull(points) ?? RAPIER.ColliderDesc.ball(piece.size * 0.5))
        .setFriction(0.8).setRestitution(0.1).setCollisionGroups(pose ? Assembly.debris : Assembly.solid);
      this.world.createCollider(collider, body);
      this.bodies.push(body);
      this.state.push('loose');
    });
  }

  get done() { return this.state.every(s => s === 'locked'); }
  // Whether a piece has landed and locked into its place.
  locked(i: number) { return this.state[i] === 'locked'; }
  // Every piece locked and the build come to rest.
  get finished() { return !this.exploded && this.done && Math.abs(this.turning) < 0.002; }
  // Whether the first piece is nearly up: in the air for most of a second,
  // or already settling into place, whichever comes first.
  get rooted() {
    return this.state[0] === 'locked' || this.arriving.has(0) || (this.rootLaunched >= 0 && this.time - this.rootLaunched >= 0.8);
  }
  private rootLaunched = -1;

  // Where a piece goes, with the build turned however far it has turned.
  private goal(i: number) {
    const { position, quaternion } = this.targets[i];
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.turned);
    return {
      position: position.clone().sub(this.axis).applyQuaternion(turn).add(this.axis),
      quaternion: turn.multiply(quaternion),
    };
  }

  // Where a flying piece's plug should be a share s of the way up its path
  // to the point `to`: rising quickly, closing in on the axis late, and
  // swirling round it, so the path arcs up and over.
  private along(path: NonNullable<ReturnType<Assembly['paths']['get']>>, to: THREE.Vector3, s: number, out = new THREE.Vector3()) {
    const rel = to.clone().sub(this.axis);
    const outTo = Math.hypot(rel.x, rel.z), roundTo = Math.atan2(rel.z, rel.x);
    // Round the same way the build turns: a turn about the upright axis
    // carries the angle measured here downwards.
    let ahead = (path.round - roundTo) % (Math.PI * 2);
    if (ahead < 0) ahead += Math.PI * 2;
    const round = path.round - (ahead + path.swirl * Math.PI * 2) * smooth(s);
    const distance = path.out + (outTo - path.out) * s ** 1.6;
    const rise = 1 - (1 - s) ** 2;
    const height = path.height + (to.y - path.height) * rise + Math.sin(Math.PI * s) * Math.max(4, path.out * 0.25);
    return out.set(this.axis.x + Math.cos(round) * distance, height, this.axis.z + Math.sin(round) * distance);
  }

  step(dt: number) {
    this.time += dt;
    if (this.exploded) {
      this.world.timestep = dt;
      this.world.step();
      return;
    }
    // The build spins steadily while it goes together, easing up to speed
    // once the first piece is in place and easing to a stop after the last.
    const rate = this.state[0] === 'locked' && !this.done ? THREE.MathUtils.degToRad(this.options.spin) : 0;
    this.turning += (rate - this.turning) * Math.min(1, dt * 1.2);
    this.turned += this.turning * dt;
    this.bodies.forEach((body, i) => {
      if (this.state[i] !== 'locked') return;
      const { position, quaternion } = this.goal(i);
      body.setNextKinematicTranslation(position);
      body.setNextKinematicRotation(quaternion);
    });
    // Let the tipped-out pieces settle for a moment first.
    if (this.time > this.wait) {
      const flying = this.state.filter((s, i) => s === 'flying' && !this.arriving.has(i)).length;
      // The first piece rises into place on its own, then the rest come to it.
      const ready = this.next === 0 || this.state[0] === 'locked' || this.arriving.has(0);
      if (ready && this.next < this.bodies.length && flying < this.options.together && this.time - this.launched >= this.options.every) {
        this.launched = this.time;
        this.launch(this.next++);
      }
    }
    const plug = new THREE.Vector3(), q = new THREE.Quaternion(), error = new THREE.Quaternion();
    const spin = new THREE.Vector3(), lever = new THREE.Vector3(), want = new THREE.Vector3(), velocity = new THREE.Vector3();
    this.bodies.forEach((body, i) => {
      if (this.state[i] !== 'flying') return;
      const target = this.goal(i);
      const r = body.rotation(), t = body.translation();
      q.set(r.x, r.y, r.z, r.w);
      const goal = this.placed[i].plug.clone().applyQuaternion(target.quaternion).add(target.position);
      plug.copy(this.placed[i].plug).applyQuaternion(q).add(new THREE.Vector3(t.x, t.y, t.z));
      // Rapier's velocities are those of the centre of mass and the turning
      // about it, so the plug is reached from there.
      lever.copy(plug).sub(new THREE.Vector3().copy(body.worldCom()));
      const path = this.paths.get(i);
      const s = path ? Math.min(1, (this.time - path.start) / path.length) : 1;
      if (path && s < 1) {
        // On the way up: follow the path, turning gradually from how the
        // piece lay on the ground to how it should sit.
        const facing = path.quaternion.clone().slerp(target.quaternion, smooth(s));
        error.copy(facing).multiply(q.clone().invert());
        if (error.w < 0) error.set(-error.x, -error.y, -error.z, -error.w);
        const angle = 2 * Math.acos(Math.min(1, error.w));
        spin.set(error.x, error.y, error.z);
        if (spin.lengthSq() > 1e-12) spin.normalize().multiplyScalar(Math.min(angle * 8, 12));
        else spin.set(0, 0, 0);
        const here = this.along(path, goal, s);
        const next = this.along(path, goal, Math.min(1, s + dt / path.length));
        want.subVectors(next, here).divideScalar(dt).addScaledVector(plug.clone().sub(here), -6);
        want.sub(velocity.crossVectors(spin, lever));
        body.setLinvel(want, true);
        body.setAngvel(spin, true);
        return;
      }
      // The join is being carried round with the build: keep up with it.
      const carried = new THREE.Vector3(goal.z - this.axis.z, 0, -(goal.x - this.axis.x)).multiplyScalar(this.turning);
      // Turn towards the target: the rotation still to go, as an axis and angle.
      error.copy(target.quaternion).multiply(q.clone().invert());
      if (error.w < 0) error.set(-error.x, -error.y, -error.z, -error.w);
      const angle = 2 * Math.acos(Math.min(1, error.w));
      spin.set(error.x, error.y, error.z);
      if (spin.lengthSq() > 1e-12) spin.normalize().multiplyScalar(Math.min(angle * this.options.pull * 0.6, 6));
      else spin.set(0, 0, 0);
      // Pull the plug towards where it goes: the centre moves so that, with
      // the turning, the plug travels straight at its target.
      want.subVectors(goal, plug).multiplyScalar(this.options.pull);
      if (want.length() > this.options.speed) want.setLength(this.options.speed);
      want.add(carried);
      spin.y += this.turning;
      want.sub(velocity.crossVectors(spin, lever));
      // Ease the actual velocities towards the wanted ones, so pieces swing in
      // with some weight rather than snapping onto a rail. The velocities
      // are turned with the build first, so the easing happens as seen from
      // the turning build and a piece riding round with its join doesn't
      // drag behind it.
      const carry = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.turning * dt);
      const ease = Math.min(1, dt * 6);
      const v = new THREE.Vector3().copy(body.linvel()).applyQuaternion(carry).lerp(want, ease);
      const w = new THREE.Vector3().copy(body.angvel()).applyQuaternion(carry).lerp(spin, ease);
      body.setLinvel(v, true);
      body.setAngvel(w, true);
      // Close and slow enough: lock it in.
      const size = this.placed[i].piece.size;
      const gap = goal.distanceTo(plug);
      if (gap < size * 0.4 && angle < 0.3) this.arriving.add(i);
      if (gap < Math.max(0.05, size * 0.02) && angle < 0.03) this.lock(i);
    });
    this.world.timestep = dt;
    this.world.step();
  }

  private launch(i: number) {
    const body = this.bodies[i];
    this.state[i] = 'flying';
    if (i === 0) this.rootLaunched = this.time;
    body.setGravityScale(0, true);
    body.collider(0).setCollisionGroups(Assembly.ghost);
    body.setLinearDamping(0);
    body.setAngularDamping(0);
    if (i === 0 && !this.from?.has(this.placed[0].piece)) {
      // A hop off the ground to start.
      body.applyImpulse({ x: 0, y: body.mass() * 20, z: 0 }, true);
      return;
    }
    // The rest are swept up along a path from where they lie.
    const r = body.rotation(), t = body.translation();
    const quaternion = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const from = this.placed[i].plug.clone().applyQuaternion(quaternion).add(new THREE.Vector3(t.x, t.y, t.z)).sub(this.axis);
    this.paths.set(i, {
      out: Math.hypot(from.x, from.z), round: Math.atan2(from.z, from.x), height: from.y,
      quaternion, start: this.time,
      length: this.options.flight * (0.75 + this.rand() * 0.5),
      swirl: this.options.swirl * (0.6 + this.rand() * 0.8),
    });
  }

  private lock(i: number) {
    const body = this.bodies[i], { position, quaternion } = this.goal(i);
    this.state[i] = 'locked';
    this.arriving.delete(i);
    body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    body.setTranslation(position, true);
    body.setRotation(quaternion, true);
    body.setNextKinematicTranslation(position);
    body.setNextKinematicRotation(quaternion);
    body.collider(0).setCollisionGroups(Assembly.solid);
  }

  // Blows the build apart: every piece flies out from low in the middle and
  // up, tumbling, then falls to the ground.
  explode(rand: () => number) {
    this.exploded = true;
    const middle = new THREE.Vector3(), low = Math.min(...this.bodies.map(body => body.translation().y));
    for (const body of this.bodies) middle.add(new THREE.Vector3().copy(body.translation()));
    middle.divideScalar(this.bodies.length);
    middle.y = low + (middle.y - low) * 0.5;
    for (const body of this.bodies) {
      body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      body.enableCcd(true);
      body.setGravityScale(1, true);
      body.setLinearDamping(0.2);
      body.setAngularDamping(0.4);
      body.collider(0).setCollisionGroups(Assembly.debris);
      const out = new THREE.Vector3().copy(body.translation()).sub(middle);
      out.y *= 0.5;
      out.normalize().multiplyScalar(25 + rand() * 30);
      out.y = Math.max(out.y, 0) + 30 + rand() * 25;
      body.setLinvel(out, true);
      body.setAngvel({ x: (rand() - 0.5) * 16, y: (rand() - 0.5) * 16, z: (rand() - 0.5) * 16 }, true);
    }
  }

  // Each piece's pose and motion right now.
  poses() {
    const poses = new Map<Piece, Pose>();
    this.bodies.forEach((body, i) => poses.set(this.placed[i].piece, {
      position: new THREE.Vector3().copy(body.translation()),
      quaternion: new THREE.Quaternion().copy(body.rotation()),
      linvel: new THREE.Vector3().copy(body.linvel()),
      angvel: new THREE.Vector3().copy(body.angvel()),
    }));
    return poses;
  }

  // Copies each body's pose onto its piece's group.
  sync(groups: THREE.Object3D[]) {
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    this.bodies.forEach((body, i) => {
      const t = body.translation(), r = body.rotation();
      groups[i].matrix.compose(p.set(t.x, t.y, t.z), q.set(r.x, r.y, r.z, r.w), one);
      groups[i].matrixWorldNeedsUpdate = true;
    });
  }

  dispose() { this.world.free(); }
}
