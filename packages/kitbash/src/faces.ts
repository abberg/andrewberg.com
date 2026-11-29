import * as THREE from 'three/webgpu';

// A flat patch on a piece's surface, somewhere another piece could be glued:
// its middle, the way it faces, a direction along it to line things up by,
// and its area. All in the piece's own space.
export interface Face {
  centre: THREE.Vector3;
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  area: number;
}

// Finds the biggest flat patches on a piece, at least two and those of
// `smallest` area or more: connected triangles lying in one
// plane. The patch's middle is moved onto the triangle nearest it, so it is
// always on the surface even when the patch is an L or a ring.
export function findFaces(meshes: THREE.Mesh[], keep = 8, smallest = 0.4): Face[] {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  type Triangle = { normal: THREE.Vector3; area: number; middle: THREE.Vector3; corners: string[]; edge: THREE.Vector3 };
  const planes = new Map<string, Triangle[]>();
  const key = (v: THREE.Vector3) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;

  for (const mesh of meshes) {
    const { geometry } = mesh;
    const position = geometry.attributes.position;
    const index = geometry.index!;
    for (let t = 0; t < index.count; t += 3) {
      a.fromBufferAttribute(position, index.getX(t));
      b.fromBufferAttribute(position, index.getX(t + 1));
      c.fromBufferAttribute(position, index.getX(t + 2));
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const normal = new THREE.Vector3().crossVectors(ab, ac);
      const area = normal.length() / 2;
      if (area < 1e-5) continue;
      normal.normalize();
      // Triangles in the same plane share a rounded normal and distance.
      const plane = `${Math.round(normal.x * 30)},${Math.round(normal.y * 30)},${Math.round(normal.z * 30)},${Math.round(normal.dot(a) * 20)}`;
      const edges = [ab.clone(), ac.clone(), new THREE.Vector3().subVectors(c, b)];
      const edge = edges.reduce((x, y) => (x.lengthSq() >= y.lengthSq() ? x : y)).normalize();
      if (!planes.has(plane)) planes.set(plane, []);
      planes.get(plane)!.push({
        normal, area, edge,
        middle: new THREE.Vector3().add(a).add(b).add(c).divideScalar(3),
        corners: [key(a), key(b), key(c)],
      });
    }
  }

  const faces: Face[] = [];
  for (const triangles of planes.values()) {
    // Split each plane's triangles into connected patches by shared corners.
    const parent = triangles.map((_, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    const byCorner = new Map<string, number>();
    triangles.forEach((triangle, i) => {
      for (const corner of triangle.corners) {
        const other = byCorner.get(corner);
        if (other === undefined) byCorner.set(corner, i);
        else parent[root(i)] = root(other);
      }
    });
    const patches = new Map<number, Triangle[]>();
    triangles.forEach((triangle, i) => {
      const r = root(i);
      if (!patches.has(r)) patches.set(r, []);
      patches.get(r)!.push(triangle);
    });
    for (const patch of patches.values()) {
      const area = patch.reduce((sum, t) => sum + t.area, 0);
      const centre = patch.reduce((sum, t) => sum.addScaledVector(t.middle, t.area), new THREE.Vector3()).divideScalar(area);
      centre.copy(patch.reduce((x, y) => (x.middle.distanceToSquared(centre) <= y.middle.distanceToSquared(centre) ? x : y)).middle);
      const biggest = patch.reduce((x, y) => (x.area >= y.area ? x : y));
      const normal = patch[0].normal.clone();
      const tangent = biggest.edge.clone().projectOnPlane(normal).normalize();
      faces.push({ centre, normal, tangent, area });
    }
  }
  // Rounded pieces like the head still keep their two flattest patches.
  return faces.sort((x, y) => y.area - x.area).filter((face, i) => i < 2 || face.area >= smallest).slice(0, keep);
}

// The frame a face sits in: x along its tangent, z out along its normal.
export function frame(face: Face, target = new THREE.Matrix4()) {
  const y = new THREE.Vector3().crossVectors(face.normal, face.tangent);
  return target.makeBasis(face.tangent, y, face.normal).setPosition(face.centre);
}
