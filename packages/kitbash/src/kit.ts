import * as THREE from 'three/webgpu';
import type { Part } from './parts';
import { findFaces, frame, type Face } from './faces';

// A piece of the kit, ready to be plugged in anywhere: its meshes in its own
// space, with its plug, the joint it hung from, at the origin.
export interface Piece {
  name: string;
  meshes: THREE.Mesh[];
  // Where the pieces that hung from it plugged in, in its own space, and how
  // big each of those pieces was.
  sockets: { at: THREE.Matrix4; size: number }[];
  // The piece's bulk: its bounding sphere in its own space.
  centre: THREE.Vector3;
  size: number;
  // Which way the piece runs from its plug.
  axis: THREE.Vector3;
  // How long and how thick it is: the longest and middle sides of its box.
  length: number;
  thickness: number;
  // How far out from its plug its furthest socket is.
  reach: number;
  // Its biggest flat patches, for gluing pieces face to face.
  faces: Face[];
  // Where it stands in the original figure, and the piece it hangs from
  // there. A weapon that isn't mounted stands round its own grip instead,
  // and has `loose` set.
  rest: THREE.Matrix4;
  // The bone it hangs from in the (grafted) rig.
  bone: THREE.Object3D;
  // A folded piece's own meshes and the folded-in ones, each in its own
  // bone's space, so it can be folded again in another pose; and how far
  // its meshes were shifted in to their plug.
  own: THREE.Mesh[];
  folds: { mesh: THREE.Mesh; bone: THREE.Object3D }[];
  shift: THREE.Matrix4;
  parent?: Piece;
  loose: boolean;
}

// keepTogether names the bones whose pieces are folded into one: everything
// that hangs from them stays with them (the hands, with their fingers).
// mounts says where a weapon's root goes on the unit: the name of the empty
// bone it hangs from, worked out from the root's own name, and optionally how
// far (radians) to tip it up about the unit's side-to-side axis there.
export type Mount = [RegExp, string, ((name: string) => number)?];
export function makeKit(parts: Part[], keepTogether: RegExp[], mounts: Mount[] = []): Piece[] {
  const byBone = new Map(parts.map(part => [part.bone, part]));
  const inverse = (m: THREE.Matrix4) => m.clone().invert();
  const rigOf = (part: Part) => { let o: THREE.Object3D = part.bone; while (o.parent) o = o.parent; return o; };
  // The unit itself comes first, before its weapons.
  const unit = rigOf(parts[0]);

  // Mounted weapons are grafted onto the unit's rig, where the game hangs
  // them, so from here on they're limbs like any other (and can be folded).
  const roots = new Set(parts.map(rigOf));
  for (const rig of roots) {
    if (rig === unit) continue;
    rig.updateWorldMatrix(false, true);
    const bases: THREE.Object3D[] = [];
    rig.traverse(o => { if (mounts.some(([pattern]) => pattern.test(o.name))) bases.push(o); });
    for (const base of bases) {
      const mount = mounts.find(([pattern]) => pattern.test(base.name))!;
      const at = unit.getObjectByName(base.name.replace(mount[0], mount[1]));
      if (!at) continue;
      at.updateWorldMatrix(true, false);
      const pivot = new THREE.Vector3().setFromMatrixPosition(at.matrixWorld);
      const tip = new THREE.Matrix4().makeTranslation(pivot)
        .multiply(new THREE.Matrix4().makeRotationX(mount[2]?.(base.name) ?? 0))
        .multiply(new THREE.Matrix4().makeTranslation(pivot.clone().negate()));
      const move = tip.multiply(at.matrixWorld).multiply(inverse(base.matrixWorld));
      base.traverse(bone => { const part = byBone.get(bone as THREE.Bone); if (part) part.rest.premultiply(move); });
      at.add(base);
    }
  }

  // Fold the hands' fingers and armour into the hands.
  const folded = new Set<Part>();
  const meshesOf = new Map<Part, THREE.Mesh[]>(parts.map(part => [part, [...part.meshes]]));
  const foldsOf = new Map<Part, { mesh: THREE.Mesh; bone: THREE.Object3D }[]>();
  for (const part of parts) {
    if (!keepTogether.some(pattern => pattern.test(part.name))) continue;
    const toHand = inverse(part.rest);
    part.bone.traverse(bone => {
      const other = byBone.get(bone as THREE.Bone);
      if (!other || other === part) return;
      const into = toHand.clone().multiply(other.rest);
      for (const mesh of other.meshes) {
        if (!foldsOf.has(part)) foldsOf.set(part, []);
        foldsOf.get(part)!.push({ mesh, bone: other.bone });
        const copy = new THREE.Mesh(mesh.geometry.clone().applyMatrix4(into), mesh.material);
        meshesOf.get(part)!.push(copy);
      }
      folded.add(other);
    });
  }
  const kept = parts.filter(part => !folded.has(part));
  const keptBones = new Map(kept.map(part => [part.bone as THREE.Object3D, part]));

  // The kept piece nearest above each one in the rig, through the bones with no geometry.
  const parentOf = (part: Part) => {
    for (let bone = part.bone.parent; bone; bone = bone.parent) if (keptBones.has(bone)) return keptBones.get(bone)!;
    return undefined;
  };

  const pieces = new Map<Part, Piece>();
  // Some meshes sit well away from their bone (a sabre's swing, drawn where
  // it ends up): those are pulled in until they touch their plug.
  const shifts = new Map<Part, THREE.Matrix4>();
  for (const part of kept) {
    const sphere = new THREE.Sphere();
    const box = new THREE.Box3();
    for (const mesh of meshesOf.get(part)!) {
      mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox!);
    }
    box.getBoundingSphere(sphere);
    if (sphere.center.length() > sphere.radius * 1.5) {
      const offset = box.clampPoint(new THREE.Vector3(), new THREE.Vector3()).negate();
      const shift = new THREE.Matrix4().makeTranslation(offset);
      meshesOf.set(part, meshesOf.get(part)!.map(mesh => new THREE.Mesh(mesh.geometry.clone().applyMatrix4(shift), mesh.material)));
      box.translate(offset);
      box.getBoundingSphere(sphere);
      shifts.set(part, shift);
    }
    const axis = sphere.center.lengthSq() > 1e-6 ? sphere.center.clone().normalize() : new THREE.Vector3(0, -1, 0);
    const sides = box.getSize(new THREE.Vector3()).toArray().sort((a, b) => b - a);
    const rest = part.rest.clone().multiply(inverse(shifts.get(part) ?? new THREE.Matrix4()));
    pieces.set(part, { name: part.name, meshes: meshesOf.get(part)!, sockets: [], centre: sphere.center, size: sphere.radius, axis, length: sides[0], thickness: sides[1], reach: 0, faces: findFaces(meshesOf.get(part)!), rest, bone: part.bone, own: part.meshes, folds: foldsOf.get(part) ?? [], shift: shifts.get(part) ?? new THREE.Matrix4(), loose: false });
  }
  // Pieces with nothing above them (the body and the waist both hang off the
  // rig's centre, and the weapons have rigs of their own) plug into the
  // biggest of them, so the kit is one tree.
  // The unit's biggest root is the trunk.
  const trunk = kept.filter(part => !parentOf(part) && rigOf(part) === unit).reduce((a, b) => (pieces.get(a)!.size >= pieces.get(b)!.size ? a : b));
  // A weapon comes with a rig of its own, posed round its grip rather than
  // where it's held, so it has no place on the unit: it plugs into one of the
  // trunk's flat faces instead, standing out from it, each on the next face.
  const trunkFaces = pieces.get(trunk)!.faces;
  let loose = 0;
  for (const part of kept) {
    if (part === trunk) continue;
    const parent = parentOf(part) ?? trunk;
    const at = parent === trunk && !parentOf(part) && rigOf(part) !== unit && trunkFaces.length
      ? frame(trunkFaces[loose++ % trunkFaces.length])
      : (shifts.get(parent)?.clone() ?? new THREE.Matrix4()).multiply(inverse(parent.rest)).multiply(part.rest);
    pieces.get(parent)!.sockets.push({ at, size: pieces.get(part)!.size });
    const piece = pieces.get(part)!;
    piece.parent = pieces.get(parentOf(part) ?? trunk);
    piece.loose = rigOf(part) !== unit;
  }
  for (const piece of pieces.values()) {
    piece.reach = Math.max(0, ...piece.sockets.map(socket => new THREE.Vector3().setFromMatrixPosition(socket.at).length()));
  }
  return [...pieces.values()];
}
