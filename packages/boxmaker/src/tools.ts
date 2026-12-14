import * as THREE from 'three/webgpu';

// The tools on the arms' tips, in the arm's own units (metres), pointing along the flange's +Z.
// Each comes with its working point: how far along Z the tool does its work.

const steel = new THREE.MeshStandardNodeMaterial({ color: '#c9ccd2', metalness: 0.95, roughness: 0.28 });
const dark = new THREE.MeshStandardNodeMaterial({ color: '#2a2b2f', metalness: 0.6, roughness: 0.45 });
const brass = new THREE.MeshStandardNodeMaterial({ color: '#b48a4a', metalness: 0.9, roughness: 0.35 });
const rubber = new THREE.MeshStandardNodeMaterial({ color: '#6f5d52', roughness: 0.95 });

export type ToolKind = 'pliers' | 'hexdriver' | 'knife' | 'saw' | 'drill' | 'pad';
export type Tool = { obj: THREE.Object3D; tcp: number; spinner?: THREE.Object3D };

// A cylinder along +Z, starting at z0.
function rod(r0: number, r1: number, len: number, z0: number, mat: THREE.Material, sides = 16) {
  const g = new THREE.CylinderGeometry(r1, r0, len, sides);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, z0 + len / 2);
  return new THREE.Mesh(g, mat);
}

function collar(group: THREE.Group) {
  group.add(rod(0.038, 0.034, 0.03, 0, dark, 24));
  group.add(rod(0.02, 0.016, 0.03, 0.03, steel));
}

export function makeTool(kind: ToolKind): Tool {
  const g = new THREE.Group();
  let tcp = 0.1;
  let spinner: THREE.Object3D | undefined;
  switch (kind) {
    case 'pliers': {
      collar(g);
      for (const side of [-1, 1]) {
        const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.09), steel);
        jaw.geometry.translate(0, 0, 0.045);
        jaw.position.set(side * 0.008, 0, 0.06);
        jaw.rotation.y = side * 0.12;
        g.add(jaw);
      }
      tcp = 0.15;
      break;
    }
    case 'hexdriver':
      collar(g);
      g.add(rod(0.012, 0.012, 0.04, 0.06, brass));
      g.add(rod(0.006, 0.006, 0.08, 0.1, steel, 6));
      tcp = 0.18;
      break;
    case 'knife': {
      collar(g);
      const blade = new THREE.Shape();
      blade.moveTo(-0.012, 0);
      blade.lineTo(0.012, 0);
      blade.lineTo(0.008, 0.08);
      blade.quadraticCurveTo(0.002, 0.11, -0.012, 0.115);
      blade.lineTo(-0.012, 0);
      const geo = new THREE.ExtrudeGeometry(blade, { depth: 0.002, bevelEnabled: false });
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0.001, 0.06);
      g.add(new THREE.Mesh(geo, steel));
      tcp = 0.17;
      break;
    }
    case 'saw': {
      collar(g);
      g.add(rod(0.028, 0.028, 0.05, 0.06, dark, 20));
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.0015, 40), steel);
      disc.rotation.z = Math.PI / 2;
      const hub = new THREE.Group();
      hub.position.z = 0.11;
      hub.add(disc);
      g.add(hub);
      spinner = hub;
      tcp = 0.15;
      break;
    }
    case 'drill': {
      collar(g);
      g.add(rod(0.012, 0.009, 0.09, 0.06, steel, 20));
      const burr = new THREE.Group();
      burr.position.z = 0.15;
      burr.add(rod(0.0015, 0.0015, 0.025, 0, brass, 8));
      burr.add(rod(0.0025, 0.0005, 0.006, 0.025, steel, 8));
      g.add(burr);
      spinner = burr;
      tcp = 0.18;
      break;
    }
    case 'pad': {
      collar(g);
      g.add(rod(0.016, 0.016, 0.04, 0.06, steel));
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.045, 24, 16), rubber);
      pad.scale.set(1, 1, 0.4);
      pad.position.z = 0.11;
      g.add(pad);
      tcp = 0.125;
      break;
    }
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  return { obj: g, tcp, spinner };
}
