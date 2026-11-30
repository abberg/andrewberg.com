import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { builtinAOContext, unpackRGBToNormal, packNormalToRGB, mrt, normalView, output, pass, sample, screenUV, velocity, vec4 } from 'three/tsl';
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { CORTAONode, loadOccluders } from './cortao';
import { breakUp } from './parts';
import { makeKit, type Mount } from './kit';
import { assemble, original, random, type Placed } from './assemble';
import { checkered, striped } from './stripes';
import { Assembly, type Pose } from './physics';
import { Hoses, depth as ribDepth } from './hoses';
import { Ribbons, glow } from './ribbons';
import type { Piece } from './kit';

// ?timing measures the GPU's time for each frame, as window.gpuTime in ms.
const timing = new URLSearchParams(location.search).has('timing');
const renderer = new THREE.WebGPURenderer({ antialias: false, trackTimestamp: timing });
await renderer.init();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xd9d9d9);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-4, 6, 5);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0, 1.3, 6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.1, 0);
controls.enableDamping = true;
controls.update();

// The Hi-Nu Gundam, about 20 units tall in the game's own scale (the figure
// is shown at a tenth of that), cut up into pieces along with its beam
// rifle, beam sabres, bazooka and six fin funnels. The sabre's beam blades
// are left out: untextured, they're plain white slabs. The fin funnels fan
// out on their wings, this many degrees apart.
const funnelSplay = 15;
const files = ['hinu.glb', ...Array.from({ length: 11 }, (_, i) => `hinu-w${String(i + 1).padStart(3, '0')}.glb`)];
const keepTogether = [/^R_hand$/, /^L_hand$/, /^[LR]_funnel_Hanger$/];
const leaveOut = [/^w002_sword_/];
const mounts: Mount[] = [[/^([LR])_funnelBase0(\d)$/, 'funnelAttachAnimDmy_$10$2', name => THREE.MathUtils.degToRad(funnelSplay * (2 - Number(name.at(-1))))]];
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const scenes = await Promise.all(files.map(async file => (await loader.loadAsync(`./${file}`)).scene));
const kit = makeKit(scenes.flatMap(scene => breakUp(scene)).filter(part => !leaveOut.some(pattern => pattern.test(part.name))), keepTogether, mounts);
if (import.meta.env.DEV) Object.assign(window, { kit, camera });

// White styrene straight off the sprue, and the clear parts.
const styrene = new THREE.MeshStandardMaterial({ color: 0xf4f2ec, roughness: 0.42, metalness: 0 });
const clear = new THREE.MeshPhysicalMaterial({ color: 0xdfeef5, roughness: 0.1, transmission: 0.6, thickness: 0.5, transparent: true, opacity: 0.8 });
for (const piece of kit) for (const mesh of piece.meshes) {
  const original = mesh.material as THREE.Material;
  mesh.material = original.transparent ? clear : styrene;
  mesh.castShadow = mesh.receiveShadow = true;
}

renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.18 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const figure = new THREE.Group();
figure.scale.setScalar(0.1);
scene.add(figure);

const params = new URLSearchParams(location.search);
const setting = (name: string, fallback: number) => Number(params.get(name) ?? fallback);
const settings = { seed: setting('seed', 4486), swing: setting('swing', 61), fit: setting('fit', 3.6), bridges: setting('bridges', 0), stripes: setting('stripes', 0.15), checks: setting('checks', 0.1), match: setting('match', 0.8), attach: (['joints', 'faces', 'mixed', 'dla'].includes(params.get('attach')!) ? params.get('attach') : 'mixed') as 'joints' | 'faces' | 'mixed' | 'dla', skeleton: setting('skeleton', 0.9), exposure: setting('exposure', 6), lens: setting('lens', 20), physics: params.get('physics') !== '0', together: setting('together', 10), every: setting('every', 0), pull: setting('pull', 1.5), orbit: setting('orbit', 7), idle: setting('idle', 1.5), spin: setting('spin', 0), swirl: setting('swirl', 0), flight: setting('flight', 1.5), speed: setting('speed', 5), ao: (['gtao', 'off'].includes(params.get('ao')!) ? params.get('ao') : 'cortao') as 'cortao' | 'gtao' | 'off', aoRadius: setting('aoradius', 0.5), aoStrength: setting('aostrength', 1.5), aoTable: params.get('aotable') !== '0', aoSamples: setting('aosamples', 12), hoses: setting('hoses', 4), slack: setting('slack', 2.25), thickness: setting('thickness', 0.4), ribs: setting('ribs', 0.01), ribbons: setting('ribbons', 4), width: setting('width', 1), twist: setting('twist', 0.2), length: setting('length', 0.8), weave: setting('weave', 0.3), glow: setting('glow', 0.35), pieces: '' };
// ?thumbnail=1 (scripts/thumbnails.mjs at the root) wants the finished build, still.
const thumbnail = params.has('thumbnail');
if (thumbnail) {
  document.body.dataset.thumbnail = '';
  settings.physics = false;
}
let assembly: Assembly | undefined;
let groups: THREE.Object3D[] = [];
// How far the camera's orbit has eased up to speed, from 0 to 1.
let orbiting = 0;
// How fast it's going round: quick while the build goes together, slowing
// down once it's done.
let orbitSpeed = 0;
// While the camera's being dragged round by hand it doesn't circle.
let dragging = false;
// While the last build is blowing apart: how long since it went.
let blasting: number | undefined;
// Where the camera is easing to after a new build, rather than cutting there.
let aim: { target: THREE.Vector3; distance: number } | undefined;
// The hoses for the build, and what they hang from. While it's built up
// they lie on the ground, and each end goes up as soon as the piece it
// plugs into has landed: `hung` once the build is done. Shown still, they're simply hung.
let hoses: Hoses | undefined;
let hung = false;
let current: { placed: Placed[]; ground: number } | undefined;
// `matrices` are where the pieces will stand: the plan, unless the build has
// turned as it went up, when the hoses wait for it to finish.
const hang = (how: 'lie' | 'rise' | 'still', matrices = groups.map(group => group.matrix)) => {
  hoses?.dispose();
  hoses = undefined;
  hung = how !== 'lie';
  // The designed figure (the easter egg) goes without hoses or arrows.
  if (!current || !settings.hoses || settings.seed === designed) return;
  hoses = new Hoses(current.placed, matrices, current.ground, figure, settings, random(settings.seed * 31337 + 5), how !== 'still');
  if (how === 'rise') hoses.attach();
  if (how === 'lie') hoses.follow();
  if (how === 'still') hoses.settle();
  if (import.meta.env.DEV) Object.assign(window, { hoses });
};
// Red arrows swooping in at the finished build, drawn out once it's done.
let ribbons: Ribbons | undefined;
const tie = (how: 'draw' | 'still') => {
  ribbons?.dispose();
  ribbons = undefined;
  if (!current || !settings.ribbons || settings.seed === designed) return;
  ribbons = new Ribbons(groups, figure, camera.position, settings, random(settings.seed * 6007 + 9));
  if (how === 'draw') ribbons.start();
  else ribbons.show();
  if (import.meta.env.DEV) Object.assign(window, { ribbons });
};

// The lens as a focal length in millimetres on a full-frame camera: short is
// wide, and the camera moves in close to keep the build filling the picture,
// which stretches the near pieces and shrinks the far ones.
const fit = () => {
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(12 / settings.lens));
  camera.updateProjectionMatrix();
};
fit();

// Which pieces are striped, which checked, and which left white. The shares
// are set by "stripes" and "checks", and the patterns are laid on in patches:
// each patterned piece most likely spreads its paint to a white piece joined
// to it, so that pieces joined onto a pattern mostly carry it on, and white
// pieces mostly sit on white. "pattern match" is how likely the paint spreads
// rather than starting a new patch somewhere else.
function paintPieces(placed: Placed[], rand: () => number) {
  const kinds = placed.map(() => 'plain' as 'plain' | 'stripes' | 'checks');
  const neighbours = placed.map(() => [] as number[]);
  placed.forEach(({ parent }, i) => {
    if (parent < 0) return;
    neighbours[i].push(parent);
    neighbours[parent].push(i);
  });
  for (const kind of ['stripes', 'checks'] as const) {
    let left = Math.round(placed.length * settings[kind]);
    while (left > 0) {
      const frontier = kinds.flatMap((k, i) => (k === kind ? neighbours[i].filter(j => kinds[j] === 'plain') : []));
      const plain = kinds.flatMap((k, i) => (k === 'plain' ? [i] : []));
      if (!plain.length) break;
      const from = frontier.length && rand() < settings.match ? frontier : plain;
      kinds[from[Math.floor(rand() * from.length)]] = kind;
      left--;
    }
  }
  return kinds;
}

// `from` carries on the pieces from where the last build left them, in its
// own units, with `was` the figure's position then.
// Seed 2062 is the easter egg: the figure built the way it was designed.
const designed = 2062;
// Where the weapons that aren't mounted go in the designed figure.
// The rifle goes on the right hand's weapon bone, R_wep, as it stands in
// the pose (the rig is left posed below). The rifle runs along its z with its
// grip down its -y, and the hand's fingers run down its -y with the thumb
// towards z: a quarter turn about x puts the grip across the fist and the
// barrel out along the fingers.
const grip = new THREE.Matrix4().makeRotationX(Math.PI / 2);
const holders = (piece: Piece) => {
  const hand = scenes[0].getObjectByName('R_wep');
  if (piece.name === 'beamRifle' && hand) return hand.matrixWorld.clone().multiply(grip);
  return undefined;
};
// And it strikes the game's still pose o010: each piece moved as its bone
// moves from the bind pose into the pose. The hands are folded up again
// from their fingers as they stand in the pose, curled round the grip,
// rather than flat as they were bound.
const { posed, posedKit } = await (async () => {
  const pose: Record<string, { translation?: number[]; rotation?: number[]; scale?: number[] }> = await (await fetch('./hinu-o010.json')).json();
  const unit = scenes[0];
  unit.updateMatrixWorld(true);
  const before = new Map(kit.map(piece => [piece, piece.bone.matrixWorld.clone()]));
  unit.traverse(bone => {
    const p = pose[bone.name];
    if (p?.translation) bone.position.fromArray(p.translation);
    if (p?.rotation) bone.quaternion.fromArray(p.rotation);
    if (p?.scale) bone.scale.fromArray(p.scale);
  });
  unit.updateMatrixWorld(true);
  const posedKit = kit.map(piece => {
    if (piece.name !== 'L_hand' && piece.name !== 'R_hand') return piece;
    const into = (bone: THREE.Object3D) => piece.shift.clone().multiply(piece.bone.matrixWorld.clone().invert()).multiply(bone.matrixWorld);
    const meshes = [
      ...piece.own.map(mesh => new THREE.Mesh(mesh.geometry.clone().applyMatrix4(piece.shift), mesh.material)),
      ...piece.folds.map(({ mesh, bone }) => new THREE.Mesh(mesh.geometry.clone().applyMatrix4(into(bone)), mesh.material)),
    ];
    meshes.forEach(mesh => (mesh.name = piece.name));
    return { ...piece, meshes };
  });
  const moved = new Map<Piece, THREE.Matrix4>();
  kit.forEach((piece, i) => { if (!piece.loose) moved.set(posedKit[i], piece.bone.matrixWorld.clone().multiply(before.get(piece)!.invert()).multiply(piece.rest)); });
  return { posed: moved, posedKit };
})();

const build = (from?: Map<Piece, Pose>, was?: THREE.Vector3) => {
  figure.traverse(object => {
    const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const one of [material ?? []].flat()) if (one !== styrene && one !== clear) one.dispose();
  });
  hoses?.dispose();
  hoses = undefined;
  ribbons?.dispose();
  ribbons = undefined;
  hung = false;
  figure.clear();
  assembly?.dispose();
  assembly = undefined;
  groups = [];
  // The seed goes in the address, so a build can be shared or come back to.
  if (!thumbnail) {
    const url = new URL(location.href);
    url.searchParams.set('seed', String(settings.seed));
    history.replaceState(null, '', url);
  }
  const placed = settings.seed === designed ? original(posedKit, holders, posed) : assemble(kit, settings);
  // The stripes have their own generator, so changing them leaves the build alone.
  const rand = random(settings.seed * 7919 + 1);
  // The designed figure is left plain white, as it came.
  const kinds = settings.seed === designed ? placed.map(() => 'plain' as const) : paintPieces(placed, rand);
  placed.forEach(({ piece, matrix }, i) => {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.matrix.copy(matrix);
    const kind = kinds[i];
    const paint = kind === 'stripes' ? striped(styrene, piece, rand)
      : kind === 'checks' ? checkered(styrene, piece)
      : styrene;
    for (const mesh of piece.meshes) {
      const copy = mesh.clone();
      if (copy.material === styrene) copy.material = paint;
      group.add(copy);
    }
    figure.add(group);
    groups.push(group);
  });
  settings.pieces = `${placed.length} of ${kit.length}`;
  // Stand it on the ground, centred, and frame it.
  figure.position.set(0, 0, 0);
  figure.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(figure);
  const centre = box.getCenter(new THREE.Vector3());
  figure.position.set(-centre.x, -box.min.y, -centre.z);
  // The ground in the figure's own units.
  const ground = box.min.y / figure.scale.y;
  current = { placed, ground };
  const size = box.getSize(new THREE.Vector3());
  const height = size.y, radius = Math.max(size.length() / 2, 0.5);
  // The designed figure is framed whole, standing.
  const distance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * (settings.seed === designed ? 1 : 0.75);
  if (from) aim = { target: new THREE.Vector3(0, height / 2, 0), distance };
  else {
    aim = undefined;
    controls.target.set(0, height / 2, 0);
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (!isFinite(direction.x) || direction.lengthSq() === 0) direction.set(0, 0.15, 1).normalize();
    camera.position.copy(controls.target).addScaledVector(direction, distance);
  }
  sun.position.set(-4, 6, 5).normalize().multiplyScalar(radius * 3).add(controls.target);
  sun.target.position.copy(controls.target);
  scene.add(sun.target);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -radius * 1.5;
  cam.right = cam.top = radius * 1.5;
  cam.far = radius * 8;
  cam.updateProjectionMatrix();
  gui.controllersRecursive().forEach(c => c.updateDisplay());
  if (settings.physics) {
    // The flying pieces' poses, moved over from where the last figure stood.
    if (from && was) {
      const shift = was.clone().sub(figure.position).divideScalar(figure.scale.x);
      for (const pose of from.values()) pose.position.add(shift);
    }
    assembly = new Assembly(placed, ground, settings, random(settings.seed * 104729 + 3), from);
    assembly.sync(groups);
    if (import.meta.env.DEV) Object.assign(window, { assembly });
    // Unless the build turns as it goes up, each hose end goes up as soon
    // as the piece it plugs into has landed.
    if (!settings.spin) hang('lie', placed.map(({ matrix }) => matrix));
  } else {
    hang('still');
    tie('still');
  }
};

// A change to the build blows the one standing apart, and the new one is
// built from the wreckage. The new paint goes on while the pieces are in
// the air.
const rebuild = () => {
  if (!assembly || !settings.physics) return build();
  if (blasting !== undefined) return;
  assembly.explode(Math.random);
  hoses?.dispose();
  hoses = undefined;
  ribbons?.dispose();
  ribbons = undefined;
  blasting = 0;
};

const gui = new GUI();
gui.add(settings, 'attach', ['joints', 'faces', 'mixed', 'dla']).onChange(rebuild);
gui.add(settings, 'skeleton', 0.1, 1, 0.05).onFinishChange(rebuild);
gui.add(settings, 'exposure', 0, 8, 0.5).onFinishChange(rebuild);
gui.add(settings, 'seed', 1, 9999, 1).onFinishChange(rebuild);
gui.add({ next: () => { settings.seed = 1 + Math.floor(Math.random() * 9999); rebuild(); } }, 'next').name('new seed');
gui.add(settings, 'swing', 0, 90, 1).onFinishChange(rebuild);
gui.add(settings, 'fit', 0, 6, 0.1).onFinishChange(rebuild);
gui.add(settings, 'bridges', 0, 4, 1).onFinishChange(rebuild);
gui.add(settings, 'stripes', 0, 1, 0.05).onFinishChange(rebuild);
gui.add(settings, 'checks', 0, 1, 0.05).onFinishChange(rebuild);
gui.add(settings, 'match', 0, 1, 0.05).name('pattern match').onFinishChange(rebuild);
gui.add(settings, 'lens', 10, 100, 1).name('lens (mm)').onChange(() => { fit(); rebuild(); });
const physics = gui.addFolder('physics');
physics.add(settings, 'physics').name('build up').onChange(() => build());
physics.add(settings, 'together', 1, 10, 1).name('at once');
physics.add(settings, 'every', 0, 3, 0.05).name('stagger (s)');
physics.add(settings, 'pull', 0.5, 10, 0.1);
physics.add(settings, 'speed', 5, 150, 1);
physics.add(settings, 'spin', -90, 90, 1).name('build spin (°/s)');
physics.add(settings, 'swirl', 0, 2, 0.05).name('swirl turns');
physics.add(settings, 'flight', 0.5, 6, 0.1).name('flight (s)');
physics.add(settings, 'orbit', -10, 10, 0.1).name('camera orbit');
physics.add(settings, 'idle', -10, 10, 0.1).name('orbit when built');
controls.addEventListener('start', () => { dragging = true; });
controls.addEventListener('end', () => { dragging = false; });
physics.add({ replay: rebuild }, 'replay');
const hoseFolder = gui.addFolder('hoses');
const rehang = () => { if (hung) hang(settings.physics ? 'rise' : 'still'); };
hoseFolder.add(settings, 'hoses', 0, 12, 1).onFinishChange(rehang);
hoseFolder.add(settings, 'slack', 1, 3, 0.05).onFinishChange(rehang);
hoseFolder.add(settings, 'thickness', 0.1, 1.5, 0.05).onFinishChange(rehang);
ribDepth.value = settings.ribs;
hoseFolder.add(settings, 'ribs', 0, 0.15, 0.005).name('rib depth').onChange(() => { ribDepth.value = settings.ribs; });
const ribbonFolder = gui.addFolder('ribbons');
const retie = () => { if (hung) tie(settings.physics ? 'draw' : 'still'); };
ribbonFolder.add(settings, 'ribbons', 0, 8, 1).onFinishChange(retie);
ribbonFolder.add(settings, 'width', 0.2, 5, 0.1).onFinishChange(retie);
ribbonFolder.add(settings, 'twist', 0, 4, 0.1).onFinishChange(retie);
ribbonFolder.add(settings, 'length', 0.5, 10, 0.1).onFinishChange(retie);
ribbonFolder.add(settings, 'weave', 0, 1, 0.05).onFinishChange(retie);
glow(settings.glow);
ribbonFolder.add(settings, 'glow', 0, 1, 0.05).onChange(() => glow(settings.glow));
gui.add(settings, 'pieces').disable();
build();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
// Ambient occlusion and temporal anti-aliasing. A depth and normal prepass
// feeds the AO, which darkens only the light from the sky, as the build's
// own crevices and joins hide it; then the frames are blended over time,
// which smooths the edges and the AO's noise.
const prepass = pass(scene, camera);
prepass.transparent = false;
prepass.setMRT(mrt({ output: packNormalToRGB(normalView) }));
const prepassNormal = sample(uv => unpackRGBToNormal(prepass.getTextureNode().sample(uv)));
const occlusion = gtao(prepass.getTextureNode('depth'), prepassNormal, camera);
occlusion.resolutionScale = 0.5;
occlusion.useTemporalFiltering = true;
const scenePass = pass(scene, camera);
scenePass.setMRT(mrt({ output, velocity }));
const lit = scenePass.getTextureNode('output');
const cortao = new CORTAONode(prepass.getTextureNode('depth'), prepass.getTextureNode(), camera, await loadOccluders('./cortao-occluders.bin'));
const contexts = {
  gtao: builtinAOContext(occlusion.getTextureNode().sample(screenUV).r),
  cortao: builtinAOContext(cortao.getTextureNode().sample(screenUV).r),
};
const pipeline = new THREE.RenderPipeline(renderer);
const applyAO = () => {
  scenePass.contextNode = settings.ao === 'off' ? null : contexts[settings.ao];
  occlusion.radius.value = cortao.radius.value = settings.aoRadius;
  occlusion.scale.value = cortao.strength.value = settings.aoStrength;
  cortao.table = settings.aoTable;
  cortao.samples = settings.aoSamples;
  pipeline.outputNode = traa(vec4(lit.rgb, lit.a), scenePass.getTextureNode('depth'), scenePass.getTextureNode('velocity'), camera);
  pipeline.needsUpdate = true;
};
applyAO();
if (import.meta.env.DEV) Object.assign(window, { settings, applyAO, pipeline, occlusion, cortao, scenePass, prepass });
const look = gui.addFolder('look');
look.add(settings, 'ao', ['cortao', 'gtao', 'off']).name('ambient occlusion').onChange(applyAO);
look.add(settings, 'aoRadius', 0.05, 2, 0.01).name('AO radius').onChange(() => { occlusion.radius.value = cortao.radius.value = settings.aoRadius; });
look.add(settings, 'aoTable').name('CORTAO table').onChange(() => { cortao.table = settings.aoTable; });
look.add(settings, 'aoSamples', 4, 32, 1).name('CORTAO samples').onChange(() => { cortao.samples = settings.aoSamples; });
look.add(cortao.blend, 'value', 0.02, 1, 0.01).name('AO new per frame');
look.add(settings, 'aoStrength', 0, 4, 0.05).name('AO strength').onChange(() => { occlusion.scale.value = cortao.strength.value = settings.aoStrength; });

// One step of everything that moves: the build, the hoses and ribbons, and
// the camera's easing. Each step is 1/60 s of the build, and they run at a
// fixed rate whatever the display's: twice that, so the build plays at
// double speed, as it was tuned to look on a 120 Hz screen.
const rate = 120;
const tick = () => {
  const building = !!assembly && !assembly.finished;
  if (building) {
    assembly!.step(1 / 60);
    assembly!.sync(groups);
  }
  if (assembly?.finished && !hung) {
    if (hoses) {
      hoses.attach();
      hung = true;
    } else hang('rise');
    tie('draw');
  }
  hoses?.step(assembly ? i => assembly!.locked(i) : undefined);
  ribbons?.step();
  if (blasting !== undefined && (blasting += 1 / 60) >= 0.3) {
    blasting = undefined;
    build(assembly!.poses(), figure.position.clone());
  }
  // Ease the camera round to frame the new build.
  if (aim) {
    const k = 1 / 60 * 1.5;
    const offset = camera.position.clone().sub(controls.target);
    controls.target.lerp(aim.target, k);
    offset.setLength(THREE.MathUtils.lerp(offset.length(), aim.distance, k));
    camera.position.copy(controls.target).add(offset);
    if (controls.target.distanceTo(aim.target) < 0.001 && Math.abs(offset.length() - aim.distance) < 0.001) aim = undefined;
  }
  // The camera circles the build all the time, but for while it's dragged
  // round by hand, easing back up to speed after: quickly while it goes
  // together, slowing to the 'when built' pace once it's done.
  const pace = building || blasting !== undefined ? settings.orbit : settings.idle;
  orbiting = dragging ? 0 : Math.min(1, orbiting + 1 / 60);
  orbitSpeed = THREE.MathUtils.lerp(orbitSpeed, pace, 1 / 60 * 1.2);
  controls.autoRotate = !dragging && orbitSpeed !== 0;
  controls.autoRotateSpeed = orbitSpeed * orbiting * orbiting * (3 - 2 * orbiting);
};

// Steps the build on by `steps`, then draws it: the orbit turns by as much
// as those steps' worth of time (the controls take it in 60ths of a second
// of the orbit's speed), and the hoses' tubes are laid once.
const advance = (steps: number) => {
  for (let i = 0; i < steps; i++) tick();
  controls.update(steps / 60);
  hoses?.draw();
  // Nothing to draw into while the page has no size, as in a hidden frame.
  if (innerWidth && innerHeight) pipeline.render();
  // The loader goes once a couple of frames are drawn, the first having
  // waited on everything being got ready for the GPU.
  if (++drawn === 2) {
    const loading = document.getElementById('loading');
    loading?.classList.add('done');
    loading?.addEventListener('transitionend', () => loading.remove());
  }
  if (timing) renderer.resolveTimestampsAsync('render').then(ms => {
    if (typeof ms !== 'number' || !ms) return;
    const w = window as unknown as { gpuTime?: number };
    w.gpuTime = w.gpuTime === undefined ? ms : w.gpuTime * 0.95 + ms * 0.05;
  });
};

// The display's frames, however often they come, owe the build a step for
// every 1/rate s since the last; after a long gap (a hidden tab) it doesn't
// try to catch up more than a few steps.
let last: number | undefined, owed = 0, drawn = 0;
const frame = (now: number) => {
  owed += Math.min(0.1, last === undefined ? 0 : (now - last) / 1000) * rate;
  last = now;
  const steps = Math.min(8, Math.floor(owed));
  owed -= steps;
  if (owed > 1) owed = 0;
  advance(steps);
};
// The scene's materials made ready for the GPU first, behind the loader,
// rather than all at once on the first frame.
await renderer.compileAsync(scene, camera);
renderer.setAnimationLoop(frame);
if (import.meta.env.DEV) Object.assign(window, { advance, tick, rebuild, figure, controls, renderer, settings, orbit: () => controls.autoRotateSpeed });
document.documentElement.dataset.thumbnailReady = 'true';
