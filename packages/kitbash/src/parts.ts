import * as THREE from 'three/webgpu';

// One rigid piece of the model: the triangles skinned to one bone, in that
// bone's own space, so the piece's origin is the joint it turns about.
export interface Part {
  name: string;
  bone: THREE.Bone;
  // Where the piece sits in the original figure, at rest.
  rest: THREE.Matrix4;
  meshes: THREE.Mesh[];
}

// The model is skinned rigidly, every vertex wholly to one bone, so cutting it
// up by bone gives the pieces the way a kit would: forearm, hand armour,
// finger joints, skirt plates. Each triangle goes to the bone of its first
// vertex.
export function breakUp(root: THREE.Object3D): Part[] {
  root.updateMatrixWorld(true);
  const parts = new Map<THREE.Bone, Part>();
  const skins: THREE.SkinnedMesh[] = [];
  root.traverse(object => { if ((object as THREE.SkinnedMesh).isSkinnedMesh) skins.push(object as THREE.SkinnedMesh); });

  for (const skin of skins) {
    const { geometry, skeleton } = skin;
    const index = geometry.index!;
    const joints = geometry.attributes.skinIndex;
    const weights = geometry.attributes.skinWeight;
    const heaviest = (v: number) => {
      let best = 0;
      for (let k = 1; k < 4; k++) if (weights.getComponent(v, k) > weights.getComponent(v, best)) best = k;
      return joints.getComponent(v, best);
    };
    const triangles = new Map<number, number[]>();
    for (let t = 0; t < index.count; t += 3) {
      const b = heaviest(index.getX(t));
      if (!triangles.has(b)) triangles.set(b, []);
      triangles.get(b)!.push(index.getX(t), index.getX(t + 1), index.getX(t + 2));
    }
    for (const [b, list] of triangles) {
      const bone = skeleton.bones[b];
      // From the mesh's bind space into the bone's.
      const toBone = new THREE.Matrix4().multiplyMatrices(skeleton.boneInverses[b], skin.bindMatrix);
      const piece = subset(geometry, list);
      piece.applyMatrix4(toBone);
      if (!parts.has(bone)) parts.set(bone, { name: bone.name, bone, rest: bone.matrixWorld.clone(), meshes: [] });
      const mesh = new THREE.Mesh(piece, skin.material);
      mesh.name = bone.name;
      parts.get(bone)!.meshes.push(mesh);
    }
  }
  return [...parts.values()];
}

// A new geometry of the given triangles, keeping only the vertices they use.
function subset(geometry: THREE.BufferGeometry, list: number[]) {
  const remap = new Map<number, number>();
  const order: number[] = [];
  const index = list.map(v => {
    if (!remap.has(v)) { remap.set(v, order.length); order.push(v); }
    return remap.get(v)!;
  });
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const source = geometry.attributes[name];
    if (!source) continue;
    const array = new Float32Array(order.length * source.itemSize);
    order.forEach((v, i) => { for (let k = 0; k < source.itemSize; k++) array[i * source.itemSize + k] = source.getComponent(v, k); });
    out.setAttribute(name, new THREE.BufferAttribute(array, source.itemSize));
  }
  out.setIndex(index);
  out.computeBoundingSphere();
  return out;
}
