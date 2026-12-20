// How far out from the hips every point of a mech is, 0 to 1. One mech takes over from another in a wave that starts at
// the hips and runs out to the hands, the feet and the tops of the fins.
import * as THREE from 'three/webgpu';
import { poseOf, type Segment } from './body';

const mix = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));
/** Where the wave is along a part, from its own y downwards. */
const ALONG: Record<string, (y: number) => number> = {
  pelvis: (y) => mix(0.1, 0, y / 260), waist: (y) => mix(0.08, 0.18, -y / 300), ribs: (y) => mix(0.36, 0.14, y / 560), chest: (y) => mix(0.36, 0.14, y / 560),
  thigh: (y) => mix(0.04, 0.4, y / 595), shin: (y) => mix(0.36, 0.78, (y + 100) / 690), // A whole foot, hand or shoulder goes at once, as it may be turning into another kind.
  'elbow ram': () => 0.54, 'knee ram': () => 0.38, foot: () => 0.85, toes: () => 0.85,
  shoulder: () => 0.42, stump: () => 0.42, fin: () => 0.42,
  // What's added on goes all at once too, when the wave gets to where it's fixed. melt.ts has the same moments.
  overlay: () => 0.42, antenna: () => 0.4, tank: () => 0.36, skirt: () => 0.1, shield: () => 0.64,
  'upper arm': (y) => mix(0.34, 0.56, y / 660), forearm: (y) => mix(0.5, 0.78, (y + 100) / 840), neck: (y) => mix(0.34, 0.42, y / 200), head: () => 0.46,
};
/** For every segment, how far out a point of it is, given where the point is when the mech stands. */
export function reaches(body: Segment[]) {
  const p = new THREE.Vector3();
  return body.map((s) => {
    const name = s.name.replace(/^(left|right) /, ''), along = ALONG[name], back = poseOf(s).clone().invert();
    if (name === 'head') { const at = back.clone(); return (x: number, y: number, z: number) => mix(0.6, 0.4, (200 - p.set(x, y, z).applyMatrix4(at).y) / 400); }
    if (along) return (x: number, y: number, z: number) => along(-p.set(x, y, z).applyMatrix4(back).y);
    return () => 0.82; // everything past the wrist
  });
}
