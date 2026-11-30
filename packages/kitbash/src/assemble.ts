import * as THREE from 'three/webgpu';
import type { Piece } from './kit';
import { frame, type Face } from './faces';

export interface Placed {
  piece: Piece;
  matrix: THREE.Matrix4;
  // The point on the piece, in its own space, that joins it to the build:
  // its joint, or the middle of the face it's glued by.
  plug: THREE.Vector3;
  // The index of the piece it's joined to, or -1 for the first.
  parent: number;
}

export interface Options {
  seed: number;
  // How far a piece may swing off its socket, in degrees.
  swing: number;
  // How strongly a socket prefers pieces the size of the one it held.
  fit: number;
  // How many thin rods span between compact clusters. With none, the build
  // sprawls freely.
  bridges: number;
  // Plug pieces in at the rig's joints, glue them flat face to flat face, or
  // both: a skeleton of the bigger pieces at their joints, then the rest
  // glued on over it.
  attach: 'joints' | 'faces' | 'mixed' | 'dla';
  // In the mixed build, the share of the pieces, biggest first, that make the skeleton.
  skeleton: number;
  // When gluing, how strongly open faces out in the clear are favoured over
  // ones down in the build's hollows, where a piece would be lost from view.
  exposure: number;
}

// Sixteen directions spread evenly over the half of the sky above a face
// whose frame has its normal along z.
const hemisphere = Array.from({ length: 16 }, (_, i) => {
  const z = 1 - (i + 0.5) / 16, r = Math.sqrt(1 - z * z), a = i * 2.39996;
  return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z);
});

// Long thin pieces that can carry a cluster at their far end: the beam
// rifle's barrels and the wing blades.
const isRod = (piece: Piece) => piece.length / piece.thickness >= 4;

// Small seeded generator (mulberry32).
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Builds a new figure from the kit, every piece used at most once. It starts
// from a piece with several sockets and keeps plugging a spare piece into an
// open socket: the piece's plug goes where the original piece's plug went,
// lined up the same way, then twisted a quarter turn or more about its own
// length and swung a little. Sockets favour pieces about the size of the one
// they held, and placements that bury a piece in what's already built are
// avoided.
export function assemble(kit: Piece[], options: Options): Placed[] {
  if (options.attach === 'faces' || options.attach === 'dla') return glue(kit, options);
  if (options.attach === 'mixed') {
    const count = Math.max(1, Math.round(kit.length * options.skeleton));
    const big = [...kit].sort((a, b) => b.size - a.size).slice(0, count);
    const skeleton = assemble(big, { ...options, attach: 'joints' });
    const used = new Set(skeleton.map(({ piece }) => piece));
    return glue(kit.filter(piece => !used.has(piece)), { ...options, seed: options.seed + 1 }, skeleton);
  }
  const rand = random(options.seed);
  const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)];
  const spare = [...kit];
  const take = (piece: Piece) => spare.splice(spare.indexOf(piece), 1);

  const placed: Placed[] = [];
  const bulk: THREE.Sphere[] = [];
  let open: THREE.Matrix4[] = [];
  // Sockets left open on finished clusters, back in play if a cluster dies out early.
  const shelved: THREE.Matrix4[] = [];
  const sizeOf = new Map<THREE.Matrix4, number>();
  // The cluster being built: its pieces' centres, and how many it should get.
  let cluster: THREE.Vector3[] = [];
  // Which placed piece each open socket belongs to.
  const ownerOf = new Map<THREE.Matrix4, number>();
  const add = (piece: Piece, matrix: THREE.Matrix4, parent = -1) => {
    take(piece);
    placed.push({ piece, matrix, plug: new THREE.Vector3(), parent });
    const centre = piece.centre.clone().applyMatrix4(matrix);
    bulk.push(new THREE.Sphere(centre, piece.size * 0.7));
    cluster.push(centre);
    for (const socket of piece.sockets) {
      const at = matrix.clone().multiply(socket.at);
      sizeOf.set(at, socket.size);
      ownerOf.set(at, placed.length - 1);
      open.push(at);
    }
  };

  const bridges = Math.min(options.bridges, kit.filter(isRod).length);
  // Rods are kept back for the bridges.
  const rods = bridges ? kit.filter(isRod).sort(() => rand() - 0.5).slice(0, bridges) : [];
  const perCluster = (kit.length - bridges) / (bridges + 1);
  let built = 0;

  const hubs = kit.filter(piece => piece.sockets.length >= 3);
  add(pick(hubs.length ? hubs : kit), new THREE.Matrix4());
  // Each cluster after the first starts from a hub kept back for it, the
  // biggest pieces with the most sockets, so it grows bulky rather than
  // trailing off as a chain of limbs.
  const kept = bridges ? spare.filter(piece => !rods.includes(piece) && piece.sockets.length >= 2)
    .sort((a, b) => b.size * b.sockets.length - a.size * a.sockets.length).slice(0, bridges) : [];
  let starting = false;

  const swing = THREE.MathUtils.degToRad(options.swing);
  const turn = new THREE.Matrix4();
  const side = new THREE.Vector3();
  while (spare.length) {
    if (bridges) {
      if (!open.length) open = shelved.splice(0);
      if (!open.length) break;
      // The cluster is full: span a rod out from it and start the next at its tip.
      if (rods.length && placed.length - built >= perCluster) {
        bridge(rods.pop()!);
        continue;
      }
    } else if (!open.length) break;
    // Clusters keep compact by building on the sockets nearest their middle.
    const index = bridges ? nearest() : Math.floor(rand() * open.length);
    const socket = open.splice(index, 1)[0];
    const wanted = sizeOf.get(socket)!;
    // With only this socket left open, the piece has to carry the build on.
    const pool = spare.filter(piece => !rods.includes(piece) && !kept.includes(piece));
    if (starting) pool.splice(0, pool.length, kept.shift()!);
    starting = false;
    const carriers = pool.filter(piece => piece.sockets.length);
    const choices = open.length === 0 && !shelved.length && pool.length > 1 && carriers.length ? carriers : pool;
    if (!choices.length) {
      // Nothing left but what was kept back.
      if (kept.length) { kept.length = 0; open.push(socket); continue; }
      break;
    }

    let best: { piece: Piece; matrix: THREE.Matrix4; score: number } | undefined;
    for (let attempt = 0; attempt < 10; attempt++) {
      // Weighted by how close the piece is to the size the socket held.
      const weights = choices.map(piece => Math.exp(-options.fit * Math.abs(Math.log(piece.size / wanted))));
      let r = rand() * weights.reduce((a, b) => a + b, 0);
      const piece = choices[weights.findIndex(w => (r -= w) <= 0)] ?? choices[choices.length - 1];

      side.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(piece.axis).normalize();
      const matrix = socket.clone()
        .multiply(turn.makeRotationAxis(piece.axis, (Math.PI / 2) * Math.floor(rand() * 4)))
        .multiply(turn.makeRotationAxis(side, (rand() * 2 - 1) * swing));
      const centre = piece.centre.clone().applyMatrix4(matrix);
      // How deep the piece sinks into what's built, as a share of its size.
      let buried = 0;
      for (const other of bulk) buried = Math.max(buried, (other.radius + piece.size * 0.7 - centre.distanceTo(other.center)) / piece.size);
      const score = buried + rand() * 0.05;
      if (!best || score < best.score) best = { piece, matrix, score };
      if (buried <= 0.2) break;
    }
    add(best!.piece, best!.matrix, ownerOf.get(socket));
  }
  return placed;

  // An open socket near the cluster's middle, picked at random with the
  // nearest the likeliest.
  function nearest() {
    const middle = cluster.reduce((sum, c) => sum.add(c), new THREE.Vector3()).divideScalar(cluster.length);
    const at = new THREE.Vector3();
    const weights = open.map(socket => 1 / (0.5 + at.setFromMatrixPosition(socket).distanceTo(middle)) ** 3);
    let r = rand() * weights.reduce((a, b) => a + b, 0);
    const index = weights.findIndex(w => (r -= w) <= 0);
    return index < 0 ? open.length - 1 : index;
  }

  // Plugs the rod into whichever open socket, turned whichever way, carries
  // its tip furthest out from the cluster, and leaves only the tip open.
  function bridge(rod: Piece) {
    const middle = cluster.reduce((sum, c) => sum.add(c), new THREE.Vector3()).divideScalar(cluster.length);
    // A rod with no sockets of its own takes the next cluster on its tip.
    const tips = rod.sockets.length
      ? rod.sockets
      : [{ at: new THREE.Matrix4().makeTranslation(rod.centre.x * 2, rod.centre.y * 2, rod.centre.z * 2), size: rod.thickness * 1.5 }];
    let best: { socket: THREE.Matrix4; matrix: THREE.Matrix4; out: number } | undefined;
    const tip = new THREE.Vector3();
    for (const socket of open) for (let quarter = 0; quarter < 4; quarter++) {
      side.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(rod.axis).normalize();
      const matrix = socket.clone()
        .multiply(turn.makeRotationAxis(rod.axis, (Math.PI / 2) * quarter))
        .multiply(turn.makeRotationAxis(side, (rand() * 2 - 1) * swing));
      tip.copy(rod.centre).multiplyScalar(2).applyMatrix4(matrix);
      const out = tip.distanceTo(middle);
      if (!best || out > best.out) best = { socket, matrix, out };
    }
    open.splice(open.indexOf(best!.socket), 1);
    shelved.push(...open);
    open = [];
    built = placed.length + 1;
    take(rod);
    placed.push({ piece: rod, matrix: best!.matrix, plug: new THREE.Vector3(), parent: ownerOf.get(best!.socket) ?? -1 });
    bulk.push(new THREE.Sphere(rod.centre.clone().applyMatrix4(best!.matrix), rod.thickness));
    cluster = [];
    starting = kept.length > 0;
    for (const socket of tips) {
      const at = best!.matrix.clone().multiply(socket.at);
      sizeOf.set(at, socket.size);
      ownerOf.set(at, placed.length - 1);
      open.push(at);
      cluster.push(new THREE.Vector3().setFromMatrixPosition(at));
    }
  }
}

// Builds a figure by gluing pieces together flat face to flat face, with no
// regard for where they used to join. It starts from the piece with the most
// flat area, then keeps taking an unused face somewhere on the build, bigger
// faces likelier, and gluing a spare piece onto it by one of that piece's own
// faces: the two pressed together, middle to middle, turned a quarter turn or
// more about the join. Faces prefer partners of about their own area, and
// placements that bury a piece in what's already built are avoided.
function glue(kit: Piece[], options: Options, start: Placed[] = []): Placed[] {
  const rand = random(options.seed);
  const spare = kit.filter(piece => piece.faces.length);
  const placed: Placed[] = [];
  const bulk: THREE.Sphere[] = [];
  // Faces on the build still free to glue to, in world space.
  // Each knows which piece's bulk it's on, so that bulk doesn't count as blocking it.
  const open: { face: Face; world: THREE.Matrix4; owner: number }[] = [];
  const add = (piece: Piece, matrix: THREE.Matrix4, used?: Face, parent = -1) => {
    spare.splice(spare.indexOf(piece), 1);
    placed.push({ piece, matrix, plug: used ? used.centre.clone() : new THREE.Vector3(), parent });
    bulk.push(new THREE.Sphere(piece.centre.clone().applyMatrix4(matrix), piece.size * 0.7));
    for (const face of piece.faces) if (face !== used) open.push({ face, world: matrix.clone().multiply(frame(face)), owner: bulk.length - 1 });
  };
  const flat = (piece: Piece) => piece.faces.reduce((sum, face) => sum + face.area, 0);
  // Grow over what's built already, or from the flattest piece.
  for (const { piece, matrix, plug, parent } of start) {
    placed.push({ piece, matrix, plug, parent });
    bulk.push(new THREE.Sphere(piece.centre.clone().applyMatrix4(matrix), piece.size * 0.7));
    for (const face of piece.faces) open.push({ face, world: matrix.clone().multiply(frame(face)), owner: bulk.length - 1 });
  }
  if (!start.length && spare.length) add(spare.reduce((x, y) => (flat(x) >= flat(y) ? x : y)), new THREE.Matrix4());

  // Turns a face's frame round to face the other way, so two faces meet.
  const flip = new THREE.Matrix4().makeRotationY(Math.PI);
  const turn = new THREE.Matrix4();
  const weighted = <T>(list: T[], weight: (item: T) => number) => {
    const weights = list.map(weight);
    let r = rand() * weights.reduce((x, y) => x + y, 0);
    const index = weights.findIndex(w => (r -= w) <= 0);
    return index < 0 ? list.length - 1 : index;
  };
  while (spare.length && open.length) {
    const site = open.splice(options.attach === 'dla' ? wander()
      : weighted(open, o => Math.sqrt(o.face.area) * (1e-3 + exposed(o) ** options.exposure)), 1)[0];
    let best: { piece: Piece; face: Face; matrix: THREE.Matrix4; score: number } | undefined;
    for (let attempt = 0; attempt < 12; attempt++) {
      const piece = spare[Math.floor(rand() * spare.length)];
      const face = piece.faces[weighted(piece.faces, f => Math.exp(-options.fit * Math.abs(Math.log(f.area / site.face.area))))];
      const matrix = site.world.clone()
        .multiply(flip)
        .multiply(turn.makeRotationZ((Math.PI / 2) * Math.floor(rand() * 4)))
        .multiply(frame(face).invert());
      const centre = piece.centre.clone().applyMatrix4(matrix);
      let buried = 0;
      for (const other of bulk) buried = Math.max(buried, (other.radius + piece.size * 0.7 - centre.distanceTo(other.center)) / piece.size);
      const score = buried + rand() * 0.05;
      if (!best || score < best.score) best = { piece, face, matrix, score };
      if (buried <= 0.2) break;
    }
    add(best!.piece, best!.matrix, best!.face, site.owner);
  }
  return placed;

  // How open a face is to the outside: the share of a spread of lines out
  // from it, over the half of the sky it faces, that get clear of every
  // other piece's bulk.
  function exposed(site: { world: THREE.Matrix4; owner: number }) {
    const from = new THREE.Vector3().setFromMatrixPosition(site.world);
    const basis = new THREE.Matrix3().setFromMatrix4(site.world);
    const ray = new THREE.Ray(), point = new THREE.Vector3();
    let clear = 0;
    for (const direction of hemisphere) {
      ray.set(from, ray.direction.copy(direction).applyMatrix3(basis).normalize());
      if (!bulk.some((b, i) => i !== site.owner && ray.intersectSphere(b, point))) clear++;
    }
    return clear / hemisphere.length;
  }

  // Diffusion-limited aggregation: a walker sets off from a sphere round the
  // build and wanders at random until it touches it, and the free face
  // nearest where it touched, facing it, is the next site. Out-reaching tips
  // catch most walkers and shade the hollows behind them, so the build grows
  // in branches. Each piece's bulk stands in for its shape. The walker takes
  // steps as long as the gap to the nearest bulk allows, so it crosses open
  // space quickly.
  function wander() {
    const middle = bulk.reduce((sum, b) => sum.add(b.center), new THREE.Vector3()).divideScalar(bulk.length);
    const radius = Math.max(...bulk.map(b => b.center.distanceTo(middle) + b.radius));
    const at = new THREE.Vector3(), step = new THREE.Vector3(), towards = new THREE.Vector3();
    const direction = () => step.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
    const touch = 0.3;
    for (let walker = 0; walker < 200; walker++) {
      at.copy(direction()).multiplyScalar(radius + 2).add(middle);
      for (let move = 0; move < 4000; move++) {
        let gap = Infinity;
        bulk.forEach(b => {
          const d = at.distanceTo(b.center) - b.radius;
          if (d < gap) gap = d;
        });
        if (gap < touch) {
          // The nearest free face looking out towards the walker.
          let best = -1, nearest = Infinity;
          open.forEach((site, i) => {
            const centre = towards.setFromMatrixPosition(site.world);
            const out = step.setFromMatrixColumn(site.world, 2);
            const d = centre.distanceTo(at);
            if (out.dot(centre.sub(at).negate()) > 0 && d < nearest) { nearest = d; best = i; }
          });
          if (best >= 0) return best;
          break;
        }
        // Lost: start again.
        if (at.distanceTo(middle) > radius * 3) break;
        at.addScaledVector(direction(), Math.max(touch, gap * 0.9));
      }
    }
    return Math.floor(rand() * open.length);
  }
}

// The figure as it was designed: every piece back where it came from, or
// where `pose` puts it, the
// weapons that aren't mounted on it held or stowed by `holders`, which says
// for a weapon's piece where its grip goes, or leaves it out. Pieces come
// parent first, so each one is built onto something already standing.
export function original(kit: Piece[], holders: (piece: Piece, at: (name: string) => THREE.Matrix4 | undefined) => THREE.Matrix4 | undefined, pose = new Map<Piece, THREE.Matrix4>()): Placed[] {
  const stand = (piece: Piece) => pose.get(piece) ?? piece.rest;
  const at = (name: string) => { const piece = kit.find(p => p.name === name); return piece && stand(piece); };
  const rigRoot = (piece: Piece) => { let p = piece; while (p.loose && p.parent?.loose) p = p.parent; return p; };
  const where = new Map<Piece, THREE.Matrix4>();
  for (const piece of kit) {
    if (!piece.loose) { where.set(piece, stand(piece).clone()); continue; }
    const hold = holders(rigRoot(piece), at);
    if (hold) where.set(piece, hold.clone().multiply(piece.rest));
  }
  const placed: Placed[] = [];
  const index = new Map<Piece, number>();
  const pending = [...where.keys()];
  while (pending.length) {
    const i = pending.findIndex(piece => !piece.parent || index.has(piece.parent) || !where.has(piece.parent) || (piece.loose && !piece.parent.loose));
    const piece = pending.splice(i < 0 ? 0 : i, 1)[0];
    const parent = piece.loose && !piece.parent?.loose ? -1 : piece.parent ? index.get(piece.parent) ?? -1 : -1;
    index.set(piece, placed.length);
    placed.push({ piece, matrix: where.get(piece)!, plug: new THREE.Vector3(), parent });
  }
  return placed;
}
