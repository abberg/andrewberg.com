import * as THREE from 'three/webgpu';
import { float, mrt, normalView, output, pass, smoothstep, texture, vec4 } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Built, Order } from './assemble';
import type { Placed } from './grid';
import { frameDrawn, guard, nextPaint, prepare, status, thumbnail } from './loading';
import { blending, chestAt, lighten, meshesOf, pace, paceBetween, riding, shown, trackAt, waveAt } from './meshes';
import { backdrop } from './backdrop';
import { painter } from './paint';
import { stencils } from './stencil';
import { layFloor } from './strokes';
import { pace as progress, front, opened } from './track';

status('Starting up', 0.02);
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
await guard(renderer);

const PAPER = '#8c9bb5'; // the plain ground, before it's painted: see backdrop.ts
const scene = new THREE.Scene();
scene.background = new THREE.Color(PAPER);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.1;

const paint = (color: string, roughness: number, metalness = 0, clearcoat = 0) => new THREE.MeshPhysicalNodeMaterial({ color, roughness, metalness, clearcoat, clearcoatRoughness: 0.35 });
const materials = {
  body: paint('#f4efe4', 0.5, 0, 0.25), shade: paint('#c4beb0', 0.55, 0, 0.2), hollow: paint('#a8a396', 0.6), accent: paint('#b5402a', 0.45, 0, 0.3),
  frame: paint('#4a4b4f', 0.5, 0.25), metal: paint('#9c9fa4', 0.36, 0.45), bright: paint('#e3e6ea', 0.2, 0.75), brass: paint('#c0943c', 0.42, 0.4), steel: paint('#c3c7cd', 0.5, 0.05), dark: paint('#1d1f23', 0.8), pit: paint('#1d1f23', 0.8), mark: paint('#2b2c31', 0.6),
};
for (const m of Object.values(materials)) { m.positionNode = riding(); m.maskNode = shown() as any; }
// The shells melt from one mech into the next.
for (const m of [materials.body, materials.shade, materials.accent, materials.hollow, materials.dark]) { m.positionNode = riding(true); m.colorNode = blending(m.color, materials.body.color); }
const sheet = stencils();
materials.mark.opacityNode = texture(sheet).r;
materials.mark.alphaTestNode = float(0.5);

const SCALE = 0.0032; // the drawing's units to the scene's
const params = new URLSearchParams(location.search);

// Each mech is built in a worker, shells and brushstrokes and all, so the page never stops.
const [tone, stray] = (import.meta.env.DEV && params.get('vary') || '0.25,22').split(',').map(Number); // ?vary=0.25,22 on the dev server: how far strokes differ in tone, and in direction, in degrees
const [boil, rate] = (import.meta.env.DEV && params.get('boil') || '1,12').split(',').map(Number); // ?boil=1,12 on the dev server: how far each drawing strays from the last, and how many a second
// Drawn like hand animation: the movement steps 18 times a second, between ones and twos, and the paint boils on twos (12). Dragging the view stays smooth. ?twos=0 on the dev server for 60.
// ?walk=24 on the dev server steps the movement that many times a second instead.
const DRAWINGS = import.meta.env.DEV && params.get('twos') === '0' ? 0 : (import.meta.env.DEV && Number(params.get('walk'))) || 18;
const BRUSH = { shells: 3, works: 1, stray }, MOST = 90000, SEEDS = 10000; // MOST: room for this many strokes; a mech takes 45 to 75 thousand
let worker: Worker | undefined, begun = false;
/** Two mechs are built before anything shows, so the first is already turning into the second. With less motion asked for, or for the thumbnail, there's only the one. */
const twice = !thumbnail && !matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Builds the mech of a seed. With `after`, it's the next seed that isn't like the mech of that one, ready to grow out of it. */
const build = (seed: number, after?: number, slot: 0 | 1 = 0) => new Promise<Built>((done, failed) => {
  worker ??= new Worker(new URL('./assemble.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<Built | number>) => {
    if (typeof data !== 'number') done(data);
    else if (!begun) status(now ? 'Building the next mech' : 'Building the mech', twice ? (now ? 0.44 : 0.06) + 0.38 * data : 0.06 + 0.76 * data);
  };
  worker.onerror = (e) => { worker?.terminate(); worker = undefined; failed(new Error(e.message || 'The mech could not be built.')); };
  worker.postMessage({ seed, after, slot, coarse: (import.meta.env.DEV && Number(params.get('coarse'))) || 1.5, brush: BRUSH } satisfies Order);
});
const anySeed = () => Math.floor(Math.random() * SEEDS);

/** Where the mechs stand, in drawing units inside. There are two places, so one can turn into the other. */
const mech = new THREE.Group(), places = [new THREE.Group(), new THREE.Group()];
mech.scale.setScalar(SCALE);
mech.add(...places);
scene.add(mech);
type Standing = Pick<Built, 'seed' | 'slot' | 'walk' | 'morph'> & { box: THREE.Box3 };
/** The mech there now, and the one it's turning into. */
let now: Standing | undefined, coming: Standing | undefined, phase = 0, change = 0;

// On the dev server, ?grid (or ?grid=19) shows many at once instead, from that seed.
const gridFrom = import.meta.env.DEV ? params.get('grid') : null;
const grid = gridFrom === null ? undefined : (await import('./grid')).buildGrid(Number(gridFrom) || 1, materials, SCALE, innerWidth / innerHeight, { shells: 5, works: 2 });
if (grid) {
  scene.add(grid.group);
  await (thumbnail ? grid.done : grid.one);
}

const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), new THREE.ShadowNodeMaterial({ opacity: 0.42 }));
ground.receiveShadow = true;
scene.add(ground);

const sun = new THREE.DirectionalLight('#fff4e4', 4.2);
sun.position.set(5, 16, 7);
sun.target.position.set(0, 4, 0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.radius = 9;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03; // shadows without streaks on the curves;
Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 8, bottom: -8, near: 1, far: 40 });
const rim = new THREE.DirectionalLight('#e6ecff', 1.2);
rim.position.set(-8, 6, -7);
scene.add(sun, sun.target, rim);

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 1, 200);
let away = 40;
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 4.25, 0);
controls.maxPolarAngle = Math.PI * 0.57;
controls.minDistance = 4;
controls.maxDistance = 90;
/** Looks from an angle, in degrees: 0 is the front, 90 the mech's left. */
const look = (turn: number, up = 6, close = 1) => {
  const a = THREE.MathUtils.degToRad(turn), b = THREE.MathUtils.degToRad(up), far = away / close;
  camera.position.set(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)).multiplyScalar(far).add(controls.target);
  controls.update();
};

/** How low the view may go, in the scene's units. */
const LOWEST = 0.6;
const START = { turn: 32, up: -10 };
/** Far enough back to see all of a mech, whatever it holds out. */
const viewOf = (box: THREE.Box3) => {
  const mid = box.getCenter(new THREE.Vector3()), turn = THREE.MathUtils.degToRad(START.turn), tall = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let wide = 0;
  for (const x of [box.min.x, box.max.x]) for (const z of [box.min.z, box.max.z]) wide = Math.max(wide, Math.abs((x - mid.x) * Math.cos(turn) - (z - mid.z) * Math.sin(turn)));
  const high = (box.max.y - box.min.y) / 2;
  // Small ones stay a little smaller than tall ones.
  const away = Math.max(high / tall / (0.8), wide / tall / camera.aspect / 0.9, 10) + (0.6);
  return { away, at: new THREE.Vector3(mid.x, box.max.y / 2 - away * tall * 0.06, mid.z) };
};
/** Follows the mech as it changes, from the angle and as close as it's being looked at. */
const follow = () => {
  if (!now) return;
  const { away: far, at } = viewOf(now.box);
  let next = far;
  if (coming) { const to = viewOf(coming.box), t = progress(change); next = far + (to.away - far) * t; at.lerp(to.at, t); }
  camera.position.sub(controls.target).multiplyScalar(next / away).add(at);
  controls.target.copy(at);
  away = next;
  controls.maxDistance = Math.max(90, away * 1.5);
  // Never from under the ground, where no shadow would show.
  controls.maxPolarAngle = Math.acos(Math.max(-0.22, Math.min(0, (LOWEST - at.y) / away)));
  spot.position.set(at.x, 0, at.z);
  sun.position.set(at.x + (12), 12, at.z + (3));
  sun.target.position.set(at.x, 4, at.z);
};
if (grid) {
  ground.visible = controls.enabled = false;
  grid.frame(camera, sun);
  grid.turnWith(renderer.domElement);
}
if (import.meta.env.DEV) Object.assign(window, { look, controls, camera, ground, sun, scene });

// Soft contact shading, so the seams and the joints sit in shadow.
const scenePass = pass(scene, camera);
scenePass.setMRT(mrt({ output, normal: normalView }));
const color = scenePass.getTextureNode('output'), depth = scenePass.getTextureNode('depth'), normal = scenePass.getTextureNode('normal');
const shade = ao(depth, normal, camera);
shade.radius.value = 0.5;
shade.scale.value = 1.4;
const smooth = denoise(shade.getTextureNode(), depth, normal, camera) as any;
const lit = color.mul(vec4(smoothstep(0, 0.93, smooth.r).xxx, 1));

status('Laying out the brushstrokes', 0.83);
await nextPaint();
const back = backdrop(renderer, PAPER);
// On the dev server, ?tweak shows a panel for trying out the background.
if (import.meta.env.DEV && params.has('tweak')) import('./tweaks').then(({ kept, tweaks }) => { back.set(kept()); tweaks(back.set); });
const brush = painter(renderer, camera, SCALE, lit, scenePass.getViewZNode(), PAPER, sheet, back);
(grid ? grid.floor : ground.material).depthWrite = false; // the floor is paper, not something to paint

brush.knobs.steps.value = 4; brush.knobs.tone.value = tone; if (twice) Object.assign(brush.boil, { rate }).much.value = boil; brush.knobs.shift.value = 0.7; brush.seeing.hold.value = 0.1; brush.seeing.haste = 2.5;
const strokes: (ReturnType<typeof brush.add> | undefined)[] = [];
const spot = new THREE.Group();
spot.scale.setScalar(SCALE);
scene.add(spot);
/** What's left to do to get the next mech onto the graphics, one thing a frame so the walk never stumbles. */
const jobs: (() => void)[] = [];
/** Frames drawn so far. */
let drawn = 0;
/** Lets go of the page's copy of some shapes, but never before they've been drawn: until then it's the only copy there is. */
const letGo = (meshes: THREE.Mesh[]) => { const job = () => { if (drawn > 3) lighten(meshes); else jobs.push(job); }; return job; };
/** Puts a mech in its place, out of sight, and says when it's all there. */
const load = (built: Built) => new Promise<Standing>((done) => {
  const { slot, seed, walk, morph } = built, place = places[slot], meshes = meshesOf(built, materials), b = built.box.map((v) => v * SCALE);
  waveAt(slot, -1, 1);
  chestAt(slot, built.chest.joint, built.chest.frame);
  trackAt(slot, 0, 1, 0);
  place.visible = true;
  for (const m of meshes) jobs.push(() => { place.add(m); marks(m); });
  const melt = morph?.melt;
  if (strokes[slot]) jobs.push(() => strokes[slot]!.show(true), ...strokes[slot]!.filling(built.strokes!, melt?.[1].strokes));
  else jobs.push(() => { strokes[slot] = brush.add(built.strokes!, mech, { most: MOST }); });
  // The one there now is told where it's going. It doesn't move yet, so it doesn't show.
  if (melt) {
    const shells = (places[1 - slot].children as THREE.Mesh[]).filter((m) => m.geometry.attributes.melt);
    melt[0].meshes.forEach((to, i) => jobs.push(() => { const a = shells[i].geometry.attributes.melt as THREE.BufferAttribute; a.array = to; a.needsUpdate = true; }));
    jobs.push(...strokes[1 - slot]!.melting(melt[0].strokes!));
    jobs.push(() => {}, letGo(shells));
  }
  jobs.push(() => {}, () => {}, () => { jobs.push(() => {}, () => {}, () => {}, letGo(meshes)); done({ seed, slot, walk, morph, box: new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5])) }); });
});
const clear = (slot: number) => {
  const place = places[slot];
  brush.unmark([...place.children]);
  for (const m of place.children as THREE.Mesh[]) m.geometry.dispose();
  place.clear();
  place.visible = false;
  strokes[slot]?.show(false);
};
/** Says in the address which mech this is, so it can be kept or sent to someone. */
const signed = ({ seed }: Standing) => {
  if (thumbnail) return;
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  history.replaceState(null, '', url);
};
/** Moves every joint to where it is now, and the wave from one mech to the next. */
const pose = () => {
  if (!now) return;
  if (!coming) { pace(now.slot, now.walk, phase); waveAt(now.slot, 2, 1); trackAt(now.slot, 0, 1, 0); return; }
  const { steps, from, to, track } = coming.morph!, t = progress(change), wave = front(change);
  paceBetween(now.slot, now.walk, from, steps, phase, t);
  paceBetween(coming.slot, coming.walk, to, steps, phase, t);
  if (track) for (const { slot } of [now, coming]) trackAt(slot, track.from, track.to, track.half * opened(t));
  waveAt(now.slot, wave, -1);
  waveAt(coming.slot, wave, 1);
};
/** The marks go on last, over the strokes, so no brush smears them. */
function marks(on: THREE.Object3D) { on.traverse((o) => { const m = o as THREE.Mesh; if (m.material === materials.mark) { m.visible = false; brush.mark(m); } }); }

const asked = params.get('seed'), first = asked !== null && Number.isSafeInteger(Number(asked)) ? Number(asked) : thumbnail ? 12 : anySeed();
if (grid) grid.each(({ mech, spot, strokes }: Placed) => { brush.add(layFloor(1500, 900), spot, { floor: true }); brush.add(strokes!, mech); marks(mech); });
else {
  const built = await build(first);
  brush.add(layFloor(), spot, { floor: true });
  const there = load(built);
  for (const job of jobs.splice(0)) job();
  // The other place's strokes are set up now too, so the first change doesn't have to wait for them.
  if (!thumbnail) strokes[1] = brush.add(new Float32Array(16), mech, { most: MOST });
  now = await there;
  pose();
  ({ away } = viewOf(now.box));
  follow();
  look(START.turn, START.up);
  signed(now);
}
if (import.meta.env.DEV) {
  // ?line=2,9: which lines (1 round the mech, 2 round its parts too, 3 the seams too, 0 none) and how wide.
  const [kind = 3, width] = (params.get('line') ?? '3').split(',').map(Number);
  brush.pen.on.value = kind ? 1 : 0;
  brush.pen.jump.value = kind === 1 ? 4 : 0.14;
  brush.pen.seams.value = kind === 3 ? 1 : 0;
  if (width) brush.pen.width = width;
  Object.assign(window, { brush, renderer, shade, back });
}

// The mech walks and is always turning into another, without end. Each is built while the one before is still arriving, and a change takes
// about as long as that building does, so the next is ready as this one lands and there's no standing still between them.
const SPAN = { least: 5, most: 30, spare: 1.06, load: 0.75 }, REST = 0, GONE = 0.86, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let next: Standing | undefined, rested = 0, span = 7, slowest = 0;
/** Gets the one after `last` ready, in the place that will be free by then. If that fails, it tries another in a while. */
async function ahead(last: Standing, seed = anySeed(), atOnce = false) {
  try {
    const began = performance.now(), built = await build(seed, last.seed, (1 - last.slot) as 0 | 1);
    // How long this device takes to build one is how long the next change will be given.
    // Some mechs take longer than others, so it goes by the slowest of late.
    slowest = Math.max((performance.now() - began) / 1000, slowest * 0.93);
    span = Math.min(SPAN.most, Math.max(SPAN.least, (slowest + SPAN.load) * SPAN.spare));
    await free;
    const there = load(built);
    // Before the first frame there's nothing yet to do the putting in place a step at a time.
    if (atOnce) for (const job of jobs.splice(0)) job();
    next = await there;
    // The wave hides it until its turn. One that's there from the start stays in the picture, so it's sent to the graphics with the first frame.
    if (atOnce) return;
    places[next.slot].visible = false;
    strokes[next.slot]!.show(false);
  } catch {
    next = undefined;
    setTimeout(() => ahead(last), 5000);
  }
}
/** Settles once the mech that's leaving has gone. */
let free: Promise<void> = Promise.resolve(), freed = () => {};
function start() {
  if (import.meta.env.DEV) ((window as any).rests ??= []).push([+rested.toFixed(2), +span.toFixed(2)]);
  coming = next!;
  next = undefined;
  change = 0;
  places[coming.slot].visible = true;
  strokes[coming.slot]!.show(true);
  signed(coming);
  free = new Promise((done) => { freed = done; });
  ahead(coming);
}
/** By GONE of the way through, the wave has taken all of the old mech and the new one is its own shape again, only still growing to its size. The old one's place is given up then, so the one after can be put there while this one lands. */
let left = false;
function leave() {
  left = true;
  clear(now!.slot);
  freed();
}
function arrive() {
  if (!left) leave();
  left = false;
  now = coming;
  coming = undefined;
  rested = 0;
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  brush.resize();
  if (grid) return grid.frame(camera, sun);
  follow();
});

// With less motion asked for, one mech stands still. Otherwise the second is made ready here, behind the loading screen.
if (now && twice) await ahead(now, import.meta.env.DEV && params.has('next') ? Number(params.get('next')) : undefined, true);
await prepare(renderer, scene, [scenePass]);
// On the dev server, ?phase=0.25 holds it at one moment of its stride, and ?next=8 says what it turns into first.
const held = thumbnail || (import.meta.env.DEV && params.has('phase'));
if (now && (held || calm)) phase = Number(params.get('phase') ?? 0.12);
begun = true;
if (import.meta.env.DEV) Object.assign(window, { ready: () => !!next, start, hold: (t: number, p: number) => { change = t; phase = p; } });
let then = performance.now(), owed = 0;
renderer.setAnimationLoop(() => {
  const time = performance.now(), real = Math.min((time - then) / 1000, 0.1);
  then = time;
  // Nothing moves between drawings, and at each one it moves on by a whole drawing's worth of time.
  owed += real;
  const dt = !DRAWINGS ? real : owed >= 1 / DRAWINGS ? 1 / DRAWINGS : 0;
  if (DRAWINGS) owed = Math.min(owed - dt, 1 / DRAWINGS);
  jobs.shift()?.();
  if (grid) grid.update();
  else if (now) {
    if (coming && !held) {
      change = Math.min(1, change + dt / span);
      if (!left && change >= GONE) leave();
      if (change === 1) arrive();
    } else if (!coming && !held) {
      rested += dt;
      if (next && rested >= REST) start();
    }
    if (!held && !calm) phase += dt / (coming ? now.walk.seconds + (coming.walk.seconds - now.walk.seconds) * progress(change) : now.walk.seconds);
    if (dt || !DRAWINGS) { pose(); follow(); }
    controls.update();
  }
  brush.pen.off = grid ? camera.position.length() : camera.position.distanceTo(controls.target);
  brush.render(dt);
  drawn++;
  frameDrawn();
});
