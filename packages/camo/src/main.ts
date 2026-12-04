// Camo: Votoms ATs side by side, held still, each in its own camouflage: one grown by a
// reaction-diffusion simulation (rd.ts, camo.ts), Swedish barracuda (barracuda.ts),
// dazzle (dazzle.ts), Dual-Tex (dualtex.ts), WW1 lozenge (lozenge.ts) and MERDC (merdc.ts).
import * as THREE from 'three/webgpu';
import { Fn, builtinAOContext, bumpMap, color, lights, luminance, mix, mrt, normalMap, normalView, output, packNormalToRGB, pass, sample, mx_cell_noise_float, mx_noise_float, screenSize, screenUV, smoothstep, texture, uniform, unpackRGBToNormal, vec2, vec3, vec4, velocity, workingToColorSpace } from 'three/tsl';
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { BASE, loadAT, loadManifest, type AT } from './at';
import { PRESETS, ReactionDiffusion } from './rd';
import { PALETTES, camoColor } from './camo';
import { barracudaColor } from './barracuda';
import { dazzleColor } from './dazzle';
import { dualtexColor } from './dualtex';
import { lozengeColor } from './lozenge';
import { Pane, hint, tag, type Mecha } from './ui';
import { MERDC_PALETTES, merdcColor, sampleSites, type MerdcPalette } from './merdc';

const params = new URLSearchParams(location.search);
const thumbnail = params.has('thumbnail');
if (thumbnail) document.body.dataset.thumbnail = '';

// The loading screen says what it's doing and how far along it is: on a phone the models
// take a while to come down and the shaders a while to build, with the page frozen meanwhile.
const loadingScreen = document.getElementById('loading')!;
const t0 = performance.now();
function status(text: string, share: number) {
  document.getElementById('status')!.textContent = text;
  loadingScreen.querySelector('i')!.style.transform = `scaleX(${share})`;
  loadingScreen.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  if (import.meta.env.DEV) console.log(`${((performance.now() - t0) / 1000).toFixed(2)}s`, text);
}
/** Lets the browser paint the status before the next long step. */
const nextPaint = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
status('Starting up', 0.02);

const renderer = new THREE.WebGPURenderer({ antialias: false }) // TRAA smooths the edges;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color();
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 500);
// Straight on, far enough back to frame the whole grid (fit() on load and resize).
function fit() {
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  camera.position.set(0, GRID.y, Math.max(GRID.h / 2 / tan, GRID.w / 2 / (tan * camera.aspect)));
  camera.lookAt(0, GRID.y, 0);
}
// Metres the 3×2 grid needs, with room under each row for the labels and, at the bottom,
// the hint; so the view is centred a little below the grid's middle.
const GRID = { w: 12.4, h: 13.4, y: -0.55 };
if (innerWidth && innerHeight) fit();

// A little sky light from all round, a strong sun from the left side, so the armour's
// forms show against the patterns, and a rim light from behind on the other side (off by
// default) to pick out the silhouettes.
//
// The sun casts shadows, but only each mech's own: the mechs float in a grid and aren't
// meant to shade one another. So every mech has its own sun, all pointing the same way.
// A sun's shadow map draws only its mech (they share a layer), and the mech's materials
// are lit by that sun alone.
const sky = new THREE.HemisphereLight(0xffffff, 0x8a8a80, 2.6);
const rim = new THREE.DirectionalLight(0xffffff, 0);
scene.add(sky, rim);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const suns = new Map<string, THREE.DirectionalLight>();
function sunFor(id: string) {
  let sun = suns.get(id);
  if (!sun) {
    sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.userData.centre = new THREE.Vector3();
    sun.userData.layer = suns.size + 1;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 20, far: 40 });
    sun.shadow.camera.layers.set(sun.userData.layer);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.autoUpdate = false; // redrawn only when its mech moves: shadowsIfMoved()
    scene.add(sun, sun.target);
    suns.set(id, sun);
  }
  return sun;
}

// Untextured grey, but each part's original texture comes back as a bump map (its
// brightness as height), so panel lines and decals still catch the light.
const settings = {
  // Which mech wears which pattern, side by side.
  rdModel: params.get('rd') ?? '000_0',
  barracudaModel: params.get('barracuda') ?? '024_0',
  dazzleModel: params.get('dazzle') ?? '020_0',
  dualtexModel: params.get('dualtex') ?? '017_0',
  lozengeModel: params.get('lozenge') ?? '027_0',
  merdcModel: params.get('merdc') ?? '016_0',
  merdcPalette: params.get('merdcpalette') ?? 'red desert',
  merdcSize: Number(params.get('merdcsize') ?? 0.75),
  warp: Number(params.get('warp') ?? 0),
  sliverWidth: Number(params.get('sliverwidth') ?? 0.65),
  sliverAmount: Number(params.get('slivers') ?? 0.43),
  blackSize: Number(params.get('blacksize') ?? 0.22),
  blackAmount: Number(params.get('black') ?? 1.55),
  lozengeSize: Number(params.get('lozengesize') ?? 0.3),
  stretch: Number(params.get('stretch') ?? 1.35),
  pixel: Number(params.get('pixel') ?? 0.09),
  blotch: Number(params.get('blotch') ?? 1.1),
  scatter: Number(params.get('scatter') ?? 0.5),
  regionSize: Number(params.get('region') ?? 1.1),
  stripeWidth: Number(params.get('stripe') ?? 0.12),
  flat: Number(params.get('flat') ?? 0.15),
  patchSize: Number(params.get('patch') ?? 0.5),
  dotSpacing: Number(params.get('dots') ?? 0.11),
  dotSize: Number(params.get('dotsize') ?? 0.37),
  dotDensity: Number(params.get('density') ?? 0.9),
  cluster: Number(params.get('cluster') ?? 0.5),
  seam: Number(params.get('seam') ?? 0.3),
  stray: Number(params.get('stray') ?? 0.2),
  bump: Number(params.get('bump') ?? 2),
  sky: Number(params.get('sky') ?? 1.5),
  sun: Number(params.get('sun') ?? 6.5),
  sunTurn: Number(params.get('sunturn') ?? -85), // degrees round from straight ahead (right is positive)
  sunHeight: Number(params.get('sunheight') ?? 65), // degrees above the horizon
  rim: Number(params.get('rim') ?? 0),
  shadows: params.get('shadows') !== '0',
  roughness: Number(params.get('roughness') ?? 0.9),
  relief: params.get('relief') === 'bump' ? 'bump map' : 'deepbump normals',
  ao: params.get('ao') !== '0',
  aoRadius: Number(params.get('aoradius') ?? 0.5),
  aoStrength: Number(params.get('aostrength') ?? 2),
  blur: Number(params.get('blur') ?? 6), // bokeh on the mechs behind the selected one
  fog: Number(params.get('fog') ?? 0.45), // how far they fade toward the backdrop
  background: params.has('bg') ? '#' + params.get('bg') : 'gradient',
  optics: params.get('optics') !== '0',
  pattern: params.get('pattern') ?? 'coral',
  feed: 0, kill: 0,
  speed: Number(params.get('speed') ?? 20), // simulation steps per frame (kept even)
  tile: Number(params.get('tile') ?? 10),
  threshold: Number(params.get('threshold') ?? 0.2),
  palette: params.get('palette') ?? 'woodland',
};
function light() {
  const turn = THREE.MathUtils.degToRad(settings.sunTurn), height = THREE.MathUtils.degToRad(settings.sunHeight);
  const from = new THREE.Vector3(Math.sin(turn) * Math.cos(height), Math.sin(height), Math.cos(turn) * Math.cos(height)).multiplyScalar(30);
  for (const sun of suns.values()) {
    sun.target.position.copy(sun.userData.centre);
    sun.position.copy(sun.userData.centre).add(from);
    sun.intensity = settings.sun;
    sun.castShadow = settings.shadows;
  }
  rim.position.set(-from.x, from.y * 0.6, -from.z); // behind, opposite the sun
  sky.intensity = settings.sky;
  rim.intensity = settings.rim;
}
light();
// The backdrop is Andrew's CSS gradient, drawn in the scene so the post-processing sees it:
//   linear-gradient(to right, #cfdef3, #e0eafc)
// a soft blue on the left, lightening to the right.
// Giving ?bg=rrggbb (or picking a colour in the panel) swaps it for a flat colour.
// On top of that, the unevenness of a lit studio backdrop (after Andrew's reference, a portrait
// against seamless paper): a pool of light a little above and right of centre, falling off
// unevenly toward the edges, most toward the bottom corners where the paper also turns a
// bluer grey; broad soft blotches so the falloff isn't a clean oval; and a breath of grain.
const gradient = Fn(() => {
  const uv = screenUV;
  const ratio = screenSize.x.div(screenSize.y);
  const across = mix(color(0xcfdef3), color(0xe0eafc), uv.x);
  // the pool of light: an off-centre ellipse, taller than wide
  const fromLight = uv.sub(vec2(0.56, 0.36)).mul(vec2(ratio.min(1.6), 1.25)).length();
  const blotch = mx_noise_float(vec3(uv.mul(vec2(ratio, 1)).mul(1.6), 3.7));
  const fine = mx_noise_float(vec3(uv.mul(vec2(ratio, 1)).mul(4.5), 9.1));
  const fall = smoothstep(0.15, 1.05, fromLight.add(blotch.mul(0.22)).add(fine.mul(0.05)));
  const low = smoothstep(0.35, 1.1, uv.y.add(blotch.mul(0.12))); // heavier toward the floor
  const shade = fall.mul(0.6).add(low.mul(0.4));
  const lit = mix(across.mul(1.035), color(0xa9bedc), shade.mul(0.8));
  const grain = mx_cell_noise_float(vec3(uv.mul(screenSize), 1)).sub(0.5).mul(0.012);
  return lit.add(grain);
})();
function backdrop() {
  const flat = settings.background !== 'gradient';
  if (flat) (scene.background as THREE.Color).set(settings.background);
  scene.backgroundNode = flat ? null : gradient;
  document.body.style.background = flat ? settings.background : '';
}
backdrop();
[settings.feed, settings.kill] = PRESETS[settings.pattern] ?? PRESETS.coral;
settings.feed = Number(params.get('feed') ?? settings.feed);
settings.kill = Number(params.get('kill') ?? settings.kill);
const bumpScale = uniform(settings.bump);

const rd = new ReactionDiffusion(renderer);
rd.feed.value = settings.feed;
rd.kill.value = settings.kill;
rd.reseed(Number(params.get('seed') ?? 1));
const camo = camoColor(rd);
camo.tile.value = settings.tile;
camo.threshold.value = settings.threshold;
camo.palette(settings.palette);
const barracuda = barracudaColor();
barracuda.patchSize.value = settings.patchSize;
barracuda.dotSpacing.value = settings.dotSpacing;
barracuda.dotSize.value = settings.dotSize;
barracuda.dotDensity.value = settings.dotDensity;
barracuda.cluster.value = settings.cluster;
barracuda.seam.value = settings.seam;
barracuda.stray.value = settings.stray;
const dazzle = dazzleColor();
dazzle.regionSize.value = settings.regionSize;
dazzle.stripeWidth.value = settings.stripeWidth;
dazzle.flat.value = settings.flat;
const dualtex = dualtexColor();
dualtex.pixel.value = settings.pixel;
dualtex.blotch.value = settings.blotch;
dualtex.scatter.value = settings.scatter;
const lozenge = lozengeColor();
lozenge.size.value = settings.lozengeSize;
lozenge.stretch.value = settings.stretch;
const merdc = merdcColor();
merdc.size.value = settings.merdcSize;
merdc.warp.value = settings.warp;
merdc.sliverWidth.value = settings.sliverWidth;
merdc.sliverAmount.value = settings.sliverAmount;
merdc.blackSize.value = settings.blackSize;
merdc.blackAmount.value = settings.blackAmount;
if (!(settings.merdcPalette in MERDC_PALETTES)) settings.merdcPalette = 'red desert';
merdc.setPalette(settings.merdcPalette as MerdcPalette);
// One slot per pattern, left to right: its colour node and the setting naming its mech.
const SLOTS = [
  { node: camo.node, key: 'rdModel' as const },
  { node: barracuda.node, key: 'barracudaModel' as const },
  { node: dazzle.node, key: 'dazzleModel' as const },
  { node: dualtex.node, key: 'dualtexModel' as const },
  { node: lozenge.node, key: 'lozengeModel' as const },
  { node: merdc.node, key: 'merdcModel' as const },
];
// The thumbnail shows a grown pattern straight away.
if (thumbnail) rd.run(6000);
// The relief normal maps, one per original texture at four times its size, made from an AI
// upscale of it. Two sets: DeepBump's guess at the surface (scripts/deepbump-normals.mjs),
// and one from the linework only, panel lines and vents cut in (scripts/normals.mjs).
const reliefs = new Map<string, THREE.Texture>();
const reliefLoading = new THREE.LoadingManager();
const reliefLoader = new THREE.TextureLoader(reliefLoading);
function reliefFor(id: string, source: THREE.MeshStandardMaterial) {
  const set = 'normals-deepbump';
  const url = new URL(`${set}/${id}/${source.name}.avif`, BASE).href;
  let t = reliefs.get(url);
  if (!t) {
    t = reliefLoader.load(url);
    t.flipY = false; // glTF UVs
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = source.map!.wrapS;
    t.wrapT = source.map!.wrapT;
    t.anisotropy = 8;
    reliefs.set(url, t);
  }
  return t;
}
// One material per (pattern, original texture): the pattern's colour and the texture's
// relief, from its normal map or, to compare, from the old bump map of its brightness.
const clays = new Map<string, THREE.MeshStandardNodeMaterial>();
function clayFor(slot: number, id: string, source: THREE.MeshStandardMaterial) {
  const map = source.map ?? null;
  const key = `${slot}:${id}:${map?.uuid ?? ''}:${settings.relief}`;
  let m = clays.get(key);
  if (!m) {
    m = new THREE.MeshStandardNodeMaterial({ roughness: settings.roughness, metalness: 0 });
    m.colorNode = SLOTS[slot].node;
    m.lightsNode = lights([sky, sunFor(id), rim]);
    if (map && settings.relief === 'bump map') m.normalNode = bumpMap(luminance(texture(map).rgb), bumpScale);
    else if (map) m.normalNode = normalMap(texture(reliefFor(id, source)), vec2(bumpScale.mul(0.5)));
    clays.set(key, m);
  }
  return m;
}
// The optics' original material, lit like the rest of its mech.
const optics = new Map<string, THREE.MeshStandardNodeMaterial>();
function opticFor(id: string, source: THREE.MeshStandardMaterial) {
  const key = `${id}:${source.uuid}`;
  let m = optics.get(key);
  if (!m) {
    m = new THREE.MeshStandardNodeMaterial({ map: source.map, roughness: source.roughness, metalness: source.metalness, color: source.color, vertexColors: source.vertexColors }); // the lenses' tints are vertex colours
    m.lightsNode = lights([sky, sunFor(id), rim]);
    optics.set(key, m);
  }
  return m;
}
function paint(root: THREE.Object3D, slot: number, id: string) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const source = (mesh.userData.source ??= mesh.material) as THREE.MeshStandardMaterial;
    // The optics (each AT's "*_camera" material: the scope turret's lenses) keep their texture.
    const optic = settings.optics && source.name.endsWith('_camera');
    mesh.material = optic ? opticFor(id, source) : clayFor(slot, id, source);
    mesh.layers.enable(sunFor(id).userData.layer); // drawn into its own sun's shadow map
  });
}

// 000_0's idle. The ATs share the AT_* bone names, so it stands the others up too; bones a
// clip doesn't name keep their rest pose. Only this clip and the four the tumble uses ship.
const STAND = 'A000_00A';

const ids = Object.keys((await loadManifest()).models).sort();
// Each slot needs its own mech: fix up bad or repeated choices from the URL.
SLOTS.forEach(({ key }, i) => {
  const taken = SLOTS.slice(0, i).map((s) => settings[s.key]);
  if (!ids.includes(settings[key]) || taken.includes(settings[key])) settings[key] = ids.find((id) => !taken.includes(id))!;
});
// Only the six mechs on show are loaded. The tuning panel (?gui) can swap any model in, so
// with it open they all are.
const tuning = params.has('gui') && !thumbnail;
const wanted = tuning ? ids : SLOTS.map(({ key }) => settings[key]);
// Bytes so far over the expected total: a model's size is known once its download starts.
const got = new Map<string, number>(), sizes = new Map<string, number>();
let loaded = 0;
const download = () => {
  const total = [...sizes.values()].reduce((a, b) => a + b, 0) / sizes.size * wanted.length || 1;
  const share = Math.min([...got.values()].reduce((a, b) => a + b, 0) / total, 1);
  status(`Loading mechs: ${loaded} of ${wanted.length}`, 0.05 + 0.5 * share);
};
download();
const ats: AT[] = await Promise.all(wanted.map((id) => loadAT(id, (bytes, size) => {
  got.set(id, bytes);
  if (size) sizes.set(id, size);
  download();
}).then((at) => { loaded++; download(); return at; })));
const clipOf: Record<string, string> = {};
// Each mech hangs from a pivot at the middle of its posed body, so it turns on the spot.
const pivots = new Map<string, THREE.Group>();
for (const at of ats) {
  clipOf[at.id] = STAND;
  (await at.play(STAND)).timeScale = 0;
  const box = posedBox(at);
  const pivot = new THREE.Group();
  const centre = box.getCenter(new THREE.Vector3());
  pivot.userData = { home: new THREE.Vector3(), height: box.max.y - box.min.y, spin: 0, box: box.clone().translate(centre.clone().negate()) };
  at.scene.position.copy(centre).negate();
  pivot.add(at.scene);
  scene.add(pivot);
  pivots.set(at.id, pivot);
}
// A mech's bounds in its pose (skinned), at the origin; the manifest's sizes are bind-pose
// and include parts that hang lower or stick up.
function posedBox(at: AT) {
  at.mixer.update(0);
  at.scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  at.scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    mesh.computeBoundingBox();
    box.union(mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
  });
  return box;
}

// Show each slot's mech in its place, in its pattern; the rest are hidden.
function place() {
  for (const at of ats) pivots.get(at.id)!.visible = false;
  SLOTS.forEach(({ key }, i) => {
    const at = ats.find((a) => a.id === settings[key])!;
    const pivot = pivots.get(at.id)!;
    pivot.visible = true;
    pivot.rotation.y = 0;
    paint(at.scene, i, at.id);
    if (key === 'merdcModel') merdc.setSites((at.scene.userData.sites ??= sampleSites(at.scene)));
  });
  arrange();
  for (const pivot of pivots.values()) pivot.position.copy(pivot.userData.home);
  select(null, true);
  light();
}

// Click a mech and it comes forward to the middle of the view, the others step back, and
// dragging turns it. Click the background (or press Escape) to send it home; click
// another mech to swap.
let selected: string | null = null;
// The selected mech's pattern settings, in a pane of their own (one per slot, made with the GUI),
// and a line of help at the bottom.
const details: Pane[] = [];
// PREV and NEXT (or the arrow keys) step through the mechs in grid order, wrapping round.
function step(by: number) {
  if (!selected) return;
  const slot = SLOTS.findIndex(({ key }) => settings[key] === selected);
  select(settings[SLOTS[(slot + by + SLOTS.length) % SLOTS.length].key]);
}
const bar = thumbnail ? null : hint(() => step(-1), () => step(1), () => select(null));
// An upright phone has no room for the pane beside the mech: there the pane is a sheet along
// the bottom (folded to its title until opened), PREV, ALL and NEXT ride on top of it, the
// label goes across the top, and the mech is framed in the room left between them.
// A phone on its side has the height to spare least: there the sheet runs down the right,
// folded to a strip, the label goes top left with PREV, ALL and NEXT stacked under it, and
// the mech is framed between them and the sheet.
// On a desktop: three columns, the pattern pane on the left, the label in a column of the same
// width on the right, and the mech in the middle of the screen between them.
let phone = false, squat = false, desk = false, sheetOpen = false;
const COLUMN = 280, EDGE = 24; // px: the pane's column's width, and a column's margin from the edge
/** The label's column: as wide as the pane's, but narrower in a narrow window so the middle
 *  keeps 400px for the mech. */
const labelColumn = () => Math.max(140, Math.min(COLUMN, innerWidth - 3 * EDGE - COLUMN - 400 - EDGE));
/** How far a phone shrinks the selected mech's label: to fit across the top upright, and on
 *  its side, to fit above the buttons and in a column no wider than the room allows. */
function tagFit(el: HTMLElement) {
  if (desk) return Math.min(1, labelColumn() / el.offsetWidth);
  if (phone) return Math.min(1, (innerWidth - 32) / el.offsetWidth);
  const nav = document.querySelector<HTMLElement>('.bar')?.offsetHeight ?? 0;
  return Math.min(1, (innerHeight - 16 - 12 - nav - 12) / el.offsetHeight, (0.26 * innerWidth) / el.offsetWidth);
}
/** The room, in pixels, that a phone leaves the selected mech. */
function frame(id: string) {
  const H = innerHeight, W = innerWidth, slot = SLOTS.findIndex(({ key }) => settings[key] === id);
  const el = tags.get(id), pane = details[slot]?.domElement;
  el?.classList.add('big');
  if (desk) {
    const nav = document.querySelector<HTMLElement>('.bar')?.offsetHeight ?? 0;
    const side = EDGE + COLUMN + EDGE;
    const room = { left: side, right: W - 2 * EDGE - labelColumn() };
    // too narrow for the hint between PREV and NEXT: ALL instead, as on a phone
    document.body.classList.toggle('tight', room.right - room.left < 460);
    document.body.style.setProperty('--nav-x', `${(room.left + room.right) / 2}px`);
    return { ...room, top: EDGE, bottom: H - 22 - nav - 36 }; // its near parts look bigger than its bounds
  }
  if (squat) {
    const bar = document.querySelector<HTMLElement>('.bar')!.getBoundingClientRect();
    const tagW = el && !sheetOpen ? el.offsetWidth * tagFit(el) : 0;
    let sheet = 0;
    if (pane) {
      const safe = Math.max(0, parseFloat(getComputedStyle(pane).paddingRight) - 16);
      sheet = (sheetOpen ? Math.min(0.42 * W, 340) : 52) + safe;
    }
    // Folded, the mech stands in the middle of the screen, as wide as it
    // can be there without reaching the label and buttons; opened, in the middle of the room
    // the sheet leaves. A little above the middle, and clear of the edges: its near parts look
    // bigger than its bounds.
    let left = bar.left + Math.max(bar.width, tagW) + 16, right = W - sheet - 16;
    if (!sheetOpen) {
      const mid = W / 2, half = Math.min(mid - left, right - mid);
      left = mid - half;
      right = mid + half;
    }
    return { left, right, top: 12, bottom: H - 34 };
  }
  // with the sheet open, the label makes way so the mech stays big enough to see the pattern change
  const top = el && !sheetOpen ? 16 + el.offsetHeight * tagFit(el) + 14 : 16;
  let sheet = 0;
  if (pane) {
    const safe = Math.max(0, parseFloat(getComputedStyle(pane).paddingBottom) - 16);
    sheet = sheetOpen ? Math.min(0.58 * H, pane.scrollHeight) : 56 + safe;
  }
  document.body.style.setProperty('--sheet', `${sheet}px`);
  const nav = document.querySelector<HTMLElement>('.bar')?.offsetHeight ?? 0;
  return { left: 12, right: W - 12, top, bottom: H - sheet - 12 - nav - 14 };
}
function select(id: string | null, now = false) {
  selected = id;
  if (!id) sheetOpen = false;
  const slot = SLOTS.findIndex(({ key }) => settings[key] === id);
  details.forEach((pane, i) => { pane.show(i === slot); pane.fold(sheetOpen); });
  bar?.say(id ? 'Drag to turn · Esc to go back' : 'Click a mech to look closer');
  bar?.nav(!!id);
  // The selected mech first: on a phone it can go a long way back to fit above the open
  // sheet, and the rest stay further back still, behind it.
  let behind = -4;
  for (const [key, pivot] of [...pivots].sort(([a]) => (a === id ? -1 : 1))) {
    const target = pivot.userData.target ??= new THREE.Vector3();
    if (key === id && (phone || squat || desk)) {
      // As big as fits the room between the label and the bar, turned any way round.
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const { left, right, top, bottom } = frame(id), box = pivot.userData.box;
      const ppm = Math.min((bottom - top) / pivot.userData.height, (right - left) / Math.max(box.max.x - box.min.x, box.max.z - box.min.z)); // px a metre
      target.set(camera.position.x + ((left + right) / 2 - innerWidth / 2) / ppm, camera.position.y - ((top + bottom) / 2 - innerHeight / 2) / ppm, camera.position.z - innerHeight / (2 * tan * ppm));
      behind = Math.min(behind, target.z - 4);
    } else if (key === id) {
      // Close enough that it fills most of the view's height.
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const away = Math.max(pivot.userData.height / (0.82 * 2 * tan), 4 / (tan * camera.aspect));
      // Centred in the room the pattern pane leaves on the right.
      const pane = thumbnail ? 0 : 296; // px: the pane's width and margin
      target.set((pane / 2) * (2 * away * tan) / innerHeight, GRID.y, camera.position.z - away);
    } else target.copy(pivot.userData.home).setZ(id ? behind : 0);
    if (now) pivot.position.copy(target);
  }
  renderer.domElement.style.cursor = id ? 'grab' : '';
}
// Who the mechs are: designation, name, katakana and nickname, from the PS2 game's wiki
// (and Andrew, for the Order Buckler's designation and the Ecrevisse).
const MECHA: Record<string, Mecha> = {
  '000_0': { no: 'ATM-09-ST', name: 'Scopedog', kana: 'スコープドッグ', aka: '“Sukotako” (スコタコ)' },
  '024_0': { no: 'XATH-P-RSC', name: 'Bloodsucker', kana: 'ブラッドサッカー', aka: '“Chisaka” (血サカ)' },
  '020_0': { no: 'B·ATH-XX', name: 'Ecrevisse', kana: 'エクルビス', aka: '“Crayfish” (ザリガニ)' },
  '017_0': { no: 'BATM-03', name: 'Fatty', kana: 'ファッティー', aka: '“Frogger” (フロッガー)' },
  '027_0': { no: 'X-ATH-11TC', name: 'Order Buckler', kana: 'オーデルバックラー', aka: '“Custom Erdspinne” (エルドスピーネ改)' },
  '016_0': { no: 'ATH-Q64', name: 'Berserga WP', kana: 'ベルゼルガWP', aka: '“Beru” (ベル)' },
};
// Their labels float with them: under each mech in the grid, and big beside the selected one.
const tags = new Map<string, HTMLElement>();
if (!thumbnail) for (const id of pivots.keys()) if (MECHA[id]) tags.set(id, tag(MECHA[id]));
const anchor = new THREE.Vector3();
// Where the grid puts the mechs. On a desktop: rows of three, filled left to right, the whole
// grid centred, framed by fit(). On a phone that leaves the mechs small and the labels, which
// are sized in pixels, crowding them and the hint, so on a small screen the grid is laid out
// in pixels instead: whichever of 2×3, 3×2 and 6×1 makes the mechs biggest in the window
// (2×3 upright, 6×1 on its side), each row of mechs with its labels under it, the labels
// scaled down to fit their column, and all of it clear of the hint at the bottom.
const DESKTOP = { ...GRID };
const layout = { tagScale: 1, labelY: -2.5 };
let hintHeight = 0;
function arrange() {
  const shown = SLOTS.map(({ key }) => pivots.get(settings[key])!);
  const W = innerWidth, H = innerHeight;
  phone = !thumbnail && W < H && W < 900; // a tablet held upright too: three columns don't fit
  squat = !thumbnail && W >= H && H < 500;
  desk = !thumbnail && !phone && !squat;
  document.body.classList.toggle('desk', desk);
  document.body.classList.toggle('phone', phone);
  document.body.classList.toggle('squat', squat);
  let cols = 3, rows = 2, pitchX = 3.6, pitchY = 5.4, top = (rows - 1) / 2 * pitchY; // metres
  if (Math.min(W, H) >= 500 || thumbnail || !W || !H) {
    Object.assign(GRID, DESKTOP);
    layout.tagScale = 1;
    layout.labelY = -2.5;
    fit();
  } else {
    const tall = Math.max(...shown.map((p) => p.userData.height)); // metres
    const wide = Math.max(...shown.map((p) => p.userData.box.max.x - p.userData.box.min.x)) + 0.3;
    const small = [...tags.values()].filter((el) => !el.classList.contains('big'));
    const tagW = Math.max(1, ...small.map((el) => el.offsetWidth)), tagH = Math.max(0, ...small.map((el) => el.offsetHeight));
    const hintEl = document.querySelector<HTMLElement>('.hint');
    if (hintEl?.offsetHeight) hintHeight = hintEl.getBoundingClientRect().height; // the bar as the grid shows it, even while a mech is selected
    const barTop = H - 22 - hintHeight;
    const TOP = 14, SIDE = 8, GAP = 6, ROW = 12, room = Math.min(barTop, H) - 12 - TOP; // px
    let best = { scale: 0, cols: 3, rows: 2, k: 1 };
    for (const [c, r] of [[2, 3], [3, 2], [6, 1]]) {
      const colPx = (W - 2 * SIDE) / c;
      const k = Math.min(1, (colPx - 6) / tagW);
      const scale = Math.min(colPx / wide, ((room + ROW) / r - ROW - GAP - tagH * k) / tall); // px a metre
      if (scale > best.scale) best = { scale, cols: c, rows: r, k };
    }
    ({ cols, rows } = best);
    const px = best.scale, rowPx = tall * px + GAP + tagH * best.k + ROW;
    // the camera at the distance where a metre at the grid is px pixels, looking at its middle
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.position.set(0, 0, H / (2 * tan * px));
    camera.lookAt(0, 0, 0);
    GRID.y = 0;
    pitchX = (W - 2 * SIDE) / cols / px;
    pitchY = rowPx / px;
    const first = TOP + (room + ROW - rows * rowPx) / 2 + (tall * px) / 2; // px down to the first row's middle
    top = (H / 2 - first) / px;
    layout.tagScale = best.k;
    layout.labelY = -tall / 2 - GAP / px;
  }
  shown.forEach((pivot, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    pivot.userData.home.set((col - (cols - 1) / 2) * pitchX, top - row * pitchY, 0);
  });
}
function label() {
  for (const [id, el] of tags) {
    const pivot = pivots.get(id)!;
    const big = id === selected;
    el.classList.toggle('big', big);
    el.classList.toggle('gone', !pivot.visible || (!!selected && !big) || (big && (phone || squat) && sheetOpen));
    // Grid: centred under the feet. Selected: beside the shoulder, to the right.
    const h = pivot.userData.height / 2, w = pivot.userData.box.max.x;
    anchor.set(big ? w + 0.4 : 0, big ? h * 0.7 : layout.labelY, 0).add(pivot.position).project(camera); // the grid's labels line up along each row
    const x = (anchor.x + 1) / 2 * innerWidth, y = (1 - anchor.y) / 2 * innerHeight;
    // The big label shrinks to fit the room between the mech and the window's right edge.
    const fit = big ? Math.min(1, (innerWidth - x - 24) / el.offsetWidth) : 1;
    if (big && phone) el.style.transform = `translate(16px, 16px) scale(${tagFit(el)})`; // across the top
    else if (big && desk) el.style.transform = `translate(${innerWidth - EDGE - labelColumn()}px, ${EDGE}px) scale(${tagFit(el)})`; // its own column, level with the pane
    else if (big && squat) el.style.transform = `translate(${document.querySelector('.bar')!.getBoundingClientRect().left}px, 16px) scale(${tagFit(el)})`; // top left, over the buttons
    else el.style.transform = big ? `translate(${x}px, ${y}px) scale(${Math.max(fit, 0.3)})` : `translate(${x}px, ${y}px) scale(${layout.tagScale}) translateX(-50%)`;
  }
}

const raycaster = new THREE.Raycaster();
function mechAt(e: PointerEvent) {
  const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const shown = [...pivots.values()].filter((p) => p.visible);
  const hit = raycaster.intersectObjects(shown, true)[0];
  if (hit) {
    for (const [id, pivot] of pivots) {
      let o: THREE.Object3D | null = hit.object;
      while (o && o !== pivot) o = o.parent;
      if (o) return id;
    }
  }
  // Missed the armour (between an arm and the body, say): an unselected mech's bounds still
  // count, so it's easy to pick. The selected one needs a real hit, so the gaps round it
  // still send it home.
  return inBounds(false);
}
/** The nearest mech whose posed bounds the raycaster's ray goes through (cheap: no skinning). */
function inBounds(withSelected: boolean) {
  let best: string | null = null, nearest = Infinity;
  const ray = new THREE.Ray(), at = new THREE.Vector3();
  for (const [id, pivot] of pivots) {
    if (!pivot.visible || (id === selected && !withSelected)) continue;
    ray.copy(raycaster.ray).applyMatrix4(pivot.matrixWorld.clone().invert());
    if (ray.intersectBox(pivot.userData.box, at) && at.applyMatrix4(pivot.matrixWorld).distanceTo(raycaster.ray.origin) < nearest) {
      nearest = at.distanceTo(raycaster.ray.origin);
      best = id;
    }
  }
  return best;
}
const drag = { down: false, moved: 0, x: 0, t: 0 };
const canvas = renderer.domElement;
canvas.style.touchAction = 'none';
canvas.addEventListener('pointerdown', (e) => {
  Object.assign(drag, { down: true, moved: 0, x: e.clientX, t: performance.now() });
  canvas.setPointerCapture(e.pointerId);
  if (selected) { pivots.get(selected)!.userData.spin = 0; canvas.style.cursor = 'grabbing'; }
});
// The cursor: a pointer over a mech you can click, a hand while one is selected (drag
// anywhere to turn it). Hovering tests the mechs' bounds only, which is cheap enough for
// every move.
function hover(e: PointerEvent) {
  raycaster.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const over = inBounds(true);
  canvas.style.cursor = over && over !== selected ? 'pointer' : selected ? 'grab' : '';
}
canvas.addEventListener('pointermove', (e) => {
  if (!drag.down) return hover(e);
  const dx = e.clientX - drag.x, now = performance.now();
  drag.moved += Math.abs(dx);
  drag.x = e.clientX;
  if (!selected || falling.has(selected)) return;
  const pivot = pivots.get(selected)!;
  const turn = (dx / innerWidth) * Math.PI * 2;
  pivot.rotation.y += turn;
  pivot.userData.spin = turn / Math.max((now - drag.t) / 1000, 1 / 120); // radians a second, for the coast
  drag.t = now;
});
canvas.addEventListener('pointerup', (e) => {
  if (!drag.down) return;
  drag.down = false;
  hover(e);
  if (performance.now() - drag.t > 80 && selected) pivots.get(selected)!.userData.spin = 0; // held still before letting go
  if (selected && Math.abs(pivots.get(selected)!.userData.spin) > DIZZY) pivots.get(selected)!.userData.dizzy = true;
  if (drag.moved > 5) return; // a drag, not a click
  const id = mechAt(e);
  if (id !== selected) select(id);
});
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest?.('select, input')) return; // the pane's own controls use these keys
  if (e.key === 'Escape') select(null);
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
});
// Each frame: ease every mech toward where it belongs, coast a released spin to a stop,
// and turn a mech going home back to face front. Their suns follow them.
function settle(dt: number) {
  const ease = 1 - Math.exp(-dt * 6);
  for (const [id, pivot] of pivots) {
    if (!pivot.visible) continue;
    pivot.position.lerp(pivot.userData.target, ease);
    if (falling.has(id)) {
      // a tumbling mech holds its heading, even if you click away
    } else if (id === selected) {
      if (!drag.down) {
        pivot.rotation.y += pivot.userData.spin * dt;
        pivot.userData.spin *= Math.exp(-dt * 3);
      }
      if (pivot.userData.dizzy && Math.abs(pivot.userData.spin) < 5) { pivot.userData.dizzy = false; tumble(id); }
    } else if (pivot.rotation.y) {
      const r = THREE.MathUtils.euclideanModulo(pivot.rotation.y + Math.PI, Math.PI * 2) - Math.PI; // shortest way round
      pivot.rotation.y = Math.abs(r) < 1e-3 ? 0 : r * (1 - ease);
    }
    sunFor(id).userData.centre.copy(pivot.position);
  }
  for (const id of falling) floor(id);
  if (selected) focus.value = camera.position.z - pivots.get(selected)!.position.z;
  bokeh.value += ((selected ? settings.blur : 0) - bokeh.value) * ease;
  blurIfNeeded();
  haze.value += ((selected ? settings.fog : 0) - haze.value) * ease;
  light();
}
// Easter egg: fling the selected mech round hard enough and, once the spin runs down, it
// staggers, goes over backwards, lies there a moment and climbs back up. The clips are
// 000_0's (knocked over backwards, then flat on its back (E300), then up onto one knee, then from the knee to standing);
// the ATs share the AT_* bone names.
const DIZZY = 14; // radians a second at release: a quick flick, not a turn
// The backwards fall leaves the body level at hip height, held up by the knees, for most of a
// second before it would land, so it's cut short at CUT seconds and goes straight into lying flat.
const FALL = ['E102_04A', 'E300_00A'], CUT = 0.85, GET_UP = ['D100_00A', 'D102_00A'];
const falling = new Set<string>();
function finished(at: AT, action: THREE.AnimationAction) {
  return new Promise<void>((done) => {
    const end = (e: { action: THREE.AnimationAction }) => {
      if (e.action !== action) return;
      at.mixer.removeEventListener('finished', end);
      done();
    };
    at.mixer.addEventListener('finished', end);
  });
}
// The clips don't agree on where the floor is: the fall goes over without coming down (it
// ends 1.2 m in the air) and the lying and get-up clips sit up to a metre below it. So for
// each mech, once, every clip in the sequence is sampled frame by frame for how far the body
// has to move to put its lowest point on the floor it stood on, and that curve is smoothed.
// While tumbling, the height is those curves blended by the clips' weights, so the body
// follows the animation smoothly instead of chasing whichever limb is lowest.
const heights = new Map<string, Map<THREE.AnimationClip, number[]>>(); // id -> clip -> height per frame
// Contact is judged on the legs only (thigh, knee, calf, foot, toe): a backpack or a spike
// that sticks out further shouldn't hold the mech up off the floor.
const LEG = /_(Thigh|Knee|Calf|Leg|Foot|Toe)/;
const legVertices = new WeakMap<THREE.SkinnedMesh, number[]>();
function legsOf(mesh: THREE.SkinnedMesh) {
  let list = legVertices.get(mesh);
  if (!list) {
    list = [];
    const index = mesh.geometry.attributes.skinIndex, weight = mesh.geometry.attributes.skinWeight;
    for (let i = 0; i < index.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, best)) best = k;
      const bone = mesh.skeleton.bones[index.getComponent(i, best)];
      if (LEG.test(bone.userData.name ?? bone.name)) list.push(i);
    }
    legVertices.set(mesh, list);
  }
  return list;
}
const point = new THREE.Vector3();
function lift(at: AT, pivot: THREE.Group) { // how far up to move the body in its current pose
  at.scene.updateMatrixWorld(true);
  let bottom = Infinity;
  at.scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    for (const i of legsOf(mesh)) bottom = Math.min(bottom, mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).y);
  });
  if (bottom === Infinity) return 0;
  return pivot.userData.box.min.y - (bottom - pivot.position.y);
}
async function measure(at: AT, pivot: THREE.Group, names: string[]) {
  const curves = new Map<THREE.AnimationClip, number[]>();
  for (const name of names) {
    const clip = await at.loadClip(name);
    if (curves.has(clip)) continue;
    at.mixer.stopAllAction();
    const action = at.mixer.clipAction(clip).reset().play();
    action.timeScale = 0;
    const raw: number[] = [];
    for (let f = 0, n = Math.max(1, Math.round(clip.duration * 30)); f <= n; f++) {
      action.time = (f / n) * clip.duration;
      at.mixer.update(0);
      raw.push(lift(at, pivot));
    }
    action.stop();
    action.timeScale = 1; // play() doesn't reset it
    // a moving average over a third of a second, so the body doesn't twitch with each limb
    curves.set(clip, raw.map((_, i) => {
      const near = raw.slice(Math.max(0, i - 5), i + 6);
      return near.reduce((a, b) => a + b, 0) / near.length;
    }));
  }
  // measured against the legs in the mech's own pose, so standing again needs no shift
  const zero = curves.get(await at.loadClip(names[names.length - 1]))![0];
  for (const curve of curves.values()) curve.forEach((v, i) => { curve[i] = v - zero; });
  return curves;
}
function floor(id: string) {
  const at = ats.find((a) => a.id === id)!, curves = heights.get(id);
  if (!curves) return; // still measuring
  let sum = 0, weight = 0;
  for (const [clip, curve] of curves) {
    const action = at.mixer.existingAction(clip);
    const w = action?.getEffectiveWeight();
    if (!action || !w) continue;
    const f = THREE.MathUtils.clamp(action.time / action.getClip().duration, 0, 1) * (curve.length - 1);
    const i = Math.floor(f), k = f - i;
    sum += w * (curve[i] * (1 - k) + (curve[Math.min(i + 1, curve.length - 1)]) * k);
    weight += w;
  }
  at.scene.position.y = pivots.get(id)!.userData.rest + (weight ? sum / weight : 0);
}

// Pauses that run on the animation clock, so they slow down and step with it.
const timers = new Set<{ left: number; done: () => void }>();
const wait = (seconds: number) => new Promise<void>((done) => { timers.add({ left: seconds, done }); });
// and conditions checked once a frame
const watches = new Set<{ test: () => boolean; done: () => void }>();
const until = (test: () => boolean) => new Promise<void>((done) => { watches.add({ test, done }); });

async function tumble(id: string) {
  const at = ats.find((a) => a.id === id)!;
  if (falling.has(id)) return;
  falling.add(id);
  // Stop the spin; it goes over whichever way it's facing, where it stands.
  const pivot = pivots.get(id)!;
  pivot.userData.spin = 0;
  pivot.userData.rest = at.scene.position.y;
  if (!heights.has(id)) {
    const r = pivot.rotation.y;
    pivot.rotation.y = 0; pivot.updateMatrixWorld(true);
    heights.set(id, await measure(at, pivot, [...FALL, ...GET_UP, clipOf[id]]));
    pivot.rotation.y = r;
    (await at.play(clipOf[id])).timeScale = clipOf[id] === STAND ? 0 : 1; // back to its pose
  }
  const over = await at.play(FALL[0], { loop: false, fade: 0.15 });
  await until(() => over.time >= CUT);
  await finished(at, await at.play(FALL[1], { loop: false, fade: 0.25 }));
  await wait(0.7); // down and out
  for (const [i, name] of GET_UP.entries()) {
    const up = await at.play(name, { loop: false, fade: i ? 0.1 : 0.3 });
    up.timeScale = 0.6; // a heavy machine getting up
    await finished(at, up);
  }
  (await at.play(clipOf[id], { fade: 0.5 })).timeScale = clipOf[id] === STAND ? 0 : 1;
  await wait(0.6); // let the stand fade in on the floor
  falling.delete(id);
  at.scene.position.y = pivot.userData.rest;
}

type SlotKey = (typeof SLOTS)[number]['key'];
// The relief maps download while the shaders build (below), which needs only the textures,
// not their pictures; the status counts them only if they're still coming once that's done.
let reliefWait = false;
reliefLoading.onProgress = (_url, done, total) => { if (reliefWait) status(`Loading surface detail: ${done} of ${total}`, 0.9 + 0.08 * done / total); };
const reliefsReady = new Promise<void>((done) => { reliefLoading.onLoad = done; });
place();
// The labels' size, which the phone layout goes by, changes once their fonts are in.
document.fonts.ready.then(() => { arrange(); select(selected); });

// A line on each pattern, under its name in the pane.
const ABOUT: Record<string, string> = {
  'reaction diffusion': 'Grown live on the armour by a reaction-diffusion simulation, then split into camouflage colours.',
  barracuda: 'Swedish army pattern: broad angular patches, with small dots crowded along the seams to break up the edges.',
  dazzle: 'First World War ship dazzle: bold stripes in shifting directions, to confuse rather than hide.',
  'dual-tex': 'US Army 1970s test pattern: big blotches built out of square pixels, with a fine texture on top.',
  lozenge: 'German First World War lozenge print: tiled irregular polygons in four or five colours.',
  MERDC: 'US Army vehicle scheme, 1975 to 1985: two broad colours, slivers of a third along the seams and black three-armed marks.',
};
// The lil-gui tuning panel (models, lighting, relief) is a development aid: it and its
// library load only with ?gui. Without it the same set-up code talks to a stand-in that
// swallows every call, so the patterns' own panes are still built.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nothing: any = new Proxy(function () {}, { get: () => nothing, apply: () => nothing });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const gui: any = thumbnail ? null
  : tuning ? new (await import('three/addons/libs/lil-gui.module.min.js')).default({ title: 'camo' }).close() // closed, so it doesn't cover the right-hand column
  : nothing;
if (gui) {
  // A pattern's pane sits on the left, out of the way of the mech in the middle.
  const detail = (slot: number, title: string) => {
    const pane = new Pane(title, ABOUT[title]);
    pane.onFold = (open) => { if (!phone && !squat) return; sheetOpen = open; select(selected); };
    details[slot] = pane;
    return pane;
  };
  // Which mech wears which pattern stays in the main panel: changing it sends the mech home.
  const models = gui.addFolder('models');
  // Picking a mech another slot is showing swaps the two.
  const pickers: { updateDisplay(): unknown }[] = [];
  const previous = Object.fromEntries(SLOTS.map(({ key }) => [key, settings[key]])) as Record<SlotKey, string>;
  const pick = (key: SlotKey) => (id: string) => {
    for (const { key: other } of SLOTS) if (other !== key && settings[other] === id) settings[other] = previous[key];
    for (const { key: k } of SLOTS) previous[k] = settings[k];
    for (const c of pickers) c.updateDisplay();
    place();
  };
  const sim = detail(0, 'reaction diffusion');
  pickers.push(models.add(settings, 'rdModel', ids).name('reaction diffusion').onChange(pick('rdModel')));
  const feed = sim.add(settings, 'feed', 0.01, 0.1, 0.0005).onChange((v: number) => { rd.feed.value = v; });
  const kill = sim.add(settings, 'kill', 0.04, 0.075, 0.0005).onChange((v: number) => { rd.kill.value = v; });
  sim.add(settings, 'pattern', Object.keys(PRESETS)).onChange((name: string) => {
    feed.setValue(PRESETS[name][0]);
    kill.setValue(PRESETS[name][1]);
    rd.reseed(); // start the new pattern from scratch rather than morphing the old one
  });
  sim.add(settings, 'speed', 0, 100, 2);
  sim.add({ reseed: () => rd.reseed() }, 'reseed').name('redraw');
  sim.add(settings, 'palette', Object.keys(PALETTES)).onChange((name: string) => camo.palette(name));
  sim.add(settings, 'tile', 1, 30, 0.1).name('tile (m)').onChange((v: number) => { camo.tile.value = v; });
  sim.add(settings, 'threshold', 0.02, 0.5, 0.005).onChange((v: number) => { camo.threshold.value = v; });
  const bar = detail(1, 'barracuda');
  pickers.push(models.add(settings, 'barracudaModel', ids).name('barracuda').onChange(pick('barracudaModel')));
  bar.add(settings, 'patchSize', 0.2, 3, 0.05).name('patch size (m)').onChange((v: number) => { barracuda.patchSize.value = v; });
  bar.add(settings, 'dotSpacing', 0.05, 1, 0.01).name('dot spacing (m)').onChange((v: number) => { barracuda.dotSpacing.value = v; });
  bar.add(settings, 'dotSize', 0.05, 0.5, 0.01).name('dot size').onChange((v: number) => { barracuda.dotSize.value = v; });
  bar.add(settings, 'dotDensity', 0, 1, 0.01).name('dot density').onChange((v: number) => { barracuda.dotDensity.value = v; });
  bar.add(settings, 'seam', 0.05, 1, 0.01).name('seam width (m)').onChange((v: number) => { barracuda.seam.value = v; });
  bar.add(settings, 'stray', 0, 1, 0.01).name('stray dots').onChange((v: number) => { barracuda.stray.value = v; });
  bar.add(settings, 'cluster', 0.2, 4, 0.05).name('dot clusters (m)').onChange((v: number) => { barracuda.cluster.value = v; });
  bar.add({ reseed: () => { barracuda.seed.value = Math.floor(Math.random() * 1000) * 13.7; } }, 'reseed').name('redraw');
  const daz = detail(2, 'dazzle');
  pickers.push(models.add(settings, 'dazzleModel', ids).name('dazzle').onChange(pick('dazzleModel')));
  daz.add(settings, 'regionSize', 0.3, 4, 0.05).name('region size (m)').onChange((v: number) => { dazzle.regionSize.value = v; });
  daz.add(settings, 'stripeWidth', 0.02, 0.5, 0.005).name('stripe width (m)').onChange((v: number) => { dazzle.stripeWidth.value = v; });
  daz.add(settings, 'flat', 0, 1, 0.01).name('flat regions').onChange((v: number) => { dazzle.flat.value = v; });
  daz.add({ reseed: () => { dazzle.seed.value = Math.floor(Math.random() * 1000) * 13.7; } }, 'reseed').name('redraw');
  const dt = detail(3, 'dual-tex');
  pickers.push(models.add(settings, 'dualtexModel', ids).name('dual-tex').onChange(pick('dualtexModel')));
  dt.add(settings, 'pixel', 0.02, 0.3, 0.005).name('pixel (m)').onChange((v: number) => { dualtex.pixel.value = v; });
  dt.add(settings, 'blotch', 0.3, 4, 0.05).name('blotch size (m)').onChange((v: number) => { dualtex.blotch.value = v; });
  dt.add(settings, 'scatter', 0, 1, 0.01).name('micro texture').onChange((v: number) => { dualtex.scatter.value = v; });
  dt.add({ reseed: () => { dualtex.seed.value = Math.floor(Math.random() * 1000) * 13.7; } }, 'reseed').name('redraw');
  const lz = detail(4, 'lozenge');
  pickers.push(models.add(settings, 'lozengeModel', ids).name('lozenge').onChange(pick('lozengeModel')));
  lz.add(settings, 'lozengeSize', 0.05, 1, 0.01).name('polygon size (m)').onChange((v: number) => { lozenge.size.value = v; });
  lz.add(settings, 'stretch', 0.5, 3, 0.05).onChange((v: number) => { lozenge.stretch.value = v; });
  lz.add({ reseed: () => { lozenge.seed.value = Math.floor(Math.random() * 1000) * 13.7; } }, 'reseed').name('redraw');
  const md = detail(5, 'MERDC');
  pickers.push(models.add(settings, 'merdcModel', ids).name('MERDC').onChange(pick('merdcModel')));
  md.add(settings, 'merdcPalette', Object.keys(MERDC_PALETTES)).name('palette').onChange((v: string) => merdc.setPalette(v as MerdcPalette));
  md.add(settings, 'merdcSize', 0.3, 5, 0.05).name('patch size (m)').onChange((v: number) => { merdc.size.value = v; });
  md.add(settings, 'warp', 0, 2, 0.01).onChange((v: number) => { merdc.warp.value = v; });
  md.add(settings, 'sliverWidth', 0, 2, 0.01).name('sliver width').onChange((v: number) => { merdc.sliverWidth.value = v; });
  md.add(settings, 'sliverAmount', 0, 0.5, 0.005).name('sliver amount').onChange((v: number) => { merdc.sliverAmount.value = v; });
  md.add(settings, 'blackSize', 0, 1, 0.01).name('black size (m)').onChange((v: number) => { merdc.blackSize.value = v; });
  md.add(settings, 'blackAmount', 0, 3, 0.01).name('black amount').onChange((v: number) => { merdc.blackAmount.value = v; });
  md.add({ reseed: () => { merdc.seed.value = Math.random() * 100; } }, 'reseed').name('redraw');
  const flatColour = { colour: settings.background === 'gradient' ? '#c8d0d8' : settings.background, gradient: settings.background === 'gradient' };
  const setBackdrop = () => { settings.background = flatColour.gradient ? 'gradient' : flatColour.colour; backdrop(); };
  gui.add(flatColour, 'gradient').name('gradient background').onChange(setBackdrop);
  gui.addColor(flatColour, 'colour').name('flat background').onChange(setBackdrop);
  gui.add(settings, 'relief', ['deepbump normals', 'bump map']).onChange(place);
  gui.add(settings, 'bump', 0, 4, 0.05).name('relief depth').onChange((v: number) => { bumpScale.value = v; });
}

// The swatch: the selected pattern on a flat 3 m square, drawn unlit into a small target
// and copied into the pane (a target isn't converted for the screen, so it's done here). MERDC gets its own copy of the pattern, with black sites
// scattered over the square instead of the mech.
const SWATCH = 256;
const swatchTarget = new THREE.RenderTarget(SWATCH, SWATCH);
const swatchScene = new THREE.Scene();
const swatchCamera = new THREE.OrthographicCamera(-150, 150, 150, -150, 1, 100); // centimetres, like the mechs
swatchCamera.position.z = 50;
// Off z = 0, where barracuda's grid of dot spheres has its cell walls and few dots reach.
const swatchSquare = new THREE.PlaneGeometry(300, 300).translate(0, 0, 13);
const merdcSwatch = merdc.another();
const swatches = SLOTS.map(({ key, node }) => {
  const mesh = new THREE.Mesh(swatchSquare, new THREE.MeshBasicNodeMaterial({ colorNode: workingToColorSpace(key === 'merdcModel' ? merdcSwatch.node : node, THREE.SRGBColorSpace) }));
  mesh.visible = false;
  swatchScene.add(mesh);
  return mesh;
});
merdcSwatch.setSites(sampleSites(swatches[SLOTS.findIndex(({ key }) => key === 'merdcModel')]));
let swatchBusy = false;
async function drawSwatch() {
  const slot = SLOTS.findIndex(({ key }) => settings[key] === selected);
  const canvas = details[slot]?.swatch;
  if (!canvas || swatchBusy) return;
  swatchBusy = true;
  swatches.forEach((m, i) => { m.visible = i === slot; });
  renderer.setRenderTarget(swatchTarget);
  renderer.render(swatchScene, swatchCamera);
  renderer.setRenderTarget(null);
  const pixels = await renderer.readRenderTargetPixelsAsync(swatchTarget, 0, 0, SWATCH, SWATCH) as Uint8Array;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, SWATCH * SWATCH * 4), SWATCH, SWATCH), 0, 0);
  swatchBusy = false;
}

// Ambient occlusion and temporal anti-aliasing, as in Kitbash: a depth and normal prepass
// feeds GTAO, which darkens only the sky light (the armour's crevices hide it); then TRAA
// blends frames over time, smoothing the edges and the AO's noise.
const prepass = pass(scene, camera);
prepass.transparent = false;
prepass.setMRT(mrt({ output: packNormalToRGB(normalView) }));
const prepassNormal = sample((uv) => unpackRGBToNormal(prepass.getTextureNode().sample(uv)));
const occlusion = gtao(prepass.getTextureNode('depth'), prepassNormal, camera);
occlusion.resolutionScale = 0.5;
occlusion.useTemporalFiltering = true;
occlusion.radius.value = settings.aoRadius;
occlusion.scale.value = settings.aoStrength;
const scenePass = pass(scene, camera);
scenePass.setMRT(mrt({ output, velocity }));
const lit = scenePass.getTextureNode('output');
const aoContext = builtinAOContext(occlusion.getTextureNode().sample(screenUV).r);
const pipeline = new THREE.RenderPipeline(renderer);
// Then depth of field, focused on the selected mech, so the ones behind it go soft. With
// nothing selected the bokeh eases to nothing and the grid is sharp.
const focus = uniform(20), bokeh = uniform(0), focusRange = uniform(3);
// And haze: past the selected mech, everything fades toward the backdrop's gradient.
const haze = uniform(0);
const far = smoothstep(focus.add(2), focus.add(8), scenePass.getViewZNode().negate());
const hazed = mix(lit.rgb, gradient, far.mul(haze));
const smooth = traa(vec4(hazed, lit.a), scenePass.getTextureNode('depth'), scenePass.getTextureNode('velocity'), camera);
// three's depth of field blends in a half-resolution copy wherever a mech is away from the
// focus, even with no bokeh, which left the whole grid at half resolution. So with nothing
// selected it's left out altogether (fewer passes, too). As the bokeh eases in or out, the
// distance it takes to go out of focus widens toward infinity, so the blur fades to nothing
// before it's dropped and grows from nothing when it's put back: no jump either way. It
// comes after TRAA, so TRAA's history doesn't see the switch.
const blurred = dof(smooth, scenePass.getViewZNode(), focus, focusRange, bokeh);
let blurring = false;
function blurIfNeeded() {
  const k = settings.blur > 0 ? bokeh.value / settings.blur : 0; // how far the bokeh has eased in
  focusRange.value = 3 / Math.max(k, 0.002);
  if (k > 0.002 === blurring) return;
  blurring = !blurring;
  pipeline.outputNode = blurring ? blurred : smooth;
  pipeline.needsUpdate = true;
}
pipeline.outputNode = smooth;
function applyAO() {
  scenePass.contextNode = settings.ao ? aoContext : null;
  pipeline.needsUpdate = true;
}
applyAO();
if (gui) {
  const lights = gui.addFolder('lighting');
  lights.add(settings, 'sky', 0, 6, 0.05).onChange(light);
  lights.add(settings, 'sun', 0, 8, 0.05).onChange(light);
  lights.add(settings, 'sunTurn', -180, 180, 1).name('sun turn (°)').onChange(light);
  lights.add(settings, 'sunHeight', 0, 90, 1).name('sun height (°)').onChange(light);
  lights.add(settings, 'rim', 0, 8, 0.05).name('rim light').onChange(light);
  lights.add(settings, 'shadows').onChange(light);
  lights.add(settings, 'roughness', 0.2, 1, 0.01).onChange((v: number) => { for (const m of clays.values()) m.roughness = v; });
  lights.add(settings, 'blur', 0, 8, 0.1).name('background blur');
  lights.add(settings, 'fog', 0, 1, 0.01).name('background fog');
  const shade = gui.addFolder('ambient occlusion');
  shade.add(settings, 'ao').name('on').onChange(applyAO);
  shade.add(settings, 'aoRadius', 0.05, 2, 0.01).name('radius').onChange((v: number) => { occlusion.radius.value = v; });
  shade.add(settings, 'aoStrength', 0, 4, 0.05).name('strength').onChange((v: number) => { occlusion.scale.value = v; });
}

// Fit to the window, also when it opened at no size (a hidden tab) and grew without a
// resize event.
const size = new THREE.Vector2();
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  arrange();
  select(selected);
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);

// Dev aids for the tumble: floor draws a grid at the selected mech's feet; speed slows
// everything down; step advances one frame at a time (set speed 0 first).
const debug = { speed: 1, step: 0, floor: false };
const grid = new THREE.GridHelper(10, 20, 0x1b1b19, 0x6b6a63);
grid.add(new THREE.Mesh(new THREE.BoxGeometry(10, 0.03, 0.03), new THREE.MeshBasicMaterial({ color: 0xd0302a }))); // the floor line, seen edge on
// and a floor that takes the selected mech's shadow, so contact shows
const floorMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xe8e6df, roughness: 1 });
const floorPlane = new THREE.Mesh(new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2).translate(0, -0.005, 0), floorMaterial);
floorPlane.receiveShadow = true;
grid.add(floorPlane);
grid.visible = false;
scene.add(grid);
// Before the loop starts: each mech's shaders (the slow part on a phone), a mech at a time
// so the status can count them off, and then the relief maps if they're not in yet.
// compileAsync builds the shaders in short slices between frames and lets the GPU compile
// the pipelines in the background (createRenderPipelineAsync, or KHR_parallel_shader_compile
// on WebGL), so the page keeps breathing. Both passes are compiled as they'll render: the normal prepass and the lit pass.
// Then one draw with that mech alone picks up what compileAsync can't reach (its shadow map,
// and the first time round the post-processing), so even that comes a piece at a time.
{
  const shown = [...pivots.values()].filter((p) => p.visible);
  for (const [i, pivot] of shown.entries()) {
    status(`Preparing shaders: ${i + 1} of ${shown.length}`, 0.55 + 0.35 * i / shown.length);
    for (const p of shown) p.visible = p === pivot;
    await prepass.compileAsync(renderer);
    await scenePass.compileAsync(renderer);
    await nextPaint();
    pipeline.render();
  }
  for (const p of shown) p.visible = true;
  // and the depth of field's passes, drawn once now so the first click doesn't stall on them
  pipeline.outputNode = blurred;
  pipeline.needsUpdate = true;
  pipeline.render();
  pipeline.outputNode = smooth;
  pipeline.needsUpdate = true;
  if (reliefs.size) { // none with ?relief=bump
    reliefWait = true;
    status('Loading surface detail', 0.9);
    await reliefsReady;
  }
  status('Almost there', 0.98);
  await nextPaint();
}
// Each sun's shadow map draws only its own mech, and the mechs mostly stand still, so a map
// is redrawn only when its mech (where it is, how it's turned, its pose) or its sun has moved
// since the map was last drawn. The six maps were about a quarter of each frame's work for
// the CPU, which is what holds a phone back here.
const shadowPoses = new Map<string, Float64Array>();
function shadowsIfMoved() {
  for (const at of ats) {
    const pivot = pivots.get(at.id)!, sun = sunFor(at.id);
    if (!pivot.visible || !sun.castShadow) continue;
    let last = shadowPoses.get(at.id);
    if (!last) shadowPoses.set(at.id, last = new Float64Array(9 + 10 * at.bones.size).fill(NaN));
    let i = 0, moved = false;
    const take = (v: number) => { if (!(Math.abs(v - last[i]) < 1e-5)) { last[i] = v; moved = true; } i++; };
    take(pivot.position.x); take(pivot.position.y); take(pivot.position.z);
    take(pivot.rotation.x); take(pivot.rotation.y); take(pivot.rotation.z);
    take(sun.position.x - sun.target.position.x); take(sun.position.y - sun.target.position.y); take(sun.position.z - sun.target.position.z);
    for (const b of at.bones.values()) {
      take(b.quaternion.x); take(b.quaternion.y); take(b.quaternion.z); take(b.quaternion.w);
      take(b.position.x); take(b.position.y); take(b.position.z);
      take(b.scale.x); take(b.scale.y); take(b.scale.z);
    }
    if (moved) sun.shadow.needsUpdate = true;
  }
}
const clock = new THREE.Clock();
let frames = 0;
renderer.setAnimationLoop(() => {
  const real = Math.min(clock.getDelta(), 0.1);
  const dt = debug.step ? debug.step : real * debug.speed; // dev: slow motion and frame stepping
  debug.step = 0;
  for (const t of [...timers]) if ((t.left -= dt) <= 0) { timers.delete(t); t.done(); }
  for (const w of [...watches]) if (w.test()) { watches.delete(w); w.done(); }
  if (!innerWidth || !innerHeight) return; // hidden or collapsed window: nothing to draw into
  if (!renderer.getSize(size).equals({ x: innerWidth, y: innerHeight } as THREE.Vector2)) resize();
  if (!thumbnail) rd.run(Math.round(settings.speed / 2) * 2); // even, so textures[0] is the latest
  for (const at of ats) at.mixer.update(dt);
  settle(dt);
  if (debug.floor) {
    const pivot = pivots.get(selected ?? '') ?? [...pivots.values()][0];
    grid.visible = true;
    const sun = sunFor(selected ?? pivots.keys().next().value!);
    if (floorMaterial.userData.sun !== sun) { floorMaterial.userData.sun = sun; floorMaterial.lightsNode = lights([sky, sun]); floorMaterial.needsUpdate = true; }
    grid.position.set(pivot.position.x, pivot.position.y + pivot.userData.box.min.y, pivot.position.z);
  } else grid.visible = false;
  label();
  shadowsIfMoved();
  pipeline.render();
  if (selected) drawSwatch();
  if (++frames === 2) {
    document.getElementById('loading')?.classList.add('done');
    document.documentElement.dataset.thumbnailReady = 'true';
  }
});

if (import.meta.env.DEV) Object.assign(window, { ats, camera, select, merdc, rd, settings, tumble, debug });
