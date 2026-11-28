import * as THREE from 'three/webgpu';
import { abs, dot, float, fract, fwidth, mix, positionLocal, sin, smoothstep, uniform, vec3, PI } from 'three/tsl';
import type { Piece } from './kit';

// Paint schemes over the white plastic. Both are worked out from the piece's
// own space, so they stay put on it however it's turned.

// A node material copy of the plain plastic, to paint on.
const coat = (base: THREE.MeshStandardMaterial) => {
  const material = new THREE.MeshStandardNodeMaterial();
  material.copy(base);
  return material;
};

// Caution yellow, and the black of the stripes.
const yellow = new THREE.Color(0xf2c21b);

// Yellow and black hazard stripes over the whole piece, at 45 degrees to its length.
export function striped(base: THREE.MeshStandardMaterial, piece: Piece, rand: () => number) {
  const material = coat(base);
  const axis = piece.axis.clone();
  // A direction across the piece, and the stripes' direction halfway between.
  const across = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(axis).normalize();
  const direction = uniform(axis.clone().add(across).normalize());
  const width = uniform(THREE.MathUtils.clamp(piece.thickness * 0.3, 0.35, 1));
  const s = dot(positionLocal, direction).div(width);
  const edge = fwidth(s);
  // A square wave, its edges softened by a pixel.
  const wave = abs(fract(s).sub(0.5)).mul(2);
  material.colorNode = mix(uniform(yellow), vec3(0.025), smoothstep(float(0.5).sub(edge), edge.add(0.5), wave));
  return material;
}

// Blue-grey checks on a lighter blue-grey, like a test pattern. The checks are cubes
// filling the piece's space, so each flat side shows a checkerboard, lined up
// with the piece rather than the world.
const blueGrey = new THREE.Color(0x8a99ab);
const paleBlueGrey = new THREE.Color(0xb4c0ce);
export function checkered(base: THREE.MeshStandardMaterial, piece: Piece) {
  const material = coat(base);
  const size = uniform(THREE.MathUtils.clamp(piece.thickness * 0.55, 0.7, 1.8));
  const c = positionLocal.div(size);
  // Each axis a square wave, softened by a pixel; their product flips colour square to square.
  const edge = fwidth(c).mul(PI);
  const wave = smoothstep(edge.negate(), edge, sin(c.mul(PI))).mul(2).sub(1);
  const check = wave.x.mul(wave.y).mul(wave.z).mul(0.5).add(0.5);
  material.colorNode = mix(uniform(paleBlueGrey), uniform(blueGrey), check);
  return material;
}
