import * as THREE from 'three/webgpu';
import { cameraPosition, mix, mrt, normalView, output, packNormalToRGB, pass, sample, unpackRGBToNormal, vec4, float, hash, positionWorld, reflector, uniform } from 'three/tsl';
import GUI from 'lil-gui';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { hashBlur } from 'three/addons/tsl/display/hashBlur.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Arm, closestOnSegments } from './arm';
import { DESIGNS, backdrop, type Design } from './backdrop';
import { DT, Field, Kin, OB, Obstacles, Planner, Track, hits, segSeg2, stats, type Goal, type Plan, type World } from './plan';
import { OPEN, SLACK, handTurn, reaches, releaseAt, restsAt, shapeOfPiece, shallow, spot, taken, toolPast, type Grasp, type Inside, type Room, type Shape } from './grasp';
import { makeTool, type Tool, type ToolKind } from './tools';
import * as P from './physics';
import { Glove } from './glove';
import { SIZES } from './sizes';

// After Count Zero: a construction remote welded into the apex of a geodesic dome, cables snaking
// across the geodesics into it, dozens of arms bristling from its thorax. Gripper arms pull pieces
// out of the drifting swarm, tool arms work at the box, and two padded arms cradle the box itself.

// Building shaders, three.js pauses after every little step for the browser to catch up: at once with
// scheduler.yield, but without it (Safari) only on the next frame, which adds up to many seconds. A
// message to ourselves comes back just as promptly.
const tasks = ((globalThis as any).scheduler ??= {}) as { yield?: () => Promise<void> };
if (!tasks.yield) {
  const { port1, port2 } = new MessageChannel(), waiting: (() => void)[] = [];
  port1.onmessage = () => waiting.shift()?.();
  tasks.yield = () => new Promise((done) => { waiting.push(done); port2.postMessage(0); });
}

const params = new URLSearchParams(location.search);
const thumbnail = params.has('thumbnail');
if (thumbnail) document.body.dataset.thumbnail = '';

// The loading screen (the tesseract in index.html, from the Camo sketch) says what it's doing and
// how far along it is: every model is fetched up front, then the arms are posed and the shaders built.
const loadingScreen = document.getElementById('loading')!;
const t0 = performance.now();
function status(text: string, share: number) {
  if (loadingScreen.classList.contains('failed')) return; // index.html is showing what went wrong
  document.getElementById('status')!.textContent = text;
  loadingScreen.querySelector('i')!.style.transform = `scaleX(${share})`;
  loadingScreen.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  if (import.meta.env.DEV) console.log(`${((performance.now() - t0) / 1000).toFixed(2)}s`, text);
}
/** Lets the browser paint the status before the next long step. */
const nextPaint = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
status('Starting up', 0.02);

let s = Number(params.get('seed')) || (thumbnail ? 7 : Math.floor(Math.random() * 1e6));
const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const range = (a: number, b: number) => a + rand() * (b - a);
const pickOne = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
await renderer.init().catch((e) => {
  (window as any).loadingFailed?.('This sketch needs WebGPU or WebGL 2, which this browser isn’t offering.', e.message);
  throw e;
});
// The graphics can go away, most likely on a phone that's out of memory: say so rather than freeze.
const lost = renderer.onDeviceLost;
renderer.onDeviceLost = (info) => {
  lost.call(renderer, info);
  (window as any).loadingFailed?.('The graphics stopped working, probably for lack of memory.', info.message);
};

const scene = new THREE.Scene();
// Black behind the dome and no fog: the grey fog was washing the far dome toward #d6d6d6, a
// glow that ignored the light. Now the dome is only as bright as the spotlight below makes it.
scene.background = new THREE.Color('#000000');
const R = 16; // dome radius: a hemisphere standing on the floor, centred at the origin
const COVE_Y = 1.2, COVE_DEPTH = 0.9, LIP = 0.35; // the cove ledge round the foot of the wall
// No environment lighting: the scene is lit only by the one light below.

// The machine hangs from the apex; everything it works on is placed relative to its thorax.
// The arms work by default, calmly (see Worker); ?still starts them held in the bloom pose.
const still = { on: params.has('still'), bloom: 1, sway: 0.04 };
// The working arms: Speed scales every move, Max active caps how many work at once, Pause is the
// rest between one arm starting (or finishing) and the next starting.
const anim = { speed: 1, maxActive: 2, pause: 2 };
// One box for now: when it's filled it stays in the pads rather than drifting off for another
// (?boxes brings back the stream of boxes).
const ONE_BOX = !params.has('boxes');
const THORAX = new THREE.Vector3(0, R - 7, 0); // the working head, at the foot of a long column from the apex
const BOX_AT = THORAX.clone().add(new THREE.Vector3(0, -2.25, 0.15));
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, R * 3);
const CAM_DIST = 8; // how far out the swarm's line of sight starts
// Where the swarm drifts: on the line of sight between the camera and the box, a little below it and
// a third of the way out, so the objects hang in front of the arms and fill the frame (spread.r
// keeps them clear of the camera itself).
const SWARM_AT = BOX_AT.clone().add(new THREE.Vector3(0, -0.3, CAM_DIST * 0.35));
// How far from SWARM_AT they spawn and wander before being steered back (was 2.1; 'Swarm spread' in the panel).
const spread = { r: 5 };
// The framing Andrew tuned: square to the box, low near the floor and close, looking up past it.
// The camera rests here and leans a little with the mouse (see followMouse): x and y are how far, in
// metres, it goes with the mouse at the edge of the window, ease how many seconds it takes to follow.
// It always looks at the same point.
const view = { position: new THREE.Vector3(0, 0.34, 7.57), target: new THREE.Vector3(0, 7, 0.15), x: 0.3, y: 0.2, ease: 0.4 };
// ?cam=x,y,z,tx,ty,tz frames a particular view, for close inspection.
const cam = params.get('cam')?.split(',').map(Number);
if (cam?.length === 6 && cam.every(Number.isFinite)) {
  view.position.set(cam[0], cam[1], cam[2]);
  view.target.set(cam[3], cam[4], cam[5]);
}
const mouse = new THREE.Vector2(); // where the mouse is in the window, -1 to 1 (0,0 when it's away)
const lean = new THREE.Vector2(); // the same, eased
const _side = new THREE.Vector3();
function followMouse(dt: number) {
  if (!grab) lean.lerp(mouse, 1 - Math.exp(-dt / Math.max(0.01, view.ease))); // still while a piece is dragged
  _side.subVectors(view.target, view.position).cross(camera.up).normalize();
  camera.position.copy(view.position).addScaledVector(_side, lean.x * view.x);
  // Down only as far as there's room above the floor.
  camera.position.y += lean.y * (lean.y > 0 ? view.y : Math.min(view.y, Math.max(0, view.position.y - 0.12)));
  camera.lookAt(view.target);
  camera.updateMatrixWorld();
}
camera.position.copy(view.position);
camera.lookAt(view.target);

// ── Light ──────────────────────────────────────────────────────────────────

// One spotlight on the floor, pointing straight up at the box and the swarm. Its cone (~70° half
// angle, fully soft edge, steep decay 3) opens over the whole dome but falls off fast with distance, so
// the swarm and the machine are bright and the dome above fades into the dark. It casts the only shadows: the machine and the debris throw theirs up onto the dome.
// Physical falloff, intensity in candela; decay 3 is steeper than real, which keeps the dome dark.
const sun = new THREE.SpotLight('#ffffff', 1008, 0, 1.23, 1, 3);
sun.position.set(0, 0.1, 0);
sun.target.position.set(0, R, 0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = R + 1;
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

// A hemisphere fill (violet sky, teal ground): sky colour from above, ground colour from below, blended by each
// normal's facing. Its direction comes only from its position (default straight up); no shadows.
const hemi = new THREE.HemisphereLight('#4c00ff', '#18859a', 2);
hemi.position.set(0, 1, 0);
scene.add(hemi);

// A flat white ambient fill: lifts every surface equally, no direction, no shadows.
const ambient = new THREE.AmbientLight('#ffffff', 0.87);
scene.add(ambient);

// ── Dome ───────────────────────────────────────────────────────────────────

// The frame, its nodes and the bracing into the thorax: mid grey, like the skin ('Dome colour' in the panel).
const DOME_COLOUR = '#949494';
const strutMat = new THREE.MeshStandardNodeMaterial({ color: DOME_COLOUR, metalness: 0.1, roughness: 0.5 });
const skinMat = new THREE.MeshStandardNodeMaterial({ color: DOME_COLOUR, roughness: 0.9, metalness: 0, side: THREE.BackSide, flatShading: true });
// A geodesic hemisphere: the triangles of a subdivided icosahedron above the floor, with the
// ones that cross it pinned down to it so the dome stands level.
const DETAIL = 7;
function hemisphere(radius: number) {
  const src = new THREE.IcosahedronGeometry(radius, DETAIL).getAttribute('position');
  const out: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < src.count; i += 3) {
    a.fromBufferAttribute(src, i); b.fromBufferAttribute(src, i + 1); c.fromBufferAttribute(src, i + 2);
    if (a.y + b.y + c.y < 0) continue;
    for (const v of [a, b, c]) out.push(v.x, Math.max(0, v.y), v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  g.computeVertexNormals();
  return g;
}
const domeGeo = hemisphere(R);
const verts: THREE.Vector3[] = [];
const edges = new Map<string, [THREE.Vector3, THREE.Vector3]>();
{
  const pos = domeGeo.attributes.position;
  const key = (v: THREE.Vector3) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
  const seen = new Map<string, THREE.Vector3>();
  const get = (i: number) => {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    const k = key(v);
    if (!seen.has(k)) { seen.set(k, v); verts.push(v); }
    return seen.get(k)!;
  };
  for (let i = 0; i < pos.count; i += 3) {
    const t = [get(i), get(i + 1), get(i + 2)];
    for (let e = 0; e < 3; e++) {
      const a = t[e], b = t[(e + 1) % 3];
      const k = [key(a), key(b)].sort().join('|');
      if (!edges.has(k)) edges.set(k, [a, b]);
    }
  }
}
{
  const struts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6), strutMat, edges.size);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  let i = 0;
  for (const [a, b] of edges.values()) {
    const d = b.clone().sub(a);
    q.setFromUnitVectors(up, d.clone().normalize());
    m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, d.length(), 1));
    struts.setMatrixAt(i++, m);
  }
  struts.receiveShadow = true;
  scene.add(struts);
  const nodes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 10, 8), strutMat, verts.length);
  verts.forEach((v, j) => nodes.setMatrixAt(j, m.makeTranslation(v.x, v.y, v.z)));
  scene.add(nodes);
  const panels = new THREE.Mesh(
    hemisphere(R * 1.01),
    skinMat, // a dark grey skin
  );
  panels.receiveShadow = true;
  scene.add(panels);
  // A dark lacquer floor, finely grained, after the neon hallway's floor. It mirrors the dome and the
  // machine overhead with a planar reflector (a second render of the scene),
  // softened by a noisy hash blur (?sharp: a clean mirror).
  const floorMat = new THREE.MeshStandardNodeMaterial({ color: '#141518', roughness: 0.35, metalness: 0 });
  const grain = hash(positionWorld.xz.mul(900).floor()).sub(0.5).mul(0.05);
  const mirror = reflector({ resolutionScale: 0.5 });
  mirror.target.rotateX(-Math.PI / 2);
  scene.add(mirror.target);
  const reflected = params.has('sharp') ? mirror : hashBlur(mirror, float(0.018), { repeats: float(20) });
  // Lacquer reflects little looking straight down and a lot at grazing angles (Schlick's Fresnel).
  const cosView = cameraPosition.sub(positionWorld).normalize().y.clamp(0, 1);
  const fresnel = float(0.06).add(float(0.94).mul(float(1).sub(cosView).pow(5)));
  floorMat.emissiveNode = reflected.rgb.mul(fresnel.mul(0.9)).mul(grain.add(1)).add(grain.mul(0.15));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R * 1.02, 96), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  // The cove ledge: a shelf out from the wall and an upturned lip, turned round the dome.
  const w = Math.sqrt(R * R - COVE_Y * COVE_Y) - 0.06; // the wall, just inside the struts
  const t = 0.06;
  const profile = [
    [w, COVE_Y - t], [w - COVE_DEPTH, COVE_Y - t], [w - COVE_DEPTH, COVE_Y + LIP],
    [w - COVE_DEPTH + t, COVE_Y + LIP], [w - COVE_DEPTH + t, COVE_Y], [w, COVE_Y], [w, COVE_Y - t],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const cove = new THREE.Mesh(new THREE.LatheGeometry(profile, 192),
    new THREE.MeshStandardNodeMaterial({ color: '#eeeeee', roughness: 0.8, side: THREE.DoubleSide }));
  cove.receiveShadow = true;
  scene.add(cove);
}

// ── The thorax, welded into the apex ───────────────────────────────────────

// White shells over grey machinery, after Dextre and the multi-arm surgical robots.
const alloy = new THREE.MeshStandardNodeMaterial({ color: '#efede8', metalness: 0.05, roughness: 0.55 });
const grime = new THREE.MeshStandardNodeMaterial({ color: '#a9acb0', metalness: 0.5, roughness: 0.45 });
const thorax = new THREE.Group();
thorax.position.copy(THORAX);
scene.add(thorax);
{
  const add = (g: THREE.BufferGeometry, mat: THREE.Material, y = 0) => {
    const m = new THREE.Mesh(g, mat);
    m.position.y = y;
    m.castShadow = m.receiveShadow = true;
    thorax.add(m);
    return m;
  };
  add(new THREE.CylinderGeometry(1.0, 1.0, 1.4, 8), alloy, 0.1);
  add(new THREE.CylinderGeometry(1.0, 0.55, 0.45, 8), alloy, -0.82);
  add(new THREE.CylinderGeometry(0.55, 0.4, 0.2, 8), grime, -1.15);
  add(new THREE.CylinderGeometry(0.75, 1.0, 0.5, 8), grime, 1.05); // fused into the apex
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const rib = add(new THREE.BoxGeometry(0.08, 1.5, 0.12), grime, 0.1);
    rib.position.x = Math.cos(a) * 0.96;
    rib.position.z = Math.sin(a) * 0.96;
    rib.rotation.y = -a;
  }
  // The column: white segments on grey collars, from the head up to the apex.
  const colTop = R - 0.5;
  let y = 1.3, k = 0;
  while (THORAX.y + y < colTop - 0.3) {
    const collar = add(new THREE.CylinderGeometry(0.5, 0.5, 0.22, 16), grime, y + 0.11);
    collar.rotation.y = k * 0.3;
    y += 0.22;
    const len = Math.min(k % 3 === 2 ? 0.9 : 1.6, colTop - (THORAX.y + y));
    if (len < 0.3) break;
    const seg = add(new RoundedBoxGeometry(0.82, len, 0.82, 3, 0.08), alloy, y + len / 2);
    seg.rotation.y = Math.PI / 4 * (k % 2);
    // A few equipment boxes and handrails, like a station tool.
    if (k % 2 === 0) {
      const pod = add(new RoundedBoxGeometry(0.34, len * 0.6, 0.22, 2, 0.04), alloy, y + len / 2);
      const a = k * 1.9;
      pod.position.x = Math.cos(a) * 0.5;
      pod.position.z = Math.sin(a) * 0.5;
      pod.rotation.y = -a;
    }
    y += len;
    k++;
  }
  // Welds: heavy struts from the top of the column out to the nearest dome nodes.
  const top = new THREE.Vector3(0, colTop, 0);
  const near = verts.filter((v) => v.y > R * 0.82).sort((a, b) => a.distanceTo(top) - b.distanceTo(top)).slice(0, 10);
  for (const v of near) {
    const d = v.clone().sub(top);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, d.length(), 6), strutMat);
    m.position.copy(top).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    scene.add(m);
  }
}

// ── Cable harness ──────────────────────────────────────────────────────────
// All the cabling enters the room together through one gland in the wall near the base: a main
// artery of bundles that climbs the dome, splits in two, and runs round it as two ring arteries.
// Bundles peel off the rings one at a time and climb the dome; there they either go over to the
// top of the column and run down it (risers), or leave the ceiling and hang down to plug into the
// column's side (drops). Each bundle is parallel cables of mixed gauge in a sunflower cross-section,
// held by clamp bands; bundles sharing an artery share its centre line and frames, so they stay
// packed until they peel away. Own seeded random stream, so the arms and debris keep their
// layouts. ?nocables hides it all.
if (!params.has('nocables')) {
  let cs = 9127;
  const crand = () => ((cs = (cs * 1664525 + 1013904223) >>> 0) / 4294967296);
  const crange = (a: number, b: number) => a + crand() * (b - a);
  type Gauge = 'dark' | 'grey' | 'light' | 'amber';
  const gauges: Record<Gauge, THREE.BufferGeometry[]> = { dark: [], grey: [], light: [], amber: [] };
  const clamps: THREE.BufferGeometry[] = [];
  const shells: THREE.BufferGeometry[] = [], nuts: THREE.BufferGeometry[] = [], plates: THREE.BufferGeometry[] = [];
  const PLUG = 0.07, FAN = 0.6, SOCKET_SPREAD = 2.2; // plug length; where a bundle opens out; how far apart its sockets sit
  const up = new THREE.Vector3(0, 1, 0);
  const head = THORAX.y, top = R - 0.6;
  const shellPt = (th: number, e: number, r: number) =>
    new THREE.Vector3(Math.cos(e) * Math.cos(th) * r, Math.sin(e) * r, Math.cos(e) * Math.sin(th) * r);
  const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  const STEP = 0.15;
  const spaced = (ctrl: THREE.Vector3[]) => {
    const c = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
    return c.getSpacedPoints(Math.max(4, Math.round(c.getLength() / STEP)));
  };
  const ENTRY = -Math.PI / 2 + 0.5; // where the artery comes through the wall
  const E_IN = Math.asin(2.1 / R), E_SPLIT = 0.4, E_RING = 0.5; // elevations (radians)

  type Bundle = { n: number; rMax: number; palette: Gauge[]; theta: number; elev: number; tail: (t: THREE.Vector3) => THREE.Vector3[];
    phi: number; dir: number; spread: number; slot: [number, number]; fanOut?: number };
  const bundles: Bundle[] = [];
  const mk = (n: number, rMax: number, palette: Gauge[], theta: number, elev: number, tail: Bundle['tail']) => {
    const d = wrap(theta - ENTRY);
    bundles.push({ n, rMax, palette, theta, elev, tail, phi: Math.abs(d), dir: d >= 0 ? 1 : -1, spread: Math.sqrt(n) * rMax * 1.05, slot: [0, 0] });
  };
  const at = (y: number, a: number, r: number) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  // Seat a connector on the machine: cast from an approach point toward the surface and end where
  // it meets the head, the column or one of its pods.
  thorax.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const seat = (from: THREE.Vector3, dir: THREE.Vector3) => {
    ray.set(from, dir.clone().normalize());
    const hit = ray.intersectObject(thorax, true)[0];
    return hit ? hit.point.clone() : from.clone().add(dir);
  };
  // The column's circumference is shared out: NDROP clear windows where the ceiling drops plug
  // in, and the risers run down the column between them, so nothing passes through anything.
  const NDROP = 9, WIN0 = 0.3;
  const dropAz = (i: number) => WIN0 + (i / NDROP) * Math.PI * 2;
  // Risers: up over the shoulder of the dome to the top of the column, then down it between the
  // windows, an inner course in every gap and an outer one stacked over every third.
  [{ r: 0.72, gaps: [0, 1, 2, 3, 4, 5, 6, 7, 8] }, { r: 0.98, gaps: [0, 3, 6] }].forEach(({ r, gaps }, ci) => {
    for (const g of gaps) {
      const a0 = dropAz(g) + Math.PI / NDROP, twist = crange(-0.04, 0.04);
      mk(Math.round(crange(5, 11)), 0.03, ci === 0 ? ['dark', 'dark', 'grey'] : ['dark', 'grey', 'light', 'amber'], a0, 1.2, () => {
        const pts = [at(top - 0.05, a0, r * 1.8), at(top - 0.45, a0, r)];
        const low = ci === 0 ? head + 2.0 : head + 1.45;
        for (let k = 1; k <= 6; k++) pts.push(at(top - 0.45 - (top - 0.45 - low) * (k / 6), a0 + twist * (k / 6), r));
        // Into the head: the inner course straight down onto its flat top, the outer two square
        // onto the sloping shoulder.
        const a1 = a0 + twist, out = new THREE.Vector3(Math.cos(a1), 0, Math.sin(a1));
        const from = ci === 0 ? at(head + 1.75, a1, 0.66) : at(head + 1.25, a1, 1.3);
        const dir = ci === 0 ? new THREE.Vector3(0, -1, 0) : out.clone().multiplyScalar(-0.894).setY(-0.447);
        pts.push(from, seat(from, dir));
        return pts;
      });
    }
  });
  // Drops: leave the ceiling, sag through the space and plug into the column's side.
  for (let i = 0; i < NDROP; i++) {
    const a = dropAz(i);
    mk(Math.round(crange(6, 11)), 0.03, ['dark', 'dark', 'grey', 'light'], a, crange(0.85, 1.1), (t) => {
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const land = new THREE.Vector3(dir.x * 0.75, crange(head + 2.2, top - 1.2), dir.z * 0.75);
      const hang = t.clone().multiplyScalar(0.97).setY(t.y - 0.6); // drops straight off the ceiling
      const sag = t.clone().lerp(land, 0.5);
      sag.y = Math.min(t.y, land.y) - crange(1.2, 3); // the belly, below both ends
      const near = land.clone().addScaledVector(dir, 0.9);
      return [hang, sag, near, seat(near, dir.clone().negate())];
    });
    bundles[bundles.length - 1].fanOut = 1.3; // a narrow cluster, to fit its window
  }

  // Parallel-transported frames along a polyline, starting with the normal pointing into the
  // dome (on the shell it stays pointing in, so packed bundles lie flat against the skin).
  const frames = (pts: THREE.Vector3[]) => {
    const N: THREE.Vector3[] = [], B: THREE.Vector3[] = [], T: THREE.Vector3[] = [];
    const n = pts[0].clone().negate().normalize();
    for (let i = 0; i < pts.length; i++) {
      const t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
      n.addScaledVector(t, -n.dot(t)).normalize();
      N.push(n.clone()); T.push(t); B.push(t.clone().cross(n));
    }
    return { N, B, T };
  };
  const arc = (pts: THREE.Vector3[]) => pts.reduce((acc, p, i) => (acc.push(i ? acc[i - 1] + p.distanceTo(pts[i - 1]) : 0), acc), [] as number[]);
  const azimuth = (p: THREE.Vector3) => Math.atan2(p.z, p.x);
  let trunkWidth = 0;

  for (const dir of [1, -1]) {
    const grp = bundles.filter((b) => b.dir === dir).sort((a, b) => a.phi - b.phi);
    if (!grp.length) continue;
    // Slots for the bundles across this half of the artery: a sunflower, a little flattened
    // against the skin.
    const m = grp.length, maxSpread = Math.max(...grp.map((b) => b.spread));
    const pitch = grp.reduce((s, b) => s + b.spread, 0) / m * 2 + 0.015;
    const Rg = Math.sqrt(m) * pitch * 0.55;
    const slots = Array.from({ length: m }, (_, i) => {
      const rr = Math.sqrt((i + 0.5) / m) * Rg, th = i * 2.39996;
      return [Math.cos(th) * rr * 0.6, Math.sin(th) * rr] as [number, number];
    });
    const rsG = R - 0.12 - Rg * 0.6 - maxSpread, hw = Rg + maxSpread + 0.02;
    trunkWidth += hw * 2;
    const lat = (e: number) => (hw - 0.04) / (rsG * Math.cos(e)); // sideways shift that keeps the two halves side by side
    const ctrl = [shellPt(ENTRY + dir * lat(E_IN), E_IN, R + 0.6), shellPt(ENTRY + dir * lat(E_IN), E_IN, rsG)];
    for (let e = E_IN + 0.08; e < E_SPLIT; e += 0.08) ctrl.push(shellPt(ENTRY + dir * lat(e), e, rsG));
    const maxPhi = grp[m - 1].phi;
    for (let ph = 0.12; ph <= Math.max(maxPhi, 0.3) + 0.05; ph += 0.1) {
      const e = E_RING - (E_RING - E_SPLIT) * Math.exp(-ph / 0.12);
      ctrl.push(shellPt(ENTRY + dir * (lat(e) + ph), e, rsG));
    }
    const gpoly = spaced(ctrl);
    const yRing = rsG * Math.sin(E_SPLIT) - 0.3;
    // Bundles that leave first ride on the side nearest the apex, so nothing crosses.
    const mid = frames(gpoly), mi = Math.floor(gpoly.length * 0.7);
    const upness = (sl: [number, number]) => mid.N[mi].y * sl[0] + mid.B[mi].y * sl[1];
    const order = slots.slice().sort((p, q) => upness(q) - upness(p));
    grp.forEach((b, i) => (b.slot = order[i]));

    for (const b of grp) {
      let k = gpoly.findIndex((p) => p.y >= yRing && dir * wrap(azimuth(p) - ENTRY) >= b.phi - 0.3);
      if (k < 1) k = gpoly.findIndex((p) => p.y >= yRing);
      k = Math.min(Math.max(k, 1), gpoly.length - 2);
      const P = gpoly[k], tg = gpoly[k + 1].clone().sub(gpoly[k - 1]).normalize();
      const rsB = R - 0.12 - b.spread;
      const eP = Math.asin(P.y / P.length()), thP = azimuth(P), dTh = wrap(b.theta - thP);
      const own = [P, P.clone().addScaledVector(tg, 0.9).setLength(rsB)];
      for (let f = 0.25; f <= 1.001; f += 0.25) own.push(shellPt(thP + dTh * f, eP + (b.elev - eP) * f ** 1.3, rsB));
      own.push(...b.tail(own[own.length - 1]));
      const base = gpoly.slice(0, k).concat(spaced(own));
      const F = frames(base), S = arc(base), L = S[S.length - 1], sPeel = S[k];
      // The bundle's centre line: its slot in the artery, easing out to the bundle's own path after it peels.
      const centre = base.map((p, i) => {
        const w = 1 - THREE.MathUtils.smoothstep(S[i], sPeel, sPeel + 2);
        return p.clone().addScaledVector(F.N[i], b.slot[0] * w).addScaledVector(F.B[i], b.slot[1] * w);
      });
      const radii = Array.from({ length: b.n }, () => (crand() < 0.25 ? crange(b.rMax * 0.8, b.rMax) : crange(0.008, b.rMax * 0.6)));
      // The bundle holds together until FAN short of the machine, then each cable leaves it for
      // its own socket: the sockets are the bundle's cross-section opened out across the surface.
      const end = centre[centre.length - 1], D = F.T[F.T.length - 1];
      const iEnd = F.N.length - 1;
      let iFan = S.findIndex((d) => d > L - FAN);
      if (iFan < 2) iFan = Math.max(2, iEnd - 4);
      for (let c = 0; c < b.n; c++) {
        const rr = Math.sqrt((c + 0.5) / b.n) * b.spread, th = c * 2.39996;
        const ox = Math.cos(th) * rr, oy = Math.sin(th) * rr;
        const pts = centre.slice(0, iFan).map((p, i) => p.clone().addScaledVector(F.N[i], ox).addScaledVector(F.B[i], oy));
        // Where this cable's socket is: cast along the bundle's final direction from its spot in
        // the opened-out pattern.
        const k = b.fanOut ?? SOCKET_SPREAD;
        const off = F.N[iEnd].clone().multiplyScalar(ox * k).addScaledVector(F.B[iEnd], oy * k);
        const from = end.clone().addScaledVector(D, -0.5).add(off);
        let sock = seat(from, D);
        if (sock.distanceTo(from) > 0.9) sock = end.clone().add(off.multiplyScalar(0.4)); // ran off an edge: pull it in
        const back = sock.clone().addScaledVector(D, -(PLUG + 0.12));
        pts.push(back, sock.clone().addScaledVector(D, -PLUG * 0.6));
        const r = radii[c];
        gauges[b.palette[Math.floor(crand() * b.palette.length)]].push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), pts.length * 2, r, 6));
        // Its plug: a metal body the cable runs into, a dark coupling ring, and a socket flange.
        const q = new THREE.Quaternion().setFromUnitVectors(up, D);
        const part = (g: THREE.BufferGeometry, along: number, list: THREE.BufferGeometry[]) => {
          g.applyQuaternion(q);
          g.translate(sock.x - D.x * along, sock.y - D.y * along, sock.z - D.z * along);
          list.push(g);
        };
        part(new THREE.CylinderGeometry(r + 0.012, r + 0.006, PLUG, 10), PLUG / 2 + 0.03, shells);
        part(new THREE.CylinderGeometry(r + 0.02, r + 0.02, 0.03, 8), 0.035, nuts);
        part(new THREE.BoxGeometry(2 * r + 0.06, 0.02, 2 * r + 0.06), 0.005, plates);
      }
      // Clamp bands every 1.2 m, in step across the artery so they read as rows of straps.
      let i = 0;
      for (let d = 0.9; d < L - FAN - 0.3; d += 1.2) {
        while (S[i] < d) i++;
        const band = new THREE.CylinderGeometry(b.spread + b.rMax + 0.012, b.spread + b.rMax + 0.012, 0.05, 14);
        band.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, F.T[i]));
        band.translate(centre[i].x, centre[i].y, centre[i].z);
        clamps.push(band);
      }
    }
  }
  const mats: Record<Gauge, THREE.Material> = {
    dark: new THREE.MeshStandardNodeMaterial({ color: '#232427', roughness: 0.55 }),
    grey: new THREE.MeshStandardNodeMaterial({ color: '#7d8086', roughness: 0.5, metalness: 0.2 }),
    light: new THREE.MeshStandardNodeMaterial({ color: '#d4d4d0', roughness: 0.6 }),
    amber: new THREE.MeshStandardNodeMaterial({ color: '#a8743a', roughness: 0.35, metalness: 0.2 }),
  };
  for (const k of Object.keys(gauges) as Gauge[]) {
    if (!gauges[k].length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(gauges[k]), mats[k]);
    mesh.castShadow = true;
    scene.add(mesh);
  }
  const metal = new THREE.MeshStandardNodeMaterial({ color: '#9a9da2', metalness: 0.6, roughness: 0.4 });
  const bands = new THREE.Mesh(mergeGeometries(clamps), metal);
  bands.castShadow = true;
  scene.add(bands);
  for (const [list, mat] of [
    [shells, new THREE.MeshStandardNodeMaterial({ color: '#b8babd', metalness: 0.7, roughness: 0.3 })],
    [nuts, new THREE.MeshStandardNodeMaterial({ color: '#3a3b3e', metalness: 0.6, roughness: 0.45 })],
    [plates, new THREE.MeshStandardNodeMaterial({ color: '#e4e3df', metalness: 0.1, roughness: 0.6 })],
  ] as [THREE.BufferGeometry[], THREE.Material][]) {
    const mesh = new THREE.Mesh(mergeGeometries(list), mat);
    mesh.castShadow = true;
    scene.add(mesh);
  }
  // The gland plate where the artery comes through the wall.
  const gp = shellPt(ENTRY, E_IN, R - 0.12);
  const gland = new THREE.Mesh(new THREE.BoxGeometry(trunkWidth + 0.5, 1.0, 0.3), new THREE.MeshStandardNodeMaterial({ color: '#5d6066', metalness: 0.5, roughness: 0.45 }));
  gland.position.copy(gp);
  gland.lookAt(0, gp.y, 0);
  scene.add(gland);
}

// ── Models ─────────────────────────────────────────────────────────────────

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// Progress by bytes across every model: a file counts its own size once its response says it,
// and until then the average of those that have, so the bar doesn't jump back as sizes arrive.
const progress: { loaded: number; total: number; done: boolean }[] = [];
let modelsDone = 0;
function showModels() {
  const known = progress.filter((f) => f.total > 0);
  const avg = known.length ? known.reduce((a, f) => a + f.total, 0) / known.length : 1;
  let loaded = 0, total = 0;
  for (const f of progress) {
    const size = f.total > 0 ? f.total : avg;
    total += size;
    loaded += f.done ? size : Math.min(f.loaded, size);
  }
  // Bytes in, then each model decoded and ready (decoding is the slow part on a fast connection).
  status(`Loading models: ${modelsDone} of ${progress.length}`, 0.05 + 0.6 * (total ? loaded / total : 0) + 0.15 * modelsDone / progress.length);
}
const load = (url: string) => {
  const f = { loaded: 0, total: 0, done: false };
  progress.push(f);
  return loader.loadAsync(url, (e) => {
    f.loaded = e.loaded;
    if (e.lengthComputable) f.total = e.total;
    showModels();
  }).then((g) => { f.done = true; modelsDone++; showModels(); return g.scene; });
};
const DEBRIS = ['jack', 'bottle', 'alarmclock', 'block', 'marble1', 'marble2', 'mannequin', 'figurine', 'egg', 'teacup', 'candle', 'die', 'candleholder', 'box', 'spoon', 'wallclock',
  // Smithsonian Open Access scans (CC0), packed by scripts/optimize_smithsonian.mjs.
  'baseball', 'cowbell', 'beetknife', 'kylix', 'arrowmaker', 'megalodon', 'sabretooth', 'clam', 'scallop', 'starshell',
  'mazecoral', 'lacecoral', 'beetle',
  'stegospike', 'sneakers', 'bluecrab', 'saxophone', 'photoalbum', 'greekslavehand', 'lopha',
  // Sketchfab museum scans (CC0), see models/CREDITS.md
  'silverbottle', 'perfumebottle', 'pocketwatch', 'key', 'ring', 'telegraphkey', 'celestialglobe',
  'browniecamera', 'toyhorse', 'netsuke', 'scrimshaw', 'easteregg', 'humerus', 'nautilus',
  'herbarium', 'destirpium', 'reliquary',
  // More Sketchfab museum scans (CC0), the third round of picks.
  'tortoisebrooch', 'romanjug', 'palm', 'lulkapipe', 'piper', 'lebesgamikos', 'kontuszknob', 'silverknob',
  'brassknob', 'medallion', 'dupondius', 'floralbottle', 'backgammon', 'chesspiece', 'bonechessman',
  'stonedie', 'gadulka', 'waxseal', 'cylinderseal', 'mayorsring', 'stagcandelabrum', 'ritualbell',
  'pairofbells', 'fivecandlestick', 'swancandlestick', 'teapot', 'cupandsaucer', 'hydria', 'balustervase',
  'chainbottle', 'miniaturebottle', 'perfumecasket', 'dragonjar', 'jaguarvessel', 'ecorche', 'shengding',
  'gui', 'nautiluscup', 'skullnetsuke', 'syphilisskull', 'hawkhood', 'bianhu', 'saltstalagmite', 'halite',
  'dancingman', 'ragdoll', 'ommerschans', 'rattle', 'clayrattle', 'whistle', 'proportionalcompass',
  'pocketsextant', 'karlowiczcamera', 'zefircamera', 'headlamp', 'safetylamp', 'oillamp', 'sundial',
  'mantelclock', 'chiabox', 'fishvessel', 'collectingbox', 'padlock', 'kacip', 'ivorycomb', 'bracelet',
  'bracelet2', 'glassbracelet', 'facebead', 'shellnecklace', 'udjat', 'samishoe', 'shokinetsuke', 'purse',
  'turtlenetsuke', 'ratnetsuke', 'kappanetsuke', 'snuffbottle', 'carvedtooth', 'antlerpendant', 'boneantler',
  'axehead', 'cornearrings', 'jomon', 'weedevil', 'cuttysarkcat', 'hexiangu', 'gardenseat', 'courtesan',
  'bidisc', 'autumnmountains', 'owlzun', 'dingcenser', 'griffinplate', 'vicarellogoblet', 'kelch',
  'wloclawekcup', 'raftcup', 'schnabelkanne', 'highlanderknife', 'bronzedagger', 'trzos', 'calligraphybrush',
  'octafoilmirror', 'lacquerbox', 'guerlainbottle', 'inkwell',
  // The heirlooms the book names, modelled by scripts/model_heirlooms.py.
  'stopper', 'doll', 'fountainpen', 'perfboard', 'circuitgold1', 'circuitgold2', 'circuitgold3', 'cravat',
  'halfspoon', 'claymarble', 'lace', 'biomonitor'];
const [armModel, handModel, wingModel, skullModel, gloveModel, ...debrisModels] = await Promise.all([
  load('./models/fr3.glb'),
  load('./models/hand.glb'),
  load('./models/specimens/gullwing.glb'),
  load('./models/specimens/ravenskull.glb'),
  load('./models/debris/glove.glb'),
  ...DEBRIS.map((n) => load(`./models/debris/${n}.glb`)),
]);
status('Setting up the machine', 0.8);
await nextPaint();
for (const m of [armModel, handModel, wingModel, skullModel, ...debrisModels])
  m.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });

// ── The box ────────────────────────────────────────────────────────────────

const BW = 0.96, BH = 0.72, BD = 0.3, T = 0.018;
const wood = new THREE.MeshStandardNodeMaterial({ color: '#a2835f', roughness: 0.75 });
const glassMat = new THREE.MeshStandardNodeMaterial({ color: '#c8d6dc', roughness: 0.05, metalness: 0, transparent: true, opacity: 0, depthWrite: false });
// The partition stands at BW / 6 from the middle.
const back = { on: true, design: 'moon' as Design };
const papers = new Map<Design, THREE.Texture>(); // drawn when first shown
const paperFor = (d: Design) => {
  if (!papers.has(d)) papers.set(d, backdrop(BW - 2 * T, BH - 2 * T, 0.5 + BW / 6 / (BW - 2 * T), d));
  return papers.get(d)!;
};
const backing = new THREE.MeshStandardNodeMaterial({ map: paperFor(back.design), roughness: 0.95, metalness: 0 });
// local: where the piece in it is (or will be); spot: the middle of the slot itself.
type Slot = { local: THREE.Vector3; spot: THREE.Vector3; item: Item | null; claimed: Item | null };
const ROOM: Room = {
  compartments: [
    { x0: -BW / 2 + T, x1: BW / 6 - T * 0.4, y0: -BH / 2 + T, y1: BH / 2 - T },
    { x0: BW / 6 + T * 0.4, x1: BW / 2 - T, y0: -BH / 2 + T, y1: BH / 2 - T },
  ],
  back: -BD / 2 + T + 0.001, front: BD / 2,
};
const compartment = (sl: Slot): Inside => ROOM.compartments[sl.spot.x < BW / 6 ? 0 : 1];
type Box = { group: THREE.Group; glass: THREE.Mesh; slots: Slot[]; vel: THREE.Vector3; spin: THREE.Vector3; done: number; body: P.Body };

function makeBox(): Box {
  const group = new THREE.Group();
  const parts: { half: THREE.Vector3; at: THREE.Vector3 }[] = [];
  const board = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wood);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    parts.push({ half: new THREE.Vector3(w / 2, h / 2, d / 2), at: m.position.clone() });
  };
  board(BW, BH, T, 0, 0, -BD / 2 + T / 2);
  board(T, BH, BD, -BW / 2 + T / 2, 0, 0);
  board(T, BH, BD, BW / 2 - T / 2, 0, 0);
  board(BW, T, BD, 0, BH / 2 - T / 2, 0);
  board(BW, T, BD, 0, -BH / 2 + T / 2, 0);
  board(T * 0.8, BH - 2 * T, BD * 0.8, BW / 6, 0, -T); // a partition, one of Cornell's compartments
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(BW - 2 * T, BH - 2 * T), backing);
  panel.position.z = -BD / 2 + T + 0.001; // just in front of the wood, so nothing's fit changes
  panel.receiveShadow = true;
  group.add(panel);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(BW - T, BH - T), glassMat.clone());
  glass.position.z = BD / 2;
  group.add(glass);
  const slots: Slot[] = [];
  // The specimens (wingModel, skullModel) are loaded but not placed yet: see RESEARCH.md for
  // what the book actually puts in a box.
  for (const [x, y] of [[-0.3, 0.16], [-0.08, 0.16], [-0.3, -0.16], [-0.08, -0.16], [0.33, 0.14], [0.33, -0.18]])
    slots.push({ local: new THREE.Vector3(x, y, -0.03), spot: new THREE.Vector3(x, y, -0.03), item: null, claimed: null });
  group.position.copy(BOX_AT);
  scene.add(group);
  // The glass front too, as a thin board, so nothing drifts in once it's closed.
  parts.push({ half: new THREE.Vector3(BW / 2, BH / 2, T / 4), at: new THREE.Vector3(0, 0, BD / 2) });
  const body = P.addBody(P.boxes(parts), group.position, group.quaternion, 'kinematic');
  return { group, glass, slots, vel: new THREE.Vector3(), spin: new THREE.Vector3(), done: 0, body };
}
let box = makeBox();
const oldBoxes: Box[] = [];

// ── Debris ─────────────────────────────────────────────────────────────────

type Item = {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  state: 'drift' | 'held' | 'placed';
  slot?: Slot;
  body: P.Body;
  dynamic: boolean; // false while an arm has it: claimed, held or in a box
  r: number; // how far it sticks out round a hand holding it
  soft?: Glove; // a soft body: pinned at the cuff instead of made kinematic
  frame?: () => THREE.Matrix4; // what its pinned cuff follows
  shape?: Shape; // worked out when first needed (see learnShapes)
  glide?: { from: number; to: number; p0: THREE.Vector3; p1: THREE.Vector3; q0: THREE.Quaternion; q1: THREE.Quaternion }; // turning to meet the hand
};

const items: Item[] = [];
const box3 = new THREE.Box3(), size = new THREE.Vector3();
function spawnPosition(out: THREE.Vector3) {
  for (;;) {
    out.set(range(-1, 1), range(-1, 1), range(-1, 1)).normalize().multiplyScalar(spread.r * Math.cbrt(rand())).add(SWARM_AT);
    if (out.distanceTo(THORAX) > 1.6 && out.distanceTo(BOX_AT) > 0.9) return out;
  }
}
// The swarm: one of each debris model, plus the two specimens (the raven's skull
// and the gull's wing skeleton), one of each, drifting among them at a larger size.
// One of each debris model: repeats read as copies, now that each is its real size.
const SWARM_N = DEBRIS.length;
// Each debris piece is its real size (sizes.ts) times SWARM_SCALE, give or take a tenth.
const SWARM_SCALE = 1.5;
const swarm: [THREE.Object3D, number][] = [
  ...Array.from({ length: SWARM_N }, (_, n) => [debrisModels[n % debrisModels.length], SIZES[DEBRIS[n % DEBRIS.length]] * SWARM_SCALE * range(0.9, 1.1)] as [THREE.Object3D, number]),
  [skullModel, 0.26], [wingModel, 0.5],
];
// Where the specimens start: in front of the machine, on the side the camera opens on.
const startAt = new Map<THREE.Object3D, THREE.Vector3>([
  [skullModel, SWARM_AT.clone().add(new THREE.Vector3(0.7, -0.2, 0.3))],
  [wingModel, SWARM_AT.clone().add(new THREE.Vector3(-0.9, 0.2, 0.2))],
]);
for (const [src, fixed] of swarm) {
  const obj = src.clone();
  box3.setFromObject(src).getSize(size);
  const real = Math.max(size.x, size.y, size.z);
  obj.scale.setScalar(fixed / real);
  if (startAt.has(src)) obj.position.copy(startAt.get(src)!);
  else spawnPosition(obj.position);
  obj.rotation.set(rand() * 6, rand() * 6, rand() * 6);
  scene.add(obj);
  // A box around the model for its collision shape (the models are centred on their origin).
  box3.setFromObject(src).getSize(size).multiplyScalar(obj.scale.x / 2);
  const body = P.addBody(P.box(size.max(new THREE.Vector3(0.012, 0.012, 0.012))), obj.position, obj.quaternion, 'dynamic',
    { mass: 0.15 + 40 * size.x * size.y * size.z, damping: 0.05, switchable: true });
  const item: Item = {
    obj,
    vel: new THREE.Vector3(range(-1, 1), range(-1, 1), range(-1, 1)).multiplyScalar(0.05),
    spin: new THREE.Vector3(range(-1, 1), range(-1, 1), range(-1, 1)).multiplyScalar(0.5),
    state: 'drift',
    body,
    dynamic: true,
    r: Math.max(size.x, size.y, size.z),
  };
  P.bodies.SetLinearVelocity(body.GetID(), P.vec(item.vel));
  P.bodies.SetAngularVelocity(body.GetID(), P.vec(item.spin));
  items.push(item);
}

// The glove, a soft body, drifting among the rest.
{
  const glove = new Glove(gloveModel, scene, spawnPosition(new THREE.Vector3()), new THREE.Quaternion().setFromEuler(new THREE.Euler(range(-3, 3), range(-1.5, 1.5), range(-3, 3))));
  items.push({ obj: glove.obj, vel: new THREE.Vector3(), spin: new THREE.Vector3(), state: 'drift', body: glove.body, dynamic: true, r: 0.12, soft: glove });
}

// A piece's shape and how to hold it: a few milliseconds' work, so it's spread over frames, the nearest first.
let learning: { it: Item; work: ReturnType<typeof shapeOfPiece> } | null = null;
function learnShapes() {
  if (!learning) {
    let best: Item | null = null, d = Infinity;
    for (const it of items) if (!it.shape && !it.soft && it.state === 'drift' && it.r < 0.25) {
      const e = it.obj.position.distanceToSquared(LURE);
      if (e < d) { d = e; best = it; }
    }
    if (!best) return;
    learning = { it: best, work: shapeOfPiece(best.obj) };
  }
  // A few steps of it a frame, the same on every machine.
  for (let i = 0; i < 4; i++) {
    const r = learning.work.next();
    if (r.done) { learning.it.shape = r.value; learning = null; return; }
  }
}
// Could it go in an empty box at all?
const suits = (it: Item) => !!it.soft || (!!it.shape && it.shape.grasps.length > 0 && shallow(it.shape, ROOM)
  && ROOM.compartments.some((c) => it.shape!.max.x - it.shape!.min.x < c.x1 - c.x0 - 0.016 && it.shape!.max.y - it.shape!.min.y < c.y1 - c.y0 - 0.016));
// What's in the box, or on its way there.
const boxed = () => box.slots.flatMap((sl) => { const it = sl.item ?? sl.claimed; return it?.shape ? [{ shape: it.shape, x: sl.local.x, y: sl.local.y }] : []; });

// Pieces just let go of, floating back until they rest against the backdrop.
const settling: { it: Item; t: number; p0: THREE.Vector3; p1: THREE.Vector3; q0: THREE.Quaternion }[] = [];
const SETTLE = 2.6, _upright = new THREE.Quaternion();
function settleIn(dt: number) {
  for (let i = settling.length - 1; i >= 0; i--) {
    const s = settling[i];
    s.t += dt;
    const e = smoother(s.t / SETTLE);
    s.it.obj.position.lerpVectors(s.p0, s.p1, e);
    s.it.obj.quaternion.slerpQuaternions(s.q0, _upright, e);
    if (s.t >= SETTLE) settling.splice(i, 1);
  }
}

// An arm taking an item makes it kinematic: it carries on drifting as it was, untouched by the
// hand closing on it, until it's held. Back in the swarm it's dynamic again.
function takeItem(it: Item) {
  if (!it.dynamic) return;
  if (it.soft) {
    // Pin the cuff to a point drifting on as the glove was.
    const anchor = new THREE.Object3D();
    anchor.position.copy(it.obj.position);
    anchor.updateMatrixWorld();
    it.soft.velocity(it.vel).clampLength(0, 0.08);
    it.soft.pin(anchor.matrixWorld);
    it.frame = () => { anchor.updateMatrixWorld(); return anchor.matrixWorld; };
    (it as Item & { anchor?: THREE.Object3D }).anchor = anchor;
    it.dynamic = false;
    return;
  }
  const id = it.body.GetID();
  const v = P.bodies.GetLinearVelocity(id), w = P.bodies.GetAngularVelocity(id);
  it.vel.set(v.GetX(), v.GetY(), v.GetZ()).clampLength(0, 0.08);
  it.spin.set(w.GetX(), w.GetY(), w.GetZ()).clampLength(0, 0.6);
  P.bodies.SetMotionType(id, P.Jolt.EMotionType_Kinematic, P.Jolt.EActivation_Activate);
  it.dynamic = false;
}
function freeItem(it: Item) {
  it.glide = undefined;
  if (it.soft) {
    it.soft.unpin();
    it.frame = undefined;
    it.dynamic = true;
    return;
  }
  const id = it.body.GetID();
  if (!P.bodies.IsAdded(id)) P.bodies.AddBody(id, P.Jolt.EActivation_Activate);
  P.bodies.SetPositionAndRotation(id, P.rvec(it.obj.position), P.quat(it.obj.quaternion), P.Jolt.EActivation_Activate);
  P.bodies.SetMotionType(id, P.Jolt.EMotionType_Dynamic, P.Jolt.EActivation_Activate);
  P.bodies.SetLinearVelocity(id, P.vec(it.vel));
  P.bodies.SetAngularVelocity(id, P.vec(it.spin));
  it.dynamic = true;
}

// ── Arms ───────────────────────────────────────────────────────────────────

const ARM_SCALE = 1.8;
const claimed = new Set<Item>();
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), tmp0 = new THREE.Vector3();
const boxNormal = () => _n.set(0, 0, 1).applyQuaternion(box.group.quaternion);

type Role = 'gripper' | 'pad' | ToolKind;

// Calm, one-thing-at-a-time motion that keeps clear. A job is planned whole before the arm starts
// (see plan.ts): out to a piece or the box, the short straight moves there, and home again, as one
// joint-space trajectory checked against every other arm, where each of them will be at that
// moment, the thorax and the box. An arm only starts once it has a clear way there and back; until
// then it stays in the bloom, breathing with the sway. Each move eases in and out (smootherstep: no
// jump in speed or acceleration at either end). At most anim.maxActive arms work at once.
const smoother = (u: number) => { u = THREE.MathUtils.clamp(u, 0, 1); return u * u * u * (u * (u * 6 - 15) + 10); };
const MOVE_SPEED = 0.35; // m/s of the tool point, on average over a short straight move, at Speed 1
const JOINT_SPEED = 0.45; // rad/s of the busiest joint, on average over a long move, at Speed 1
const GAP = 0.03; // m to keep between arms, beyond their collision shapes
// The free arms' breathing about their pose: slow, small, out of step.
const swayOffset = (wi: number, j: number, t: number) =>
  still.sway * Math.sin(t * (0.25 + 0.05 * j) + wi * 1.7 + j * 2.1) * (j === 0 ? 0.5 : 1);

class Worker {
  arm: Arm;
  tool?: Tool;
  mount: THREE.Vector3;
  normal: THREE.Vector3;
  phase: 'hold' | 'reach' | 'grip' | 'carry' | 'insert' | 'release' | 'retreat' | 'approach' | 'press' | 'work' | 'back' | 'return' = 'hold';
  item: Item | null = null;
  slot: Slot | null = null;
  grasp: Grasp | null = null;
  goal = new THREE.Vector3();
  aim = new THREE.Vector3();
  tip = new THREE.Vector3();
  dir = new THREE.Vector3();
  workAt = new THREE.Vector3();
  side = 1;
  role: Role;
  index = 0;
  home: number[] = [0, 0, 0, 0, 0, 0, 0]; // the bloom pose (set by poseStill)
  kin!: Kin;
  planner!: Planner;
  track: Track | null = null; // the job it's on, on the arms' clock (a pad's runs on ahead for ever)
  quirk: number[] = []; // how its bloom pose differs from its neighbours' (see poseStill)
  knack: Record<string, number[][]> = {}; // poses that worked before, by phase: the first it tries
  ways: { slot: number; tilt: THREE.Vector3; q: number[] }[] = []; // clear ways into the box (see scout)
  snug = 0; // ?debug: how well a pad's pose scored (1 or more: it couldn't find a clear one)
  stalled = 0; // seconds held still by the safety net, this time
  private u = 1;
  private dur = 1;
  private jointFrom: number[] = [];
  private padVel = new THREE.Vector3();

  constructor(role: Role, mount: THREE.Vector3, normal: THREE.Vector3) {
    this.role = role;
    this.mount = mount;
    this.normal = normal.clone().normalize();
    let tip: THREE.Object3D, tcp: number;
    if (role === 'gripper') { tip = handModel.clone(); tcp = 0.1034; }
    else { this.tool = makeTool(role); tip = this.tool.obj; tcp = this.tool.tcp; }
    this.arm = new Arm(armModel, tip, tcp, ARM_SCALE, role === 'gripper' ? 0.71 : 0.4);
    this.arm.root.position.copy(mount);
    this.arm.root.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.normal);
    this.arm.root.rotateZ(rand() * Math.PI * 2);
    scene.add(this.arm.root);
    this.arm.update();
    this.arm.grip(1);
    this.arm.smooth = 0.1;
    this.arm.gain = 0.5;
    this.arm.stepMax = 0.05;
    this.kin = new Kin(this.arm);
    this.planner = new Planner(this.kin);
  }

  get active() { return this.role !== 'pad' && (this.phase !== 'hold' || !!this.track); }

  // Take up the arm wherever it is now: the tool point, its facing and the solver all start here.
  adopt() {
    this.arm.hold();
    this.tip.copy(this.arm.tcp());
    this.dir.copy(this.arm.approach());
    this.padVel.set(0, 0, 0);
  }

  goHome() {
    this.phase = 'return';
    this.jointFrom = this.arm.theta.slice();
    let d = 0;
    for (let j = 0; j < 7; j++) d = Math.max(d, Math.abs(this.home[j] - this.jointFrom[j]));
    this.u = 0;
    this.dur = Math.max(1.5, d / JOINT_SPEED) / anim.speed;
  }

  // Hold the bloom pose, breathing.
  hold(t: number) {
    for (let j = 0; j < 7; j++) this.arm.theta[j] = this.home[j] + swayOffset(this.index, j, t);
    this.arm.update();
  }

  // dt: real seconds; t: the sway's clock; at: the arms' clock, which the box turns by too.
  update(dt: number, t: number, at: number) {
    if (this.role === 'pad') { this.cradle(dt, at); return; }
    if (this.phase === 'return' && !this.track) { // easing over to a new bloom pose
      this.u += dt / this.dur;
      const e = smoother(this.u);
      for (let j = 0; j < 7; j++)
        this.arm.theta[j] = THREE.MathUtils.lerp(this.jointFrom[j], this.home[j] + swayOffset(this.index, j, t), e);
      this.arm.hold();
      this.arm.update();
      if (this.u >= 1) this.phase = 'hold';
      return;
    }
    const tr = this.track;
    if (!tr || at < tr.t0) { this.hold(t); return; }

    // The safety net: plans are clear by construction, but the panel can move the resting arms
    // under one. If the next step would touch another arm, wait for it to clear.
    let jt = at - tr.t0;
    const pose = (k: number) => {
      // The sway fades out as the job starts and back in as it ends.
      const sway = Math.max(1 - smoother(k + tr.begun), smoother(k - tr.dur + 1));
      return tr.at(k).map((q, j) => q + (sway > 0 ? swayOffset(this.index, j, t) * sway : 0));
    };
    let q = pose(jt);
    if (this.touching(q) && this.stalled < 8) {
      const back = dt * anim.speed;
      tr.t0 += back; jt -= back;
      this.stalled += dt; stalls.frames++;
      q = this.arm.theta.slice();
    } else if (this.stalled > 0) this.stalled = Math.max(0, this.stalled - dt);
    this.arm.theta = q;
    this.arm.hold();
    this.arm.update();

    if (jt >= tr.dur) {
      this.track = null; this.phase = 'hold'; this.slot = null; this.stalled = 0;
      cooldown = Math.max(cooldown, anim.pause);
      return;
    }
    const was = this.phase;
    this.phase = tr.phase(jt) as Worker['phase'];
    const since = jt - tr.marks.filter((m) => m.t <= jt + 1e-6).pop()!.t;
    const held = this.item;
    if (this.phase !== was && this.phase === 'grip' && held) {
      held.state = 'held';
      if (held.soft) {
        // The hand takes the cuff.
        const flange = this.arm.flange;
        held.soft.unpin();
        held.soft.pin(flange.matrixWorld, this.arm.tcpOffset.clone());
        held.frame = () => flange.matrixWorld;
      }
    }
    if (this.phase !== was && this.phase === 'release' && held) {
      held.state = 'placed';
      held.slot = this.slot!;
      this.slot!.item = held;
      if (held.soft) {
        // Fixed by the cuff to the back of the box; the rest of it floats.
        const group = box.group;
        held.soft.unpin();
        held.soft.pin(group.matrixWorld, this.slot!.local.clone());
        held.frame = () => group.matrixWorld;
      } else {
        box.group.attach(held.obj);
        P.bodies.RemoveBody(held.body.GetID()); // it's part of the box now
        settling.push({ it: held, t: -0.5, p0: held.obj.position.clone(), p1: this.slot!.local.clone(), q0: held.obj.quaternion.clone() });
      }
      this.item = null;
    }
    // Closed on the piece and no further; opened just enough to let go, then wide once it's clear of the box.
    const on = this.grasp ? this.grasp.width / 2 / OPEN : 0, off = this.grasp ? Math.min(1, on + SLACK / OPEN) : 1;
    if (this.phase === 'grip') this.arm.grip(THREE.MathUtils.lerp(1, on, smoother(since / 0.8)));
    if (this.phase === 'release') this.arm.grip(THREE.MathUtils.lerp(on, off, smoother(since / 0.8)));
    if (this.phase === 'return' && this.role === 'gripper') this.arm.grip(THREE.MathUtils.lerp(off, 1, smoother(since / 1.5)));
    if (this.item?.state === 'held' && !this.item.soft) {
      this.arm.flange.getWorldQuaternion(_fq);
      holdPose(this.grasp!, this.arm.tcp(_v), _fq, this.item.obj.position, this.item.obj.quaternion);
    }
    if (this.tool?.spinner) this.tool.spinner.rotation.z += dt * (this.phase === 'work' ? 25 : 1);
  }

  // Would this pose touch another arm as they all stand, and more than it does already?
  private touching(q: number[]) {
    const gap = (c: Float64Array) => {
      let least = Infinity;
      for (const o of this.arm.obstacles) for (let i = 1; i < this.kin.nc; i++) {
        const k = i * 6, r = this.arm.caps[i].r + o.r;
        if (Math.abs(c[k] - o.a.x) > 2 + r || Math.abs(c[k + 1] - o.a.y) > 2 + r || Math.abs(c[k + 2] - o.a.z) > 2 + r) continue;
        least = Math.min(least, Math.sqrt(segSeg2(c[k], c[k + 1], c[k + 2], c[k + 3], c[k + 4], c[k + 5], o.a.x, o.a.y, o.a.z, o.b.x, o.b.y, o.b.z)) - r);
      }
      return least;
    };
    const next = gap(this.kin.capsules(q));
    return next < 0.003 && next < gap(this.kin.capsules(this.arm.theta)) - 1e-6;
  }

  // The pads cradle the box from either side. Their joints are worked out ahead along the box's
  // turn, so the other arms can plan around where they'll be.
  private cradle(dt: number, at: number) {
    if (box.done > 0 && !ONE_BOX || !this.track) {
      this.goal.set(this.side * (BW / 2 + 0.005), 0, 0);
      box.group.localToWorld(this.goal);
      this.aim.set(-this.side, 0, 0).applyQuaternion(box.group.quaternion);
      if (box.done > 4) this.goal.addScaledVector(this.aim, -0.25); // let go
      const w = 2.5;
      this.padVel.addScaledVector(_v.copy(this.goal).sub(this.tip), w * w * dt).multiplyScalar(1 / (1 + 2 * w * dt));
      this.tip.addScaledVector(this.padVel, dt);
      this.dir.lerp(this.aim, Math.min(1, dt * 2)).normalize();
      this.arm.solve(this.tip, this.dir, dt);
      this.track = null;
      if (!box.done && this.arm.tcp(_v).distanceTo(this.goal) < 0.02) this.ahead(at, at);
      return;
    }
    this.ahead(at, at + 1);
    this.arm.theta = this.track.at(at - this.track.t0);
    this.arm.hold();
    this.arm.update();
  }
  ahead(from: number, to: number) {
    const tr = (this.track ??= new Track(from, this.arm.theta.slice()));
    const pos = new THREE.Vector3(), dir = new THREE.Vector3();
    if (!tr.shape.length) tr.finish(this.kin);
    while (tr.t0 + tr.dur < to) {
      const q = tr.last.slice();
      padGoal(this.side)(tr.t0 + tr.dur + DT, pos, dir);
      this.kin.ik(q, pos, dir, 4, 0.02, this.home);
      tr.q.push(q);
      tr.shape.push(shapeOf(this.kin, q));
    }
    const old = Math.floor((from - tr.t0) / DT) - 60;
    if (old > 600) { tr.q.splice(0, old); tr.shape.splice(0, old); tr.t0 += old * DT; }
  }

  // Everything this arm must keep clear of between two moments on the arms' clock.
  private world(from: number, to: number, held = 0, links = 9): World {
    const obstacles = new Obstacles();
    for (const o of workers) {
      if (o === this) continue;
      // A piece another arm is on its way to (once it has it, its own track carries it).
      const it = o.item;
      if (it && it.state === 'drift') { const a = it.obj.position, b = it.glide?.p1 ?? a; obstacles.add(a.x, a.y, a.z, b.x, b.y, b.z, reachOf(it) + GAP); }
      if (o.role === 'pad') {
        if (o.track) { o.ahead(boxClock, to); o.track.sweep(o.kin, from, to, GAP, obstacles); }
        else for (const c of o.arm.caps) obstacles.add(c.a.x, c.a.y, c.a.z, c.b.x, c.b.y, c.b.z, c.r + 0.15);
        continue;
      }
      // Half a second's grace either side, in case one of them has been held up.
      if (o.track) o.track.sweep(o.kin, from - 0.5, to + 0.5, GAP, obstacles);
      if (!o.track || from < o.track.t0 || to > o.track.t0 + o.track.dur - 1) resting(this, o, obstacles);
    }
    boxPose((from + Math.min(to, from + 5)) / 2, _bp, _bq);
    return { obstacles, field: field(), box: new THREE.Matrix4().compose(_bp, _bq, _one).invert(), boxHalf: BOX_HALF, held, links };
  }

  // A short straight move of the tool point onto a goal that may be moving, then staying on it.
  private *follow(tr: Track, phase: string, goal: Goal, stay: number, w: World, minDur: number): Plan<boolean> {
    tr.mark(phase);
    const { kin } = this, from = new THREE.Vector3(), dirFrom = new THREE.Vector3(), g = new THREE.Vector3(), a = new THREE.Vector3(), p = new THREE.Vector3(), d = new THREE.Vector3(), axis = goal.axis && new THREE.Vector3();
    kin.fk(tr.last); kin.tcp(from); kin.approach(dirFrom);
    const start = tr.last, t = tr.t0 + tr.dur;
    goal(t + minDur, g, a);
    const dur = Math.max(minDur, from.distanceTo(g) / MOVE_SPEED), n = Math.ceil((dur + stay) / DT);
    for (let k = 1; k <= n; k++) {
      const e = smoother((k * DT) / dur), q = tr.last.slice();
      goal(t + k * DT, g, a);
      if (kin.ik(q, p.lerpVectors(from, g, e), d.lerpVectors(dirFrom, a, e).normalize(), 5, 0.06, start, axis && goal.axis!(t + k * DT, axis)) > 0.012) return why(phase + ' ik');
      if ((k % 4 === 0 || k === n) && this.planner.hit(q, w)) return why(phase + ' hit');
      tr.q.push(q);
      if (k % 2 === 0) yield;
    }
    return true;
  }

  // A long move to wherever lets the tool point meet the goal, followed by what comes after it
  // (then), so a pose is only chosen if the work can be done from it.
  private *go(tr: Track, phase: string, goal: Goal, held: number, then: (tr: Track) => Plan<boolean>, hint?: number[], clearOf?: { a: THREE.Vector3; b: THREE.Vector3; r: number }): Plan<Track | null> {
    const t = tr.t0 + tr.dur, w = this.world(t, t + 10, held), pos = new THREE.Vector3(), dir = new THREE.Vector3();
    goal(t + 4, pos, dir);
    const axis = goal.axis?.(t + 4, new THREE.Vector3());
    if (clearOf) w.obstacles.add(clearOf.a.x, clearOf.a.y, clearOf.a.z, clearOf.b.x, clearOf.b.y, clearOf.b.z, clearOf.r);
    const ends: number[][] = [], learnt = (this.knack[phase] ??= []), known = hint ? [...learnt, hint] : learnt;
    for (let k = -known.length; k < 45 && ends.length < 6; k++) {
      const q = k < 0 ? known[known.length + k].slice() : k === 0 ? tr.last.slice() : k === 1 ? this.home.slice()
        : (k % 2 ? tr.last : [0, -0.4, 0, -1.8, 0, 1.9, 0]).map((x, j) => x + range(-1, 1) * (j % 2 ? 0.9 : 2.4));
      const off = this.kin.ik(q, pos, dir, 80, 0.2, undefined, axis);
      yield;
      if (off > 0.004) { why(phase + ' ik-off'); continue; }
      if (ends.some((e) => Math.max(...e.map((x, j) => Math.abs(x - q[j]))) < 0.25) || this.planner.hit(q, w)) continue;
      ends.push(q);
    }
    if (!ends.length) { why(phase + ' pose'); return null; }
    const far = (q: number[]) => Math.max(...q.map((x, j) => Math.abs(x - tr.last[j]) * (j === 6 ? 0.3 : 1)));
    ends.sort((a, b) => far(a) - far(b));
    let searches = 0;
    for (const end of ends) {
      // Try the work from there first: it's quick, and rules out most poses.
      const trial = new Track(t + 4, end);
      if (!(yield* then(trial))) continue;
      if (++searches > 3) break;
      const out = yield* this.long(tr, phase, end, w);
      if (out && (yield* then(out))) {
        if (!learnt.some((e) => Math.max(...e.map((x, j) => Math.abs(x - end[j]))) < 0.3)) { learnt.push(end); if (learnt.length > 8) learnt.shift(); }
        return out;
      }
    }
    why(phase + ' way');
    return null;
  }
  private *long(tr: Track, phase: string, end: number[], w: World): Plan<Track | null> {
    const path = yield* this.planner.path(tr.last, end, w);
    if (!path) return null;
    let d = 0;
    for (let j = 0; j < 7; j++) { let s = 0; for (let i = 1; i < path.length; i++) s += Math.abs(path[i][j] - path[i - 1][j]); d = Math.max(d, s); }
    const dur = Math.max(2, d / JOINT_SPEED);
    if (dur > 10) return null;
    const out = new Track(tr.t0, tr.q[0]);
    out.q = tr.q.slice(); out.marks = tr.marks.slice();
    out.mark(phase);
    out.ease(path, dur, smoother);
    return out;
  }
  private *goBack(tr: Track): Plan<Track | null> {
    const t = tr.t0 + tr.dur, out = yield* this.long(tr, 'return', this.home, this.world(t, t + 10));
    if (!out) { why('return way'); return null; }
    out.finish(this.kin);
    return out;
  }

  // Plan a job starting at t0: a gripper fetches a piece for the box, a tool works at a filled slot.
  *plan(t0: number): Plan<boolean> { return yield* (this.role === 'gripper' ? this.pick(t0) : this.startWork(t0)); }

  private *pick(t0: number): Plan<boolean> {
    if (box.done > 0) return false;
    const open = box.slots.filter((sl) => !sl.item && !sl.claimed);
    if (!open.length) return false;
    const reach = this.arm.reach * 0.95; // and nothing too big to swing round to the box
    const far = (it: Item) => it.obj.position.distanceTo(this.mount) * (it.soft ? 0.3 : 1); // the glove is the prize
    const near = items.filter((it) => it.state === 'drift' && it !== grab?.it && it.r < 0.25 && suits(it) && !claimed.has(it) && it.obj.position.distanceTo(this.mount) < reach && far(it) > (it.soft ? 0 : reach * 0.25))
      .filter((it) => boxClock > (refused.get(it) ?? 0))
      .sort((a, b) => far(a) - far(b));
    if (!near.length) return why('no piece in reach');
    let tried = 0;
    const passing = this.world(boxClock, t0 + 12).obstacles; // it stops being knocked aside once it's claimed
    for (const it of near) {
      if (it.shape && crossed(passing, it.obj.position, reachOf(it))) { why('piece in the way'); continue; }
      // Where in the box it would fit, and held how.
      const full = taken(ROOM, boxed()), fits: { grasp: Grasp; slot: Slot; at: THREE.Vector3 }[] = [];
      if (it.soft) for (const slot of open) fits.push({ grasp: SOFT, slot, at: slot.spot.clone() });
      else for (const grasp of it.shape!.grasps.slice(0, 4)) for (const slot of open) {
        const at = spot(it.shape!, grasp, ROOM, compartment(slot), full, slot.spot.x, slot.spot.y);
        if (at) fits.push({ grasp, slot, at: at.setZ(restsAt(it.shape!, ROOM)) });
        yield;
      }
      if (it.state !== 'drift' || claimed.has(it)) continue; // someone else has it by now
      if (!fits.length) { refused.set(it, boxClock + 40); why('fits nowhere'); continue; }
      if (++tried > 5) break;
      refused.set(it, boxClock + 12); // if it turns out there's no clear way to it, leave it a while
      claimed.add(it);
      takeItem(it);
      // It hangs nearly still while the hand comes for it.
      it.vel.multiplyScalar(0.1);
      it.spin.multiplyScalar(0.25);
      this.item = it;
      for (const grasp of [...new Set(fits.map((f) => f.grasp))].slice(0, 2)) {
        this.grasp = it.soft ? null : grasp;
        holdAt(this.kin, grasp);
        const now = boxClock, p0 = it.obj.position.clone(), aim = p0.clone().sub(this.mount).normalize().add(_v.set(range(-1, 1), range(-1, 1), range(-1, 1)).multiplyScalar(0.35)).normalize();
        // The hand waits clear of the piece, however it's turned, then comes straight in to its front.
        const piece = (back: number): Goal => (t, pos, dir) => { pos.copy(p0).addScaledVector(it.vel, t - now).addScaledVector(dir.copy(aim), -grasp.at.z - back); };
        const r = reachOf(it), round = r + Math.hypot(grasp.at.x, grasp.at.y), back = Math.max(0.15, round - grasp.at.z + 0.12);
        const tr = yield* this.go(new Track(t0, this.home.slice()), 'reach', piece(back), 0,
          (a) => this.follow(a, 'reach', piece(0), 0.2, this.world(a.t0 + a.dur, a.t0 + a.dur + 2), 0.9), undefined, { a: p0, b: p0.clone().addScaledVector(it.vel, t0 - now + 10), r: round });
        if (!tr) continue;
        // And nobody else comes by while it waits.
        const others = this.world(boxClock, tr.t0 + tr.dur).obstacles;
        if (crossed(others, it.obj.position, r)) { why('piece in the way'); break; }
        const heldFrom = tr.dur;
        tr.mark('grip'); tr.pause(1.2);
        // Whichever place it can get into, either way round.
        const places = fits.filter((f) => f.grasp === grasp).sort(() => rand() - 0.5);
        for (let k = 0; k < 4; k++) {
          const { slot, at: local } = places[k % places.length], ways = this.ways.filter((x) => box.slots[x.slot] === slot), self = this;
          this.grasp = it.soft ? null : k % 2 ? { ...grasp, angle: grasp.angle + Math.PI } : grasp;
          const g = this.grasp ?? grasp, hand = local.clone().add(_v.set(g.at.x, g.at.y, 0));
          holdAt(this.kin, g);
          const over = facing(boxGoal(hand, Math.max(BD / 2 + 0.35, BD / 2 + r + 0.05 + g.at.z), STRAIGHT, true), g), at = facing(boxGoal(hand, releaseAt(ROOM), STRAIGHT, true), g);
          let heldTo = 0;
          const carried = yield* this.go(tr, 'carry', over, r, function* (a) {
            const t = a.t0 + a.dur, w = self.world(t, t + 9, 0, 6);
            if (!(yield* self.follow(a, 'carry', over, 0.5, w, 0.9))) return false;
            if (!(yield* self.follow(a, 'insert', at, 0, w, 1.5))) return false;
            heldTo = a.dur;
            if (!(yield* self.follow(a, 'release', at, 0.2, w, 1))) return false;
            return yield* self.follow(a, 'retreat', over, 0.5, w, 1.5);
          }, ways.length ? pickOne(ways).q : undefined);
          const job = carried && (yield* this.goBack(carried));
          if (!job) continue;
          job.heldFrom = heldFrom; job.heldTo = heldTo; job.heldR = r;
          if (!it.soft) this.beckon(it, job);
          slot.claimed = it;
          slot.local.copy(local);
          this.slot = slot;
          this.track = job;
          this.arm.grip(1);
          return true;
        }
      }
      this.letGo();
    }
    return false;
  }

  // While the hand is on its way, the piece drifts round to meet it: facing it, and just where the
  // fingers will close. It's there before the hand comes straight in.
  private beckon(it: Item, job: Track) {
    const { kin } = this, at = new THREE.Vector3(), p1 = new THREE.Vector3(), q1 = new THREE.Quaternion(), m = new THREE.Matrix4();
    kin.fk(job.at(job.heldFrom));
    const M = kin.M[8], s = this.arm.scale;
    m.set(M[0] / s, M[1] / s, M[2] / s, 0, M[4] / s, M[5] / s, M[6] / s, 0, M[8] / s, M[9] / s, M[10] / s, 0, 0, 0, 0, 1);
    holdPose(this.grasp!, kin.tcp(at), _fq.setFromRotationMatrix(m), p1, q1);
    const straight = job.marks.filter((x) => x.phase === 'reach').pop()!.t;
    it.glide = { from: boxClock, to: job.t0 + straight, p0: it.obj.position.clone(), p1, q0: it.obj.quaternion.clone(), q1 };
  }

  private *startWork(t0: number): Plan<boolean> {
    if ((box.done > 0 && !ONE_BOX) || !box.slots.some((sl) => sl.item)) return false;
    const filled = box.slots.filter((x) => x.item?.shape && !settling.some((y) => y.it === x.item)), busy = range(2, 4), self = this;
    if (!filled.length) return false;
    const pieces = filled.map((x) => ({ shape: x.item!.shape!, at: x.local }));
    for (let k = 0; k < 6; k++) {
      // Touch the surface of a piece, somewhere there's a clear way in to (workAt stays in the box's frame, so it turns with the box).
      const filledWays = this.ways.filter((x) => filled.includes(box.slots[x.slot])), way = k < 4 && filledWays.length ? pickOne(filledWays) : null;
      const slot = way ? box.slots[way.slot] : pickOne(filled), tilt = way?.tilt ?? tilted(k % 2 ? 0.45 : 0), p = slot.item!.shape!.p;
      let found = false;
      for (let n = 0; n < 24 && !found; n++) {
        this.workAt.fromArray(p, 3 * Math.floor(rand() * (p.length / 3))).add(slot.local);
        found = reaches(this.role, this.workAt, tilt, ROOM, compartment(slot), pieces);
        if (n % 4 === 3) yield;
      }
      if (!found) { why('no way to a surface'); continue; }
      const touch = toolPast(this.role) + 0.003, out = Math.max(touch + 0.12, (BD / 2 + 0.06 - this.workAt.z) / -tilt.z);
      const over = alongGoal(this.workAt, out, tilt), at = alongGoal(this.workAt, touch, tilt);
      const tr = yield* this.go(new Track(t0, this.home.slice()), 'approach', over, 0, function* (a) {
        const t = a.t0 + a.dur, w = self.world(t, t + 10, 0, 6);
        return (yield* self.follow(a, 'approach', over, 0.5, w, 0.9)) && (yield* self.follow(a, 'press', at, 0, w, 1.5))
          && (yield* self.follow(a, 'work', at, busy, w, 0.1)) && (yield* self.follow(a, 'back', over, 0.5, w, 1.5));
      }, way?.q);
      const job = tr && (yield* this.goBack(tr));
      if (job) { this.track = job; return true; }
    }
    return false;
  }

  // A pad's poses as the box turns, from one to the next the way it really moves.
  *walk(q: number[]) {
    const pos = new THREE.Vector3(), dir = new THREE.Vector3(), at = q.slice();
    for (let t = boxClock; t < boxClock + 180; t += 0.2) {
      padGoal(this.side)(t, pos, dir);
      this.kin.ik(at, pos, dir, 8, 0.1, q);
      yield at;
    }
  }

  // A pose for a pad, flat on its side of the box and clear of its neighbours however the box turns.
  settlePad() {
    const pos = new THREE.Vector3(), dir = new THREE.Vector3(), out = new Obstacles();
    for (const o of workers) if (o !== this) {
      if (o.role !== 'pad') resting(this, o, out, false);
      else if (o.index < this.index) for (const c of o.arm.caps) out.add(c.a.x, c.a.y, c.a.z, c.b.x, c.b.y, c.b.z, c.r + 0.1);
    }
    const w: World = { obstacles: out, field: field(), box: null, boxHalf: BOX_HALF, held: 0, links: 0 };
    this.kin.homeClear = [];
    let best = Infinity;
    const found: { q: number[]; score: number }[] = [];
    // Look until a handful are clear all the way round, then take the best of those.
    for (let n = 0, clean = 0; n < 900 && clean < 6; n++) {
      const q = [0, -0.6, 0, -2.2, 0, 2, 0].map((x, j) => x + range(-1, 1) * (j % 2 ? 1 : 2.6));
      padGoal(this.side)(boxClock, pos, dir);
      if (this.kin.ik(q, pos, dir, 60) > 0.004) continue;
      let score = 0, front = 0;
      for (const yaw of [0, 0.18, 0.35, 0, -0.18, -0.35]) for (const pitch of [-0.12, 0.12]) {
        _bq.setFromEuler(_be.set(pitch, yaw, 0));
        dir.set(-this.side, 0, 0).applyQuaternion(_bq);
        pos.set(this.side * (BW / 2 + 0.005), 0, 0).applyQuaternion(_bq).add(BOX_AT);
        const t = q.slice();
        if (this.kin.ik(t, pos, dir, 40, 0.2, q) > 0.01 || this.planner.hit(t, w)) score++;
        if (score > best) break;
        const c = this.kin.capsules(t);
        for (let i = 2; i < c.length; i += 3) front = Math.max(front, c[i] - BOX_AT.z);
      }
      if (score === 0) { clean++; found.push({ q, score: Math.max(0, front) }); }
      score += Math.max(0, front) * 0.5; // best of those out of the way of the front
      if (score < best) { best = score; this.home = q; }
    }
    // Then walk the best of them through the box's whole turn, just as it will move.
    found.sort((a, b) => a.score - b.score);
    const good = found.find((f) => { for (const t of this.walk(f.q)) if (this.planner.hit(t, w)) return false; return true; });
    if (good) { this.home = good.q; best = good.score; } else best = Math.max(1, best);
    this.snug = best;
    this.arm.theta = this.home.slice();
    this.arm.hold();
    this.arm.update();
    this.track = null;
    this.ahead(boxClock, boxClock);
  }

  // Work out, once, how this arm can get into the box: for each slot, at what lean and in what pose.
  // Clear poses are rare (a few in a hundred for the middle ring), so jobs start from these.
  scout() {
    const t = boxClock, w = this.world(t, t + 1, 0, 6), pos = new THREE.Vector3(), dir = new THREE.Vector3();
    const per = box.slots.map(() => 0), stop = stats.checks + 14000;
    this.ways = [];
    for (let n = 0; stats.checks < stop && per.some((k) => k < 4); n++) {
      const slot = n % box.slots.length;
      if (per[slot] >= 4) continue;
      const tilt = tilted(n % 18 < 6 ? 0 : 0.45), q = [0, -0.4, 0, -1.8, 0, 1.9, 0].map((x, j) => x + range(-1, 1) * (j % 2 ? 0.9 : 2.6));
      if (this.role === 'gripper') boxGoal(box.slots[slot].spot, releaseAt(ROOM), STRAIGHT, true)(t, pos, dir); // the palm stays outside
      else boxGoal(box.slots[slot].spot, 0.092, tilt)(t, pos, dir);
      if (this.kin.ik(q, pos, dir, 80) > 0.004 || this.planner.hit(q, w)) continue;
      per[slot]++;
      this.ways.push({ slot, tilt, q });
    }
  }

  // Someone has taken the piece it was on its way to: slow down, turn round and go home along the
  // same path. (Should another arm now be in the way there, it carries on round its job without it.)
  turnBack() {
    const tr = this.track!, j = boxClock - tr.t0;
    this.letGo();
    if (j <= 0) { this.track = null; return; }
    const back = new Track(boxClock, tr.at(j)), brake = 1, far = Math.min(tr.dur, j + brake / 2), home = Math.max(2, far * 1.25);
    back.mark('return');
    back.begun = j;
    for (let t = DT; t <= brake + home; t += DT)
      back.q.push(tr.at(t < brake ? Math.min(far, j + t - (t * t) / (2 * brake)) : far * (1 - smoother((t - brake) / home))));
    back.q.push(tr.q[0]);
    const w = this.world(boxClock, tr.t0 + tr.dur + 1);
    for (let k = 0; k < back.q.length; k += 4) if (this.planner.hit(back.q[k], w)) return;
    back.finish(this.kin);
    this.track = back;
  }

  // Give up the piece and the slot it was for.
  letGo() {
    const it = this.item;
    if (it && it.state !== 'placed') {
      it.state = 'drift';
      freeItem(it);
      claimed.delete(it);
    }
    if (this.slot && !this.slot.item) { this.slot.claimed = null; this.slot.local.copy(this.slot.spot); }
    this.item = null;
    this.slot = null;
  }

  // Drop whatever it's doing (the panel switched the arms still).
  abort() {
    this.letGo();
    this.track = null;
    this.stalled = 0;
    this.arm.grip(1);
    this.phase = 'hold';
  }
}

// What the planner knows about the rest of the machine.
// While there are slots to fill, each gripper keeps a few suitable pieces within reach: when it's
// short, the nearest ones in the swarm drift over to its side of the box for a while.
const lured = new Map<Item, { to: THREE.Vector3; until: number; by: Worker }>();
let lureAt = 0;
function lure() {
  if (boxClock < lureAt) return;
  lureAt = boxClock + 1;
  for (const [it, l] of lured) if (it.state !== 'drift' || boxClock > l.until) lured.delete(it);
  if (box.slots.every((sl) => sl.item || sl.claimed)) { lured.clear(); return; }
  for (const w of workers) {
    if (w.role !== 'gripper' || !BOX_ARMS.has(w.index)) continue;
    const spot = LURE.clone().setX(LURE.x * Math.sign(w.mount.x)), away = (it: Item) => it.obj.position.distanceTo(spot);
    const fit = items.filter((it) => it.state === 'drift' && it !== grab?.it && !it.soft && it.r < 0.25 && suits(it) && boxClock > (refused.get(it) ?? 0));
    let have = fit.filter((it) => lured.get(it)?.by === w || (!lured.has(it) && away(it) < 0.7)).length;
    for (const it of fit.filter((it) => !lured.has(it) && away(it) >= 0.7).sort((a, b) => away(a) - away(b))) {
      if (have++ >= 3) break;
      lured.set(it, { by: w, until: boxClock + 45, to: spot.clone().add(_v.set(range(-0.4, 0.4), range(-0.4, 0.3), range(-0.2, 0.5))) });
    }
  }
}
const LURE = BOX_AT.clone().add(new THREE.Vector3(0.45, -0.1, 1.55)); // open air in front of the box, in easy reach
const refused = new Map<Item, number>(); // pieces no arm could get to, and when to try again
const stalls = { frames: 0 }; // ?debug: frames an arm has been held by the safety net
const why = (what: string) => { stats.why[what] = (stats.why[what] ?? 0) + 1; return false; };
const shapeOf = (kin: Kin, q: number[]) => {
  const c = kin.capsules(q), v = kin.held(new THREE.Vector3()), out = new Float64Array(c.length + 3);
  out.set(c); out.set([v.x, v.y, v.z], c.length);
  return out;
};
const _bp = new THREE.Vector3(), _bq = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1);
const BOX_HALF = new THREE.Vector3(BW / 2, BH / 2, BD / 2);
let _field: Field | null = null;
const field = () => (_field ??= new Field(thorax, THORAX, 1.8, 2.2, 2.4));
// A point in the box, out from its face by some distance (from the glass plane's origin if flat),
// with the tool facing in along tilt (in the box's frame).
const boxGoal = (local: THREE.Vector3, out: number, tilt: THREE.Vector3, flat = false): Goal => (t, pos, dir) => {
  boxPose(t, _bp, _bq);
  dir.copy(tilt).applyQuaternion(_bq);
  pos.copy(local).setZ(flat ? out : local.z + out).applyQuaternion(_bq).add(_bp);
};
// The same, out along the tool itself, so it goes in and out along its own length.
const alongGoal = (local: THREE.Vector3, out: number, tilt: THREE.Vector3): Goal => (t, pos, dir) => {
  boxPose(t, _bp, _bq);
  dir.copy(tilt).applyQuaternion(_bq);
  pos.copy(local).applyQuaternion(_bq).add(_bp).addScaledVector(dir, -out);
};
const STRAIGHT = new THREE.Vector3(0, 0, -1);
// And with the hand turned so that the piece it holds sits upright in the box.
const facing = (goal: Goal, g: Grasp): Goal => Object.assign(goal, { axis: (t: number, out: THREE.Vector3) => {
  boxPose(t, _bp, _bq);
  return out.set(Math.cos(g.angle), Math.sin(g.angle), 0).applyQuaternion(_bq);
} });
// The piece's pose in a hand holding it by a grasp: fixed, from the moment the fingers close until they open.
const SOFT: Grasp = { at: new THREE.Vector3(), angle: 0, width: 0 };
const _fq = new THREE.Quaternion(), _hq = new THREE.Quaternion(), EIGHTH = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 4);
function holdPose(g: Grasp, tcp: THREE.Vector3, flange: THREE.Quaternion, pos: THREE.Vector3, quat: THREE.Quaternion) {
  quat.copy(flange).multiply(EIGHTH).multiply(handTurn(g.angle, _hq).invert());
  pos.copy(g.at).applyQuaternion(quat).negate().add(tcp);
}
// And the middle of it as the planner sees it, in the flange's frame.
function holdAt(kin: Kin, g: Grasp) {
  kin.heldAt.copy(g.at).negate().applyQuaternion(handTurn(g.angle, _hq).invert()).applyQuaternion(EIGHTH).divideScalar(ARM_SCALE).add(kin.arm.tcpOffset);
}
// Is a ball here in the way of any of these?
function crossed({ data: d, n }: Obstacles, p: THREE.Vector3, r: number) {
  for (let i = 0; i < n; i++) {
    const o = i * OB, rr = d[o + 6] + r;
    if (segSeg2(p.x, p.y, p.z, p.x, p.y, p.z, d[o], d[o + 1], d[o + 2], d[o + 3], d[o + 4], d[o + 5]) < rr * rr) return true;
  }
  return false;
}
// How far a piece sticks out from its middle, at most.
const reachOf = (it: Item) => {
  if (!it.shape) return it.r;
  let r = 0;
  for (let i = 0, p = it.shape.p; i < p.length; i += 3) r = Math.max(r, p[i] ** 2 + p[i + 1] ** 2 + p[i + 2] ** 2);
  return Math.sqrt(r);
};
// Straight in, or leaning up to lean either way: the middle ring has to come in at an angle.
const tilted = (lean: number) => new THREE.Vector3(range(-lean, lean), range(-lean, lean), -1).normalize();
const padGoal = (side: number): Goal => (t, pos, dir) => {
  boxPose(t, _bp, _bq);
  dir.set(-side, 0, 0).applyQuaternion(_bq);
  pos.set(side * (BW / 2 + 0.005), 0, 0).applyQuaternion(_bq).add(_bp);
};
// A resting arm as an obstacle: its bloom pose, each part swollen by how far the sway carries it,
// but never so much that the arm planning couldn't leave its own place beside it.
const rests = new Map<Worker, { key: string; caps: Float64Array; sway: number[] }>();
function rest(o: Worker) {
  const key = still.sway + ':' + o.home.join();
  let r = rests.get(o);
  if (r?.key === key) return r;
  const caps = o.kin.capsules(o.home).slice(), sway = new Array(o.kin.nc).fill(0);
  for (let n = 0; n < 160; n++) {
    const c = o.kin.capsules(o.home.map((q, j) => q + swayOffset(o.index, j, n * 1.37)));
    for (let i = 0; i < o.kin.nc; i++) for (const e of [0, 3]) {
      const k = i * 6 + e;
      sway[i] = Math.max(sway[i], Math.hypot(c[k] - caps[k], c[k + 1] - caps[k + 1], c[k + 2] - caps[k + 2]));
    }
  }
  rests.set(o, (r = { key, caps, sway }));
  // And how near the thorax the arm sits at home, so the planner doesn't call that a collision.
  o.kin.homeClear = o.arm.caps.map((_, i) => {
    let d = Infinity;
    for (let u = 0; u <= 1.001; u += 0.1) d = Math.min(d, field().dist(...([0, 1, 2].map((k) => caps[i * 6 + k] + (caps[i * 6 + 3 + k] - caps[i * 6 + k]) * u) as [number, number, number])));
    return d;
  });
  return r;
}
// (leave: false takes the full margin regardless, for an arm that isn't settled yet.)
function resting(me: Worker, o: Worker, out: Obstacles, leave = true) {
  const a = leave ? rest(me) : null, b = rest(o);
  for (let j = 0; j < o.kin.nc; j++) {
    const k = j * 6, c = b.caps, r = o.arm.caps[j].r;
    let room = GAP + b.sway[j];
    if (a) for (let i = 1; i < me.kin.nc; i++) {
      const m = i * 6, d = a.caps;
      room = Math.min(room, Math.sqrt(segSeg2(c[k], c[k + 1], c[k + 2], c[k + 3], c[k + 4], c[k + 5], d[m], d[m + 1], d[m + 2], d[m + 3], d[m + 4], d[m + 5])) - r - me.arm.caps[i].r - 0.005);
    }
    out.add(c[k], c[k + 1], c[k + 2], c[k + 3], c[k + 4], c[k + 5], r + room);
  }
}

// Only the arms in front of the box with a clear line to it ever take a job. Measured from the
// mounts (?debug, access()): the upper ring sits 2.6 m up, out of reach and behind the thorax, and
// the back half would have to come round the box. That leaves the four front arms of the middle
// and lower rings, all within 1.5 m of the glass: 9 saw and 10 drill (middle ring, either side of
// the camera line), 17 and 18 grippers (lower ring). Everything else holds the bloom pose.
const BOX_ARMS = new Set([9, 10, 17, 18]);
const jobLog: { t: number; i: number; role: Role }[] = []; // every job started (?debug: jobs())

// Who works next: at most anim.maxActive at once, a pause between one starting and the next,
// grippers and tools taking turns, never the same arm twice running. The next arm's job is planned a
// little at a time while the pause runs down; if it can't find a clear way, the next in line tries.
let cooldown = 1.5, lastArm: Worker | null = null, nextKind: 'gripper' | 'tool' = 'gripper';
let planning: { w: Worker; t0: number; lead: number; run: Plan<boolean> } | null = null, queue: Worker[] = [];
const CHECKS = 110; // collision checks a frame while planning
const kind = (w: Worker) => (w.role === 'gripper' ? 'gripper' : 'tool');
function stopPlanning() { planning?.w.abort(); planning = null; queue = []; }
// The panel changed the bloom: once the arms at work are home, they all ease over to the new pose.
let rebloom: (() => void) | null = null;
function schedule(dt: number) {
  cooldown -= dt;
  const busy = workers.filter((w) => w.active).length;
  if (rebloom) {
    if (!busy) { rebloom(); rebloom = null; cooldown = Math.max(cooldown, 1); }
    return;
  }
  if (workers.some((w) => w.phase === 'return' && !w.track)) return;
  lure();
  if (!planning) {
    if (cooldown > 0.8 || busy >= anim.maxActive) { queue = []; return; }
    if (!queue.length) {
      // (The last arm may go again if the box is empty: only the gripper has anything to do.)
      const empty = !box.slots.some((sl) => sl.item);
      const free = workers.filter((w) => BOX_ARMS.has(w.index) && !w.active && (w !== lastArm || empty));
      for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [free[i], free[j]] = [free[j], free[i]]; }
      queue = free.sort((a, b) => +(kind(a) !== nextKind) - +(kind(b) !== nextKind));
      if (!queue.length) { cooldown = 1.3; return; }
    }
    think(queue.shift()!, 1.5);
  }
  const p = planning!, stop = stats.checks + CHECKS;
  for (let n = 0; n < CHECKS * 3 && stats.checks < stop; n++) {
    const r = p.run.next();
    if (!r.done) continue;
    planning = null;
    if (!r.value) {
      stats.failed++;
      if (!queue.length) cooldown = 1.3; // nobody has a clear way just now
    } else if (boxClock > p.t0 - 0.05 || busy >= anim.maxActive || cooldown > (p.t0 - boxClock) / anim.speed + 0.1) {
      // Its moment has passed, or another arm has just finished and the pause starts again.
      p.w.abort();
      if (boxClock > p.t0 - 0.05 && p.lead < 8) think(p.w, p.lead * 2);
    } else {
      stats.planned++;
      jobLog.push({ t: +clock.toFixed(1), i: p.w.index, role: p.w.role });
      lastArm = p.w;
      nextKind = kind(p.w) === 'gripper' ? 'tool' : 'gripper';
      cooldown = anim.pause + (p.t0 - boxClock) / anim.speed;
      queue = [];
    }
    return;
  }
}
function think(w: Worker, lead: number) {
  const t0 = boxClock + (Math.max(0, cooldown) + lead) * anim.speed;
  planning = { w, t0, lead, run: w.plan(t0) };
}

// Mount the arms around the thorax: two rings on its flanks and a cluster underneath.
const workers: Worker[] = [];
const mountRay = new THREE.Raycaster();
const PEDESTAL = 0.05, FOOT_R = 0.16; // the collar each arm's foot stands on
// The two grippers among the front arms go on the lower ring, where there's a clear way into the box:
// from the middle ring (9 and 10) the lower arms' shoulders are in front of every slot. Those two
// take the tools, which can lean in.
const SWAPPED: Record<number, Role> = { 9: 'saw', 10: 'drill', 17: 'gripper', 18: 'gripper' };
const tools: ToolKind[] = ['pliers', 'hexdriver', 'knife', 'saw', 'drill'];
{
  const add = (role: Role, local: THREE.Vector3, normal: THREE.Vector3) => {
    // Stand the arm's foot on the body: cast back along its mount direction to find the surface,
    // and set it on a short grey pedestal that runs into the body, so no foot floats.
    const n = normal.clone().normalize(), at = local.add(THORAX);
    thorax.updateMatrixWorld(true);
    mountRay.set(at.clone().addScaledVector(n, 0.8), n.clone().negate());
    const hit = mountRay.intersectObject(thorax, true)[0];
    if (hit) at.copy(hit.point).addScaledVector(n, PEDESTAL);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(FOOT_R, FOOT_R * 1.08, PEDESTAL + 0.2, 24), grime);
    ped.position.copy(at).addScaledVector(n, -(PEDESTAL + 0.2) / 2);
    ped.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    ped.castShadow = ped.receiveShadow = true;
    scene.add(ped);
    const w = new Worker(SWAPPED[workers.length] ?? role, at, normal);
    w.index = workers.length;
    workers.push(w);
    return w;
  };
  let k = 0;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    add(i % 2 === 0 ? 'gripper' : tools[k++ % tools.length],
      new THREE.Vector3(Math.cos(a) * 1.02, 0.35, Math.sin(a) * 1.02), new THREE.Vector3(Math.cos(a), -0.35, Math.sin(a)));
  }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    add(i % 2 === 1 ? 'gripper' : tools[k++ % tools.length],
      new THREE.Vector3(Math.cos(a) * 0.9, -0.85, Math.sin(a) * 0.9), new THREE.Vector3(Math.cos(a), -0.9, Math.sin(a)));
  }
  // Underneath, a ring of six: the two pads on either side of the box, tools between them.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const at = new THREE.Vector3(Math.cos(a) * 0.5, -1.25, Math.sin(a) * 0.5);
    const normal = new THREE.Vector3(Math.cos(a) * 0.6, -1, Math.sin(a) * 0.6);
    if (i % 3 === 0) add('pad', at, normal).side = i === 0 ? 1 : -1;
    else add(tools[k++ % tools.length], at, normal);
  }
}

// Every link capsule is a kinematic body in Jolt, so the arms bat the debris about.
const Y = new THREE.Vector3(0, 1, 0);
const armBodies = workers.flatMap((w) => [...w.arm.caps, ...w.arm.wide].map((cap) => {
  const at = new THREE.Vector3().addVectors(cap.a, cap.b).multiplyScalar(0.5);
  const rot = new THREE.Quaternion().setFromUnitVectors(Y, tmp0.subVectors(cap.b, cap.a).normalize());
  const body = P.addBody(P.capsule(cap.a.distanceTo(cap.b) / 2, cap.r), at, rot, 'kinematic');
  return { cap, body, at, rot };
}));

// Each arm keeps clear of every other arm's collision capsules.
for (const w of workers) w.arm.obstacles = workers.filter((o) => o !== w).flatMap((o) => o.arm.caps);

// ?debug exposes how close the arms come to each other: the share of moving capsules within the
// clearance of another arm's, and the smallest gap between surfaces (negative: overlapping).
if (params.has('debug')) (window as any).clearance = () => {
  let near = 0, total = 0, min = Infinity, worst = '';
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  const idx = (c: { joints: number; r: number }) => c.joints + (c.joints === 7 && c.r < 0.1 ? 't' : '');
  for (const w of workers) for (const c of w.arm.caps) {
    if (c.joints < 2) continue; // fixed by the mount
    total++;
    let m = Infinity;
    for (const o of w.arm.obstacles) {
      const g = closestOnSegments(c.a, c.b, o.a, o.b, p, q) - c.r - o.r;
      if (g < m) m = g;
      if (g < min) { min = g; worst = `${w.role}:${idx(c)} vs ${idx(o)}`; }
    }
    if (m < w.arm.clearance) near++;
  }
  return { near: near / total, min, pair: worst };
};
// ?debug: how deep (metres) anything in the box or in a hand is into something it shouldn't be: pieces
// into the box, and the hands into the pieces they hold and the ones already placed.
if (params.has('debug')) (window as any).touching = () => {
  const out: Record<string, number> = {}, v = new THREE.Vector3(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  const add = (k: string, d: number) => { if (d > 0) out[k] = Math.max(out[k] ?? 0, d); };
  const boards = box.group.children.flatMap((o) => {
    const g = (o as THREE.Mesh).geometry;
    return g instanceof THREE.BoxGeometry ? [{ at: o.position, h: new THREE.Vector3(g.parameters.width, g.parameters.height, g.parameters.depth).multiplyScalar(0.5) }] : [];
  });
  const within = (c: number[], h: number[]) => Math.min(h[0] - Math.abs(v.x - c[0]), h[1] - Math.abs(v.y - c[1]), h[2] - Math.abs(v.z - c[2]));
  const pieces = [...box.slots.map((sl) => sl.item), ...workers.map((w) => (w.item?.state === 'held' ? w.item : null))].filter((it): it is Item => !!it?.shape);
  scene.updateMatrixWorld();
  for (const it of new Set(pieces)) {
    const p = it.shape!.p, world = new THREE.Matrix4().compose(it.obj.getWorldPosition(new THREE.Vector3()), it.obj.getWorldQuaternion(new THREE.Quaternion()), one);
    m.copy(box.group.matrixWorld).invert().multiply(world);
    for (let i = 0; i < p.length; i += 3) {
      v.fromArray(p, i).applyMatrix4(m);
      for (const b of boards) add('piece in box', within(b.at.toArray(), b.h.toArray()));
    }
    for (const w of workers) {
      const { left, right } = w.arm;
      if (w.role !== 'gripper' || !left || !right) continue;
      // The hand in its own frame: the palm, and the two fingers (measured from hand.glb).
      const tip = left.parent!, k = v.setFromMatrixColumn(tip.matrixWorld, 0).length();
      m.copy(tip.matrixWorld).invert().multiply(world);
      for (let i = 0; i < p.length; i += 3) {
        v.fromArray(p, i).applyMatrix4(m);
        const what = w.item === it ? 'hand in its piece' : 'hand in a placed piece';
        add(what, k * within([0, 0, 0.033], [0.03, 0.1, 0.033]));
        for (const f of [left, right]) add(what, k * within([0, f.position.y + Math.sign(f.position.y) * 0.0132, 0.089], [0.0105, 0.0132, 0.0233]));
      }
    }
  }
  return out;
};
// ?debug: average joint jerk per arm per frame since the last call (radians), and the worst arm.
if (params.has('debug')) (window as any).jitter = () => {
  const per = workers.map((w) => w.arm.frames ? w.arm.jerk / w.arm.frames : 0);
  for (const w of workers) { w.arm.jerk = 0; w.arm.frames = 0; }
  return { mean: per.reduce((a, b) => a + b, 0) / per.length, worst: Math.max(...per) };
};

// ?debug: each arm's mount relative to the box, its azimuth (90° is straight at the camera), how
// far it is from the point in front of the glass where pieces go in, and whether the straight line
// there runs through the thorax or the box.
if (params.has('debug')) (window as any).access = () => {
  const ray = new THREE.Raycaster();
  return workers.map((w, i) => {
    const front = box.group.localToWorld(new THREE.Vector3(0, 0, BD / 2 + 0.35));
    const d = front.clone().sub(w.mount), len = d.length();
    ray.set(w.mount, d.normalize()); ray.far = len;
    const hit = ray.intersectObjects([thorax, box.group], true)[0];
    const rel = w.mount.clone().sub(BOX_AT);
    return { i, role: w.role, mount: rel.toArray().map((x) => +x.toFixed(2)), az: Math.round(THREE.MathUtils.radToDeg(Math.atan2(rel.z, rel.x))),
      dist: +len.toFixed(2), reach: +w.arm.reach.toFixed(2), blocked: hit ? +hit.distance.toFixed(2) : null };
  });
};
if (params.has('debug')) {
  (window as any).jobs = () => jobLog;
  console.info('Box arms', [...BOX_ARMS].map((i) => ({ i, role: workers[i].role, mount: workers[i].mount.clone().sub(BOX_AT).toArray().map((x) => +x.toFixed(2)) })));
}
// ?debug: which arms are mid-job, and what each is doing.
if (params.has('debug')) (window as any).W = workers;
// ?debug&freeze: step the simulation by hand, faster than real time.
if (params.has('debug')) Object.assign(window, { hits, items, armBodies, theClock: () => boxClock, back, backing, paperFor, camera, view, held: () => grab?.it ?? null, pieceAt, fieldAt: (x: number, y: number, z: number) => field().dist(x, y, z), planStats: () => ({ ...stats, held: stalls.frames }), sim: (dt: number) => step(dt), thorax, theBox: () => box, anim, still, closestOnSegments, THREE });
if (params.has('debug')) (window as any).arms = () => workers.filter((w) => w.active).map((w) => `${w.role}:${w.phase}`);

// ── Finishing a box ────────────────────────────────────────────────────────

// Where the cradled box is at any moment, past or to come: the arms plan by it.
const _be = new THREE.Euler();
function boxPose(t: number, pos: THREE.Vector3, quat: THREE.Quaternion) {
  pos.copy(BOX_AT); pos.y += 0.04 * Math.sin(t * 0.21);
  quat.setFromEuler(_be.set(0.12 * Math.sin(t * 0.13), 0.35 * Math.sin(t * 0.09), 0.05 * Math.sin(t * 0.17)));
}
function updateBox(dt: number, t: number) {
  // The cradled box turns a little as it's worked on.
  if (!box.done || ONE_BOX) boxPose(t, box.group.position, box.group.quaternion);
  for (const sl of box.slots) if (sl.item && !sl.item.soft) sl.item.obj.position.lerp(sl.local, dt * 4);
  if (!box.done && box.slots.every((sl) => sl.item)) box.done = 0.001;
  if (box.done) {
    box.done += dt;
    const mat = box.glass.material as THREE.MeshStandardNodeMaterial;
    mat.opacity = Math.min(0.18, box.done * 0.1);
    if (box.done > 5 && !ONE_BOX) {
      // Let it go into the swarm and start another.
      box.vel.set(range(-0.1, 0.1), range(-0.12, -0.05), range(0.05, 0.12));
      box.spin.set(range(-0.1, 0.1), range(-0.1, 0.1), range(-0.1, 0.1));
      oldBoxes.push(box);
      if (oldBoxes.length > 3) {
        const gone = oldBoxes.shift()!;
        scene.remove(gone.group);
        P.bodies.RemoveBody(gone.body.GetID());
        P.bodies.DestroyBody(gone.body.GetID());
      }
      box = makeBox();
      box.group.scale.setScalar(0.01);
    }
  }
  box.group.scale.lerp(_v.setScalar(1), dt * 1.5);
  for (const b of oldBoxes) {
    b.group.position.addScaledVector(b.vel, dt);
    b.group.rotation.x += b.spin.x * dt;
    b.group.rotation.y += b.spin.y * dt;
    b.group.rotation.z += b.spin.z * dt;
  }
}

// ── Loop ───────────────────────────────────────────────────────────────────

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
// ── Taking hold of the pieces ──────────────────────────────────────────────
// Click (or touch) and drag a drifting piece. It stays a physical body, drawn after the pointer at
// the depth it was picked up, so it shoves the others about and the arms and the box stop it. Let
// go and it glides off. Pieces in an arm's hand or in the box stay where they are.
let grab: { it: Item; pointer: number; depth: number; offset: THREE.Vector3 } | null = null;
const thrown = new Map<Item, number>(); // let go by hand: gliding until this moment
const pointer = new THREE.Vector2(9, 9); // in the view, -1 to 1
let pointing = false; // a mouse is over the scene
const caster = new THREE.Raycaster();
const canvas = renderer.domElement;

const aimAt = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
};
const loose = (it: Item) => it.state === 'drift' && (it.dynamic || claimed.has(it));

// The piece under the pointer, if nothing solid is in front of it; near misses count, since some
// pieces are tiny on screen.
function pieceAt(slack: number) {
  caster.setFromCamera(pointer, camera);
  const { origin, direction } = caster.ray, c = new THREE.Vector3();
  let best: { it: Item; point: THREE.Vector3 } | null = null, near = Infinity;
  const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / canvas.clientHeight; // at 1 m
  for (const exact of [true, false]) {
    for (const it of items) {
      if (!loose(it)) continue;
      c.copy(it.obj.position);
      const along = c.clone().sub(origin).dot(direction);
      const off = caster.ray.distanceToPoint(c);
      if (along < camera.near || off > it.r * 1.8 + 0.05 + along * pixel * slack) continue;
      if (!exact) {
        if (off < it.r * 0.5 + along * pixel * slack && along < near) { near = along; best = { it, point: caster.ray.at(along, new THREE.Vector3()) }; }
        continue;
      }
      if (it.soft) it.soft.mesh.geometry.computeBoundingSphere();
      const hit = caster.intersectObject(it.soft ? it.soft.mesh : it.obj, true)[0];
      if (hit && hit.distance < near) { near = hit.distance; best = { it, point: hit.point.clone() }; }
    }
    if (best) break;
  }
  if (!best) return null;
  const p = best.point;
  for (const w of workers) for (const k of w.arm.caps)
    if (segSeg2(origin.x, origin.y, origin.z, p.x, p.y, p.z, k.a.x, k.a.y, k.a.z, k.b.x, k.b.y, k.b.z) < (k.r * 0.8) ** 2) return null;
  const wall = caster.intersectObject(box.group, true).find((h) => h.object !== box.glass && !items.some((it) => it.state === 'placed' && it.obj === h.object));
  return wall && wall.distance < near ? null : best;
}

canvas.addEventListener('pointerdown', (e) => {
  if (grab || !e.isPrimary || e.button !== 0) return;
  aimAt(e);
  const found = pieceAt(e.pointerType === 'touch' ? 22 : 8);
  if (!found) return;
  const { it, point } = found;
  if (claimed.has(it)) {
    // An arm was coming for it.
    if (planning?.w.item === it) stopPlanning();
    else { stopPlanning(); workers.find((w) => w.item === it)?.turnBack(); }
  }
  lured.delete(it);
  const fwd = camera.getWorldDirection(new THREE.Vector3());
  grab = { it, pointer: e.pointerId, depth: point.clone().sub(camera.position).dot(fwd), offset: it.obj.position.clone().sub(point) };
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = 'grabbing';
});
const letGo = (e: PointerEvent) => {
  if (grab?.pointer !== e.pointerId) return;
  thrown.set(grab.it, clock + 4);
  refused.set(grab.it, boxClock + 5); // the grippers give it a moment to settle
  grab = null;
  canvas.style.cursor = '';
};
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(type, letGo);
canvas.addEventListener('pointermove', (e) => { if (!grab || grab.pointer === e.pointerId) aimAt(e); pointing = e.pointerType !== 'touch'; });
canvas.addEventListener('pointerleave', () => { pointing = false; });
// The camera leans with a mouse anywhere in the window; a finger only drags.
addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'touch') mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2).clampScalar(-1, 1);
});
document.documentElement.addEventListener('mouseleave', () => mouse.set(0, 0));
addEventListener('blur', () => mouse.set(0, 0));

// The open hand over anything that can be picked up.
let looks = 0;
function hover() {
  if (grab || looks++ % 5) return;
  canvas.style.cursor = pointing && pieceAt(8) ? 'grab' : '';
}

// Draw the held piece after the pointer.
const _pull = new THREE.Vector3(), _fw = new THREE.Vector3();
function pull(it: Item, dt: number) {
  caster.setFromCamera(pointer, camera);
  const d = caster.ray.direction;
  _pull.copy(camera.position).addScaledVector(d, grab!.depth / d.dot(camera.getWorldDirection(_fw))).add(grab!.offset);
  _pull.clampLength(0, R - 0.8).setY(Math.max(_pull.y, it.r + 0.05)); // inside the dome, off the floor
  _pull.sub(it.obj.position).multiplyScalar(Math.min(9, 0.5 / Math.max(dt, 1e-3))).clampLength(0, 4);
  if (it.soft) it.soft.nudge(_pull.sub(it.soft.velocity(it.vel)));
  else { it.vel.copy(_pull); P.bodies.SetLinearVelocity(it.body.GetID(), P.vec(it.vel)); }
}

// Set spinning by a knock, a piece soon slows to a lazy turn.
const _w = new THREE.Vector3(), _turn = new THREE.Quaternion();
function calmSpin(it: Item, dt: number) {
  const id = it.body.GetID(), w = P.bodies.GetAngularVelocity(id);
  const sp = _w.set(w.GetX(), w.GetY(), w.GetZ()).length(), lazy = 0.6;
  if (sp > lazy) P.bodies.SetAngularVelocity(id, P.vec(_w.setLength(lazy + (sp - lazy) * Math.exp(-dt * 3))));
}

let clock = 0, boxClock = 0; // the arms' clock: runs only while they work, at the panel's Speed, and the box turns by it
function step(dt: number) {
  clock += dt;
  // Where the hands and tools at work are: the swarm makes way for them, gently.
  const working = workers.filter((w) => w.role !== 'pad' && w.track && boxClock > w.track.t0).map((w) => w.arm.tcp());
  for (const it of items) {
    if (it.state !== 'drift') continue;
    if (grab?.it === it) { pull(it, dt); if (!it.soft) calmSpin(it, dt); continue; }
    if (it.soft && params.has('nosteer')) continue;
    if (it.soft) {
      const anchor = (it as Item & { anchor?: THREE.Object3D }).anchor;
      if (!it.dynamic && anchor) { if (!still.on) anchor.position.addScaledVector(it.vel, dt * anim.speed); continue; }
      // Steer it like the rest, by nudging every vertex.
      it.soft.velocity(it.vel);
      const before = tmp2.copy(it.vel);
      const p = it.obj.position;
      const toS = tmp.copy(SWARM_AT).sub(p);
      if (toS.length() > spread.r) it.vel.addScaledVector(toS.normalize(), dt * 0.04);
      if (p.distanceTo(THORAX) < 1.5) it.vel.addScaledVector(tmp.copy(p).sub(THORAX).normalize(), dt * 0.3);
      if (p.length() > R - 0.6) it.vel.addScaledVector(p, -dt * 0.02);
      if (p.y < 0.5) it.vel.y += dt * 0.2;
      const sp = it.vel.length();
      if (sp > 0.15) it.vel.multiplyScalar(1 - Math.min(0.5, dt * (sp - 0.15) * 6));
      it.soft.nudge(before.subVectors(it.vel, before));
      continue;
    }
    if (!it.dynamic) {
      // Claimed: drifts on as it was until the hand closes on it, coming round to meet it.
      if (it.glide) {
        const { from, to, p0, p1, q0, q1 } = it.glide, e = smoother((boxClock + dt * anim.speed - from) / (to - from));
        it.obj.position.copy(p0).addScaledVector(it.vel, boxClock - from).lerp(p1, e);
        it.obj.quaternion.slerpQuaternions(q0, q1, e);
        continue;
      }
      it.obj.position.addScaledVector(it.vel, dt * anim.speed); // on the arms' clock, as planned
      it.obj.rotation.x += it.spin.x * dt;
      it.obj.rotation.y += it.spin.y * dt;
      it.obj.rotation.z += it.spin.z * dt;
      continue;
    }
    // Keep the swarm loosely around the work, clear of the thorax and the box, inside the dome.
    const id = it.body.GetID();
    const v = P.bodies.GetLinearVelocity(id);
    it.vel.set(v.GetX(), v.GetY(), v.GetZ());
    const p = it.obj.position;
    const toS = tmp.copy(SWARM_AT).sub(p);
    if (toS.length() > spread.r) it.vel.addScaledVector(toS.normalize(), dt * 0.04);
    if (p.distanceTo(THORAX) < 1.5) it.vel.addScaledVector(tmp.copy(p).sub(THORAX).normalize(), dt * 0.3);
    if (p.distanceTo(box.group.position) < 0.8) it.vel.addScaledVector(tmp.copy(p).sub(box.group.position).normalize(), dt * 0.3);
    for (const at of working) {
      const d = p.distanceTo(at), near = Math.min(it.r, 0.3) + 0.35;
      if (d < near) it.vel.addScaledVector(tmp.copy(p).sub(at).normalize(), dt * 0.8 * (1 - d / near));
    }
    if (p.length() > R - 0.6) it.vel.addScaledVector(p, -dt * 0.02);
    if (p.y < 0.5) it.vel.y += dt * 0.2;
    const l = lured.get(it);
    if (l && boxClock < l.until && p.distanceTo(l.to) > 0.2) it.vel.lerp(tmp.copy(l.to).sub(p).setLength(0.13), Math.min(1, dt * 0.4));
    // Knocked hard by an arm, it slows back down to a drift.
    const sp = it.vel.length();
    // (Let go of by hand, it glides on a while first.)
    if (sp > 0.15) it.vel.multiplyScalar(1 - Math.min(0.5, dt * (clock < (thrown.get(it) ?? 0) ? 0.7 : (sp - 0.15) * 6)));
    // And it never quite stops: damping would bring the whole swarm to rest within a minute.
    else if (sp < 0.03 && sp > 1e-6) it.vel.multiplyScalar(1 + dt * 0.5);
    P.bodies.SetLinearVelocity(id, P.vec(it.vel));
    calmSpin(it, dt);
  }
  // Items in a released box drift back out into the swarm once it's well away.
  for (const b of oldBoxes) {
    if (b.group.position.distanceTo(BOX_AT) < 2.5) continue;
    for (const sl of b.slots) {
      const it = sl.item;
      if (!it) continue;
      if (!it.soft) scene.attach(it.obj);
      it.state = 'drift';
      it.vel.set(range(-1, 1), range(-1, 1), range(-1, 1)).multiplyScalar(0.06);
      freeItem(it);
      claimed.delete(it);
      sl.item = null;
    }
  }
  if (!still.on) {
    boxClock += dt * anim.speed;
    updateBox(dt, boxClock);
    learnShapes();
    settleIn(dt * anim.speed);
    schedule(dt);
    for (const w of workers) w.update(dt, clock, boxClock);
  } else for (const w of workers) if (w.role !== 'pad') w.hold(clock);
  // Hand the animated poses to Jolt, step it, and read back what it moved.
  if (dt > 0) {
    for (const k of armBodies) {
      k.at.addVectors(k.cap.a, k.cap.b).multiplyScalar(0.5);
      k.rot.setFromUnitVectors(Y, tmp.subVectors(k.cap.b, k.cap.a).normalize());
      P.moveTo(k.body, k.at, k.rot, dt);
    }
    for (const b of [box, ...oldBoxes]) {
      b.group.updateMatrixWorld();
      P.moveTo(b.body, b.group.position, b.group.quaternion, dt);
    }
    for (const it of items) {
      if (it.soft) { if (it.frame) it.soft.follow(it.frame(), dt); continue; }
      if (it.dynamic || it.state === 'placed') continue;
      it.obj.updateMatrixWorld();
      P.moveTo(it.body, it.obj.position, it.obj.quaternion, dt);
    }
    P.step(dt);
    for (const it of items) {
      if (it.soft) it.soft.read();
      else if (it.dynamic) {
        _turn.copy(it.obj.quaternion);
        P.readPose(it.body, it.obj);
        // Freeing a piece wedged against an arm, Jolt can twist it far in one step: turn it there slowly.
        const a = _turn.angleTo(it.obj.quaternion), most = (it.body.GetAngularVelocity().Length() + 0.6) * dt;
        if (a > most) {
          it.obj.quaternion.copy(_turn.slerp(it.obj.quaternion, most / a));
          P.bodies.SetRotation(it.body.GetID(), P.quat(it.obj.quaternion), P.Jolt.EActivation_Activate);
        }
      }
    }
  }
}

if (thumbnail) for (let i = 0; i < 30 * 50; i++) step(1 / 30);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

let frames = 0, last = performance.now();
// ?caps draws the collision capsules over the arms.
const capViews: { m: THREE.Mesh; c: (typeof workers)[number]['arm']['caps'][number] }[] = [];
if (params.has('caps')) {
  const mat = new THREE.MeshBasicNodeMaterial({ color: '#ff3366', wireframe: true });
  for (const w of workers) for (const c of w.arm.caps) {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(c.r, 1, 4, 12), mat);
    scene.add(m); capViews.push({ m, c });
  }
}
const _up = new THREE.Vector3(0, 1, 0), _ab = new THREE.Vector3();
function drawCaps() {
  for (const { m, c } of capViews) {
    m.position.addVectors(c.a, c.b).multiplyScalar(0.5);
    _ab.subVectors(c.b, c.a);
    const l = _ab.length();
    m.quaternion.setFromUnitVectors(_up, _ab.normalize());
    // Stretch only the straight part: rebuild when the length changes enough.
    if (Math.abs((m.userData.l ?? -1) - l) > 1e-3) { m.geometry.dispose(); m.geometry = new THREE.CapsuleGeometry(c.r, l, 4, 12); m.userData.l = l; }
  }
}

const softs = items.flatMap((it) => (it.soft ? [it.soft] : []));

// ── Post: ambient occlusion and depth of field ───────────────────────────────
// One scene pass writes colour, depth and view normals; GTAO darkens creases and contact points,
// then depth of field keeps the box (or a set distance) sharp and softens the rest.
const post = {
  ao: uniform(1), // 0..1, how much of the occlusion is applied
  focus: uniform(4), // metres along the view; follows the box while autoFocus is on
  range: uniform(6), // how far from the focus plane things stay fairly sharp
  bokeh: uniform(2), // size of the out-of-focus blur
  autoFocus: true,
};
const scenePass = pass(scene, camera);
scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView) }));
const passColor = scenePass.getTextureNode('output');
const passNormal = scenePass.getTextureNode('normal');
const passDepth = scenePass.getTextureNode('depth');
const occlusion = ao(passDepth, sample((uv) => unpackRGBToNormal(passNormal.sample(uv))), camera);
occlusion.resolutionScale = 0.5;
occlusion.radius.value = 0.5;
occlusion.scale.value = 1;
const occluded = vec4(passColor.rgb.mul(mix(float(1), occlusion.r, post.ao)), passColor.a);
const pipeline = new THREE.RenderPipeline(renderer, dof(occluded, scenePass.getViewZNode(), post.focus, post.range, post.bokeh));
const _fwd = new THREE.Vector3();
function updateFocus() {
  if (!post.autoFocus) return;
  camera.getWorldDirection(_fwd);
  post.focus.value = Math.max(0.3, _v.copy(BOX_AT).sub(camera.position).dot(_fwd));
}

// The panel: the light, the swarm, the arms, occlusion and focus.
{
// Still: no arm animation. The box sits where it is, the two pads cradle it, and every other arm
// holds its bloom pose, breathing with the sway. The debris keeps drifting. The bloom pose is
// also where the working arms rest between jobs. ?still starts held; the panel toggles it.
// apply: pose the arms there at once (setting up, or held still). Otherwise only the homes
// change, and the resting arms ease over to theirs.
let padsFor = 1; // the bloom the pads were last placed for
function poseStill(apply = true, again = 8) {
  if (apply) updateBox(0, boxClock);
  // The free arms straighten first, so the pads settle around where they'll actually be.
  // A drooping bloom, after a hanging chrysanthemum: the upper ring rises and arches over with
  // its tips hanging outside, the middle ring arches out and down, and the free arms underneath
  // hang down round the box. Each arm's elbow (link 4) and tip are given targets on that shape,
  // and a grid over joints 1, 2, 4 and 6 picks the pose that meets them best. still.bloom blends
  // from straight (0) to the full bloom (1).
  const upY = new THREE.Vector3(0, 1, 0), elbow = new THREE.Vector3(), tip = new THREE.Vector3();
  let pads: World | null = null;
  if (!apply) {
    const out = new Obstacles();
    for (const o of workers) if (o.role === 'pad') {
      let n = 0;
      for (const q of o.walk(o.track?.last ?? o.home)) if (n++ % 25 === 0) {
        const c = o.kin.capsules(q);
        for (let i = 0; i < o.kin.nc; i++) out.add(c[i * 6], c[i * 6 + 1], c[i * 6 + 2], c[i * 6 + 3], c[i * 6 + 4], c[i * 6 + 5], o.arm.caps[i].r + 0.09);
      }
    }
    pads = { obstacles: out, field: field(), box: null, boxHalf: BOX_HALF, held: 0, links: 0 };
  }
  workers.forEach((w, wi) => {
    if (w.role === 'pad') return;
    // Each arm's own small departures from the shape, kept, so a bloom always comes back the same.
    const roll = () => [range(-0.12, 0.12), range(-0.15, 0.15), range(-0.15, 0.15), range(-0.2, 0.2)];
    if (!w.quirk.length || (apply && again < 8)) w.quirk = roll();
    const shape = (k: number[]) => {
    let pose = [0, 0, 0, 0, 0, 0, 0];
    if (still.bloom > 0) {
      const u = new THREE.Vector3(w.mount.x, 0, w.mount.z).normalize();
      const ring = wi < 8 ? 0 : wi < 16 ? 1 : 2;
      const [eo, eu, to, tu] = [[0.8, 1.1, 2.0, -0.3], [1.0, 0.35, 1.7, -1.2], [0.55, -0.6, 0.6, -1.9]][ring];
      const E = w.mount.clone().addScaledVector(u, eo + k[0]).addScaledVector(upY, eu + k[1]);
      const T = w.mount.clone().addScaledVector(u, to + k[2]).addScaledVector(upY, tu + k[3]);
      const score = (q: number[]) => {
        w.arm.update(q);
        return w.arm.links[4].getWorldPosition(elbow).distanceToSquared(E) + w.arm.tcp(tip).distanceToSquared(T);
      };
      // A coarse grid, then a few rounds of refining one joint at a time.
      let best = Infinity;
      for (let i = 0; i < 12; i++) for (const q2 of [-1.2, -0.4, 0.4, 1.2]) for (const q4 of [-2.4, -1.6, -0.8, 0])
        for (const q6 of [-1.2, 0, 1.2, 2.4]) {
          const q = [(i / 12) * Math.PI * 2, q2, 0, q4, 0, q6, 0];
          const sc = score(q);
          if (sc < best) { best = sc; pose = q; }
        }
      for (let step = 0.25; step > 0.02; step /= 2) for (let round = 0; round < 2; round++) for (const j of [0, 1, 3, 5])
        for (const d of [-step, step]) {
          const q = pose.slice();
          q[j] += d;
          const sc = score(q);
          if (sc < best) { best = sc; pose = q; }
        }
      pose = pose.map((q) => q * still.bloom);
      // The same pose, without winding the base round the long way.
      pose[0] = THREE.MathUtils.euclideanModulo(pose[0] + Math.PI, Math.PI * 2) - Math.PI;
      // Easing over from where it is now: whichever way round is nearer.
      if (!apply) pose[0] += Math.PI * 2 * Math.round((w.arm.theta[0] - pose[0]) / (Math.PI * 2));
    }
    return pose;
    };
    let pose = shape(w.quirk);
    // The pads stay as they are, so a new bloom has to keep out of their way.
    // (At the bloom the pads were placed for, its own pose is already known to be clear.)
    if (pads && still.bloom !== padsFor && w.planner.hit(pose, pads, false)) for (let n = 0; n < 12; n++) {
      const other = shape(roll());
      if (!w.planner.hit(other, pads, false)) { pose = other; break; }
    }
    w.home = pose;
    if (apply) {
      w.arm.theta = pose.slice();
      w.arm.hold();
    } else if (w.phase === 'hold') w.goHome();
    w.arm.update();
  });
  if (apply) {
    padsFor = still.bloom;
    for (const w of workers) if (w.role === 'pad') w.settlePad();
    // Each bloom is a little different. Should one leave a pad no clear place, try another.
    if (again > 0 && workers.some((w) => w.role === 'pad' && w.snug >= 1)) poseStill(true, again - 1);
  }
}
if (params.has('debug')) (window as any).pads = () => workers.filter((w) => w.role === 'pad')
  .map((w) => { padGoal(w.side)(boxClock, w.goal, w.aim); return { side: w.side, miss: +w.arm.tcp().distanceTo(w.goal).toFixed(3), facing: +w.arm.approach().dot(w.aim).toFixed(2) }; });
status('Posing the arms', 0.82); await nextPaint(); poseStill();
for (const w of workers) { w.adopt(); if (BOX_ARMS.has(w.index)) { w.scout(); await nextPaint(); } }
if (!thumbnail) settle();

// Before the first frame: put the arms' collision shapes where the arms now are (they were built in
// another pose, and moving there in one step would bat the swarm about), then ease apart whatever
// starts out overlapping, without letting it pick up any speed.
function settle() {
  for (const w of workers) if (w.role !== 'pad') w.hold(clock); // swayed, as they'll be on the first frame
  for (const k of armBodies) {
    k.at.addVectors(k.cap.a, k.cap.b).multiplyScalar(0.5);
    k.rot.setFromUnitVectors(Y, tmp.subVectors(k.cap.b, k.cap.a).normalize());
    P.bodies.SetPositionAndRotation(k.body.GetID(), P.rvec(k.at), P.quat(k.rot), P.Jolt.EActivation_Activate);
  }
  const free = items.filter((it) => it.dynamic && !it.soft), zero = new THREE.Vector3(), was = new THREE.Vector3(), turned = new THREE.Quaternion();
  const stop = () => {
    for (const it of free) {
      P.bodies.SetLinearVelocity(it.body.GetID(), P.vec(zero));
      P.bodies.SetAngularVelocity(it.body.GetID(), P.vec(zero));
    }
    for (const it of items) it.soft?.nudge(it.soft.velocity(was).negate());
  };
  // A piece that starts wedged in among the arms would never come free: those go somewhere open.
  const line = new THREE.Line3();
  const room = (it: Item) => Math.min(...armBodies.map((k) => line.set(k.cap.a, k.cap.b).closestPointToPoint(it.obj.position, true, was).distanceTo(it.obj.position) - k.cap.r));
  const unwedge = () => {
    let n = 0;
    for (const it of free) {
      if (room(it) > it.r * 0.35) continue;
      for (let i = 0; i < 60; i++) { spawnPosition(it.obj.position); if (room(it) > it.r) break; }
      P.bodies.SetPositionAndRotation(it.body.GetID(), P.rvec(it.obj.position), P.quat(it.obj.quaternion), P.Jolt.EActivation_Activate);
      n++;
    }
    return n;
  };
  unwedge();
  for (let i = 0, calm = 0; i < 300; i++) {
    if (calm >= 5) { if (!unwedge()) break; calm = 0; }
    stop();
    P.step(1 / 60);
    let most = 0;
    for (const it of free) {
      was.copy(it.obj.position); turned.copy(it.obj.quaternion);
      P.readPose(it.body, it.obj);
      most = Math.max(most, was.distanceTo(it.obj.position), it.r * turned.angleTo(it.obj.quaternion));
    }
    calm = most < 2e-4 ? calm + 1 : 0;
  }
  stop();
  for (const it of free) {
    P.bodies.SetLinearVelocity(it.body.GetID(), P.vec(it.vel));
    P.bodies.SetAngularVelocity(it.body.GetID(), P.vec(it.spin));
  }
  for (const it of items) it.soft?.read();
}

  const gui = new GUI({ title: 'Boxmaker' });
  // Out of the way until H is pressed, or with ?gui in the address (H not while typing in one of its fields, say a hex colour).
  if (!params.has('gui')) gui.hide();
  addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'h' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement && ['text', 'number'].includes(e.target.type)) return;
    gui.show(gui._hidden);
  });
  const lf = gui.addFolder('Spotlight');
  const lc = { color: '#' + sun.color.getHexString() };
  lf.addColor(lc, 'color').name('Colour').onChange((v: string) => sun.color.set(v));
  lf.add(sun, 'intensity', 0, 2000, 1).name('Intensity (cd)');
  lf.add(sun, 'distance', 0, 50, 0.1).name('Distance (0 = no limit)').onChange(() => {
    sun.shadow.camera.far = sun.distance || R + 1; sun.shadow.camera.updateProjectionMatrix();
  });
  lf.add(sun, 'angle', 0, 1.55, 0.01).name('Angle (rad)');
  lf.add(sun, 'penumbra', 0, 1, 0.01).name('Penumbra');
  lf.add(sun, 'decay', 0, 3, 0.01).name('Decay');
  lf.add(sun.position, 'y', 0.1, R - 2, 0.05).name('Height (m)');
  // Swarm spread: moves the drifting pieces out (or in) about the swarm's centre at once, then steers to the new radius.
  let lastSpread = spread.r;
  gui.add(spread, 'r', 1, 5, 0.05).name('Swarm spread (m)').onChange((r: number) => {
    const k = r / lastSpread; lastSpread = r;
    for (const it of items) {
      if (it.state !== 'drift' || !it.dynamic || it.soft) continue;
      const p = tmp.copy(it.obj.position).sub(SWARM_AT).multiplyScalar(k).add(SWARM_AT);
      if (p.distanceTo(THORAX) < 1.6 || p.distanceTo(BOX_AT) < 0.9 || p.length() > R - 0.8 || p.y < 0.5) continue;
      it.obj.position.copy(p);
      P.bodies.SetPosition(it.body.GetID(), P.rvec(p), P.Jolt.EActivation_Activate);
    }
  });
  gui.add(still, 'on').name('Arms still').onChange((on: boolean) => {
    if (on) { stopPlanning(); rebloom = null; for (const w of workers) w.abort(); poseStill(); }
    else { for (const w of workers) if (w.role !== 'pad') w.goHome(); cooldown = 2; }
  });
  gui.add(anim, 'speed', 0.2, 2, 0.05).name('Speed');
  gui.add(anim, 'maxActive', 0, BOX_ARMS.size, 1).name('Max active arms');
  gui.add(anim, 'pause', 0, 10, 0.1).name('Pause between moves (s)');
  gui.add(still, 'sway', 0, 0.2, 0.005).name('Sway');
  gui.add(still, 'bloom', 0, 1, 0.01).name('Bloom').onFinishChange(() => { if (still.on) poseStill(); else { stopPlanning(); rebloom = () => poseStill(false); } });
  const hf = gui.addFolder('Hemisphere light');
  const hc = { sky: '#' + hemi.color.getHexString(), ground: '#' + hemi.groundColor.getHexString(), flip: false };
  hf.add(hemi, 'visible').name('On');
  hf.addColor(hc, 'sky').name('Sky colour').onChange((v: string) => hemi.color.set(v));
  hf.addColor(hc, 'ground').name('Ground colour').onChange((v: string) => hemi.groundColor.set(v));
  hf.add(hemi, 'intensity', 0, 5, 0.01).name('Intensity');
  // Flip swaps which way is "sky": with the spotlight below, sky-from-below can read more naturally.
  hf.add(hc, 'flip').name('Flip (sky below)').onChange((f: boolean) => hemi.position.set(0, f ? -1 : 1, 0));
  const af = gui.addFolder('Ambient light');
  const ac = { colour: '#' + ambient.color.getHexString() };
  af.add(ambient, 'visible').name('On');
  af.addColor(ac, 'colour').name('Colour').onChange((v: string) => ambient.color.set(v));
  af.add(ambient, 'intensity', 0, 5, 0.01).name('Intensity');
  const df = gui.addFolder('Dome');
  const dc = { colour: DOME_COLOUR };
  df.addColor(dc, 'colour').name('Dome colour').onChange((v: string) => { strutMat.color.set(v); skinMat.color.set(v); });
  const pp = gui.addFolder('Occlusion & focus');
  pp.add(post.ao, 'value', 0, 1, 0.01).name('Occlusion');
  pp.add(occlusion.radius, 'value', 0.05, 2, 0.01).name('Occlusion radius');
  pp.add(occlusion.scale, 'value', 0.2, 4, 0.01).name('Occlusion darkness');
  const autoCtl = pp.add(post, 'autoFocus').name('Focus on the box').listen();
  // Moving the distance by hand takes over from the box-following focus.
  pp.add(post.focus, 'value', 0.3, 30, 0.05).name('Focus distance').listen()
    .onChange(() => { post.autoFocus = false; autoCtl.updateDisplay(); });
  pp.add(post.range, 'value', 0.1, 15, 0.05).name('Focus range');
  pp.add(post.bokeh, 'value', 0, 8, 0.05).name('Blur size');
  const bf = gui.addFolder('Backdrop');
  bf.add(back, 'on').name('On').onChange((v: boolean) => { backing.visible = v; });
  bf.add(back, 'design', DESIGNS).name('Design').onChange((d: Design) => { backing.map = paperFor(d); });
  bf.addColor(backing, 'color').name('Tint');
  bf.add(backing, 'roughness', 0, 1, 0.01).name('Roughness');

  // Camera: where the view rests and looks, and how far it leans with the mouse.
  const cf = gui.addFolder('Camera');
  for (const k of ['x', 'y', 'z'] as const) cf.add(view.position, k).name(`Position ${k}`).decimals(2);
  for (const k of ['x', 'y', 'z'] as const) cf.add(view.target, k).name(`Target ${k}`).decimals(2);
  cf.add(view, 'x', 0, 3, 0.05).name('Mouse left/right (m)');
  cf.add(view, 'y', 0, 3, 0.05).name('Mouse up/down (m)');
  cf.add(view, 'ease', 0, 2, 0.05).name('Mouse smoothing (s)');
  cf.add(camera, 'fov', 10, 120, 0.5).name('FOV (°)').decimals(2).listen().onChange(() => camera.updateProjectionMatrix());
  const r2 = (v: number) => +v.toFixed(2);
  cf.add({
    copy: () => {
      const json = JSON.stringify({
        position: view.position.toArray().map(r2),
        target: view.target.toArray().map(r2),
        fov: r2(camera.fov),
      });
      navigator.clipboard.writeText(json).catch(() => prompt('Camera', json));
    },
  }, 'copy').name('Copy camera');
}

// Everything slow happens before the first frame, so the loading screen covers it rather than a frozen picture.
{
  // The textures first, a few at a time. Each picture is let go once the GPU has it, as the two
  // together are more than a phone can hold, and on a phone's small screen half size is plenty.
  const pictures = new Map<THREE.Texture['source'], Set<THREE.Texture>>(); // several textures can share one
  scene.traverse((o) => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat()) for (const v of Object.values(m)) {
      const t = v as THREE.Texture;
      if (!t?.isTexture || !(t.image instanceof ImageBitmap)) continue;
      if (!pictures.has(t.source)) pictures.set(t.source, new Set());
      pictures.get(t.source)!.add(t);
    }
  });
  const small = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
  let n = 0, since = performance.now();
  for (const [source, textures] of pictures) {
    const full = source.data as ImageBitmap;
    if (small && Math.max(full.width, full.height) > 256) {
      source.data = await createImageBitmap(full, 0, 0, full.width, full.height, { resizeWidth: full.width >> 1, resizeHeight: full.height >> 1, resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      full.close();
    }
    for (const t of textures) renderer.initTexture(t);
    (source.data as ImageBitmap).close();
    n++;
    if (performance.now() - since > 30) {
      status(`Loading textures: ${n} of ${pictures.size}`, 0.84 + (0.05 * n) / pictures.size);
      await nextPaint();
      since = performance.now();
    }
  }
}
// Build the shaders before the first frame, for the pass that really draws the scene.
status('Preparing shaders', 0.89);
await nextPaint();
{
  const compile = renderer.compileAsync;
  renderer.compileAsync = (what, cam, target) => compile.call(renderer, what, cam, target, (e: ProgressEvent) =>
    status(`Preparing shaders: ${e.loaded} of ${e.total}`, 0.89 + (0.08 * e.loaded) / e.total));
  await scenePass.compileAsync(renderer);
  renderer.compileAsync = compile;
}
status('Almost there', 0.97);
await nextPaint();

renderer.setAnimationLoop(() => {
  drawCaps();
  const now = performance.now();
  const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 1 / 20);
  last = now;
  // ?freeze holds everything where it starts: the arms in the pose they're set up in.
  if (!thumbnail && !params.has('freeze')) step(dt);
  for (const g of softs) g.draw();
  followMouse(dt);
  hover();
  updateFocus();
  pipeline.render();
  if (++frames === 2) loadingScreen.classList.add('done');
  if (frames === 3) document.documentElement.dataset.thumbnailReady = 'true';
});
// ?debug: how many drifting items Jolt has knocked faster than a drift, and the fastest.
// ?debug: where the two specimens are.
if (params.has('debug')) (window as any).specs = () => items.slice(SWARM_N, SWARM_N + 2).map((it) => { let n = 0; it.obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; }); return { at: it.obj.position.toArray().map((x) => +x.toFixed(2)), s: +it.obj.scale.x.toFixed(2), meshes: n, inScene: !!it.obj.parent, state: it.state }; });
if (params.has('debug')) (window as any).knocks = () => {
  let n = 0, top = 0;
  for (const it of items) if (it.dynamic) { const v = it.vel.length(); if (v > 0.12) n++; top = Math.max(top, v); }
  return { n, top, placed: items.filter((it) => it.state === 'placed').length };
};
// ?debug: where the glove is and what's happening to it.
if (params.has('debug')) (window as any).glove = () => {
  const it = items.find((i) => i.soft)!;
  const w = workers.find((x) => x.item === it);
  const box3d = it.slot ? box.group.localToWorld(it.slot.local.clone()).distanceTo(it.obj.position) : null;
  const g = it.soft!.mesh.geometry; g.computeBoundingSphere();
  const mesh = { n: g.getAttribute('position').count, c: g.boundingSphere!.center.toArray().map((x) => +x.toFixed(2)), r: +g.boundingSphere!.radius.toFixed(3), groups: g.groups.length, vis: it.soft!.mesh.visible, mats: (it.soft!.mesh.material as THREE.Material[]).map((m) => m.type) };
  return { mesh, tcp: w ? +w.arm.tcp().distanceTo(it.obj.position).toFixed(3) : null, slot: box3d && +box3d.toFixed(3), at: it.obj.position.toArray().map((x) => +x.toFixed(2)), v: +it.soft!.velocity(new THREE.Vector3()).length().toFixed(3), state: it.state, pinned: it.soft!.pinned, arm: w ? w.phase : null };
};
// ?debug: how far each arm folds into itself: the smallest gap between two of its own capsules
// two or more joints apart, the share of arms overlapping themselves, and the worst pair.
if (params.has('debug')) (window as any).self = () => {
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  let min = Infinity, pair = '', over = 0;
  for (const w of workers) {
    let m = Infinity;
    const cs = w.arm.caps;
    for (const { i, j, allow } of w.arm.selfPairs) {
      const g = w.arm.selfGap(i, j) - allow;
      if (g < m) m = g;
      if (g < min) { min = g; pair = `${w.role}:${i} vs ${j}`; }
    }
    if (m < 0) over++;
  }
  return { min: +min.toFixed(3), over: over / workers.length, pair };
};
// ?debug: per joint, the mean speed (rad/s) and the spread of angles across all arms since the last call.
const motionAcc = { n: 0, speed: new Array(7).fill(0), lo: new Array(7).fill(Infinity), hi: new Array(7).fill(-Infinity) };
if (params.has('debug')) {
  (window as any).motion = () => {
    const r = { speed: motionAcc.speed.map((x) => +(x / Math.max(1, motionAcc.n)).toFixed(3)), range: motionAcc.hi.map((h, i) => +(h - motionAcc.lo[i]).toFixed(2)) };
    motionAcc.n = 0; motionAcc.speed.fill(0); motionAcc.lo.fill(Infinity); motionAcc.hi.fill(-Infinity);
    return r;
  };
  setInterval(() => {
    for (const w of workers) for (let i = 0; i < 7; i++) {
      motionAcc.speed[i] += Math.abs(w.arm.omega[i]) / workers.length;
      motionAcc.lo[i] = Math.min(motionAcc.lo[i], w.arm.theta[i]); motionAcc.hi[i] = Math.max(motionAcc.hi[i], w.arm.theta[i]);
    }
    motionAcc.n++;
  }, 100);
}
// ?debug: per arm, its worst self-overlap beyond what's allowed (negative: overlapping), and its elbow.
if (params.has('debug')) (window as any).selfEach = () => {
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  return workers.map((w) => {
    let m = Infinity, pr = '';
    const cs = w.arm.caps;
    for (const { i, j, allow } of w.arm.selfPairs) {
      const g = w.arm.selfGap(i, j) - allow;
      if (g < m) { m = g; pr = `${i}-${j}`; }
    }
    return [+m.toFixed(3), pr, +w.arm.theta[3].toFixed(2), w.phase];
  });
};
// ?debug: arms whose joint angles have gone bad.
if (params.has('debug')) (window as any).nan = () => workers.flatMap((w, i) => (w.arm.theta.some((x) => !Number.isFinite(x)) || w.arm.ik.some((x) => !Number.isFinite(x)) ? [i] : []));
