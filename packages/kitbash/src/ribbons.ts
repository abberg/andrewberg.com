import * as THREE from 'three/webgpu';
import RAPIER from '@dimforge/rapier3d-compat';

// Red ribbons with arrowheads, as in an exploded-view drawing: each comes
// out of one of the finished build's pieces, traces over the build from
// piece to piece, twisting as it goes, and heads off pointing outwards. They're flat bands with a little
// thickness, red on the face and darker on the back, and the arrowhead
// leads as they're drawn out along their paths.

export interface RibbonOptions {
  ribbons: number;
  // Width of the band, in the game's units.
  width: number;
  // How many whole turns a ribbon twists through, give or take.
  twist: number;
  // How far a ribbon goes over the build, in the build's widths (radii).
  length: number;
  // How much it lifts off and dips in between the pieces it passes over.
  weave: number;
}

// Each lit a little from within, so the sides away from the light stay
// red rather than going near black: `glow` sets how much.
const red = new THREE.MeshStandardMaterial({ color: 0xc4161c, emissive: 0xc4161c, roughness: 0.5, metalness: 0, side: THREE.DoubleSide });
const back = new THREE.MeshStandardMaterial({ color: 0x8a1014, emissive: 0x8a1014, roughness: 0.6, metalness: 0, side: THREE.DoubleSide });
export const glow = (amount: number) => { red.emissiveIntensity = back.emissiveIntensity = amount; };
glow(0.35);

// Samples along the shaft and the head, fixed, so the buffers stay the same
// size as the ribbon draws out and only the positions move.
const shaftSamples = 160, headSamples = 10;
const sections = shaftSamples + 1 + headSamples + 1;
// The band's thickness, and the head's length and width, for its width.
const thickness = 0.14, headLength = 2.4, headWidth = 2.3;
// How long one takes to draw out, and how long after one the next starts.
const draw = 1.8, stagger = 0.55;

const ease = (x: number) => x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
const smooth = (x: number) => x * x * (3 - 2 * x);

interface Ribbon {
  curve: THREE.CatmullRomCurve3;
  length: number;
  // The band's face normal along the curve, by arc length, twist and all.
  normals: THREE.Vector3[];
  mesh: THREE.Mesh;
  delay: number;
}

export class Ribbons {
  private ribbons: Ribbon[] = [];
  private time = -1;
  private width: number;

  // `groups` are the pieces where they stand, `parent` the figure they're in.
  constructor(groups: THREE.Object3D[], private parent: THREE.Object3D, eye: THREE.Vector3, options: RibbonOptions, rand: () => number) {
    this.width = options.width;
    if (!options.ribbons || !groups.length) return;
    parent.updateMatrixWorld(true);
    const toLocal = parent.matrixWorld.clone().invert();
    // The build's pieces in the figure's own units, and how far out they reach.
    const boxes = groups.map(group => new THREE.Box3().setFromObject(group).applyMatrix4(toLocal));
    const whole = boxes.reduce((all, box) => all.union(box), new THREE.Box3());
    const middle = whole.getCenter(new THREE.Vector3());
    const height = whole.max.y - whole.min.y;
    let reach = 0;
    for (const box of boxes) {
      const centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      reach = Math.max(reach, Math.hypot(centre.x - middle.x, centre.z - middle.z) + Math.hypot(size.x, size.z) / 2);
    }
    const w = this.width;
    const raycaster = new THREE.Raycaster();
    eye = parent.worldToLocal(eye.clone());
    const used: number[] = [];
    // The pieces as solid hulls, to keep the ribbons off them.
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const v = new THREE.Vector3(), position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
    for (const group of groups) {
      group.matrix.decompose(position, quaternion, scale);
      // A hull for each of its parts, as one for the whole piece would fill
      // in the gaps between them, as between a wing's fins.
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z).setRotation(quaternion));
      group.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const at = mesh.geometry.attributes.position;
        mesh.updateMatrix();
        const points = new Float32Array(at.count * 3);
        for (let i = 0; i < at.count; i++) {
          v.fromBufferAttribute(at, i).applyMatrix4(mesh.matrix).multiply(scale);
          points.set([v.x, v.y, v.z], i * 3);
        }
        const hull = RAPIER.ColliderDesc.convexHull(points);
        if (hull) world.createCollider(hull, body);
      });
    }
    world.step();
    // Moves `p` straight out from the build's middle, a little at a time,
    // until it's at least `clear` from every piece: always outwards, so the
    // ribbon wraps over the build like a band rather than jumping about.
    const still = { x: 0, y: 0, z: 0, w: 1 };
    const balls = new Map<number, RAPIER.Ball>();
    const clearOf = (p: THREE.Vector3, clear: number) => {
      let ball = balls.get(clear);
      if (!ball) balls.set(clear, ball = new RAPIER.Ball(clear));
      const out = p.clone().sub(middle).setY(0);
      if (out.lengthSq() < 1e-9) out.set(1, 0, 0);
      out.normalize();
      for (let k = 0; k < 200; k++) {
        let hit = false;
        world.intersectionsWithShape(p, still, ball, () => { hit = true; return false; });
        if (!hit) return;
        p.addScaledVector(out, clear * 0.25);
      }
    };

    const centres = boxes.map(box => box.getCenter(new THREE.Vector3()));
    const angleOf = (p: THREE.Vector3) => Math.atan2(p.z - middle.z, p.x - middle.x);
    // Where a ray from outside the build, in towards a piece's middle, first
    // meets it (or whatever's in the way), and which way it came in.
    const land = (i: number, tilt: number) => {
      const centre = centres[i];
      const out = centre.clone().sub(middle).setY(0);
      if (out.lengthSq() < 1e-6) out.set(Math.cos(rand() * 6.283), 0, Math.sin(rand() * 6.283));
      out.normalize().setY(tilt).normalize();
      const from = centre.clone().addScaledVector(out, reach * 3);
      const direction = out.clone().negate();
      raycaster.set(from.clone().applyMatrix4(parent.matrixWorld), direction.clone().transformDirection(parent.matrixWorld));
      const hit = raycaster.intersectObjects(groups, true)[0];
      const at = hit ? parent.worldToLocal(hit.point.clone()) : centre.clone().addScaledVector(out, boxes[i].getSize(new THREE.Vector3()).length() / 2);
      return { at, out };
    };

    // They go round the build alternately one way and the other.
    const way = rand() < 0.5 ? -1 : 1;
    for (let r = 0; r < options.ribbons; r++) {
      // A piece to come out of: up off the ground and out towards the edge,
      // and round the build from the ones already used.
      const weights = boxes.map((box, i) => {
        const centre = centres[i];
        const out = Math.hypot(centre.x - middle.x, centre.z - middle.z) / Math.max(reach, 1e-6);
        return (0.2 + (centre.y - whole.min.y) / height) ** 2 * (0.3 + out)
          * Math.min(1, ...used.map(u => (1 - Math.cos(angleOf(centre) - u)) / 2 + 0.02));
      });
      let pick = rand() * weights.reduce((x, y) => x + y, 0);
      let at = Math.max(0, weights.findIndex(x => (pick -= x) <= 0));
      used.push(angleOf(centres[at]));

      // It comes out of that piece and traces over the build from piece to
      // piece, going on round it one way, up and down as it goes, lifting
      // off and coming back down onto them by turns (the weave), until it's
      // gone its length; then it heads off outwards, the arrowhead pointing away.
      const turn = r % 2 ? -way : way;
      const clearance = w * 1.2;
      const first = land(at, (rand() - 0.3) * 0.6);
      const points = [first.at.clone().addScaledVector(first.out, -w * 0.6), first.at.clone().addScaledVector(first.out, clearance)];
      let last = first, angle = angleOf(centres[at]), y = centres[at].y, gone = 0;
      const target = options.length * reach;
      const visited = new Set([at]);
      for (let k = 1; gone < target && k < 40; k++) {
        angle += turn * THREE.MathUtils.degToRad(25 + rand() * 30);
        y = THREE.MathUtils.clamp(y + (rand() - 0.5) * height * 0.5, whole.min.y + height * 0.15, whole.max.y);
        let best = -1, score = Infinity;
        centres.forEach((centre, i) => {
          if (visited.has(i)) return;
          const da = Math.acos(Math.cos(angleOf(centre) - angle));
          const s = da * reach + Math.abs(centre.y - y) + rand() * reach * 0.2;
          if (s < score) { score = s; best = i; }
        });
        if (best < 0) break;
        visited.add(best);
        at = best;
        const next = land(at, (rand() - 0.5) * 0.8);
        const lift = k % 2 ? 1 + options.weave * 2.5 : 1;
        const point = next.at.clone().addScaledVector(next.out, clearance * lift);
        gone += point.distanceTo(points[points.length - 1]);
        points.push(point);
        last = next;
      }
      const away = last.out.clone().setY(last.out.y + 0.35).normalize();
      const run = w * headLength * 2.5;
      const end = points[points.length - 1];
      points.push(end.clone().addScaledVector(away, run * 0.5), end.clone().addScaledVector(away, run));
      // Then laid out finely along that and eased, so it bends round rather
      // than kinks, and pushed out off the pieces wherever it's too near:
      // its edges clear, and the arrowhead's barbs. Only the tail, where it
      // comes out of its piece, is let into it.
      const rough = new THREE.CatmullRomCurve3(points, false, 'centripetal');
      const count = THREE.MathUtils.clamp(Math.ceil(rough.getLength() / (w * 0.5)), 16, 600);
      const fine = rough.getSpacedPoints(count);
      const tucked = Math.ceil(w * 2 / (rough.getLength() / count));
      const headStart = count - Math.ceil(w * headLength * 1.5 / (rough.getLength() / count));
      const clear = (i: number) => i >= headStart ? w * (headWidth / 2 + 0.3) : w * 0.8;
      for (let pass = 0; pass < 8; pass++) {
        for (let i = tucked; i <= count; i++) clearOf(fine[i], clear(i));
        for (let i = tucked; i < count; i++) fine[i].lerp(fine[i - 1].clone().add(fine[i + 1]).multiplyScalar(0.5), 0.5);
      }
      for (let i = tucked; i <= count; i++) clearOf(fine[i], clear(i));
      const curve = new THREE.CatmullRomCurve3(fine.filter((_, i) => i % 3 === 0 || i === count), false, 'centripetal');
      curve.arcLengthDivisions = count * 4;
      const length = curve.getLength();

      // The face's normal along the curve, carried along without turning
      // (parallel transport), and then twisted. It starts out and ends up
      // facing the camera, with whole turns in between.
      const n = 400;
      const facing = (u: number, tangent: THREE.Vector3) => {
        const look = eye.clone().sub(curve.getPointAt(u));
        look.addScaledVector(tangent, -look.dot(tangent));
        return look.lengthSq() > 1e-9 ? look.normalize() : new THREE.Vector3(0, 1, 0).addScaledVector(tangent, -tangent.y).normalize();
      };
      const carried: THREE.Vector3[] = [], tangents: THREE.Vector3[] = [];
      let tangent = curve.getTangentAt(0);
      const normal = facing(0, tangent);
      for (let i = 0; i <= n; i++) {
        const next = curve.getTangentAt(i / n);
        const axis = tangent.clone().cross(next);
        if (axis.lengthSq() > 1e-12) normal.applyAxisAngle(axis.normalize(), Math.acos(THREE.MathUtils.clamp(tangent.dot(next), -1, 1)));
        tangent = next;
        normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
        carried.push(normal.clone());
        tangents.push(tangent.clone());
      }
      const want = facing(1, tangent);
      const off = Math.atan2(normal.clone().cross(want).dot(tangent), normal.dot(want));
      const turns = Math.round(options.twist * (0.5 + rand())) * (rand() < 0.5 ? -1 : 1);
      const twist = off + turns * Math.PI * 2;
      const normals = carried.map((c, i) => c.applyAxisAngle(tangents[i], twist * smooth(i / n)));

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sections * 8 * 3 + 8 * 3), 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sections * 8 * 3 + 8 * 3), 3));
      // Per section, eight vertices: the face's two edges, the back's two,
      // and the two sides' two each. Strips join each section to the next,
      // all but across the step from the shaft to the head.
      const face: number[] = [], rear: number[] = [];
      for (let i = 0; i < sections - 1; i++) {
        if (i === shaftSamples) continue;
        const a = i * 8, b = a + 8;
        for (const [list, o] of [[face, 0], [rear, 2], [face, 4], [face, 6]] as const)
          list.push(a + o, b + o, a + o + 1, a + o + 1, b + o, b + o + 1);
      }
      // The tail's end, and the back of the head's barbs.
      const caps = sections * 8;
      face.push(caps, caps + 1, caps + 2, caps, caps + 2, caps + 3, caps + 4, caps + 5, caps + 6, caps + 4, caps + 6, caps + 7);
      geometry.setIndex([...face, ...rear]);
      geometry.addGroup(0, face.length, 0);
      geometry.addGroup(face.length, rear.length, 1);
      const mesh = new THREE.Mesh(geometry, [red, back]);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      parent.add(mesh);
      this.ribbons.push({ curve, length, normals, mesh, delay: this.ribbons.length * stagger });
    }
    world.free();
  }

  // Draws them out one after another.
  start() {
    this.time = 0;
  }

  // Shows them whole, straight away.
  show() {
    this.time = Infinity;
    for (const ribbon of this.ribbons) this.shape(ribbon, 1);
  }

  step(dt = 1 / 60) {
    if (this.time < 0 || this.time === Infinity) return;
    this.time += dt;
    let going = false;
    for (const ribbon of this.ribbons) {
      const k = (this.time - ribbon.delay) / draw;
      if (k < 1) going = true;
      if (k > 0) this.shape(ribbon, ease(Math.min(1, k)));
    }
    if (!going) this.time = Infinity;
  }

  // Lays the ribbon along its curve as far as `drawn` of the way, arrowhead first.
  private shape({ curve, length, normals, mesh }: Ribbon, drawn: number) {
    const w = this.width / 2, t = this.width * thickness / 2;
    const end = length * drawn;
    const head = Math.min(this.width * headLength, end * 0.6);
    const shaft = end - head;
    const tail = this.width * 5;
    const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const normal = mesh.geometry.attributes.normal as THREE.BufferAttribute;
    const p = new THREE.Vector3(), T = new THREE.Vector3(), N = new THREE.Vector3(), A = new THREE.Vector3();
    const v = new THREE.Vector3(), e = new THREE.Vector3();
    const frame = (s: number) => {
      const u = THREE.MathUtils.clamp(s / length, 0, 1);
      curve.getPointAt(u, p);
      curve.getTangentAt(u, T);
      const f = u * (normals.length - 1), i = Math.min(Math.floor(f), normals.length - 2);
      N.lerpVectors(normals[i], normals[i + 1], f - i);
      N.addScaledVector(T, -N.dot(T)).normalize();
      A.crossVectors(T, N);
    };
    const set = (index: number, side: number, up: number, half: number, nx: THREE.Vector3) => {
      v.copy(p).addScaledVector(A, side * half).addScaledVector(N, up * t);
      position.setXYZ(index, v.x, v.y, v.z);
      normal.setXYZ(index, nx.x, nx.y, nx.z);
    };
    const section = (i: number, s: number, half: number, slope: number) => {
      frame(s);
      const b = i * 8;
      set(b, 1, 1, half, N);
      set(b + 1, -1, 1, half, N);
      set(b + 2, 1, -1, half, e.copy(N).negate());
      set(b + 3, -1, -1, half, e);
      e.copy(A).addScaledVector(T, -slope).normalize();
      set(b + 4, 1, 1, half, e);
      set(b + 5, 1, -1, half, e);
      e.copy(A).negate().addScaledVector(T, -slope).normalize();
      set(b + 6, -1, -1, half, e);
      set(b + 7, -1, 1, half, e);
    };
    for (let i = 0; i <= shaftSamples; i++) {
      const s = shaft * i / shaftSamples;
      const k = Math.min(1, s / tail);
      section(i, s, w * (0.2 + 0.8 * smooth(k)), k < 1 ? w * 0.8 * 6 * k * (1 - k) / tail : 0);
    }
    const barb = w * headWidth * Math.min(1, head / (this.width * headLength));
    for (let i = 0; i <= headSamples; i++) {
      const s = shaft + head * i / headSamples;
      section(shaftSamples + 1 + i, s, barb * (1 - i / headSamples), head > 0 ? -barb / head : 0);
    }
    // The caps face back down the ribbon.
    const caps = sections * 8;
    for (const [at, s, half] of [[caps, 0, w * 0.2], [caps + 4, shaft, barb]] as const) {
      frame(s);
      e.copy(T).negate();
      set(at, 1, 1, half, e);
      set(at + 1, 1, -1, half, e);
      set(at + 2, -1, -1, half, e);
      set(at + 3, -1, 1, half, e);
    }
    position.needsUpdate = normal.needsUpdate = true;
    mesh.visible = end > 0;
  }

  dispose() {
    for (const { mesh } of this.ribbons) {
      mesh.geometry.dispose();
      this.parent.remove(mesh);
    }
    this.ribbons = [];
  }
}
