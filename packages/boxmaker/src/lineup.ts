// A lineup of every object that drifts in the swarm, stood on a measured floor: a 10 cm grid with
// a 1 m rule along the front. "Real size" scales each to its entry in sizes.ts; "Swarm before"
// shows how the swarm used to size them (clamped between 7 and 22 cm, times 1.5).
import * as THREE from 'three/webgpu';
import GUI from 'lil-gui';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { SIZES } from './sizes';

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
// ?below lights the models as the sketch does: one directional light straight up from below, no
// environment, no fill, no floor, so anything that glows or ignores the light stands out.
const BELOW = new URLSearchParams(location.search).has('below');
scene.background = new THREE.Color(BELOW ? 0x000000 : 0xe9e7e2);
const sun = new THREE.DirectionalLight(0xffffff, BELOW ? 3 : 2.2);
if (BELOW) {
  sun.position.set(0, -1, 0);
} else {
  // Something for the metals to reflect.
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8278, 2.2));
  sun.position.set(-1, 3, 2);
}
scene.add(sun);

const WIDTH = 2.4; // metres of floor per row
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.01, 50);
camera.position.set(WIDTH / 2, 1.6, 2.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(WIDTH / 2, 0, 0.5);
controls.enableDamping = true;
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// The floor: 10 cm grid, darker every metre, and a rule with numbered marks along the front edge.
const floor = new THREE.Group();
floor.visible = !BELOW;
scene.add(floor);
function line(pts: number[], color: number) {
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }));
}
function label(text: string, h: number, color = '#222') {
  const c = document.createElement('canvas');
  const px = 64;
  const ctx = c.getContext('2d')!;
  ctx.font = `${px}px system-ui, sans-serif`;
  c.width = Math.ceil(ctx.measureText(text).width) + 16;
  c.height = px * 1.3;
  ctx.font = `${px}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 8, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(h * c.width / c.height, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  m.rotation.x = -Math.PI / 2;
  return m;
}
function buildFloor(depth: number) {
  floor.clear();
  const minor: number[] = [], major: number[] = [];
  for (let x = 0; x <= WIDTH + 1e-6; x += 0.1) (Math.round(x * 10) % 10 ? minor : major).push(x, 0, -0.1, x, 0, depth);
  for (let z = -0.1; z <= depth + 1e-6; z += 0.1) minor.push(0, 0, z, WIDTH, 0, z);
  floor.add(line(minor, 0xc9c5bd), line(major, 0x8d877c));
  // The rule: a tick every centimetre, longer every 10.
  const ticks: number[] = [];
  const z0 = depth + 0.02;
  for (let i = 0; i <= WIDTH * 100; i++) ticks.push(i / 100, 0.001, z0, i / 100, 0.001, z0 + (i % 10 ? 0.012 : i % 50 ? 0.03 : 0.045));
  floor.add(line(ticks, 0x222222));
  for (let i = 0; i <= WIDTH * 10; i++) {
    const t = label(i % 10 ? `${i * 10}` : `${i / 10} m`, 0.025);
    t.position.set(i / 10, 0.001, z0 + 0.065);
    floor.add(t);
  }
}

// Every model, measured once in its own file units.
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// ?only=doll,lace shows just those.
const only = new URLSearchParams(location.search).get('only')?.split(',');
const NAMES = Object.keys(SIZES).filter((n) => !only || only.includes(n));
const dir = (n: string) => (n === 'ravenskull' || n === 'gullwing' ? 'specimens' : 'debris');
const models = await Promise.all(NAMES.map((n) => loader.loadAsync(`./models/${dir(n)}/${n}.glb`).then((g) => g.scene)));
const box = new THREE.Box3(), size = new THREE.Vector3();
const native = models.map((m) => Math.max(...box.setFromObject(m).getSize(size).toArray()));
// What the swarm did before sizes.ts (the midpoint of its random 0.85–1.15), and the specimens' fixed sizes.
const before = (n: string, i: number) => (n === 'ravenskull' ? 0.26 : n === 'gullwing' ? 0.5 : THREE.MathUtils.clamp(native[i] * 1.5, 0.07, 0.22));

const shelf = new THREE.Group();
scene.add(shelf);
const opts = { show: 'Real size', sort: 'By size', scale: 1 };
function layout() {
  shelf.clear();
  // ?below shows them all at one size, so the small ones can be judged too.
  const len = NAMES.map((n, i) => (BELOW ? 0.3 : opts.show === 'Real size' ? SIZES[n] * opts.scale : before(n, i)));
  const order = NAMES.map((_, i) => i);
  if (opts.sort === 'By size') order.sort((a, b) => len[a] - len[b]);
  let x = 0.05, z = 0.1, rowDepth = 0;
  for (const i of order) {
    const obj = models[i].clone();
    obj.scale.setScalar(len[i] / native[i]);
    box.setFromObject(obj).getSize(size);
    if (x + Math.max(size.x, 0.16) > WIDTH - 0.05) { x = 0.05; z += rowDepth + 0.12; rowDepth = 0; }
    // Stand it on the floor, its left edge at x and its back at z.
    box.setFromObject(obj);
    obj.position.set(x - box.min.x, -box.min.y, z - box.min.z);
    shelf.add(obj);
    const t = label(`${NAMES[i]} ${Math.round(len[i] * 100)} cm`, 0.026, '#333');
    t.position.set(x + size.x / 2, 0.001, z + size.z + 0.035);
    shelf.add(t);
    x += Math.max(size.x, 0.16) + 0.04;
    rowDepth = Math.max(rowDepth, size.z);
  }
  const depth = z + rowDepth + 0.08;
  buildFloor(depth);
  return depth;
}
{
  const depth = layout();
  // Frame what's on the shelf: the whole floor, or closer in when ?only picks a few.
  const b = new THREE.Box3().setFromObject(shelf), c = b.getCenter(new THREE.Vector3());
  const span = Math.max(b.max.x - b.min.x, depth, (b.max.y - b.min.y) * 2.2, 0.3);
  controls.target.set(c.x, c.y * 0.6, c.z);
  camera.position.set(c.x, span * 0.8 + 0.1, c.z + span * 0.9 + 0.1);
  // From below, looking up at the lit undersides.
  if (BELOW) camera.position.set(c.x, -span * 0.3, c.z + span * 1.5 + 0.1);
}

const gui = new GUI({ title: 'Lineup' });
gui.add(opts, 'show', ['Real size', 'Swarm before']).name('Sizes').onChange(layout);
gui.add(opts, 'sort', ['By size', 'As listed']).name('Order').onChange(layout);
gui.add(opts, 'scale', 0.5, 3, 0.05).name('Real size ×').onChange(layout);

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
document.documentElement.dataset.thumbnailReady = 'true';
